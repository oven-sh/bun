"use on demand";
"use among threads";
import { Buf, orderOfBytes } from "../../../rust/buf.ts";
import { type Bytes, isSame } from "../../../rust/bytes.ts";
import { Ref, USIZE_MAX, holdsFor, isSomeAnd, orderOf, unreachable, wrappingSub } from "../../../rust/core.ts";
import { orderOfOptions } from "../../../rust/formatting.ts";
import { usizeOfInt } from "../../../rust/integers.ts";
import { ThrownUsize, allFrom, anyFrom, either, lastPositionFrom, positionFrom } from "../../../rust/lists.ts";
import { ownedAgain } from "../../../rust/pointers.ts";
import { saturatingAddU8 } from "../../../rust/rare.ts";
import { Records, partitionOfRecords } from "../../../rust/records.ts";
import { beginOnce, endOnce } from "../../../rust/threads.ts";
import {
  Vec,
  exactCopy,
  filled,
  isSameList,
  mappedList,
  orderOfAll,
  partitionPoint,
  pinned,
  roomy,
  searchBy,
  vecCopied,
  vecOf,
} from "../../../rust/vec.ts";
import { Wide, halvesOf, wholeOf } from "../../../rust/wide.ts";
import { Ordered, Relaxed, addressOfElement, bitOf, bitsOf, catchUp, ch, floatOf, int, rawEquals, subarray, u64, wrapU64 } from "dough";
import {
  AliasesInTables,
  Checker,
  EmitResolverLinks,
  ExportingModules,
  FlowMemo,
  UnionCalls,
  UnrelatedClasses,
  awaitedNoAlias,
  awaitedOrNone,
  checkerUnion,
  filter,
  isResolvedSignatureAssigned,
  isSearchedForExports,
  mapType,
  returnTypeOfFn,
  sharedSortUnstableByKey,
  typeOfSymbol,
  unwrapAwaitedType,
} from "../../ahead.ts";
import { arenaBoxCopyFromSliceIn, arenaBoxFromIterIn, arenaBoxNewIn } from "../../bun-alloc/index.ts";
import { stackCheckDefault } from "../../bun-core/util.ts";
import {
  atomEq,
  fileIdAndFnIdEqPartialEq2,
  idEq,
  parts2Eq,
  partsHashOne,
  u32AndOptionFileIdAndTypeNodeIdAndBoxU8ssHash,
  u32AndVecVecU8CmpOrd2,
  u32Cmp,
  u32Hash,
  usizeEqPartialEq,
  vecAtomAtomDefault,
} from "../../common/answers.ts";
import {
  OfEnclosingAndMaybeU32AndU32AndU32,
  OfFileIdAndClassId,
  OfFileIdAndExprId,
  OfFileIdAndExprIdAndTypesTypeId,
  OfFileIdAndFnId,
  OfFileIdAndPatId,
  OfFileIdAndPropId,
  OfFileIdAndSemaNodeNode,
  OfFileIdAndTypeNodeId,
  OfFileIdAndTypeNodeIdAndMapperId,
  OfFileIdAndU32,
  OfFileIdAndVarDeclId,
  OfSigIdAndU32,
  OfSymAndBoolean,
  OfSymAndSym,
  OfSymAndTypesEnumValue,
  OfSymAndTypesTypeId,
  OfTypesTypeIdAndBoolean,
  OfTypesTypeIdAndMapperId,
  OfTypesTypeIdAndMapperIdAndAtomAtom,
  OfTypesTypeIdAndTypesTypeId,
  OfU32AndBindDecl,
  OfU32AndErrorsPassed,
  OfU32AndU32AndBoolean2,
  OfU32AndU32AndMaybeU32,
  OfU32AndU32AndU16,
  OfU32AndU8,
} from "../../common/manuals.ts";
import { filled256U32 } from "../../common/members.ts";
import { mapAfter } from "../../model/alloc/collections/btree/map.ts";
import { BTreeSet, type Iter } from "../../model/alloc/collections/btree/set.ts";
import { VecDeque } from "../../model/alloc/collections/vec-deque.ts";
import { allocSliceFillDefault_LinksOfFile } from "../../model/alloc/mimalloc-arena.ts";
import { remaining } from "../../model/core/util.ts";
import { Held } from "../../model/held.ts";
import { FxHasher } from "../../model/rustc-hash.ts";
import { SignatureLinks } from "../../model/sema/check/signature-links.ts";
import {
  type Drain,
  HashMap,
  hashMapHashMapSymFileIdFxBuildHasherDefault_Default,
  hashMapHashMapSymU8sFxBuildHasherDefault_Default,
} from "../../model/std/collections/hash/map.ts";
import { HashSet, Iter as HashSetIter } from "../../model/std/collections/hash/set.ts";
import {
  ATOM_NONE,
  AsyncGenerator,
  AsyncIterableIterator,
  Atoms,
  CallableFunction,
  IArguments,
  IterableIterator,
  KNOWN_Array,
  KNOWN_Boolean,
  KNOWN_Function,
  KNOWN_Generator,
  KNOWN_Number,
  KNOWN_Object,
  KNOWN_Promise,
  KNOWN_RegExp,
  KNOWN_String,
  NewableFunction,
  OfU32,
  ReadonlyArray,
  type SemaAtom,
  empty,
} from "../atom.ts";
import {
  type BoundInInArena,
  type Decl,
  DeclKind,
  FLOW_ID_NONE,
  ParentKind,
  PatParentKind,
  SYMBOL_ID_NONE,
  SYM_FLAGS_ACCESSOR,
  SYM_FLAGS_CLASS,
  SYM_FLAGS_ENUM,
  SYM_FLAGS_ENUM_MEMBER,
  SYM_FLAGS_FUNCTION,
  SYM_FLAGS_MODULE_EXPORTS,
  SYM_FLAGS_PROPERTY,
  SYM_FLAGS_TYPE,
  SYM_FLAGS_TYPE_ALIAS,
  SYM_FLAGS_VALUE,
  SYM_FLAGS_VALUE_MODULE,
  SYM_FLAGS_VARIABLE,
  type ScopeId,
  ScopeKindTag,
  type SymFlags,
  getValueOfDecl,
  symbolIdIsSome,
} from "../bind/index.ts";
import type { StoreIndex, WrittenStores } from "./aot/class-stores.ts";
import { isInCompileBuild } from "./aot/compiled-file.ts";
import { DeadCodeRanges } from "./aot/dead-code.ts";
import { DiagnosticClass, diagnosticClassStricter } from "./aot/diagnostic-class.ts";
import { diagnosticSubjectOr } from "./aot/diagnostic-subject.ts";
import { KeptAnswers } from "./aot/kept-answers.ts";
import { LeftOutOfCheck } from "./aot/left-out-bodies.ts";
import { ProgramSymbols } from "./aot/program-symbols.ts";
import type { LinksOfFile, PrototypeLink } from "./aot/prototype-links.ts";
import type { FlowLoopCheck, InstantiationExpressionInError, ResolvedCall, ResolvedMeanwhile } from "./call.ts";
import { hasStackOfLastRound } from "./check-source-file.ts";
import { ClassMembersByName } from "./class-members-by-name.ts";
import { CommitClaim, Commits, NotShared, type VarianceClaim, VarianceClaimKind, isCheckedForGood } from "./commit.ts";
import { PushedContextualTypes, takesContext } from "./context.ts";
import { type Evaluated, type Predicate, declaredType, enumTypeOfMember, sigDecl } from "./decl.ts";
import {
  type Checked,
  CheckedLeaves,
  SuggestionCache,
  type UnusedImport,
  filesStartOfDeclaration,
  leaveDeclaration,
  nameNotFoundDiagnostic,
  startOf,
} from "./errors.ts";
import { isCheckedNoLaterThan } from "./errors-duplicates.ts";
import { errorStartInsideParentheses } from "./errors-misc.ts";
import { rootDeclaration } from "./errors-names-and-exports.ts";
import { Explained, NOWHERE } from "./explain.ts";
import type { Inference } from "./infer.ts";
import { ActiveMappers, Recent, TypeParametersIn } from "./instantiate.ts";
import { LateBoundSides, type LateBoundSymbols } from "./late-bound.ts";
import { TypeLinks } from "./links.ts";
import { type MappedInstantiation, indexedAccess } from "./mapped.ts";
import { ThrownTaskOpen } from "./records.ts";
import { type Key, OfRelateKey, type Relater, isFreshLiteralKind, mappedOrigin, shareVariancesAwaitingCommit } from "./relate.ts";
import { errorSpanOfDeclaration } from "./related.ts";
import {
  type CachedMembers,
  type DeclaredNames,
  type Declaring,
  type IndexInfosInInstantiation,
  type MembersInPlace,
  RECENT_MEMBERS_NONE,
  type RecentMembers,
  type Resolved,
  mayBeReduced,
  propRef,
  typeArguments,
} from "./shape.ts";
import { sharedExprsByKind } from "./shared-indexes.ts";
import { TypeNumbers, hasNoFreshLiteral } from "./shortcuts.ts";
import {
  type Arg,
  ArgKind,
  NO_DIRECTIVE,
  Reported,
  Sink,
  addDiagnosticOf,
  compareMessageChainContent,
  compareMessageChainSize,
  equalDiagnostics,
  equalDiagnosticsNoRelatedInfo,
  errorAt,
  isLastDiagnosticOfTask,
  isPartOf,
  newDiagnostic,
  ownedPart,
  settleReported,
  sinkHeld,
} from "./sink.ts";
import { endOfExpr, endOfTypeNode, errorEndInsideParentheses, getErrorRangeForNode } from "./spans.ts";
import { type OrderDependent, RangesInProgress, Slot, type Stored, Task, newStored, storedSince, tablesOf } from "./task.ts";
import { UnionMembers } from "./union-property.ts";
import { UnlistedIntersections } from "./unlisted-intersections.ts";
import {
  type DecoratorOwner,
  type EnumMemberId,
  type ExprId,
  ExprKindTag,
  type ExprsByKind,
  FN_ID_NONE,
  type FnId,
  FnKind,
  OfExprId,
  OfFnId,
  OfStmtId,
  type ParamId,
  type PatId,
  PatKindTag,
  type PropId,
  PropKind,
  StmtKindTag,
  type TextRange,
  type TypeNodeId,
  type TypeParamId,
  exprIdFrom,
  exprIdIsSome,
  fnIdIsSome,
  isParenthesized,
  stmtIdIsSome,
  typeNodeIdIsNone,
  typeNodeIdIsSome,
} from "../hir.ts";
import { type FileInInArena, type Node, OfSemaNodeNode, exprIdToNode, typeNodeIdToNode } from "../node.ts";
import { type FileId, type Files, IN_CONFIGURATION, OfFileId, OfSym, Sym, fileIdCmp } from "../program.ts";
import type { ModuleTrees } from "../program/retire.ts";
import { ThrownU32AndOptionSym } from "../records.ts";
import { typescriptPath } from "../resolve.ts";
import type { Session } from "../session.ts";
import { Bases, ById, ByNode, BySymbol, type Publish } from "../table.ts";
import {
  BIGINT_LIKE,
  BOOLEAN,
  BOOLEAN_LITERAL,
  type ComponentsId,
  ELEM_FLAGS_OPTIONAL,
  ELEM_FLAGS_REQUIRED,
  ELEM_FLAGS_REST,
  ELEM_FLAGS_VARIADIC,
  ENUM_LITERAL,
  ES_SYMBOL_LIKE,
  FIRST_REQUEST_NONE,
  type FirstRequest,
  INDEX,
  INSTANTIABLE_NON_PRIMITIVE,
  type IndexComponent,
  Kind as RecordKind,
  LITERAL,
  Literalness,
  MAPPER_ID_IDENTITY,
  type MapperId,
  NULLABLE,
  NUMBER_LIKE,
  OBJECT_FLAGS_COULD_CONTAIN_TYPE_VARIABLES,
  OBJECT_FLAGS_HAS_REVERSE_MAPPED,
  OfSigId,
  OfTypesTypeId,
  type Origin,
  OriginKind,
  PRIMITIVE,
  type Prop,
  PropSourceKind,
  STRING_LIKE,
  Shape,
  type SigId,
  type SigParam,
  TF_UNION,
  TYPE_ID_AUTO,
  TYPE_ID_BIGINT,
  TYPE_ID_BLANK,
  TYPE_ID_BOOLEAN,
  TYPE_ID_EMPTY_OBJECT,
  TYPE_ID_ERROR,
  TYPE_ID_FALSE,
  TYPE_ID_FRESH_FALSE,
  TYPE_ID_FRESH_TRUE,
  TYPE_ID_MISSING,
  TYPE_ID_NEVER,
  TYPE_ID_NUMBER,
  TYPE_ID_STRING,
  TYPE_ID_TRUE,
  TYPE_ID_UNDEFINED,
  TYPE_ID_UNKNOWN,
  TYPE_VARIABLE,
  TypeDataKind,
  type TypeId,
  type TypeKey,
  TypeKeyKind,
  TypeStore,
  Types,
  UNIT,
  VOID,
  areCachedMembersBound,
  areParamsBound,
  areSigsBound,
  areTypesBound,
  elemFlagsLabeledDeclaration,
  elemFlagsWithLabel,
  fnsVisit_AtomAtomMentionsOwn,
  fnsVisit_ElemFlagsCheckMentioned2,
  fnsVisit_FileIdAndFnIdCheckMentioned2,
  fnsVisit_IndexInfoCheckMentioned2,
  heldVisit,
  indexComponentVisit,
  isKeyPropertyBound,
  isPredicateBound,
  isResolvedBound,
  optionVisit_FileIdAndU32AndExprIdCheckMentioned2,
  optionVisit_FileIdAndU32CheckMentioned2,
  optionVisit_SigIdCheckMentioned2,
  optionVisit_SymCheckMentioned2,
  optionVisit_TypesTypeIdAndTypesTypeIdCheckMentioned2,
  optionVisit_TypesTypeIdCheckMentioned2,
  sigDataVisit,
  sigParamVisit_CheckMentioned,
  typeArgumentsActual,
  typeArgumentsGivenIn,
  typeIdIsAny,
} from "../types.ts";
import { fxHash, listDefault, listDeref, sharedSortBy2, sharedSortUnstable6 } from "../util.ts";
import "../util/memory.ts";
import { GuardedBy } from "../../threading/guarded.ts";
import type { FlowLoop } from "./flow.ts";
import {
  AsBoolean,
  AsByte,
  AsIndex,
  AsMapper,
  AsMark,
  AsMaybeSig,
  AsMaybeSigAndBoolean,
  AsMaybeType,
  AsMaybeTypeAndBoolean,
  AsType,
  AsTypeAndBoolean,
} from "../table/packing.ts";
import {
  FileKey,
  type Intersection,
  IntersectionKey,
  NodeKey,
  SymbolAndMapperKey,
  SymbolKey,
  ThreeTypesKey,
  TwoMappersKey,
  TypeAndAtomKey,
  TypeAndMapperKey,
  TypeNodeAndMapperKey,
  TypeNodeKey,
} from "../table/keys.ts";
import { BooleansInFile, TypesInFile } from "../table/unbuffered.ts";
import { ByIdIndirect, ByNodeIndirect, BySymbolIndirect } from "../table/indirect.ts";
import { ByKey } from "../table/by-key.ts";
import type { DecoratorInProgress } from "./decorators.ts";
import { type WideningContext, storeCircularReturnType } from "./symbols.ts";

export function queryEq(self: Query, other: Query): boolean {
  return equalsQuery(self, other);
}

export function equalsQuery(query: Query, query2: Query): boolean {
  switch (query.kind) {
    case QueryKind.Expr:
      return query2.kind === QueryKind.Expr && query.first === query2.first && query.second === query2.second;
    case QueryKind.ExprInFlowLoop:
      return query2.kind === QueryKind.ExprInFlowLoop && query.first === query2.first && query.second === query2.second;
    case QueryKind.Symbol:
      return query2.kind === QueryKind.Symbol && query.value.equals(query2.value);
    case QueryKind.Declared:
      return query2.kind === QueryKind.Declared && query.value.equals(query2.value);
    case QueryKind.Return:
      return query2.kind === QueryKind.Return && query.first === query2.first && query.second === query2.second;
    case QueryKind.ReturnAtFirstLook:
      return query2.kind === QueryKind.ReturnAtFirstLook && query.first === query2.first && query.second === query2.second;
    case QueryKind.ReturnOfSignature:
      return query2.kind === QueryKind.ReturnOfSignature && query.value === query2.value;
    case QueryKind.Shape:
      return query2.kind === QueryKind.Shape && query.value === query2.value;
    case QueryKind.Properties:
      return query2.kind === QueryKind.Properties && query.value === query2.value;
    case QueryKind.Bases:
      return query2.kind === QueryKind.Bases && query.value.equals(query2.value);
    case QueryKind.BaseConstructor:
      return query2.kind === QueryKind.BaseConstructor && query.value.equals(query2.value);
    case QueryKind.Constraint:
      return query2.kind === QueryKind.Constraint && query.value === query2.value;
    case QueryKind.InferredConstraint:
      return query2.kind === QueryKind.InferredConstraint && query.value === query2.value;
    case QueryKind.Call:
      return query2.kind === QueryKind.Call && query.first === query2.first && query.second === query2.second;
    case QueryKind.Pat:
      return query2.kind === QueryKind.Pat && query.first === query2.first && query.second === query2.second;
    case QueryKind.ParameterSymbol:
      return query2.kind === QueryKind.ParameterSymbol && query.first === query2.first && query.second === query2.second;
    case QueryKind.LiteralProp:
      return query2.kind === QueryKind.LiteralProp && query.first === query2.first && query.second === query2.second;
    case QueryKind.TypeNode:
      return query2.kind === QueryKind.TypeNode && query.first === query2.first && query.second === query2.second;
    case QueryKind.MappedProp:
      return query2.kind === QueryKind.MappedProp && query.first === query2.first && query.second === query2.second;
    case QueryKind.Enum:
      return query2.kind === QueryKind.Enum && query.first === query2.first && query.second === query2.second;
    case QueryKind.Cond:
      return (
        query2.kind === QueryKind.Cond && query.first === query2.first && query.second === query2.second && query.third === query2.third
      );
    case QueryKind.InitializerIsUndefined:
      return query2.kind === QueryKind.InitializerIsUndefined && query.first === query2.first && query.second === query2.second;
    case QueryKind.TypeArguments:
      return query2.kind === QueryKind.TypeArguments && query.value === query2.value;
    case QueryKind.AliasTarget:
      return query2.kind === QueryKind.AliasTarget && query.value.equals(query2.value);
    case QueryKind.WriteType:
      return query2.kind === QueryKind.WriteType && query.first === query2.first && query.second === query2.second;
    case QueryKind.Comparison:
      return query2.kind === QueryKind.Comparison && query.value[0] === query2.value[0] && query.value[1] === query2.value[1];
    case QueryKind.Variances:
      return query2.kind === QueryKind.Variances && query.value.equals(query2.value);
  }
}

function equalsCurrentNode(currentNode: CurrentNode, currentNode2: CurrentNode): boolean {
  switch (currentNode.kind) {
    case CurrentNodeKind.Expr:
      return (
        currentNode2.kind === CurrentNodeKind.Expr && currentNode.first === currentNode2.first && currentNode.second === currentNode2.second
      );
    case CurrentNodeKind.TypeNode:
      return (
        currentNode2.kind === CurrentNodeKind.TypeNode &&
        currentNode.first === currentNode2.first &&
        currentNode.second === currentNode2.second
      );
    case CurrentNodeKind.Node:
      return (
        currentNode2.kind === CurrentNodeKind.Node && currentNode.first === currentNode2.first && currentNode.second === currentNode2.second
      );
  }
}

function equalsMention(mention: Mention, mention2: Mention): boolean {
  switch (mention.kind) {
    case MentionKind.Type:
      return mention2.kind === MentionKind.Type && mention.value === mention2.value;
    case MentionKind.Signature:
      return mention2.kind === MentionKind.Signature && mention.value === mention2.value;
    case MentionKind.Mapper:
      return mention2.kind === MentionKind.Mapper && mention.value === mention2.value;
    case MentionKind.Components:
      return mention2.kind === MentionKind.Components && mention.value === mention2.value;
  }
}

function filled6I32(x: i32): Lasting<i32[]> {
  "use inline";
  return pinned(new Room6I32(new Array<i32>(6).fill(x))).all;
}

function mentionEq(self: Mention, other: Mention): boolean {
  return equalsMention(self, other);
}

/** `CheckMode`. `CheckModeNormal` is `empty()`. */
export type CheckMode = u8;

/** `ContextFlags` */
export type ContextFlags = u8;

export const RECENT_SIGS: usize = 0x100;

const RECENT_TYPE_PARAMS: usize = 64;

export class EarlyRead implements Value {
  constructor(
    readonly raw: u64,
    readonly hasCycle: boolean,
    readonly hasMembersInPlace: boolean,
    readonly hasAnySignature: boolean,
  ) {}
}

/** A non-cacheable query result. It's valid while `frames[depth]` has the serial number `serial`. */
export class Provisional implements Value {
  constructor(
    /** The result as one word: a `TypeId`, a `Packed` value, or a pointer for `Query.Shape`. */
    readonly raw: u64,
    readonly depth: u32,
    /** A hit taints the frames from this index up. `u32::MAX` means none, see `cacheProvisionally`. */
    readonly from: u32,
    /** `stack.len()` when the query was pushed. */
    readonly height: u32,
    /**
     * Bit set of what happened while it was computed:
     * - 1: `cycles` was incremented
     * - 2: `limits` was incremented
     * - 4: an incomplete flow-loop type was read
     * - 8: a query was rejected for lack of native stack or query depth
     * - 16: the cycle passes a barrier (`isBehindBarrier`)
     * - 32: a request for members got the members in place, which bit 1 doesn't cover
     * - 64: `anySignature` was read
     * - 128: the query itself has reported something
     * - 256: a name got a type that isn't `links.resolvedType` (`noteUnassignedType`)
     */
    readonly eventBits: u16,
    readonly serial: u64,
  ) {}
}

export class ContextCheck implements Value {
  constructor(
    readonly function_: [FileId, FnId],
    readonly assigned: [SigId | null, boolean],
    /** The number of parameters for which `assignParameterType` has returned. */
    readonly assignedParameterCount: usize,
    /** What `assignNonContextualParameterTypes` has assigned to a `this` parameter without an annotation. */
    readonly assignedThis: TypeId | null,
  ) {}

  withAssigned(value: [SigId | null, boolean]): ContextCheck {
    "use inline";
    return new ContextCheck(this.function_, /* assigned */ value, this.assignedParameterCount, this.assignedThis);
  }

  withAssignedThis(value: TypeId | null): ContextCheck {
    "use inline";
    return new ContextCheck(this.function_, this.assigned, this.assignedParameterCount, /* assignedThis */ value);
  }

  withAssignedParameterCount(value: usize): ContextCheck {
    "use inline";
    return new ContextCheck(this.function_, this.assigned, /* assignedParameterCount */ value, this.assignedThis);
  }
}

/** A stack in which no function is twice. */
export class ContextChecks implements Value {
  constructor(
    readonly checks: Inline<Pinned<Vec<ContextCheck>>>,
    /** Empty unless there are more than `FEW` checks. */
    readonly positions: Inline<Pinned<HashMap<[FileId, FnId], usize, typeof OfFileIdAndFnId>>>,
  ) {}

  static default(): ContextChecks {
    "use inline";
    return new ContextChecks(new Vec<ContextCheck>(), HashMap.default2(OfFileIdAndFnId));
  }

  isEmpty(this: Pinned<ContextChecks>): boolean {
    return this.checks.length === 0;
  }

  get(this: Pinned<ContextChecks>, file: FileId, func: FnId): ContextCheck | null {
    "use inline";
    if (this.checks.length === 0) return null;
    return this.find(file, func);
  }

  find(this: Pinned<ContextChecks>, file: FileId, func: FnId): ContextCheck | null {
    if (this.positions.rows.keys.length === 0) {
      const all: Lasting<ContextCheck[]> = this.checks.all();
      let found: ContextCheck | null = null;
      for (let i = all.length - 1; i >= 0; i--) {
        const item = all[i];
        if (item.function_[0] === file && item.function_[1] === func) {
          found = item;
          break;
        }
      }
      return found;
    }
    const position = this.positions.lookUp([file, func]);
    if (position === undefined) return null;
    return this.checks.room[position];
  }

  contains(this: Pinned<ContextChecks>, file: FileId, func: FnId): boolean {
    return this.find(file, func) !== null;
  }

  push(this: Pinned<ContextChecks>, file: FileId, func: FnId, assigned: [SigId | null, boolean]): usize {
    const position = this.checks.length;
    this.checks.push(new ContextCheck([file, func], assigned, /* assignedParameterCount */ 0, /* assignedThis */ null));
    if (position >= CONTEXT_CHECKS_FEW) {
      const known = this.positions.rows.keys.length;
      const all: Lasting<ContextCheck[]> = this.checks.all();
      for (let i = known; i < all.length; i++) {
        const k = all[i].function_;
        this.positions.insert(k, i);
      }
    }
    return position;
  }

  pop(this: Pinned<ContextChecks>): void {
    const popped = this.checks.length > 0 ? this.checks.pop() : null;
    if (this.checks.length <= CONTEXT_CHECKS_FEW) {
      this.positions.clear();
      return;
    }
    if (popped !== null) {
      this.positions.delete(popped.function_);
    }
  }
}

const CONTEXT_CHECKS_FEW: usize = 16;

export class Program {
  readonly tablesAt: Inline<Lasting<(Pinned<Vec<Publish>> | null)[]>, 1> = [null];
  readonly packageNamesOfLinkedFilesAt: Inline<Lasting<(Pinned<HashMap<FileId, Pinned<Buf>, typeof OfFileId>> | null)[]>, 1>;

  get packageNamesOfLinkedFiles(): Pinned<HashMap<FileId, Pinned<Buf>, typeof OfFileId>> | null {
    return this.packageNamesOfLinkedFilesAt[0];
  }

  set packageNamesOfLinkedFiles(x: Pinned<HashMap<FileId, Pinned<Buf>, typeof OfFileId>> | null) {
    this.packageNamesOfLinkedFilesAt[0] = x;
  }

  readonly exportingModulesAt: Inline<Lasting<(Pinned<ExportingModules> | null)[]>, 1>;

  get exportingModules(): Pinned<ExportingModules> | null {
    return this.exportingModulesAt[0];
  }

  set exportingModules(x: Pinned<ExportingModules> | null) {
    this.exportingModulesAt[0] = x;
  }

  readonly exportingModulesStoppedAtAt: Inline<Lasting<u32[]>, 1>;

  get exportingModulesStoppedAt(): u32 {
    return this.exportingModulesStoppedAtAt[0];
  }

  set exportingModulesStoppedAt(x: u32) {
    this.exportingModulesStoppedAtAt[0] = x;
  }

  readonly aotStoreIndexesAt: Inline<Lasting<(Lasting<(StoreIndex | null)[]> | null)[]>, 1>;

  get aotStoreIndexes(): Lasting<(StoreIndex | null)[]> | null {
    return this.aotStoreIndexesAt[0];
  }

  set aotStoreIndexes(x: Lasting<(StoreIndex | null)[]> | null) {
    this.aotStoreIndexesAt[0] = x;
  }

  readonly aotWrittenStoresAt: Inline<Lasting<(Lasting<(WrittenStores | null)[]> | null)[]>, 1>;

  get aotWrittenStores(): Lasting<(WrittenStores | null)[]> | null {
    return this.aotWrittenStoresAt[0];
  }

  set aotWrittenStores(x: Lasting<(WrittenStores | null)[]> | null) {
    this.aotWrittenStoresAt[0] = x;
  }

  readonly aotPrototypeLinksAt: Inline<Lasting<(Lasting<LinksOfFile[]> | null)[]>, 1>;

  get aotPrototypeLinks(): Lasting<LinksOfFile[]> | null {
    return this.aotPrototypeLinksAt[0];
  }

  set aotPrototypeLinks(x: Lasting<LinksOfFile[]> | null) {
    this.aotPrototypeLinksAt[0] = x;
  }

  readonly hasInstantiatedSymbolTypesAt: Inline<Lasting<boolean[]>, 1>;

  get hasInstantiatedSymbolTypes(): boolean {
    return this.hasInstantiatedSymbolTypesAt[0];
  }

  set hasInstantiatedSymbolTypes(x: boolean) {
    this.hasInstantiatedSymbolTypesAt[0] = x;
  }

  readonly hasAccessesOfAnyInCyclesAt: Inline<Lasting<boolean[]>, 1>;

  get hasAccessesOfAnyInCycles(): boolean {
    return this.hasAccessesOfAnyInCyclesAt[0];
  }

  set hasAccessesOfAnyInCycles(x: boolean) {
    this.hasAccessesOfAnyInCyclesAt[0] = x;
  }

  constructor(
    /** Owns the arenas for the program and everything computed from it. */
    public session: Pinned<Session>,
    /**
     * `Task.orderDependentVariances` of the valid commits so far: the first value for each
     * symbol. Written at a commit and by `shareVariances`, read on a cache miss in `variancesWorker`. Any thread
     * can add to this map, so it's on the regular heap. See `release`.
     */
    readonly serialVariances: Inline<Pinned<GuardedBy<Pinned<HashMap<Sym, Bytes, typeof OfSym>>, HashMap<Sym, Bytes, typeof OfSym>>>>,
    /** The symbols whose variances were measured in a cycle of several symbols. */
    readonly variancesOfCycles: Inline<Pinned<GuardedBy<Pinned<HashSet<Sym, typeof OfSym>>, HashSet<Sym, typeof OfSym>>>>,
    /** See `Checker.measuresAgain`. */
    readonly variancesOfDiscardedVisits: Inline<
      Pinned<GuardedBy<Pinned<HashMap<Sym, FileId, typeof OfSym>>, HashMap<Sym, FileId, typeof OfSym>>>
    >,
    /** See `commit`. */
    readonly commits: Inline<Pinned<Commits>>,
    /**
     * The union of all tasks' `Checker.referencedProperties`. The task that checks a declaration's
     * file doesn't see what other tasks have marked, so `finishFile` retracts what that task reported.
     * Being a union, it doesn't depend on task order. Tasks write to this set directly.
     */
    readonly propertiesReferencedBefore: Inline<Pinned<GuardedBy<Pinned<HashSet<Sym, typeof OfSym>>, HashSet<Sym, typeof OfSym>>>>,
    /**
     * Each misplaced `export =` of a name that isn't found, and each error in a JSDoc type that `checkSourceFile` doesn't
     * reach, that the check of an earlier file than theirs got to first, by file and position: that file's rank, and true
     * if the error was discarded.
     */
    readonly errorsMetByEarlierFiles: Inline<
      Pinned<
        GuardedBy<
          Pinned<HashMap<[FileId, u32], [u32, boolean], typeof OfFileIdAndU32>>,
          HashMap<[FileId, u32], [u32, boolean], typeof OfFileIdAndU32>
        >
      >
    >,
    /** The files whose `GetDeclarationDiagnostics` wait until every file is checked. See `Checker.leaveDeclaration`. */
    readonly declarationsLeft: Inline<Pinned<GuardedBy<Pinned<Vec<FileId>>, Vec<FileId>>>>,
    /**
     * The unions that the check of a file has awaited and that have a member which can't be awaited: the rank of the first
     * such file. See `Checker.wasUnionAwaited`.
     */
    readonly unionsAwaited: Inline<
      Pinned<GuardedBy<Pinned<HashMap<TypeId, u32, typeof OfTypesTypeId>>, HashMap<TypeId, u32, typeof OfTypesTypeId>>>
    >,
    /**
     * The nodes that the checks of later files than theirs have deferred, with the number of the first commit that did. See
     * `Checker.nodesOfLaterVisitsFoundEarlier`.
     */
    readonly nodesDeferredByLaterFiles: Inline<
      Pinned<
        GuardedBy<
          Pinned<HashMap<FileId, Pinned<HashMap<ExprId, u32, typeof OfExprId>>, typeof OfFileId>>,
          HashMap<FileId, Pinned<HashMap<ExprId, u32, typeof OfExprId>>, typeof OfFileId>
        >
      >
    >,
    /**
     * The imports that the check of an earlier file than theirs marked as referenced when it printed a type
     * (`Checker.importsReferencedInLaterFiles`). `finishFile` retracts what the check of their file reported.
     */
    readonly importsReferencedBefore: Inline<Pinned<GuardedBy<Pinned<HashSet<Sym, typeof OfSym>>, HashSet<Sym, typeof OfSym>>>>,
    /** `autoArrayType` */
    public autoArrayType: TypeId,
    /** See `Services.fileInfo`. Built on first use. */
    packageNamesOfLinkedFiles: Pinned<HashMap<FileId, Pinned<Buf>, typeof OfFileId>> | null,
    /** See `Checker.modulesThatExport`. Built on first use. */
    exportingModules: Pinned<ExportingModules> | null,
    /** What `exportingModules` returns to a task that was discarded. */
    readonly noExportingModules: Inline<Pinned<ExportingModules>>,
    exportingModulesStoppedAt: u32,
    readonly aotSymbols: Inline<Pinned<ProgramSymbols>>,
    aotStoreIndexes: Lasting<(StoreIndex | null)[]> | null,
    aotWrittenStores: Lasting<(WrittenStores | null)[]> | null,
    aotPrototypeLinks: Lasting<LinksOfFile[]> | null,
    public files: Files,
    readonly types: Inline<Pinned<TypeStore>>,
    /**
     * `links.resolvedType` of an expression (`checkExpressionCached`). Also serves as a memo where
     * tsgo rechecks an expression.
     */
    public exprTypes: ByNode<ExprId, TypeId, typeof AsType, Slot.ExprTypes>,
    public typeNodeTypes: ByNode<TypeNodeId, TypeId, typeof AsType, Slot.TypeNodeTypes>,
    /**
     * The flag, here and in `patTypes`, `declaredTypes` and `constraints`, is true if the type
     * is the result of a resolution cycle (`!popTypeResolution()`). For an element of a pattern,
     * something also has to be reported about it.
     */
    public fnReturnTypes: ByNode<FnId, [TypeId, boolean], typeof AsTypeAndBoolean, Slot.FnReturnTypes>,
    public patTypes: ByNode<PatId, [TypeId, boolean], typeof AsTypeAndBoolean, Slot.PatTypes>,
    public literalPropTypes: ByNode<PropId, TypeId, typeof AsType, Slot.LiteralPropTypes>,
    public symbolTypes: BySymbol<TypeId, typeof AsType, Slot.SymbolTypes>,
    /**
     * The parameters for which `parameterInitializerContainsUndefined` closed a cycle. Their entry
     * in `patTypes` is older than the cycle.
     */
    public circularInitializers: ByNode<PatId, true, typeof AsMark, Slot.CircularInitializers>,
    /**
     * The classes and interfaces whose base types were requested while they were being resolved
     * (2310).
     */
    public circularBaseTypes: BySymbol<true, typeof AsMark, Slot.CircularBaseTypes>,
    /**
     * The aliases whose `aliasTarget` is `unknownSymbol` because `resolveAlias` found a cycle
     * through a type (2303).
     */
    public circularAliasTargets: BySymbol<true, typeof AsMark, Slot.CircularAliasTargets>,
    /**
     * The mapped types whose key has a circular constraint (2313), keyed by node and mapper. Their
     * `constraintType` is `errorType`.
     */
    public circularMappedConstraints: ByKey<
      [FileId, TypeNodeId, MapperId],
      true,
      typeof TypeNodeAndMapperKey,
      typeof AsMark,
      Slot.CircularMappedConstraints
    >,
    /**
     * The annotations of the setters whose `writeType` is `anyType` because
     * `getWriteTypeOfAccessors` found a cycle (2502).
     */
    public circularWriteTypes: ByKey<[FileId, TypeNodeId], true, typeof TypeNodeKey, typeof AsMark, Slot.CircularWriteTypes>,
    /**
     * The containers whose late-bound members were bound by more than one call, because a computed name led back to
     * them, and the index of their table in `lateBoundTables`. Once the types of those names are known, a single call
     * binds all members.
     */
    public membersBoundInSeveralCalls: ByKey<Sym, u32, typeof SymbolKey, typeof AsIndex, Slot.MembersBoundInSeveralCalls>,
    readonly lateBoundTables: Inline<Pinned<GuardedBy<Pinned<Vec<LateBoundSymbols>>, Vec<LateBoundSymbols>>>>,
    /**
     * The functions for which 7023 was reported and whose entry in `fnReturnTypes` isn't the result of the cycle.
     * Either the entry is in flight and keeps its inferred type, or the cycle belongs to a composite signature.
     */
    public circularReturns: ByNode<FnId, true, typeof AsMark, Slot.CircularReturns>,
    /**
     * The calls that found no signature among members that were in place, or while index
     * signatures were being computed. The callee may be the static side of a class whose members
     * were in place and whose signatures were not (`resolveAnonymousTypeMembers`).
     */
    public callsBeforeSignatures: ByNode<ExprId, true, typeof AsMark, Slot.CallsBeforeSignatures>,
    /**
     * The callees and arguments that had the type `any` in a cycle where `links.resolvedSignature` of their call was assigned.
     * `getResolvedSignature` doesn't check them again.
     */
    public accessesOfAnyInCycles: ByNode<ExprId, true, typeof AsMark, Slot.AccessesOfAnyInCycles>,
    /**
     * `links.resolvedType` of the symbols that `instantiateSymbol` creates, by target and mapper, if a cycle has assigned the
     * target another type. See `keepTypeOfInstantiatedSymbol`.
     */
    public instantiatedSymbolTypes: ByKey<[Sym, MapperId], TypeId, typeof SymbolAndMapperKey, typeof AsType, Slot.InstantiatedSymbolTypes>,
    /** True if there have been any `instantiatedSymbolTypes`. */
    hasInstantiatedSymbolTypes: boolean,
    /** True if there have been any `accessesOfAnyInCycles`. */
    hasAccessesOfAnyInCycles: boolean,
    /** References whose control flow walk reached depth 2000 (2563). `getTypeAtFlowNode` */
    public flowsTooDeep: ByNode<ExprId, true, typeof AsMark, Slot.FlowsTooDeep>,
    /**
     * The same for references that aren't expressions: a binding pattern, a function, the name of
     * a parameter, a synthesized access. `FindAncestor(reference, IsFunctionOrModuleBlock)`.
     */
    public blocksTooLargeForFlowAnalysis: ByKey<[FileId, Node], true, typeof NodeKey, typeof AsMark, Slot.BlocksTooLargeForFlowAnalysis>,
    /** `getEffectsSignature`, by call. */
    public effectsSignatures: ByNode<ExprId, SigId | null, typeof AsMaybeSig, Slot.EffectsSignatures>,
    /**
     * `links.effectsSignature` of the calls that `getEffectsSignature` has to resolve because
     * they're generic or overloaded.
     */
    public resolvedEffectsSignatures: ByNode<ExprId, SigId | null, typeof AsMaybeSig, Slot.ResolvedEffectsSignatures>,
    /**
     * `links.contextFreeType` of an expression (`getContextFreeTypeOfExpression`).
     * `contextFreeTypes` is that of a function.
     */
    public contextFreeExprTypes: ByNode<ExprId, TypeId, typeof AsType, Slot.ContextFreeExprTypes>,
    /** `flowNodeReachable` */
    readonly flowNodeReachable: BooleansInFile,
    /** `sig.resolvedTypePredicate` for a function without a return type annotation. */
    public typePredicatesFromBody: ByNodeIndirect<FnId, Predicate | null, Slot.TypePredicatesFromBody>,
    /** `resolvedBaseConstructorType` of each class. */
    public baseConstructorTypes: BySymbol<TypeId, typeof AsType, Slot.BaseConstructorTypes>,
    /**
     * `symbolReferenceLinks`: the symbols `Resolve` found when called with `isUse`, where the
     * caller records that. `checkUnused` computes the rest.
     */
    public symbolReferenceLinks: BySymbol<true, typeof AsMark, Slot.SymbolReferenceLinks>,
    /**
     * `GetGlobalDiagnostics`: errors that don't belong to a file, like
     * `Cannot find global type 'Array'.` Each entry is the code and the message arguments.
     */
    readonly globalErrors: Inline<
      Pinned<GuardedBy<Pinned<BTreeSet<[u32, Pinned<Vec<Pinned<Buf>>>]>>, BTreeSet<[u32, Pinned<Vec<Pinned<Buf>>>]>>>
    >,
    readonly sink: Inline<Pinned<Sink>>,
    /** `MappedType.containsError` */
    public mappedTypesWithErrors: ById<TypeId, true, typeof AsMark, Slot.MappedTypesWithErrors>,
    /** `NodeCheckFlagsInitializerIsUndefinedComputed` and `NodeCheckFlagsInitializerIsUndefined` */
    public initializerIsUndefined: ByNode<ParamId, boolean, typeof AsBoolean, Slot.InitializerIsUndefined>,
    /**
     * `links.resolvedType != nil` for the symbol of a parameter that `isResolvedOnRequest`. The
     * type is in `patTypes` either way.
     */
    public resolvedParameterSymbols: ByNode<ParamId, true, typeof AsMark, Slot.ResolvedParameterSymbols>,
    /** See `isUntypedSignatureInJsFile`. */
    public untypedSignaturesInJs: ByNode<FnId, boolean, typeof AsBoolean, Slot.UntypedSignaturesInJs>,
    /**
     * For a type alias, the flag is true if `typeAliasLinks.typeParameters` is nil because no
     * evaluation has ended with a successful `popTypeResolution`.
     */
    public declaredTypes: BySymbol<[TypeId, boolean], typeof AsTypeAndBoolean, Slot.DeclaredTypes>,
    public shapes: ByIdIndirect<TypeId, Resolved, Slot.Shapes>,
    /** `intersectionTypes`, for sets that contain a union. */
    public distributedIntersections: ByKey<Intersection, TypeId, typeof IntersectionKey, typeof AsType, Slot.DistributedIntersections>,
    public sigParams: ByIdIndirect<SigId, Lasting<SigParam[]>, Slot.SigParams>,
    public sigTypeParams: ByIdIndirect<SigId, Lasting<TypeId[]>, Slot.SigTypeParams>,
    /** `Signature.resolvedReturnType` of a signature with a `target`. */
    public resolvedReturnTypes: ById<SigId, TypeId, typeof AsType, Slot.ResolvedReturnTypes>,
    public callSignatures: ByIdIndirect<TypeId, Lasting<SigId[]>, Slot.CallSignatures>,
    public constructSignatures: ByIdIndirect<TypeId, Lasting<SigId[]>, Slot.ConstructSignatures>,
    /**
     * Keyed by the first of several signatures. The value is the list they're in, followed by the
     * same list in the order that `candidatesInOrder` produces.
     */
    public candidateOrders: ByIdIndirect<SigId, Lasting<SigId[]>, Slot.CandidateOrders>,
    /** The result of `members` for a type, once it is final. */
    public members: ByIdIndirect<TypeId, CachedMembers, Slot.Members>,
    /** `TypeReference.resolvedTypeArguments` of a deferred type reference. */
    public resolvedTypeArguments: ByIdIndirect<TypeId, Lasting<TypeId[]>, Slot.ResolvedTypeArguments>,
    public instantiations: ByKey<[TypeId, MapperId], TypeId, typeof TypeAndMapperKey, typeof AsType, Slot.Instantiations>,
    /** `UnionType.keyPropertyName`, `constituentMap` */
    public keyProperties: ByIdIndirect<
      TypeId,
      [SemaAtom, Pinned<HashMap<TypeId, TypeId, typeof OfTypesTypeId>>] | null,
      Slot.KeyProperties
    >,
    /** `compose` */
    public composed: ByKey<[MapperId, MapperId], MapperId, typeof TwoMappersKey, typeof AsMapper, Slot.Composed>,
    public outerTypeParams: ByNodeIndirect<ScopeId, Lasting<TypeId[]>, Slot.OuterTypeParams>,
    /** `typeParam` */
    public declaredTypeParams: ByNode<TypeParamId, TypeId, typeof AsType, Slot.DeclaredTypeParams>,
    /** `identityMapper` */
    public identityMappers: ByNode<ScopeId, MapperId, typeof AsMapper, Slot.IdentityMappers>,
    public identityMappersWithAdopted: ByNode<ScopeId, MapperId, typeof AsMapper, Slot.IdentityMappersWithAdopted>,
    public baseTypes: BySymbolIndirect<Lasting<TypeId[]>, Slot.BaseTypes>,
    /**
     * `links.resolvedSignature`. `Checker.cachedResolvedSignature` reads it together with
     * `callReturnTypes`, and `cacheCall` writes both.
     */
    public calls: ByNode<ExprId, SigId | null, typeof AsMaybeSig, Slot.Calls>,
    /** `ResolvedCall.ret` of the entry in `calls`. It's a separate table because a cell has 32 bits. */
    public callReturnTypes: ByNode<ExprId, TypeId, typeof AsType, Slot.CallReturnTypes>,
    /**
     * `links.deferredNodes` for a file that the task wasn't checking at the time. See `checkNodeDeferred`. Also the
     * unresolved identifiers that it got to in the body of that file's `with` statements.
     */
    public deferredNodes: ByNode<ExprId, true, typeof AsMark, Slot.DeferredNodes>,
    /** `links.jsxFragmentType` of a source file. */
    public jsxFragmentTypes: ByKey<FileId, TypeId, typeof FileKey, typeof AsType, Slot.JsxFragmentTypes>,
    /**
     * `getEffectiveFirstArgumentForJsxSignature` of the signature a JSX element is resolved to,
     * keyed by the element.
     */
    readonly jsxAttributesTypes: TypesInFile,
    /**
     * The diagnostics `resolveCall` reported for a call at its final resolution, with their
     * related information.
     */
    public callDiagnostics: ByNodeIndirect<ExprId, Pinned<Records<Reported>>, Slot.CallDiagnostics>,
    /** What `checkDecorator` reported for the decorators that were resolved in a cycle. */
    public decoratorDiagnostics: ByNodeIndirect<ExprId, Pinned<Records<Reported>>, Slot.DecoratorDiagnostics>,
    /**
     * `NodeCheckFlagsContextChecked`, with the signature passed to
     * `assignContextualParameterTypes`. `null` means it wasn't called.
     */
    public contextChecked: ByNode<FnId, [SigId | null, boolean], typeof AsMaybeSigAndBoolean, Slot.ContextChecked>,
    /** `contextFreeTypes` for a function. */
    public contextFreeTypes: ByNode<FnId, TypeId, typeof AsType, Slot.ContextFreeTypes>,
    /**
     * The diagnostics `resolveCall` reported for a call each time it was resolved again while its
     * resolution was in progress, with their related information.
     */
    public diagnosticsOfReResolvedCalls: ByNodeIndirect<ExprId, Pinned<Records<Reported>>, Slot.DiagnosticsOfReResolvedCalls>,
    public relations: ByKey<Key, u8, typeof OfRelateKey, typeof AsByte, Slot.Relations>,
    public variances: BySymbolIndirect<Bytes, Slot.Variances>,
    /** `CachedTypeKindAwaitedType`. `null` means `awaitedNoAlias` with an empty `awaitedTypeStack` has no result. */
    public awaitedTypes: ById<TypeId, TypeId | null, typeof AsMaybeType, Slot.AwaitedTypes>,
    /**
     * `getTypeOfMappedSymbol`: `resolvedType` of a property of a mapped type, keyed by the mapped
     * type and the property name.
     */
    public mappedPropTypes: ByKey<[TypeId, SemaAtom], TypeId, typeof TypeAndAtomKey, typeof AsType, Slot.MappedPropTypes>,
    /** `reverseMappedCache` */
    public reverseMappedCache: ByKey<
      [TypeId, TypeId, TypeId],
      TypeId | null,
      typeof ThreeTypesKey,
      typeof AsMaybeType,
      Slot.ReverseMappedCache
    >,
    /** See `cachedOptionalProperty`. */
    public optionalProperties: ById<TypeId, TypeId, typeof AsType, Slot.OptionalProperties>,
    public intersectedProps: ByKey<[TypeId, SemaAtom], TypeId, typeof TypeAndAtomKey, typeof AsType, Slot.IntersectedProps>,
    /** `UnionOrIntersectionType.propertyCache`. The property is wrapped in a synthetic type. */
    public unionProperties: ByKey<[TypeId, SemaAtom], TypeId | null, typeof TypeAndAtomKey, typeof AsMaybeType, Slot.UnionProperties>,
    /** `UnionOrIntersectionType.resolvedProperties` of a union: `unionAsObject`. */
    public unionObjects: ById<TypeId, TypeId, typeof AsType, Slot.UnionObjects>,
    /**
     * An object type with the signatures and the index signatures of an intersection:
     * `structuredMembers`.
     */
    public intersectionObjects: ById<TypeId, TypeId, typeof AsType, Slot.IntersectionObjects>,
    /**
     * `getLiteralTypeFromProperties` without index flags. Instantiations under several
     * mappers arrive at one object type.
     */
    public keysOfProperties: ById<TypeId, TypeId, typeof AsType, Slot.KeysOfProperties>,
    public neverIntersections: ById<TypeId, boolean, typeof AsBoolean, Slot.NeverIntersections>,
    /** `getMappedTargetWithSymbol` of a mapped type. */
    public mappedTargets: ById<TypeId, TypeId, typeof AsType, Slot.MappedTargets>,
    public inferredConstraints: ById<TypeId, TypeId | null, typeof AsMaybeType, Slot.InferredConstraints>,
    /**
     * `ConstrainedType.resolvedBaseConstraint`. `null` is `noConstraintType`, and the flag means
     * `circularConstraintType`.
     */
    public constraints: ById<TypeId, [TypeId | null, boolean], typeof AsMaybeTypeAndBoolean, Slot.Constraints>,
    /** `globalRef` of a name, without type arguments. */
    public plainGlobalRefs: ById<SemaAtom, TypeId, typeof AsType, Slot.PlainGlobalRefs>,
    /** `CachedTypeKindEquivalentBaseType` */
    public equivalentBaseTypes: ById<TypeId, TypeId | null, typeof AsMaybeType, Slot.EquivalentBaseTypes>,
    /** `constraintOfTypeParam` of a type parameter, once it is final. */
    public typeParamConstraints: ById<TypeId, TypeId | null, typeof AsMaybeType, Slot.TypeParamConstraints>,
    public enumValues: ByNodeIndirect<EnumMemberId, Evaluated, Slot.EnumValues>,
    /** `defaultOfTypeParam` of a type parameter, once it is final. */
    public typeParamDefaults: ById<TypeId, TypeId | null, typeof AsMaybeType, Slot.TypeParamDefaults>,
    /** The type parameters whose `resolvedDefaultType` is `circularConstraintType`. */
    public circularTypeParamDefaults: ById<TypeId, true, typeof AsMark, Slot.CircularTypeParamDefaults>,
    /**
     * `ConditionalRoot.instantiations`, for the keys without an alias. The flag is true if `nonCacheableMark`
     * didn't change while the type was computed, so `getConditionalType` would return the same type again.
     */
    public conditionals: ByKey<
      [FileId, TypeNodeId, MapperId],
      [TypeId, boolean],
      typeof TypeNodeAndMapperKey,
      typeof AsTypeAndBoolean,
      Slot.Conditionals
    >,
    /** Each mapped type's parameter constraint, if any. See `constraintOfMappedParam`. */
    public mappedParamConstraints: ByNode<TypeNodeId, TypeId | null, typeof AsMaybeType, Slot.MappedParamConstraints>,
  ) {
    this.packageNamesOfLinkedFilesAt = [packageNamesOfLinkedFiles];
    this.exportingModulesAt = [exportingModules];
    this.exportingModulesStoppedAtAt = [exportingModulesStoppedAt];
    this.aotStoreIndexesAt = [aotStoreIndexes];
    this.aotWrittenStoresAt = [aotWrittenStores];
    this.aotPrototypeLinksAt = [aotPrototypeLinks];
    this.hasInstantiatedSymbolTypesAt = [hasInstantiatedSymbolTypes];
    this.hasAccessesOfAnyInCyclesAt = [hasAccessesOfAnyInCycles];
  }

  become(other: Program): void {
    this.tablesAt[0] = null;
    this.session = other.session;
    this.serialVariances.become(other.serialVariances);
    this.variancesOfCycles.become(other.variancesOfCycles);
    this.variancesOfDiscardedVisits.become(other.variancesOfDiscardedVisits);
    this.commits.become(other.commits);
    this.propertiesReferencedBefore.become(other.propertiesReferencedBefore);
    this.errorsMetByEarlierFiles.become(other.errorsMetByEarlierFiles);
    this.declarationsLeft.become(other.declarationsLeft);
    this.unionsAwaited.become(other.unionsAwaited);
    this.nodesDeferredByLaterFiles.become(other.nodesDeferredByLaterFiles);
    this.importsReferencedBefore.become(other.importsReferencedBefore);
    this.autoArrayType = other.autoArrayType;
    this.packageNamesOfLinkedFiles = other.packageNamesOfLinkedFiles;
    this.exportingModules = other.exportingModules;
    this.noExportingModules.become(other.noExportingModules);
    this.exportingModulesStoppedAt = other.exportingModulesStoppedAt;
    this.aotSymbols.become(other.aotSymbols);
    this.aotStoreIndexes = other.aotStoreIndexes;
    this.aotWrittenStores = other.aotWrittenStores;
    this.aotPrototypeLinks = other.aotPrototypeLinks;
    this.files = other.files;
    this.types.become(other.types);
    this.exprTypes = other.exprTypes;
    this.typeNodeTypes = other.typeNodeTypes;
    this.fnReturnTypes = other.fnReturnTypes;
    this.patTypes = other.patTypes;
    this.literalPropTypes = other.literalPropTypes;
    this.symbolTypes = other.symbolTypes;
    this.circularInitializers = other.circularInitializers;
    this.circularBaseTypes = other.circularBaseTypes;
    this.circularAliasTargets = other.circularAliasTargets;
    this.circularMappedConstraints = other.circularMappedConstraints;
    this.circularWriteTypes = other.circularWriteTypes;
    this.membersBoundInSeveralCalls = other.membersBoundInSeveralCalls;
    this.lateBoundTables.become(other.lateBoundTables);
    this.circularReturns = other.circularReturns;
    this.callsBeforeSignatures = other.callsBeforeSignatures;
    this.accessesOfAnyInCycles = other.accessesOfAnyInCycles;
    this.instantiatedSymbolTypes = other.instantiatedSymbolTypes;
    this.hasInstantiatedSymbolTypes = other.hasInstantiatedSymbolTypes;
    this.hasAccessesOfAnyInCycles = other.hasAccessesOfAnyInCycles;
    this.flowsTooDeep = other.flowsTooDeep;
    this.blocksTooLargeForFlowAnalysis = other.blocksTooLargeForFlowAnalysis;
    this.effectsSignatures = other.effectsSignatures;
    this.resolvedEffectsSignatures = other.resolvedEffectsSignatures;
    this.contextFreeExprTypes = other.contextFreeExprTypes;
    this.typePredicatesFromBody = other.typePredicatesFromBody;
    this.baseConstructorTypes = other.baseConstructorTypes;
    this.symbolReferenceLinks = other.symbolReferenceLinks;
    this.globalErrors.become(other.globalErrors);
    this.sink.become(other.sink);
    this.mappedTypesWithErrors = other.mappedTypesWithErrors;
    this.initializerIsUndefined = other.initializerIsUndefined;
    this.resolvedParameterSymbols = other.resolvedParameterSymbols;
    this.untypedSignaturesInJs = other.untypedSignaturesInJs;
    this.declaredTypes = other.declaredTypes;
    this.shapes = other.shapes;
    this.distributedIntersections = other.distributedIntersections;
    this.sigParams = other.sigParams;
    this.sigTypeParams = other.sigTypeParams;
    this.resolvedReturnTypes = other.resolvedReturnTypes;
    this.callSignatures = other.callSignatures;
    this.constructSignatures = other.constructSignatures;
    this.candidateOrders = other.candidateOrders;
    this.members = other.members;
    this.resolvedTypeArguments = other.resolvedTypeArguments;
    this.instantiations = other.instantiations;
    this.keyProperties = other.keyProperties;
    this.composed = other.composed;
    this.outerTypeParams = other.outerTypeParams;
    this.declaredTypeParams = other.declaredTypeParams;
    this.identityMappers = other.identityMappers;
    this.identityMappersWithAdopted = other.identityMappersWithAdopted;
    this.baseTypes = other.baseTypes;
    this.calls = other.calls;
    this.callReturnTypes = other.callReturnTypes;
    this.deferredNodes = other.deferredNodes;
    this.jsxFragmentTypes = other.jsxFragmentTypes;
    this.callDiagnostics = other.callDiagnostics;
    this.decoratorDiagnostics = other.decoratorDiagnostics;
    this.contextChecked = other.contextChecked;
    this.contextFreeTypes = other.contextFreeTypes;
    this.diagnosticsOfReResolvedCalls = other.diagnosticsOfReResolvedCalls;
    this.relations = other.relations;
    this.variances = other.variances;
    this.awaitedTypes = other.awaitedTypes;
    this.mappedPropTypes = other.mappedPropTypes;
    this.reverseMappedCache = other.reverseMappedCache;
    this.optionalProperties = other.optionalProperties;
    this.intersectedProps = other.intersectedProps;
    this.unionProperties = other.unionProperties;
    this.unionObjects = other.unionObjects;
    this.intersectionObjects = other.intersectionObjects;
    this.keysOfProperties = other.keysOfProperties;
    this.neverIntersections = other.neverIntersections;
    this.mappedTargets = other.mappedTargets;
    this.inferredConstraints = other.inferredConstraints;
    this.constraints = other.constraints;
    this.plainGlobalRefs = other.plainGlobalRefs;
    this.equivalentBaseTypes = other.equivalentBaseTypes;
    this.typeParamConstraints = other.typeParamConstraints;
    this.enumValues = other.enumValues;
    this.typeParamDefaults = other.typeParamDefaults;
    this.circularTypeParamDefaults = other.circularTypeParamDefaults;
    this.conditionals = other.conditionals;
    this.mappedParamConstraints = other.mappedParamConstraints;
  }

  isInCompileBuild(file: FileId): boolean {
    return isInCompileBuild(this.files, file);
  }

  /** The files that `Requested.All` left without `GetDeclarationDiagnostics`, in program order. */
  takeDeclarationsLeft(): Vec<FileId> {
    const made = this.declarationsLeft.lock();
    let left: Pinned<Vec<FileId>>;
    try {
      left = pinned(made.unsynchronizedValue.taken());
    } finally {
      made.drop();
    }
    sharedSortUnstableByKey<FileId, u32>(left.all(), (given: FileId): u32 => this.files.rankOfFile(given), u32Cmp);
    return left.moved();
  }

  /** Call when a task commits. The first file in program order that got to a name decides. */
  noteErrorsMetInLaterFiles(names: Pinned<HashMap<[FileId, u32], [u32, boolean], typeof OfFileIdAndU32>>): void {
    using met = this.errorsMetByEarlierFiles.lock();
    const iterator: Pinned<Drain<[FileId, u32], [u32, boolean]>> = names.drain();
    for (let next: [[FileId, u32], [u32, boolean]] | null = iterator.inner.next(); next !== null; next = iterator.inner.next()) {
      const name: [FileId, u32] = next[0];
      const by: [u32, boolean] = next[1];
      const one = met.unsynchronizedValue.findOrInsert(name, by);
      if (by[0] < met.unsynchronizedValue.rows.values.room[one][0]) met.unsynchronizedValue.rows.values.room[one] = by;
    }
  }

  /** Adds the unions with a member that can't be awaited that a task has awaited, when it commits. */
  noteUnionsAwaited(unions: Pinned<HashMap<TypeId, u32, typeof OfTypesTypeId>>): void {
    "use cold";
    using awaited = this.unionsAwaited.lock();
    const iterator: Pinned<Drain<TypeId, u32>> = unions.drain();
    for (let next: [TypeId, u32] | null = iterator.inner.next(); next !== null; next = iterator.inner.next()) {
      const union = next[0];
      const rank = next[1];
      const x = awaited.unsynchronizedValue.findOrInsert(union, rank);
      awaited.unsynchronizedValue.rows.values.room[x] = Math.min(rank, awaited.unsynchronizedValue.rows.values.room[x]);
    }
  }

  /**
   * Retracts what the check of a file reported for imports that the check of an earlier file has marked as referenced, and
   * leaves one error per declaration of which every import is unused.
   */
  retractUnusedImports(unused: Pinned<Vec<UnusedImport>>, out: Pinned<Records<Reported>>): void {
    const referenced = this.importsReferencedBefore.lock();
    let referencedLives = true;
    try {
      const all: Lasting<UnusedImport[]> = unused.all();
      const used = pinned(new Vec<u32>());
      for (const item of all) {
        if (!referenced.unsynchronizedValue.has(item.symbol)) continue;
        const declaration: u32 | null = item.declaration;
        if (declaration === null) continue;
        used.push(declaration);
      }
      sharedSortUnstable6<u32>(used.all());
      sharedSortUnstableByKey(unused.all(), (it: UnusedImport) => it.start, u32Cmp);
      out.retain((d): boolean => {
        if ((d.code as u32) === 6192) return searchBy(used.all(), x => orderOf(x, d.start)) instanceof ThrownUsize;
        if ((d.code as u32) === 6133 || (d.code as u32) === 6196) {
          const at = searchBy(unused.all(), x => orderOf(x.start, d.start));
          if (!(at instanceof ThrownUsize)) {
            const it = unused.room[at];
            if (referenced.unsynchronizedValue.has(it.symbol)) return false;
            const declaration: u32 | null = it.declaration;
            return declaration === null || !(searchBy(used.all(), x => orderOf(x, declaration)) instanceof ThrownUsize);
          }
          return true;
        }
        return true;
      });
      return;
    } finally {
      if (referencedLives) referenced.drop();
    }
  }

  /** Returns the errors of `file`. Call it after the last task has ended. It doesn't run queries or read the HIR. */
  finishFile(file: FileId, checked: Pinned<Checked>): Records<Explained> {
    let out: Pinned<Records<Reported>> = new Records<Reported>();
    const semantic = checked.semantic;
    if (semantic !== null) {
      out = semantic;
      const x = out;
      for (const item of this.takeBuffer(file).all()) {
        // Diagnostics for nodes `checkSourceFile` never reaches aren't reported, whichever task evaluated them.
        const all = checked.neverChecked.all();
        if (!(item.byEmit || item.byAnotherNode || !all.some(x => item.start >= x[0] && item.start < x[1]))) continue;
        x.push(item);
      }
      // The check of a file in between may have reported it before the first one committed.
      const met = this.errorsMetByEarlierFiles.lock();
      let metLives = true;
      try {
        if (met.unsynchronizedValue.rows.keys.length !== 0) {
          out.retain((d): boolean => {
            if (!d.isDroppedByFirst) return true;
            const k = d.start;
            const x = met.unsynchronizedValue.find([file, k]);
            return !(x !== null && met.unsynchronizedValue.rows.values.room[x][1]);
          });
        }
        metLives = false;
        met.drop();
        if (checked.unusedPrivateMembers.length !== 0) {
          const referenced = this.propertiesReferencedBefore.lock();
          let referencedLives = true;
          try {
            const unused = pinned(checked.unusedPrivateMembers.moved());
            unused.retain(it => {
              return referenced.unsynchronizedValue.has(it[0]);
            });
            out.retain(d => {
              return !((d.code === 6133 || d.code === 6138) && unused.all().some(x => x[1] === d.start));
            });
          } finally {
            if (referencedLives) referenced.drop();
          }
        }
        if (checked.unusedImports.length !== 0) this.retractUnusedImports(checked.unusedImports.moved(), out);
        // `getDiagnosticsWithPrecedingDirectives`
        const reporteds = out.all();
        const used = pinned(new Vec<u32>());
        for (const reported of reporteds) {
          if (reported.directive === NO_DIRECTIVE) continue;
          used.push(reported.directive);
        }
        sharedSortUnstable6<u32>(used.all());
        // `FilterNoEmitSemanticDiagnostics` comes after the directives.
        const noEmit = this.files.options.noEmit;
        const keepsEarlyErrors = this.isInCompileBuild(file);
        out.retain(
          d =>
            (d.directive === NO_DIRECTIVE || (keepsEarlyErrors && d.class_ === DiagnosticClass.EarlyError)) &&
            !(noEmit && d.skippedOnNoEmit),
        );
        for (const expectedError of checked.expectedErrors.all()) {
          if (!(searchBy(used.all(), x => orderOf(x, expectedError.start)) instanceof ThrownUsize)) continue;
          out.push(expectedError);
        }
        out.add(checked.include.all());
      } finally {
        if (metLives) met.drop();
      }
    }
    // No comment directive suppresses `GetSyntacticDiagnostics` or `GetDeclarationDiagnostics`.
    out.add(checked.declaration.all());
    out.add(checked.syntactic.all());
    // A diagnostic without an end and arguments duplicates a complete one with the same start and code. It's
    // dropped unless it has related info, which `compactAndMergeRelatedInfos` merges into the complete one.
    const all = out.all();
    const complete = pinned(new Vec<[u32, u32]>());
    for (const item of all) {
      if (item.wasBare) continue;
      complete.push([item.start, item.code]);
    }
    out.retain(d => {
      let holds: boolean = d.wasBare && d.relatedInformation.length === 0;
      if (holds) {
        const { start: x, code: x2 } = d;
        holds = complete.all().some(other => other[0] === x && other[1] === x2);
      }
      return !holds;
    });
    this.sortAndDeduplicateDiagnostics(out);
    const reporteds = out.all();
    const records = pinned(new Records<Explained>());
    records.reserve(reporteds.length);
    for (const reported of reporteds) records.push(Explained.new(reported));
    return records.moved();
  }

  aotLinksOf(file: FileId): Pinned<LinksOfFile> {
    if (this.aotPrototypeLinksAt[0] === null) {
      const turn = beginOnce(addressOfElement(this.aotPrototypeLinksAt, 0));
      try {
        if (this.aotPrototypeLinksAt[0] === null) {
          this.aotPrototypeLinksAt[0] = null;
          this.aotPrototypeLinksAt[0] = allocSliceFillDefault_LinksOfFile(this.files.modules.length);
        }
      } finally {
        endOnce(turn);
      }
    }
    catchUp();
    const ofFiles = this.aotPrototypeLinksAt[0]!;
    return ofFiles[file];
  }

  /**
   * Frees the tables of links followed. They're on the regular heap, and what lies in an arena
   * is never dropped.
   */
  releasePrototypeLinks(): void {
    const isSet = this.aotPrototypeLinksAt[0] !== null;
    catchUp();
    if (!isSet) return;
    const ofFiles = this.aotPrototypeLinksAt[0]!;
    for (const ofFile of ofFiles) {
      const links = ofFile.linksAt[0];
      if (links === null) continue;
      const next = pinned(HashMap.default2<FnId, Lasting<PrototypeLink[]>, typeof OfFnId>(OfFnId));
      using made = links.linksOfParametersFollowed.lock();
      made.unsynchronizedValue.become(next);
    }
  }

  /** Moves a task's diagnostics to their files' buffers. Called in a commit. `task` is `Task.number`. */
  publishReported(task: u64, reported: Pinned<Vec<[Query | null, Pinned<Reported>]>>): void {
    const owners = this.sink.owners.lock();
    let ownersLives = true;
    try {
      const all = reported.all();
      for (const [owner, diagnostic] of all) {
        const part = owner !== null ? ownedPart(owner, diagnostic.file) : null;
        if (part !== null) {
          if (owners.unsynchronizedValue.getOrInsert(part, task) !== task) continue;
        }
        this.pushDiagnostic(diagnostic);
      }
      return;
    } finally {
      if (ownersLives) owners.drop();
    }
  }

  /**
   * The number of the commit that stored `q`'s entry. `null` if there's no such entry, `q` isn't about syntax, or
   * `q` doesn't store one.
   */
  commitOfEntry(q: Query): u32 | null {
    let file: FileId;
    let func: FnId;
    let file2: FileId;
    let pat: PatId;
    arm2: {
      switch (q.kind) {
        case QueryKind.Expr: {
          const { first: file, second: e } = q;
          return this.exprTypes.commitOf([file, e]);
        }
        case QueryKind.Call: {
          const { first: file, second: e } = q;
          return this.calls.commitOf([file, e]);
        }
        case QueryKind.Symbol: {
          const symbol = q.value;
          return this.symbolTypes.commitOf(symbol);
        }
        case QueryKind.Declared: {
          const symbol = q.value;
          return this.declaredTypes.commitOf(symbol);
        }
        case QueryKind.Bases: {
          const symbol = q.value;
          return this.baseTypes.commitOf(symbol);
        }
        case QueryKind.BaseConstructor: {
          const symbol = q.value;
          return this.baseConstructorTypes.commitOf(symbol);
        }
        case QueryKind.Return: {
          const { first: file2, second: func2 } = q;
          file = file2;
          func = func2;
          break;
        }
        case QueryKind.ReturnAtFirstLook: {
          const { first: file2, second: func2 } = q;
          file = file2;
          func = func2;
          break;
        }
        case QueryKind.Pat: {
          const { first: file, second: pat2 } = q;
          file2 = file;
          pat = pat2;
          break arm2;
        }
        case QueryKind.ParameterSymbol: {
          const { first: file, second: pat2 } = q;
          file2 = file;
          pat = pat2;
          break arm2;
        }
        case QueryKind.LiteralProp: {
          const { first: file, second: prop } = q;
          return this.literalPropTypes.commitOf([file, prop]);
        }
        case QueryKind.TypeNode: {
          const { first: file, second: node } = q;
          return this.typeNodeTypes.commitOf([file, node]);
        }
        default:
          return null;
      }
      return this.fnReturnTypes.commitOf([file, func]);
    }
    return this.patTypes.commitOf([file2, pat]);
  }

  /**
   * Called at a commit, under its mutex, before it stores anything. Diagnostics reported while a query was evaluated
   * belong to the entry the query stores. If another task already stored that entry, this task's entry loses the
   * race. Every reader uses the winner's entry, so the diagnostics that count are the ones the winner's task
   * reported. `isOwn` returns true for a commit of this task.
   *
   * Applies only to a diagnostic in the file the query is about. A task for that file or an earlier one logs such a
   * diagnostic, so a winner like that has logged it if there was anything to log. A task for a later file doesn't.
   */
  dropDiagnosticsOfLosers(reported: Pinned<Vec<[Query | null, Pinned<Reported>]>>, isOwn: (a: u32) => boolean): void {
    reported.retain(([owner, diagnostic]) => {
      let holds: boolean;
      if (owner !== null) {
        const winner = this.commitOfEntry(owner);
        holds = querySyntax(owner) === diagnostic.file;
        if (holds) {
          if (winner !== null) {
            holds = !isOwn(winner);
            if (holds) {
              // A task for a later file hasn't logged it.
              const rank = this.commits.rankOf(winner);
              holds = orderOfOptions(rank, this.files.rankOfFile(diagnostic.file), (x, y) => orderOf(x, y)) <= 0;
            }
          } else {
            holds = false;
          }
        }
      } else {
        holds = false;
      }
      return !holds;
    });
  }

  /** Pushes to the file's buffer, or to `globalErrors` if the diagnostic has no file (`c.error(nil, ..)`). */
  pushDiagnostic(diagnostic: Pinned<Reported>): void {
    if (diagnostic.file !== NOWHERE[0]) {
      using made = this.sink.byFile.room[diagnostic.file].lock();
      made.unsynchronizedValue.push(diagnostic);
      return;
    }
    const all = diagnostic.args;
    using made = this.globalErrors.lock();
    const code = diagnostic.code;
    const list = mappedList<Bytes, Pinned<Buf>>(all, item => Buf.of(item));
    made.unsynchronizedValue.insert([code, list], u32AndVecVecU8CmpOrd2);
  }

  /** Takes the diagnostics the tasks have reported in `file`. */
  takeBuffer(file: FileId): Records<Reported> {
    using made = this.sink.byFile.room[file].lock();
    return made.unsynchronizedValue.taken().moved();
  }

  /** `CompareDiagnostics` */
  compareDiagnostics(a: Pinned<Reported>, b: Pinned<Reported>): int {
    // `getDiagnosticPath`
    // The two are nearly always in the same file.
    const x = a.file === b.file;
    let byPath: int;
    if (x) {
      byPath = 0;
    } else {
      const file = a.file;
      const path =
        file === IN_CONFIGURATION
          ? this.files.options.configPath.bytes()
          : file < this.files.modules.length
            ? this.files.modules.room[file].module.module.path.pretty
            : null;
      const bytes = path !== null ? typescriptPath(path) : null;
      const file2 = b.file;
      const bytes2 =
        file2 === IN_CONFIGURATION
          ? this.files.options.configPath.bytes()
          : file2 < this.files.modules.length
            ? this.files.modules.room[file2].module.module.path.pretty
            : null;
      byPath = orderOfOptions(bytes, bytes2 !== null ? typescriptPath(bytes2) : null, (x, y) => orderOfBytes(x, y));
    }
    const order =
      byPath !== 0
        ? byPath
        : orderOf(a.start, b.start) ||
          orderOf(a.end, b.end) ||
          orderOf(a.code, b.code) ||
          orderOfAll(a.args, b.args, (x, y) => orderOfBytes(x, y));
    const order2 = order !== 0 ? order : compareMessageChainSize(a.messageChain.all(), b.messageChain.all());
    const order3 = order2 !== 0 ? order2 : compareMessageChainContent(a.messageChain.all(), b.messageChain.all());
    if (order3 !== 0) return order3;
    // `compareRelatedInfo`
    const a2 = a.relatedInformation;
    const b2 = b.relatedInformation;
    const byLength = orderOf(b2.length, a2.length);
    const all = a2.all();
    const reporteds = b2.all();
    const count = Math.min(all.length, reporteds.length);
    let sum = byLength;
    for (let i = 0; i < count; i++) {
      const a = all[i];
      const b = reporteds[i];
      sum = sum !== 0 ? sum : this.compareDiagnostics(a, b);
    }
    return sum;
  }

  /** `SortAndDeduplicateDiagnostics` */
  sortAndDeduplicateDiagnostics(reported: Pinned<Records<Reported>>): void {
    sharedSortBy2(reported.all(), (a: Pinned<Reported>, b: Pinned<Reported>): int => this.compareDiagnostics(a, b));
    // `compactAndMergeRelatedInfos`: diagnostics that differ only in their related information
    // are merged into one that has all of it, sorted.
    reported.dedupAt((i, k) => {
      const next = reported.room[i];
      const first = reported.room[k];
      const isSame = equalDiagnosticsNoRelatedInfo(next, first);
      if (isSame) {
        first.class_ = diagnosticClassStricter(first.class_, next.class_);
        first.subject = diagnosticSubjectOr(first.subject, next.subject);
        const related = first.relatedInformation;
        related.add(next.relatedInformation.all());
        next.relatedInformation.length = 0;
        sharedSortBy2(related.all(), (a: Pinned<Reported>, b: Pinned<Reported>): int => this.compareDiagnostics(a, b));
        related.dedupAt((i2, k) => equalDiagnostics(related.room[i2], related.room[k]));
      }
      return isSame;
    });
  }

  static new(session: Pinned<Session>, files: Files): Program {
    return Program.withInputs(session, files, ProgramInputs.read(files));
  }

  static withInputs(session: Pinned<Session>, files: Files, inputs: Pinned<ProgramInputs>): Program {
    const counts = inputs.nodeCounts;
    const all = pinned(new Vec<Bases>());
    all.reserve(10);
    for (let i = 0; i < 10; i++) {
      // Nothing that mentions a leaf file's node is published, so the shared part has no capacity
      // for those nodes, and `Bases.at` returns `null` for them.
      const countsAll = counts.all();
      let total: usize = 0;
      const bases = pinned(vecOf<u32>([0]));
      for (const item of countsAll) {
        const len = item[0] ? 0 : item[1][i];
        total += len;
        bases.push(total);
      }
      const bases2 = new Bases(exactCopy(bases.all()), []);
      const all2 = counts.all();
      const counts2 = pinned(new Vec<u32>());
      counts2.reserve(all2.length);
      for (const item of all2) counts2.push(item[1][i] >>> 0);
      all.push(new Bases(bases2.first, exactCopy(counts2.all())));
    }
    const basess = all.all();
    const exprs = basess[0];
    const typeNodes = basess[1];
    const fns = basess[2];
    const pats = basess[3];
    const props = basess[4];
    const params = basess[5];
    const enumMembers = basess[6];
    const scopes = basess[7];
    const typeParams = basess[8];
    const symbols = basess[9];
    const types = pinned(TypeStore.newIn(session, files.atoms));
    const target = files.globalTypeOfArity(KNOWN_Array, 1);
    let held: Pinned<Held>;
    if (target !== null) {
      held = new Held({ kind: TypeDataKind.Ref, target, args: typeArgumentsGivenIn([TYPE_ID_AUTO]) });
    } else {
      // It's only a marker, so without a global `Array` it still has to be a distinct type.
      const base = pinned(Shape.newIn());
      held = new Held({
        kind: TypeDataKind.Synth,
        value: arenaBoxNewIn<Pinned<Shape>>(
          new Shape(
            base.symbolDeclaredAt,
            base.symbol,
            base.props.moved(),
            base.call.moved(),
            base.construct.moved(),
            base.index.moved(),
            Literalness.AutoArray,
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
        ),
      });
    }
    const autoArrayType = types.publishConstant(held);
    types.shareRecords();
    const x = GuardedBy.default<Pinned<HashMap<Sym, Bytes, typeof OfSym>>, HashMap<Sym, Bytes, typeof OfSym>>(
      hashMapHashMapSymU8sFxBuildHasherDefault_Default,
    );
    const x2 = GuardedBy.default<Pinned<HashSet<Sym, typeof OfSym>>, HashSet<Sym, typeof OfSym>>(() =>
      HashSet.default<Sym, typeof OfSym>(OfSym),
    );
    const x3 = GuardedBy.default<Pinned<HashMap<Sym, FileId, typeof OfSym>>, HashMap<Sym, FileId, typeof OfSym>>(
      hashMapHashMapSymFileIdFxBuildHasherDefault_Default,
    );
    const in2 = pinned(Commits.newIn());
    const forFiles = pinned(in2.forFiles(files.ranks));
    const x4 = GuardedBy.default<Pinned<HashSet<Sym, typeof OfSym>>, HashSet<Sym, typeof OfSym>>(() =>
      HashSet.default<Sym, typeof OfSym>(OfSym),
    );
    const x5 = GuardedBy.default<Pinned<HashSet<Sym, typeof OfSym>>, HashSet<Sym, typeof OfSym>>(() =>
      HashSet.default<Sym, typeof OfSym>(OfSym),
    );
    const x6 = GuardedBy.default<
      Pinned<HashMap<FileId, Pinned<HashMap<ExprId, u32, typeof OfExprId>>, typeof OfFileId>>,
      HashMap<FileId, Pinned<HashMap<ExprId, u32, typeof OfExprId>>, typeof OfFileId>
    >(() => HashMap.default2(OfFileId));
    const x7 = GuardedBy.default<
      Pinned<HashMap<[FileId, u32], [u32, boolean], typeof OfFileIdAndU32>>,
      HashMap<[FileId, u32], [u32, boolean], typeof OfFileIdAndU32>
    >(() => HashMap.default2(OfFileIdAndU32));
    const x8 = GuardedBy.default_2<Pinned<Vec<FileId>>, Vec<FileId>>(vecAtomAtomDefault);
    const x9 = GuardedBy.default<Pinned<HashMap<TypeId, u32, typeof OfTypesTypeId>>, HashMap<TypeId, u32, typeof OfTypesTypeId>>(() =>
      HashMap.default2(OfTypesTypeId),
    );
    const inputsX = pinned(inputs.aotSymbols.copy());
    const filesX = files.modules.length;
    const sink = pinned(Sink.newIn(filesX));
    const globalErrors = GuardedBy.default<Pinned<BTreeSet<[u32, Pinned<Vec<Pinned<Buf>>>]>>, BTreeSet<[u32, Pinned<Vec<Pinned<Buf>>>]>>(
      BTreeSet.default,
    );
    return new Program(
      session,
      /* serialVariances */ x.moved(),
      /* variancesOfCycles */ x2.moved(),
      /* variancesOfDiscardedVisits */ x3.moved(),
      /* commits */ forFiles.moved(),
      /* propertiesReferencedBefore */ x4.moved(),
      /* errorsMetByEarlierFiles */ x7.moved(),
      /* declarationsLeft */ x8.moved(),
      /* unionsAwaited */ x9.moved(),
      /* nodesDeferredByLaterFiles */ x6.moved(),
      /* importsReferencedBefore */ x5.moved(),
      autoArrayType,
      /* packageNamesOfLinkedFiles */ null,
      /* exportingModules */ null,
      ExportingModules.default(),
      /* exportingModulesStoppedAt */ 0xffffffff,
      /* aotSymbols */ inputsX.moved(),
      /* aotStoreIndexes */ null,
      /* aotWrittenStores */ null,
      /* aotPrototypeLinks */ null,
      files,
      types.moved(),
      /* exprTypes */ ByNode.ofExpressions(Slot.ExprTypes, exprs, AsType),
      /* typeNodeTypes */ ByNode.new(Slot.TypeNodeTypes, typeNodes, AsType),
      /* fnReturnTypes */ ByNode.new(Slot.FnReturnTypes, fns, AsTypeAndBoolean),
      /* patTypes */ ByNode.new(Slot.PatTypes, pats, AsTypeAndBoolean),
      /* literalPropTypes */ ByNode.new(Slot.LiteralPropTypes, props, AsType),
      /* symbolTypes */ BySymbol.new(Slot.SymbolTypes, symbols, AsType),
      /* circularInitializers */ ByNode.new(Slot.CircularInitializers, pats, AsMark),
      /* circularBaseTypes */ BySymbol.new(Slot.CircularBaseTypes, symbols, AsMark),
      /* circularAliasTargets */ BySymbol.new(Slot.CircularAliasTargets, symbols, AsMark),
      /* circularMappedConstraints */ ByKey.new(Slot.CircularMappedConstraints, TypeNodeAndMapperKey, AsMark),
      /* circularWriteTypes */ ByKey.new(Slot.CircularWriteTypes, TypeNodeKey, AsMark),
      /* membersBoundInSeveralCalls */ ByKey.new(Slot.MembersBoundInSeveralCalls, SymbolKey, AsIndex),
      /* lateBoundTables */ GuardedBy.new<Pinned<Vec<LateBoundSymbols>>, Vec<LateBoundSymbols>>(new Vec<LateBoundSymbols>()).moved(),
      /* circularReturns */ ByNode.new(Slot.CircularReturns, fns, AsMark),
      /* callsBeforeSignatures */ ByNode.new(Slot.CallsBeforeSignatures, exprs, AsMark),
      /* accessesOfAnyInCycles */ ByNode.new(Slot.AccessesOfAnyInCycles, exprs, AsMark),
      /* instantiatedSymbolTypes */ ByKey.new(Slot.InstantiatedSymbolTypes, SymbolAndMapperKey, AsType),
      /* hasInstantiatedSymbolTypes */ false,
      /* hasAccessesOfAnyInCycles */ false,
      /* flowsTooDeep */ ByNode.new(Slot.FlowsTooDeep, exprs, AsMark),
      /* blocksTooLargeForFlowAnalysis */ ByKey.new(Slot.BlocksTooLargeForFlowAnalysis, NodeKey, AsMark),
      /* effectsSignatures */ ByNode.ofExpressions(Slot.EffectsSignatures, exprs, AsMaybeSig),
      /* resolvedEffectsSignatures */ ByNode.ofExpressions(Slot.ResolvedEffectsSignatures, exprs, AsMaybeSig),
      /* contextFreeExprTypes */ ByNode.ofExpressions(Slot.ContextFreeExprTypes, exprs, AsType),
      /* flowNodeReachable */ new BooleansInFile(0),
      /* typePredicatesFromBody */ ByNodeIndirect.new(Slot.TypePredicatesFromBody, fns, isPredicateBound),
      /* baseConstructorTypes */ BySymbol.new(Slot.BaseConstructorTypes, symbols, AsType),
      /* symbolReferenceLinks */ BySymbol.new(Slot.SymbolReferenceLinks, symbols, AsMark),
      globalErrors.moved(),
      sink.moved(),
      /* mappedTypesWithErrors */ ById.new(Slot.MappedTypesWithErrors, RecordKind.Type, AsMark),
      /* initializerIsUndefined */ ByNode.new(Slot.InitializerIsUndefined, params, AsBoolean),
      /* resolvedParameterSymbols */ ByNode.new(Slot.ResolvedParameterSymbols, params, AsMark),
      /* untypedSignaturesInJs */ ByNode.new(Slot.UntypedSignaturesInJs, fns, AsBoolean),
      /* declaredTypes */ BySymbol.new(Slot.DeclaredTypes, symbols, AsTypeAndBoolean),
      /* shapes */ ByIdIndirect.new(Slot.Shapes, RecordKind.Type, isResolvedBound),
      /* distributedIntersections */ ByKey.new(Slot.DistributedIntersections, IntersectionKey, AsType),
      /* sigParams */ ByIdIndirect.new(Slot.SigParams, RecordKind.Sig, areParamsBound),
      /* sigTypeParams */ ByIdIndirect.new(Slot.SigTypeParams, RecordKind.Sig, areTypesBound),
      /* resolvedReturnTypes */ ById.new(Slot.ResolvedReturnTypes, RecordKind.Sig, AsType),
      /* callSignatures */ ByIdIndirect.new(Slot.CallSignatures, RecordKind.Type, areSigsBound),
      /* constructSignatures */ ByIdIndirect.new(Slot.ConstructSignatures, RecordKind.Type, areSigsBound),
      /* candidateOrders */ ByIdIndirect.new(Slot.CandidateOrders, RecordKind.Sig, areSigsBound),
      /* members */ ByIdIndirect.new(Slot.Members, RecordKind.Type, areCachedMembersBound, members => members.shape),
      /* resolvedTypeArguments */ ByIdIndirect.new(Slot.ResolvedTypeArguments, RecordKind.Type, areTypesBound),
      /* instantiations */ ByKey.new(Slot.Instantiations, TypeAndMapperKey, AsType),
      /* keyProperties */ ByIdIndirect.new(Slot.KeyProperties, RecordKind.Type, isKeyPropertyBound),
      /* composed */ ByKey.new(Slot.Composed, TwoMappersKey, AsMapper),
      /* outerTypeParams */ ByNodeIndirect.new(Slot.OuterTypeParams, scopes, areTypesBound),
      /* declaredTypeParams */ ByNode.new(Slot.DeclaredTypeParams, typeParams, AsType),
      /* identityMappers */ ByNode.new(Slot.IdentityMappers, scopes, AsMapper),
      /* identityMappersWithAdopted */ ByNode.new(Slot.IdentityMappersWithAdopted, scopes, AsMapper),
      /* baseTypes */ BySymbolIndirect.new(Slot.BaseTypes, symbols, areTypesBound),
      /* calls */ ByNode.ofExpressions(Slot.Calls, exprs, AsMaybeSig),
      /* callReturnTypes */ ByNode.ofExpressions(Slot.CallReturnTypes, exprs, AsType),
      /* deferredNodes */ ByNode.new(Slot.DeferredNodes, exprs, AsMark),
      /* jsxFragmentTypes */ ByKey.new(Slot.JsxFragmentTypes, FileKey, AsType),
      /* jsxAttributesTypes */ new TypesInFile(1),
      /* callDiagnostics */ ByNodeIndirect.new(Slot.CallDiagnostics, exprs, () => false),
      /* decoratorDiagnostics */ ByNodeIndirect.new(Slot.DecoratorDiagnostics, exprs, () => false),
      /* contextChecked */ ByNode.new(Slot.ContextChecked, fns, AsMaybeSigAndBoolean),
      /* contextFreeTypes */ ByNode.new(Slot.ContextFreeTypes, fns, AsType),
      /* diagnosticsOfReResolvedCalls */ ByNodeIndirect.new(Slot.DiagnosticsOfReResolvedCalls, exprs, () => false),
      /* relations */ ByKey.new(Slot.Relations, OfRelateKey, AsByte),
      /* variances */ BySymbolIndirect.new(Slot.Variances, symbols, () => false),
      /* awaitedTypes */ ById.new(Slot.AwaitedTypes, RecordKind.Type, AsMaybeType),
      /* mappedPropTypes */ ByKey.new(Slot.MappedPropTypes, TypeAndAtomKey, AsType),
      /* reverseMappedCache */ ByKey.new(Slot.ReverseMappedCache, ThreeTypesKey, AsMaybeType),
      /* optionalProperties */ ById.new(Slot.OptionalProperties, RecordKind.Type, AsType),
      /* intersectedProps */ ByKey.new(Slot.IntersectedProps, TypeAndAtomKey, AsType),
      /* unionProperties */ ByKey.new(Slot.UnionProperties, TypeAndAtomKey, AsMaybeType),
      /* unionObjects */ ById.new(Slot.UnionObjects, RecordKind.Type, AsType),
      /* intersectionObjects */ ById.new(Slot.IntersectionObjects, RecordKind.Type, AsType),
      /* keysOfProperties */ ById.new(Slot.KeysOfProperties, RecordKind.Type, AsType),
      /* neverIntersections */ ById.new(Slot.NeverIntersections, RecordKind.Type, AsBoolean),
      /* mappedTargets */ ById.new(Slot.MappedTargets, RecordKind.Type, AsType),
      /* inferredConstraints */ ById.new(Slot.InferredConstraints, RecordKind.Type, AsMaybeType),
      /* constraints */ ById.new(Slot.Constraints, RecordKind.Type, AsMaybeTypeAndBoolean),
      /* plainGlobalRefs */ ById.new(Slot.PlainGlobalRefs, RecordKind.Atom, AsType),
      /* equivalentBaseTypes */ ById.new(Slot.EquivalentBaseTypes, RecordKind.Type, AsMaybeType),
      /* typeParamConstraints */ ById.new(Slot.TypeParamConstraints, RecordKind.Type, AsMaybeType),
      /* enumValues */ ByNodeIndirect.new(Slot.EnumValues, enumMembers, () => false),
      /* typeParamDefaults */ ById.new(Slot.TypeParamDefaults, RecordKind.Type, AsMaybeType),
      /* circularTypeParamDefaults */ ById.new(Slot.CircularTypeParamDefaults, RecordKind.Type, AsMark),
      /* conditionals */ ByKey.new(Slot.Conditionals, TypeNodeAndMapperKey, AsTypeAndBoolean),
      /* mappedParamConstraints */ ByNode.new(Slot.MappedParamConstraints, typeNodes, AsMaybeType),
    );
  }

  /**
   * So far: commits, the entries that they stored, the nanoseconds that all tasks together held the mutex of
   * `Checker.commit` and waited for it, how many of the entries are under nodes and symbols, and how many of those a
   * task other than the one that stored them has found (`countEntriesFound`), how many of the commits slept
   * in front of the mutex, and of the commits that held it for longer than a millisecond their number, their
   * nanoseconds and the entries that they stored.
   */
  commitTotals(): Lasting<u64[]> {
    return this.commits.getTotals();
  }

  /**
   * For a log. The tasks that begin from now on mark each entry under a node or a symbol that they find and another
   * task's commit stored, and count the marks they are the first to set. A mark changes no lookup.
   */
  countEntriesFound(counts: boolean): void {
    this.commits.countEntriesFound(counts);
  }

  /**
   * See `Claims`. The caller is about to start an outermost measurement of `sym`'s variances. It isn't measuring
   * yet, so it has no claim. `mayClaim` is true if its result has a chance of being shared.
   */
  claimVariances(sym: Sym, mayClaim: boolean): VarianceClaim {
    const claims = this.commits.claims;
    const table = claims.table.lock();
    try {
      for (;;) {
        const made = this.serialVariances.lock();
        let shared: Bytes | null;
        try {
          shared = made.unsynchronizedValue.get(sym);
        } finally {
          made.drop();
        }
        if (shared !== null) return { kind: VarianceClaimKind.Known, value: shared };
        const equals = table.unsynchronizedValue.find(sym);
        if (equals !== null) {
          const claim = table.unsynchronizedValue.rows.values.room[equals];
          if (claim.isGivenUp) return { kind: VarianceClaimKind.Unclaimed };
        }
        done: {
          if (equals !== null) {
            const claim = table.unsynchronizedValue.rows.values.room[equals];
            if (claim.isTaken) break done;
          }
          if (!mayClaim) return { kind: VarianceClaimKind.Unclaimed };
          const claim = table.unsynchronizedValue.getOrInsertWith(sym, () => CommitClaim.default());
          claim.isTaken = true;
          return { kind: VarianceClaimKind.Mine };
        }
        claims.hasChanged.waitGuarded(table);
      }
    } finally {
      table.drop();
    }
  }

  /**
   * See `Claims`. Call when an outermost measurement ends.
   * - `measured` is what it stored. `mayShare` means nothing in it depends on the task that measured it, so it's
   *   shared.
   * - `claimed` is the symbol the caller has claimed, with the reason it isn't shared, if any.
   *
   * Returns the variances that the caller keeps using even though `serialVariances` doesn't have them. Either
   * there's a different value, registered in the meantime by a task that entered a cycle elsewhere, or there's none
   * and this one may not be shared. Nothing has compared them with what other tasks use, so the caller notes them
   * for its next commit.
   */
  shareVariances(measured: Lasting<[Sym, Bytes][]>, mayShare: boolean, claimed: [Sym, NotShared | null] | null): Vec<[Sym, Bytes]> {
    const notRegistered = pinned(new Vec<[Sym, Bytes]>());
    if (measured.length === 0 && claimed === null) return notRegistered.moved();
    const claims = this.commits.claims;
    const table = claims.table.lock();
    let tableLives = true;
    try {
      const serial = this.serialVariances.lock();
      try {
        // If another task has measured one of them differently, those that depend on it are different too.
        const shares =
          mayShare &&
          !measured.some(it => {
            const other = serial.unsynchronizedValue.get(it[0]);
            return other !== null && !isSame(other, it[1]);
          });
        for (const [sym, variances] of measured) {
          const equals = serial.unsynchronizedValue.find(sym);
          if (equals !== null) {
            const first = serial.unsynchronizedValue.rows.values.room[equals];
            if (isSame(first, variances)) continue;
          }
          if (equals === null && shares) serial.unsynchronizedValue.insert(sym, variances);
          else notRegistered.push([sym, variances]);
        }
      } finally {
        serial.drop();
      }
      if (claimed !== null) {
        if (claimed !== null && claimed[1] === null) {
          const sym = claimed[0];
          const i = table.unsynchronizedValue.find(sym);
          if (i !== null) table.unsynchronizedValue.rows.remove_3<Pinned<CommitClaim>, Records<CommitClaim>, CommitClaim>(i);
        } else {
          if (!(claimed !== null && claimed[1] !== null)) unreachable();
          const [sym, reason] = claimed;
          const claim = table.unsynchronizedValue.getOrInsertWith(sym, () => CommitClaim.default());
          claim.isTaken = false;
          claim.failures = saturatingAddU8(claim.failures, 1);
          // Give one more thread a chance.
          claim.isGivenUp = claim.failures >= 2 || reason === NotShared.Diagnostic;
        }
      }
      tableLives = false;
      table.drop();
      claims.hasChanged.notifyAll();
      return notRegistered.moved();
    } finally {
      if (tableLives) table.drop();
    }
  }

  /** A task is going to check `file` and report its type errors. Call before any task begins. */
  setCheckPending(file: FileId): void {
    "use inline";
    const at = Math.trunc(file / 32);
    if (at < this.commits.pendingChecks.length) {
      const given = (1 << (file % 32)) >>> 0;
      const old = Relaxed.or(this.commits.pendingChecks, at, given);
    }
  }

  /** `file` is checked for good. */
  clearCheckPending(file: FileId): void {
    "use inline";
    const at = Math.trunc(file / 32);
    if (at < this.commits.pendingChecks.length) {
      const given = ~(1 << (file % 32)) >>> 0;
      const old = Relaxed.and(this.commits.pendingChecks, at, given);
    }
  }

  isCheckPending(file: FileId): boolean {
    const at = Math.trunc(file / 32);
    const hasWord = at < this.commits.pendingChecks.length;
    return hasWord && ((Ordered.load(this.commits.pendingChecks, at) >>> (file % 32)) & 1) !== 0;
  }

  /** Returns the number of the last commit that has finished storing. */
  lastCommit(): u32 {
    return Ordered.load(this.commits.numbers.storedAt, 0);
  }

  /**
   * True if a commit numbered `after + 1..=last` resolved a cycle that contains one of `members`. See
   * `Checker.takeUnresolvedCycle`.
   */
  isCycleResolved(members: Lasting<u64[]>, after: u32, last: u32): boolean {
    // A commit up to `last` has stored everything, so it has announced itself here if it resolved a cycle.
    const newest = Ordered.load(this.commits.numbers.withACycleAt, 0);
    if (members.length === 0 || newest <= after) return false;
    using cycleCommits = this.commits.cycleCommits.lock();
    const from = partitionOfRecords(
      cycleCommits.unsynchronizedValue.room,
      0,
      cycleCommits.unsynchronizedValue.length,
      ring => ring.number <= after,
    );
    let found: boolean = false;
    for (let i = from; i < cycleCommits.unsynchronizedValue.length; i++) {
      const ring = cycleCommits.unsynchronizedValue.room[i];
      if (ring.number > last) break;
      if (members.some(x => !(searchBy(ring.members.all(), x2 => orderOf(x2, x)) instanceof ThrownUsize))) {
        found = true;
        break;
      }
    }
    return found;
  }

  /**
   * Frees what the program owns on the regular heap: the diagnostics, and the keys or values of
   * two tables with few entries. Everything else is in the session's arenas and is freed with
   * them, so a program that's itself allocated in an arena doesn't need `Drop`.
   */
  release(): void {
    this.sink.release();
    this.types.release();
    this.commits.release();
    const next = pinned(HashMap.default2<Sym, Bytes, typeof OfSym>(OfSym));
    this.serialVariances.getMut().become(next);
    const next2 = pinned(HashSet.default2<Sym, typeof OfSym>(OfSym));
    this.variancesOfCycles.getMut().become(next2);
    const next3 = pinned(HashMap.default2<Sym, FileId, typeof OfSym>(OfSym));
    this.variancesOfDiscardedVisits.getMut().become(next3);
    const next4 = pinned(HashSet.default2<Sym, typeof OfSym>(OfSym));
    this.propertiesReferencedBefore.getMut().become(next4);
    const next5 = pinned(HashSet.default2<Sym, typeof OfSym>(OfSym));
    this.importsReferencedBefore.getMut().become(next5);
    const next6 = pinned(HashMap.default2<[FileId, u32], [u32, boolean], typeof OfFileIdAndU32>(OfFileIdAndU32));
    this.errorsMetByEarlierFiles.getMut().become(next6);
    this.declarationsLeft.getMut().length = 0;
    const next7 = pinned(HashMap.default2<TypeId, u32, typeof OfTypesTypeId>(OfTypesTypeId));
    this.unionsAwaited.getMut().become(next7);
    const next8 = pinned(HashMap.default2<FileId, Pinned<HashMap<ExprId, u32, typeof OfExprId>>, typeof OfFileId>(OfFileId));
    this.nodesDeferredByLaterFiles.getMut().become(next8);
    this.lateBoundTables.getMut().become(new Vec<LateBoundSymbols>());
    this.globalErrors.getMut().become(BTreeSet.default2<[u32, Pinned<Vec<Pinned<Buf>>>]>());
    this.exportingModulesAt[0] = null;
    for (const table of tablesOf(this)) table.release();
    this.releasePrototypeLinks();
  }

  /** The symbols whose variances the task has noted and no commit has, and another file decides. */
  undecidedVariances(task: Task): Vec<Sym> {
    const serial = this.serialVariances.lock();
    let serialLives = true;
    try {
      const all: Lasting<OrderDependent[]> = task.orderDependentVariances.all();
      const vec = pinned(new Vec<Sym>());
      for (const item of all) {
        if (!item.dependsOnEntry) continue;
        if (serial.unsynchronizedValue.has(item.sym)) continue;
        vec.push(item.sym);
      }
      return vec.moved();
    } finally {
      if (serialLives) serial.drop();
    }
  }

  /** True if the variances of all of `undecided` are known to every task by now. Removes those that are. */
  areVariancesDecided(undecided: Pinned<Vec<Sym>>): boolean {
    const serial = this.serialVariances.lock();
    let serialLives = true;
    try {
      undecided.retain((sym): boolean => {
        return !serial.unsynchronizedValue.has(sym);
      });
      return undecided.length === 0;
    } finally {
      if (serialLives) serial.drop();
    }
  }

  /**
   * True if the variances the task has noted contradict an earlier commit, so that this commit must be discarded.
   * They're compared with every earlier commit. A task only notes variances it computed itself, which it only does
   * if it found none. They stay noted, because the task keeps using them.
   *
   * What depends on where a cycle was entered and no earlier commit has noted is noted by the first task in program
   * order, not by the first to finish, so it doesn't depend on the threads.
   */
  isInvalid(task: Task): boolean {
    if (task.orderDependentVariances.length === 0) return false;
    const serial = this.serialVariances.lock();
    let serialLives = true;
    try {
      const found = task.orderDependentVariances.all().some(item => {
        const equals = serial.unsynchronizedValue.lookUp(item.sym);
        return equals !== undefined
          ? holdsFor(equals, first => item.conflictsWith(first))
          : item.dependsOnEntry && !task.decidesVariances();
      });
      return found;
    } finally {
      if (serialLives) serial.drop();
    }
  }

  /**
   * `GetGlobalDiagnostics`. Returns the errors that don't belong to a file, sorted and
   * deduplicated. Call it after all files have been checked.
   */
  getGlobalErrors(): Vec<[u32, Pinned<Vec<Pinned<Buf>>>]> {
    if (this.files.modules.length === 0) return new Vec<[u32, Pinned<Vec<Pinned<Buf>>>]>();
    const strict: Lasting<[SemaAtom, usize][]> = this.files.options.strictBindCallApply
      ? [
          [CallableFunction, 0],
          [NewableFunction, 0],
        ]
      : [];
    const first: [[SemaAtom, usize], [SemaAtom, usize], [SemaAtom, usize], [SemaAtom, usize]] = [
      [IArguments, 0],
      [KNOWN_Array, 1],
      [KNOWN_Object, 0],
      [KNOWN_Function, 0],
    ];
    const last: [[SemaAtom, usize], [SemaAtom, usize], [SemaAtom, usize], [SemaAtom, usize]] = [
      [KNOWN_String, 0],
      [KNOWN_Number, 0],
      [KNOWN_Boolean, 0],
      [KNOWN_RegExp, 0],
    ];
    let found: boolean = false;
    outer: {
      for (const item of [first[0], first[1], first[2], first[3]] as const) {
        if (this.files.getGlobalType(item[0], item[1]) instanceof ThrownU32AndOptionSym) {
          found = true;
          break outer;
        }
      }
      for (const item of strict) {
        if (this.files.getGlobalType(item[0], item[1]) instanceof ThrownU32AndOptionSym) {
          found = true;
          break outer;
        }
      }
      for (const item of [last[0], last[1], last[2], last[3]] as const) {
        if (this.files.getGlobalType(item[0], item[1]) instanceof ThrownU32AndOptionSym) {
          found = true;
          break outer;
        }
      }
    }
    if (found) checkRequiredGlobalTypes(this.checker(), null);
    using made = this.globalErrors.lock();
    const iterator: Pinned<Iter<[u32, Pinned<Vec<Pinned<Buf>>>]>> = made.unsynchronizedValue.iter();
    const vec = pinned(new Vec<[u32, Pinned<Vec<Pinned<Buf>>>]>());
    for (;;) {
      const x = iterator.value.from[0];
      const iteratorX = iterator.value.to[0];
      const x2 = iterator.value.from[1];
      const x3 = iterator.value.to[1];
      if (!((orderOf(x, iteratorX) || orderOf(x2, x3)) < 0)) break;
      const [part, at] = iterator.value.from;
      iterator.value.from = mapAfter(iterator.value.all, iterator.value.from);
      const bufs: [u32, Pinned<Vec<Pinned<Buf>>>] | null = iterator.value.all[part].room[at];
      if (bufs === null) break;
      vec.push([bufs[0], vecOf(bufs[1].all().map(x => pinned(x.clone())))]);
    }
    return vec.moved();
  }

  /** Call once `task`'s commit is known to be valid. Later commits are compared with what the task noted. */
  registerNotes(task: Task): void {
    if (task.orderDependentVariances.length === 0) return;
    using serial = this.serialVariances.lock();
    for (const it of task.orderDependentVariances.all()) {
      serial.unsynchronizedValue.findOrInsert(it.sym, it.variances);
    }
  }

  checker(): Checker {
    return this.checkerReusing(null);
  }

  /** Returns a new task and empty caches, for a thread's first checker. */
  emptySpare(): Pinned<Spare> {
    const typeNumbers: [Pinned<TypeNumbers>, Pinned<TypeNumbers>] = [pinned(TypeNumbers.default2()), pinned(TypeNumbers.default2())];
    return new Spare(
      Task.newIn(this.types),
      /* taskFacts */ TypeNumbers.default(),
      /* simplified */ [typeNumbers[0], typeNumbers[1]],
      /* reducedUnions */ TypeNumbers.default2(),
      TypeLinks.default(),
      SignatureLinks.default(),
      /* widenedTypes */ TypeNumbers.default2(),
      /* apparentTypesOfIntersections */ TypeNumbers.default2(),
      /* aotAnswers */ KeptAnswers.default(),
      /* spareOfProbes */ null,
      /* last */ null,
      /* inProgress */ filled<u32>(IN_PROGRESS_AT_FIRST, 0),
      /* namesOfOtherNumbers */ filled<[u64, SemaAtom]>(256, [0n, ATOM_NONE]),
      /* recentMembers */ filled<RecentMembers>(512, RECENT_MEMBERS_NONE),
      /* recentSigParams */ filled<[SigId, Lasting<SigParam[]>]>(256, [0xffffffff, []]),
      /* recentSigTypeParams */ filled<[SigId, Lasting<TypeId[]>]>(256, [0xffffffff, []]),
      /* recentTypeParams */ filled<[[FileId, TypeParamId], TypeId]>(64, [[0xffffffff, 0], TYPE_ID_BLANK]),
      /* recentSteps */ filled<[[FileId, FnId, MapperId], [MapperId, MapperId] | null]>(256, [[0xffffffff, 0, MAPPER_ID_IDENTITY], null]),
    );
  }

  /**
   * Returns a new checker. `spare` is what `Checker.intoSpare` returned on this thread, and
   * the new checker reuses its memory.
   */
  checkerReusing(spare: Pinned<Spare> | null): Checker {
    const spare2 = spare ?? this.emptySpare();
    const { task, last } = spare2;
    const autoArrayType = this.autoArrayType;
    const vec = pinned(new Vec<u64>());
    const taskFacts = pinned(spare2.taskFacts.moved());
    const filled6I322 = filled6I32(0);
    const lastMeasurementCycle = MeasurementCycle.default();
    const typeNumbers: [Pinned<TypeNumbers>, Pinned<TypeNumbers>] = [spare2.simplified[0], spare2.simplified[1]];
    const firstEarlyError: [Pinned<Buf>, u32] = [pinned(new Buf()), 0];
    const reducedUnions = pinned(spare2.reducedUnions.moved());
    const links = pinned(spare2.links.moved());
    const signatureLinks = pinned(spare2.signatureLinks.moved());
    const widenedTypes = pinned(spare2.widenedTypes.moved());
    const flowMemo = FlowMemo.default();
    const apparentTypesOfIntersections = pinned(spare2.apparentTypesOfIntersections.moved());
    const aliasesOfProperties = pinned(new Vec<[Sym, u32]>());
    const reportedInCycle: [u64, Pinned<Records<Reported>>] = [0n, pinned(new Records<Reported>())];
    const resolvedMeanwhileOfClass = filled256U32(0);
    const preparedExprs = pinned(new Vec<boolean>());
    const stackBase = stackPointer();
    const aotAnswers = pinned(spare2.aotAnswers.moved());
    const spareOfProbes: Pinned<Spare> | null = spare2.spareOfProbes;
    const failedRestartSearch = FailedRestartSearch.default();
    const checker = new Checker(
      this.files,
      this.files.modules.all(),
      /* visitedTrees */ [0xffffffff, null],
      /* p */ this,
      /* lowestTaint */ USIZE_MAX,
      /* cycles */ 0n,
      /* deepestStack */ 0,
      /* limits */ 0n,
      /* ranOutOfStack */ false,
      /* needsStackOfLastRound */ false,
      task,
      /* inProgress */ vecOf(spare2.inProgress),
      /* inProgressShift */ 54,
      resolvedMeanwhileOfClass.slice(),
      UnionMembers.default(),
      /* siblingIntersections */ null,
      UnionCalls.default(),
      /* inheritedNames */ [0n, 0n, 0n, 0n],
      /* inheritedNameSet */ null,
      /* neverChecked */ new Vec<[u32, u32]>(),
      /* neverCheckedInLastFile */ new Vec<[u32, u32]>(),
      /* namesOfSmallNumbers */ new Vec<u32>(),
      spare2.namesOfOtherNumbers,
      /* lateBoundMembers */ LateBoundSides.default(),
      /* lateBoundDeclarations */ HashSet.default2(OfU32AndBindDecl),
      mapAgain(last?.thisTypes, OfSym),
      ThislessMembers.default(),
      RecentSymbolTypes.after(last?.recentSymbolTypes),
      mapAgain(last?.flowTypeSkips, OfFileIdAndSemaNodeNode),
      /* instantiatedSymbolLinks */ HashMap.default2(OfSym),
      /* permanentlyEarlyBound */ HashSet.default2(OfSymAndBoolean),
      mapAgain(last?.flowTypeCache, OfFileIdAndExprId),
      mapAgain(last?.nonExistentProperties, OfFileIdAndExprId),
      /* serializedTypes */ HashMap.default2_2(OfEnclosingAndMaybeU32AndU32AndU32),
      /* unpoppedResolutions */ HashSet.default2(OfSym),
      /* circularBeforeParameterSymbol */ HashSet.default2(OfFileIdAndPatId),
      mapAgain(last?.recheckedExprs, OfFileIdAndExprId),
      mapAgain(last?.recheckedMembers, OfFileIdAndPropId),
      mapAgain(last?.knownMappedPropTypes, OfTypesTypeIdAndMapperIdAndAtomAtom),
      mapOfBytesAgain(last?.relationsOfThisTask, OfRelateKey),
      mapOfBytesAgain(last?.relationsOfQuery, OfRelateKey),
      /* spareRelationsOfQuery */ new Vec<Pinned<HashMap<Key, u8, typeof OfRelateKey, Buf>>>(),
      /* questionInProgress */ null,
      mapAgain(last?.constraintsOfThisTask, OfTypesTypeId),
      mapAgain(last?.instantiationsUpToALimit, OfTypesTypeIdAndMapperId),
      mapAgain(last?.membersUpToALimit, OfTypesTypeId),
      mapAgain(last?.mappedConstraintsUpToALimit, OfFileIdAndTypeNodeIdAndMapperId),
      mapAgain(last?.relationsCutShort, OfRelateKey),
      mapAgain(last?.enumRelation, OfSymAndSym),
      mapAgain(last?.enumLiteralTypes, OfSymAndTypesEnumValue),
      /* writeConstraintsRefusedForSize */ HashSet.default2(OfU32AndU32AndU16),
      /* variancesCutShort */ HashMap.default2(OfSym),
      mapAgain(last?.variancesTakenOfCycles, OfSym),
      mapAgain(last?.orderDependent, OfSym),
      mapAgain(last?.condDistributiveMemo, OfTypesTypeId),
      /* interfaceDeclarations */ HashMap.default2(OfSym),
      mapAgain(last?.identicalInheritedProperties, OfSym),
      /* localProperties */ HashMap.default2(OfTypesTypeId),
      mapAgain(last?.modifiersOfTypeParameters, OfSymAndTypesTypeId),
      /* symbolsWithIdenticalTypeParameters */ HashSet.default2(OfSym),
      mapAgain(last?.hasClassOrFunctionDeclaration, OfSym),
      /* flowContainersOfClasses */ HashMap.default2(OfFileIdAndClassId),
      mapAgain(last?.countedExportDeclarations, OfSym),
      mapAgain(last?.unionsOfUnionTypes, OfTypesTypeIdAndTypesTypeId),
      mapAgain(last?.unionsWithoutSubtypes, OfTypesTypeId),
      UnrelatedClasses.default(),
      mapAgain(last?.grownUnions, OfTypesTypeId),
      mapAgain(last?.unionsLessAMember, OfTypesTypeId),
      mapAgain(last?.unionsWithoutMember, OfTypesTypeIdAndTypesTypeId),
      mapAgain(last?.subsetsOfUnions, OfTypesTypeIdAndTypesTypeId),
      mapAgain(last?.unionsWithEmptyMember, OfTypesTypeId),
      mapAgain(last?.unionsWithGlobalObject, OfTypesTypeId),
      mapAgain(last?.haveSameMembers, OfTypesTypeIdAndTypesTypeId),
      mapAgain(last?.unionsOfLargeUnions, OfTypesTypeIdAndTypesTypeId),
      mapAgain(last?.grownSignatures, OfSigId),
      mapAgain(last?.spreadIndicesOfMany, OfFileIdAndExprId),
      mapAgain(last?.functionsTypedWithLiterals, OfFileIdAndExprId),
      mapAgain(last?.provisional, OfCheckQuery),
      /* earlyReads */
      HashMap.default2(OfCheckQuery),
      /* earlyReadsSerial */
      0n,
      AliasesInTables.default(),
      /* undefinedProperties */ HashMap.default2(OfU32),
      HashMap.default2(OfTypesTypeId),
      /* referencedProperties */ HashSet.default2(OfSym),
      /* typesOfPropertiesUnderKeys */ HashMap.default2(OfTypesTypeIdAndTypesTypeId),
      /* keysThatNameNoPrivateMember */ HashSet.default2(OfTypesTypeIdAndTypesTypeId),
      /* trackedNames */ HashMap.default2(OfFileId),
      mapAgain(last?.iterationTypesCache, OfU32AndU8),
      /* aliasesLookedUp */
      HashMap.default2(OfSym),
      /* filesWithErrors */ HashSet.default2(OfFileId),
      /* nodesDeferredInEarlierFiles */ HashSet.default2(OfFileIdAndExprId),
      /* errorsMetInLaterFiles */ HashMap.default2(OfFileIdAndU32),
      /* unionsAwaited */ HashMap.default2(OfTypesTypeId),
      /* unionsWithLostMembers */ 0,
      /* workAtLastError */ 0n,
      /* aliasTargetsReported */ HashSet.default2(OfSym),
      /* isDeferredNode */ HashSet.default2(OfExprId),
      mapOfBytesAgain(last?.nodeCheckFlags, OfSemaNodeNode),
      /* reportedUnreachableNodes */ HashSet.default2(OfStmtId),
      mapAgain(last?.discriminated, OfFileIdAndExprIdAndTypesTypeId),
      /* conditionalRoots */ HashMap.default2_2(OfFileIdAndTypeNodeId),
      mapAgain(last?.contextualProperties, OfU32AndU32AndMaybeU32),
      mapAgain(last?.apparentTypesWithThisArgument, OfTypesTypeIdAndTypesTypeId),
      mapAgain(last?.apparentContextualUnions, OfTypesTypeIdAndMapperId),
      /* contextCheckedHere */ HashSet.default2(OfFileIdAndFnId),
      /* resolvedParameterTypes */ HashSet.default2(OfSigIdAndU32),
      /* partialSigParams */ HashMap.default2(OfSigId),
      /* listedInUnions */ HashSet.default2(OfTypesTypeIdAndTypesTypeId),
      mapAgain(last?.declaredParameters, OfFileIdAndFnId),
      /* restrictiveInstantiations */ HashSet.default2(OfTypesTypeId),
      /* unresolvedRenamedParams */ HashSet.default2(OfTypesTypeId),
      mapAgain(last?.pinnedRestrictiveInstantiations, OfTypesTypeId),
      /* prepared */ HashSet.default2(OfFileIdAndFnId),
      signatureLinks,
      LeftOutOfCheck.default(),
      /* deferredNodes */ VecDeque.default(),
      /* checkedTypeReferences */ [null, vec],
      [0xffffffff, preparedExprs],
      /* exprsByKind */ [null, null],
      /* aliasDeclarations */ null,
      /* sharedIndexes */ null,
      /* provisionalShapes */ 0,
      /* restartWith */ null,
      /* outermostComparison */ undefined,
      /* callsToResolveAfresh */ null,
      /* discarded */ null,
      /* simplified */ [typeNumbers[0], typeNumbers[1]],
      DeadCodeRanges.default(),
      /* flowTypeCacheDepth */ USIZE_MAX,
      /* flowInvocationCount */ 0n,
      /* contextFreeLevel */ USIZE_MAX,
      /* typeArgumentsFromAny */ 0n,
      /* unmarkedRejections */ 0n,
      /* interruptedBarrier */ null,
      /* interruptedCycleAt */ 0n,
      /* resolutionStart */ 0,
      /* taints */ 0n,
      /* incompleteFlowTaints */ 0n,
      /* taintsBeforePatterns */ 0n,
      /* pullsContextualTypesAt */ USIZE_MAX,
      /* rechecksAt */ USIZE_MAX,
      /* instantiationsComputed */ 0n,
      /* unresolvedMembersHits */ 0n,
      /* membersInPlaceHits */ 0n,
      /* membersInPlaceHitAt */ 0n,
      /* instantiationLimitHits */ 0n,
      /* limitsInEarlierFiles */ 0n,
      /* comparisonsOfDeeplyNestedTypes */ 0n,
      /* referencesOfDeclaredAliases */ HashMap.default2(OfTypesTypeId),
      /* constraintCuts */ 0n,
      /* relationSizes */ filled6I322.slice(),
      /* sizeRefusalsInQueries */ 0n,
      /* inProgressVarianceReads */ 0n,
      /* assumedComparisons */ new Vec<[u32, u32]>(),
      /* decisiveSymbols */ new Vec<Sym>(),
      /* hasOtherAssumptions */ false,
      /* measurementsCrossed */ 0n,
      /* undecidedVariances */ new Vec<Sym>(),
      /* orderDependentUses */ 0n,
      /* mappedTypesInProgress */ new Vec<u32>(64),
      /* unionMembersCompared */ 0n,
      mapAgain(last?.scopesInsideExprs, OfFileIdAndExprId),
      /* timesCutShort */ 0n,
      /* cycleAt */ 0n,
      /* limitAt */ 0n,
      /* rejectedAt */ 0n,
      /* suggestionsAmongGlobals */ SuggestionCache.default(),
      /* anySignatureReadAt */ 0n,
      /* lastPrepared */ [0xffffffff, FN_ID_NONE],
      stackBase,
      /* stackLimit */ 0x600000,
      /* stackLimitOfRings */ 0x600000,
      /* mostStackOfRings */ 0x600000,
      /* isStackOfRingsKnown */ false,
      /* hasLittleMemory */ false,
      /* lacksStackOfRings */ false,
      new Vec<ResolutionStart>(),
      /* hasStackForQuestions */ false,
      /* work */ 0n,
      mapAgain(last?.copiesOfTypesBySpread, OfTypesTypeIdAndBoolean),
      /* scopesBegun */ 0n,
      WORK_TRAP_DISARMED,
      mapAgain(last?.sideEffectFree, OfFileIdAndExprId),
      mapAgain(last?.contextSensitiveFunctions, OfFileIdAndFnId),
      /* contextSensitivityVisits */ 0n,
      /* lastClassWithLateProperty */ null,
      /* augmentationRanges */ HashMap.default2(OfFileId),
      /* fileWithoutAugmentation */ null,
      /* reachOfAugmentations */ null,
      /* unwindTo */ USIZE_MAX,
      /* lowestToStartOver */ 0,
      failedRestartSearch,
      new Records<UnrestartableRange>(),
      new Records<UnwoundQuery>(),
      /* unwoundAt */ HashMap.default2(OfCheckQuery),
      /* unwoundMarked */ [0, 0],
      /* circularWhenUnwound */ HashSet.default2(OfCheckQuery),
      /* returnsBeforePredicates */ new Vec<usize>(),
      /* trapOfUnwound */ WORK_TRAP_DISARMED,
      /* deeperThanStack */ HashSet.default2(OfCheckQuery),
      /* unwindWork */ 0n,
      spare2.recentMembers,
      spare2.recentSigParams,
      spare2.recentSigTypeParams,
      spare2.recentTypeParams,
      spare2.recentSteps,
      CheckedLeaves.default(),
      /* leftFrame */ null,
      UnlistedIntersections.default(),
      /* relationEntriesForQuery */ null,
      /* fileWithEarlyError */ null,
      firstEarlyError,
      /* declarationFile */ null,
      /* reparsedForAwait */ null,
      /* callResolutionErrors */ null,
      /* decoratorsInProgress */ new Records<DecoratorInProgress>(),
      /* decoratorSignaturesInProgress */ new Vec<[u32, DecoratorOwner]>(),
      flowMemo,
      aotAnswers,
      links,
      EmitResolverLinks.default(),
      taskFacts,
      reducedUnions,
      widenedTypes,
      apparentTypesOfIntersections,
      ActiveMappers.default(),
      /* contextChecking */ ContextChecks.default(),
      /* recentInstantiations */ Recent.default(),
      TypeParametersIn.default(),
      /* recentComposed */ Recent.default(),
      /* composedByLevels */ Recent.default(),
      /* instantiatedByLevels */ Recent.default(),
      /* recentWithThis */ Recent.default(),
      /* recentConstTypeVariables */ Recent.default(),
      /* recentDerivedSigs */ Recent.default(),
      /* recentUnions */ Recent.default(),
      /* recentUnreducedUnions */ Recent.default(),
      /* stack */ new Vec<Query>(),
      /* nearestResolutions */ new Vec<[u64, u32]>(),
      StackIndex.default(),
      /* frames */ new Vec<QueryFrame>(),
      /* contextualBindingPatterns */ new Vec<[u32, u32, usize]>(),
      /* thisTypesInProgress */ new Vec<Sym>(),
      /* lateBinding */ new Vec<[usize, Sym, boolean]>(),
      new Vec<[Sym, boolean]>(),
      new Vec<DeclaredNames>(),
      /* resolvingMembersAgain */ null,
      /* symbolNamesInProgress */ new Vec<[u32, u32]>(),
      /* declaredMembersInProgress */ new Vec<Declaring>(),
      /* reportingNonexistent */ new Vec<[u32, u32, usize]>(),
      /* resolvingAliasesInReach */ new Vec<usize>(),
      /* declaredIndexInfosInProgress */ new Vec<[usize, u32, u32, Declaring | null]>(),
      new Vec<[Origin, MembersInPlace, usize]>(),
      new Records<IndexInfosInInstantiation>(),
      /* referencesInResolution */ new Vec<[u32, boolean]>(),
      /* enumValuesInProgress */ new Vec<[[u32, u32], Pinned<Vec<Evaluated>>]>(),
      /* inheriting */ new Vec<[u32, u32]>(),
      /* baseTypesSoFar */ new Vec<[Sym, Pinned<Vec<u32>>]>(),
      /* membersResolvedBeforeBaseTypes */ new Vec<[u32, Resolved, usize]>(),
      /* firstBaseTypesStart */ 0,
      /* resolvingAtBaseTypes */ new Vec<u32>(),
      /* mappedConstraintsInProgress */ new Vec<[[u32, u32, u32], usize, boolean]>(),
      /* mappedPropsReenteredThroughMembers */ new Vec<usize>(),
      /* signaturesResolvedWithErrorsDiscarded */ new Vec<u32>(),
      /* expressionsCachedWithErrorsDiscarded */ new Vec<u32>(),
      /* startsOfDiscardedErrors */ new Vec<u32>(),
      /* printingFloors */ new Vec<usize>(),
      /* predicateFloors */ new Vec<usize>(),
      /* callsResolvedAfresh */ new Vec<[u32, ResolvedCall | null]>(),
      /* eager */ new Vec<usize>(),
      /* classOfPrivateMembers */ [0xffffffff, 0],
      /* privateMembers */ HashMap.default2(OfU32),
      /* adoptingTypeParams */ new Vec<[u32, u32]>(),
      /* earlyParameters */ new Vec<usize>(),
      /* cutParameters */ 0,
      /* loopValues */ new Vec<usize>(),
      /* nonCircularReturns */ new Vec<usize>(),
      /* anyReturnsInResolution */ 0n,
      /* comparisonsWaitingForReturns */ new Vec<Key>(),
      /* arrayOrTupleConstraintRequests */ new Vec<usize>(),
      new Vec<MappedInstantiation>(),
      /* staleResolutions */ new Vec<[usize, boolean]>(),
      /* cachedInCycles */ HashMap.default2(OfFileId),
      /* checkedForPredicates */ HashSet.default2(OfFileIdAndFnId),
      /* provisionalAliases */ HashSet.default2(OfSym),
      PushedContextualTypes.default(),
      /* spareRechecked */ new Vec<
        [
          Pinned<HashMap<[FileId, ExprId], TypeId, typeof OfFileIdAndExprId>>,
          Pinned<HashMap<[FileId, PropId], TypeId, typeof OfFileIdAndPropId>>,
        ]
      >(),
      /* inferenceContexts */ new Vec<InferenceContextInfo>(),
      /* recentWalksOutwards */ Recent.default(),
      /* recentContextSensitiveLiterals */ Recent.default(),
      /* contextSensitivityDepth */ 0,
      /* unresolvedMembers */ new Vec<[u32, u32]>(),
      /* instantiationsInProgress */ new Vec<[u32, u32]>(),
      /* instantiationChain */ new Vec<[u32, u32]>(),
      /* refusedInstantiations */ new Vec<[u32, u32]>(),
      /* leavesDepthLimitUnreported */ false,
      /* answersLowering */ false,
      /* readsTypesAlone */ false,
      mapAgain(last?.recursiveConditionals, OfFileIdAndTypeNodeId),
      /* refusedInstantiationsTried */ HashSet.default2(OfTypesTypeIdAndMapperId),
      /* instantiationsSpentOnRefused */ 0n,
      /* cyclesEntered */ new Vec<Query>(),
      /* recordsCyclesEntered */ false,
      /* keysOfPropertiesInProgress */ new Vec<u32>(),
      new Vec<Pinned<Relater>>(),
      /* spareInferences */
      new Vec<Pinned<Inference>>(),
      spareOfProbes,
      /* variancesInProgress */ new Vec<Sym>(),
      new Vec<UnfinishedMeasurement>(),
      lastMeasurementCycle,
      /* hasUncommittedMeasurementCycle */ false,
      /* variancesAwaitingCommit */ new Vec<[Sym, Bytes]>(),
      /* variancesMeasured */ new Vec<[Sym, Bytes]>(),
      /* measuredBeforeCrossing */ 0,
      /* crossedBeforeMeasuring */ 0n,
      /* cachedByEmit */ new Vec<u32>(),
      new Records<Reported>(),
      /* neverInProgress */ new Vec<u32>(),
      ClassMembersByName.default(),
      /* neverInProgressFrom */ new Vec<usize>(),
      /* reverseMappedInferencesFrom */ new Vec<usize>(),
      /* mappedTypeNodesInProgress */ new Vec<[usize, [u32, u32]]>(),
      /* defaultsInProgress */ new Vec<[u32, usize, boolean]>(),
      /* identicalBaseTypesInProgress */ new Vec<[u32, usize]>(),
      /* genericMappedTypesInProgress */ new Vec<[u32, u32]>(),
      /* stackBelowGenericMappedTypes */ 0,
      /* genericMappedTypesCutShort */ new Vec<u32>(),
      /* circularTypeArguments */ new Vec<u32>(),
      /* mappedTypesWithObjectKeys */ new Vec<u32>(),
      /* constraintStack */ new Vec<[u8, u32, u32]>(),
      /* instantiationExpressionsInError */ new Records<InstantiationExpressionInError>(),
      /* constraintsMarkedCircular */ new Vec<u32>(),
      /* circularConstraintOrigins */ new Vec<[u32, CurrentNode | null]>(),
      /* typeArgumentsInInstantiation */ new Vec<u32>(),
      mapAgain(last?.containersInside, OfU32AndErrorsPassed),
      mapAgain(last?.fnsAround, OfU32AndErrorsPassed),
      mapAgain(last?.thisContainersAround, OfFileIdAndSemaNodeNode),
      /* taintEvents */ new Vec<[u64, u32]>(),
      /* queriesSeenToAllowCaching */ 0n,
      /* queryThatForbidsCaching */ [USIZE_MAX, 0n],
      /* flowAnalysisDisabled */ new Vec<u32>(),
      /* constantsInEvaluation */ HashSet.default2(OfFileIdAndVarDeclId),
      /* evaluatedInitializers */ HashMap.default2(OfU32AndU32AndBoolean2),
      /* evaluationsOfTheMoment */ 0,
      /* callsAmongAssignments */ HashMap.default2(OfSym),
      /* awaiting */ new Vec<u32>(),
      /* unusedPrivateMembers */ new Vec<[Sym, u32]>(),
      new Vec<UnusedImport>(),
      /* importsReferencedInLaterFiles */ HashSet.default2(OfSym),
      new Records<WideningContext>(),
      /* reportedIterationRequests */ new Vec<[u64, [u32, u8]]>(),
      /* iifeResolving */ new Vec<[u32, u32]>(),
      /* flowLoops */ new Records<FlowLoop>(),
      /* reverseMappedSourceStack */ new Vec<[u32, u32]>(),
      /* reverseMappedTargetStack */ new Vec<[u32, u32]>(),
      /* deferredTypeParameters */ new Vec<[u32, boolean]>(),
      /* unresolvedIdentifiers */ new Vec<[u32, u32, u32]>(),
      /* withheldUntilTheFileEnds */ new Vec<[u32, u32, u32]>(),
      /* aliasTargetsInProgress */ new Vec<Sym>(),
      [0xffffffff, 0, aliasesOfProperties],
      /* hasImportEquals */ [0xffffffff, false],
      /* deferredDiagnostics */ new Vec<u32>(),
      /* renamedBindingElementsInTypes */ new Vec<u32>(),
      /* unvisitedExprs */ new Vec<[u32, u32]>(),
      /* checkedWithContextualType */ new Vec<[u32, u32]>(),
      /* contextualSignaturesAtCheck */ new Vec<[[u32, u32], u32]>(),
      /* assignedParameters */ new Vec<usize>(),
      /* assignedFromDeclarations */ new Vec<usize>(),
      reportedInCycle,
      /* assignedUnknown */ new Vec<[u32, u32]>(),
      /* contextCheckedUnder */ new Vec<[usize, u64, [u32, u32], [u32 | null, boolean], u32 | null]>(),
      /* functionWithoutParameterTypes */ null,
      /* thisParametersInProgress */ new Vec<[u32, u32]>(64),
      /* thisParametersWithoutContext */ HashSet.default2(OfFileIdAndFnId),
      /* initializersResolvedByNestedVisit */ new Vec<[usize, u64, u32]>(),
      /* quickInitializers */ new Vec<[usize, usize]>(),
      /* inCheckIdentifier */ new Vec<[u32, u32]>(),
      new Vec<ResolvedMeanwhile>(),
      /* signaturesResolvedWithin */ HashMap.default2(OfFileIdAndExprId),
      /* signatureResolvedInCallee */ null,
      /* signaturesAssignedWithin */ HashMap.default2(OfFileIdAndExprId),
      /* minArgumentCounts */ HashMap.default2(OfSigId),
      /* returnTypesAssignedWithin */ HashMap.default2(OfFileIdAndFnId),
      /* literalMembersAssignedWithin */ HashSet.default2(OfFileIdAndPropId),
      /* signatureReturnTypesAssignedWithin */ HashMap.default2(OfSigId),
      /* rejectedExpressions */ new Vec<[u32, u32, u32]>(),
      /* fixedLengthAskedLast */ null,
      FullyMarked.default(),
      /* resolutionsMarkedCircular */ RangesInProgress.default(),
      /* framesWithResult */ new Vec<[u32, u64]>(),
      /* errorsOfNestedResolutions */ new Vec<[u32, u32, Pinned<Records<Reported>>]>(),
      /* instantiatingGenericArgument */ null,
      /* declarationIndent */ null,
      /* varianceTypeParameter */ ATOM_NONE,
      autoArrayType,
      /* serializationLevel */ 0,
      /* discardsErrorsOfExportEquals */ null,
      /* instantiationDepth */ 0,
      /* instantiationCount */ 0,
      /* lowestUnresolvedMembersHit */ 0xffffffff,
      /* failedTypeArgument */ 0,
      /* conditionalConstraintDepth */ 0,
      /* inlineLevel */ 0,
      /* walkDeclared */ TYPE_ID_NEVER,
      /* anySignatureReads */ 0,
      /* lastFlowNode */ [0xffffffff, FLOW_ID_NONE, false],
      /* currentSourceElement */ null,
      /* requestedAssignmentTarget */ null,
      /* lookedAtTypeNode */ null,
      /* parameterSymbolTakenAsUnresolved */ null,
      /* typeOnlyNode */ null,
      /* untypedCallResolvedAgain */ null,
      /* syntaxErrors */ null,
      /* modeOfRecheck */ 0,
      /* signatureRequestsForInference */ new Vec<usize>(),
      /* reliability */ 0,
      /* reverseExpanding */ 0,
      /* leftARenamedParamUnchanged */ false,
      /* expected */ Requested.All,
      /* enclosingModuleSpecifierMode */ null,
      /* poppedForSymbol */ null,
      /* lastEnter */ EnterOutcome.Entered,
      /* printingClosesCycles */ false,
      /* reprinting */ false,
      /* foundCycle */ false,
      /* leftACycle */ false,
      /* storesRelationsPerTask */ false,
      /* isComparingForQuery */ false,
      /* inVarianceComputation */ false,
      /* isMarkerComparison */ false,
      /* isTrialComparison */ false,
      /* relationTooComplex */ false,
      /* isTypeChecked */ false,
      /* isEmitting */ false,
      /* isCheckingInFlowLoop */ false,
      /* isPrintingDeclarations */ false,
      new Records<FlowLoopCheck>(),
      /* hasAmbientContext */ false,
      /* saveDeferredDiagnostics */ false,
      /* withinUnreachableCode */ false,
      /* isCallReResolved */ false,
    );
    if (last !== null) checker.takeRoomsOf(last);
    return checker;
  }
}

export const CHECK_MODE_CONTEXTUAL: CheckMode = 1 << 0;

export const CHECK_MODE_FORCE_TUPLE: CheckMode = 1 << 7;

export const CHECK_MODE_INFERENTIAL: CheckMode = 1 << 1;

export const CHECK_MODE_REST_BINDING_ELEMENT: CheckMode = 1 << 5;

export const CHECK_MODE_SKIP_CONTEXT_SENSITIVE: CheckMode = 1 << 2;

export const CHECK_MODE_SKIP_GENERIC_FUNCTIONS: CheckMode = 1 << 3;

export const CHECK_MODE_TYPE_ONLY: CheckMode = 1 << 6;

export const CONTEXT_FLAGS_NO_CONSTRAINTS: ContextFlags = 1 << 1;

export const CONTEXT_FLAGS_SIGNATURE: ContextFlags = 1 << 0;

export const CONTEXT_FLAGS_SKIP_BINDING_PATTERNS: ContextFlags = 1 << 3;

/**
 * A finished checker's task and largest caches, all empty. The next checker on the thread reuses their memory. It's
 * about 20 KB, so it's boxed to keep stack frames small.
 */
export class Spare implements Value {
  constructor(
    readonly task: Task,
    readonly taskFacts: Inline<Pinned<TypeNumbers>>,
    readonly simplified: Inline<Lasting<Pinned<TypeNumbers>[]>, 2>,
    readonly reducedUnions: Inline<Pinned<TypeNumbers>>,
    readonly links: Inline<Pinned<TypeLinks>>,
    readonly signatureLinks: Inline<Pinned<SignatureLinks>>,
    readonly widenedTypes: Inline<Pinned<TypeNumbers>>,
    readonly apparentTypesOfIntersections: Inline<Pinned<TypeNumbers>>,
    readonly aotAnswers: Inline<Pinned<KeptAnswers>>,
    readonly spareOfProbes: Pinned<Spare> | null,
    readonly last: Checker | null,
    readonly inProgress: Lasting<u32[]>,
    readonly namesOfOtherNumbers: Lasting<[u64, SemaAtom][]>,
    readonly recentMembers: Lasting<RecentMembers[]>,
    readonly recentSigParams: Lasting<[SigId, Lasting<SigParam[]>][]>,
    readonly recentSigTypeParams: Lasting<[SigId, Lasting<TypeId[]>][]>,
    readonly recentTypeParams: Lasting<[[FileId, TypeParamId], TypeId][]>,
    readonly recentSteps: Lasting<[[FileId, FnId, MapperId], [MapperId, MapperId] | null][]>,
  ) {}

  clearRecent(this: Pinned<Spare>): void {
    this.inProgress.fill(0);
    this.namesOfOtherNumbers.fill([0n, ATOM_NONE]);
    this.recentMembers.fill(RECENT_MEMBERS_NONE);
    this.recentSigParams.fill([0xffffffff, []]);
    this.recentSigTypeParams.fill([0xffffffff, []]);
    this.recentTypeParams.fill([[0xffffffff, 0], TYPE_ID_BLANK]);
    this.recentSteps.fill([[0xffffffff, 0, MAPPER_ID_IDENTITY], null]);
  }
}

const MOST_SLOTS_KEPT: usize = 1 << 16;

function mapAgain<K, V, OfK extends { hashOne(self: K): u64; eq(self: K, other: K): boolean }>(
  map: Pinned<HashMap<K, V, OfK>> | undefined,
  ofK: OfK,
): Pinned<HashMap<K, V, OfK>> {
  if (map === undefined || map.rows.places.slots.length > MOST_SLOTS_KEPT) return HashMap.default2<K, V, OfK>(ofK);
  map.clear();
  return map;
}

function mapOfBytesAgain<K, OfK extends { hashOne(self: K): u64; eq(self: K, other: K): boolean }>(
  map: Pinned<HashMap<K, u8, OfK, Buf>> | undefined,
  ofK: OfK,
): Pinned<HashMap<K, u8, OfK, Buf>> {
  if (map === undefined || map.rows.places.slots.length > MOST_SLOTS_KEPT) return HashMap.default2_3<K, OfK>(ofK);
  map.clear();
  return map;
}

export const IN_PROGRESS_AT_FIRST: usize = 0x400;

/** What a `Program` reads from the trees of all files, before the first task. */
export class ProgramInputs implements Value {
  constructor(
    /** For each file: whether it is a leaf, and how many nodes of each kind it has. */
    readonly nodeCounts: Inline<Pinned<Vec<[boolean, Lasting<usize[]>]>>>,
    readonly aotSymbols: Inline<Pinned<ProgramSymbols>>,
  ) {}

  moved(): ProgramInputs {
    return new ProgramInputs(this.nodeCounts.moved(), this.aotSymbols.copy());
  }

  static read(files: Files): ProgramInputs {
    // The counts are read in one pass because the modules are far apart in memory.
    const all = files.modules.all();
    const vec = pinned(new Vec<[boolean, Lasting<usize[]>]>());
    vec.reserve(all.length);
    for (const item of all) {
      const trees = item.trees();
      const { hir, bound } = trees;
      const list = hir.enumMembers;
      const counts: Lasting<usize[]> = [
        hir.exprs.length,
        hir.types.length,
        hir.fns.length,
        hir.pats.length,
        hir.props.length,
        hir.params.length,
        (list !== null ? list.all() : []).length,
        bound.scopes.length,
        hir.typeParams.length,
        bound.symbols.len(),
      ];
      vec.push([item.module.module.isLeaf, counts.slice()]);
    }
    return new ProgramInputs(vec.moved(), ProgramSymbols.resolve(files));
  }
}

/** The value of `Checker.workTrap` that `Checker.work` never reaches. */
export const WORK_TRAP_DISARMED: u64 = 0xffffffffffffffffn;

/** See `Checker.beginScope`. */
export class Scope implements Value {
  constructor(
    /** `Checker.lowestTaint` of the enclosing scope. */
    readonly outerTaint: usize,
    /** `frames.len()` when it began, to compare with `lowestTaint`. */
    readonly frames: u32,
    /** `nonCacheableMark()` when it began, for `endScopeByCounters`. */
    readonly counters: [u64, u64],
    /** `Task.heldBack` when it began, for `Stored.since`. */
    readonly heldBack: u64,
  ) {}
}

export class UnfinishedMeasurement implements Value {
  constructor(
    readonly sym: Sym,
    readonly stackHeight: usize,
  ) {}
}

export class MeasurementCycle implements Value {
  constructor(
    readonly innermostQuery: u64,
    readonly stackHeight: usize,
  ) {}

  static default(): MeasurementCycle {
    return new MeasurementCycle(0n, 0);
  }
}

/** A query that may be circular. */
export const enum QueryKind {
  Expr,
  /**
   * Never entered. It owns the diagnostics that `getTypeOfExpression` reports for the expression
   * while a loop is analyzed. Every task that analyzes the loop reports them, and the final
   * check of the expression, which owns `Expr`, doesn't.
   */
  ExprInFlowLoop,
  Symbol,
  Declared,
  Return,
  /**
   * `contextuallyCheckFunctionExpressionOrObjectLiteralMethod`: the return type of a contextually
   * typed function, computed the first time the function is checked. No resolution is pushed for
   * it, so any caller that requests the return type in the meantime starts its own resolution.
   */
  ReturnAtFirstLook,
  /**
   * `TypeSystemPropertyNameResolvedReturnType` of a signature with a `target`. It encloses the
   * resolution of the declared signature (`Return`) and the instantiation of its result.
   */
  ReturnOfSignature,
  Shape,
  /**
   * `getPropertiesOfUnionOrIntersectionType` of an intersection, whose `Shape` is
   * `resolveIntersectionTypeMembers`. See `structuredMembers`.
   */
  Properties,
  Bases,
  /** `TypeSystemPropertyNameResolvedBaseConstructorType` */
  BaseConstructor,
  Constraint,
  InferredConstraint,
  Call,
  Pat,
  /**
   * `getTypeOfSymbol` of a parameter whose name is the pattern. For such a pattern, `Pat` is
   * `getTypeForVariableLikeDeclaration`, which doesn't push a resolution. Both store in `patTypes`.
   */
  ParameterSymbol,
  LiteralProp,
  TypeNode,
  /** The type of a property of a mapped type: the mapped type and the property name. `getTypeOfMappedSymbol` */
  MappedProp,
  Enum,
  Cond,
  /** Asks if a parameter's initializer can be `undefined`. */
  InitializerIsUndefined,
  /** `TypeSystemPropertyNameResolvedTypeArguments` */
  TypeArguments,
  /**
   * `TypeSystemPropertyNameAliasTarget`, around the types that `getTargetOfAliasDeclaration` requests.
   * The link step finds a cycle that consists only of aliases (`AliasSymbolLinks.isCircular`).
   */
  AliasTarget,
  /**
   * `TypeSystemPropertyNameWriteType` of the accessors whose setter has the annotation at the
   * node.
   */
  WriteType,
  /**
   * The relation cache entry for two types, keyed by a hash of their printed names, which is the
   * same in every task. It's never on the stack and only owns the diagnostic of a stack depth
   * overflow (`errorAboutComparisonAtCurrentNode`). The entry of a `MappedProp` gets one
   * too (`circularMappedProperty`).
   */
  Comparison,
  /** Never on the stack. A cycle that begins with a measurement is entered through it. */
  Variances,
}
export type Query =
  | { readonly kind: QueryKind.Expr; readonly first: FileId; readonly second: ExprId }
  | { readonly kind: QueryKind.ExprInFlowLoop; readonly first: FileId; readonly second: ExprId }
  | { readonly kind: QueryKind.Symbol; readonly value: Sym }
  | { readonly kind: QueryKind.Declared; readonly value: Sym }
  | { readonly kind: QueryKind.Return; readonly first: FileId; readonly second: FnId }
  | { readonly kind: QueryKind.ReturnAtFirstLook; readonly first: FileId; readonly second: FnId }
  | { readonly kind: QueryKind.ReturnOfSignature; readonly value: SigId }
  | { readonly kind: QueryKind.Shape; readonly value: TypeId }
  | { readonly kind: QueryKind.Properties; readonly value: TypeId }
  | { readonly kind: QueryKind.Bases; readonly value: Sym }
  | { readonly kind: QueryKind.BaseConstructor; readonly value: Sym }
  | { readonly kind: QueryKind.Constraint; readonly value: TypeId }
  | { readonly kind: QueryKind.InferredConstraint; readonly value: TypeId }
  | { readonly kind: QueryKind.Call; readonly first: FileId; readonly second: ExprId }
  | { readonly kind: QueryKind.Pat; readonly first: FileId; readonly second: PatId }
  | { readonly kind: QueryKind.ParameterSymbol; readonly first: FileId; readonly second: PatId }
  | { readonly kind: QueryKind.LiteralProp; readonly first: FileId; readonly second: PropId }
  | { readonly kind: QueryKind.TypeNode; readonly first: FileId; readonly second: TypeNodeId }
  | { readonly kind: QueryKind.MappedProp; readonly first: TypeId; readonly second: SemaAtom }
  | { readonly kind: QueryKind.Enum; readonly first: FileId; readonly second: EnumMemberId }
  | { readonly kind: QueryKind.Cond; readonly first: FileId; readonly second: TypeNodeId; readonly third: MapperId }
  | { readonly kind: QueryKind.InitializerIsUndefined; readonly first: FileId; readonly second: ParamId }
  | { readonly kind: QueryKind.TypeArguments; readonly value: TypeId }
  | { readonly kind: QueryKind.AliasTarget; readonly value: Sym }
  | { readonly kind: QueryKind.WriteType; readonly first: FileId; readonly second: TypeNodeId }
  | { readonly kind: QueryKind.Comparison; readonly value: [u32, u32] }
  | { readonly kind: QueryKind.Variances; readonly value: Sym };

export function queryHash_1348(self: Query, state: Pinned<FxHasher>): void {
  "use inline";
  state.writeIsize(queryDiscriminant(self));
  let file: FileId;
  let e: ExprId;
  let file2: FileId;
  let function_: FnId;
  let file3: FileId;
  let pat: PatId;
  let file4: FileId;
  let node: TypeNodeId;
  arm4: {
    arm3: {
      arm2: {
        switch (self.kind) {
          case QueryKind.Expr: {
            const { first: file2, second: e2 } = self;
            file = file2;
            e = e2;
            break;
          }
          case QueryKind.ExprInFlowLoop: {
            const { first: file2, second: e2 } = self;
            file = file2;
            e = e2;
            break;
          }
          case QueryKind.Call: {
            const { first: file2, second: e2 } = self;
            file = file2;
            e = e2;
            break;
          }
          case QueryKind.Symbol:
            self.value.hash2(state);
            return;
          case QueryKind.Declared:
            self.value.hash2(state);
            return;
          case QueryKind.Bases:
            self.value.hash2(state);
            return;
          case QueryKind.BaseConstructor:
            self.value.hash2(state);
            return;
          case QueryKind.AliasTarget:
            self.value.hash2(state);
            return;
          case QueryKind.Return: {
            const { first: file, second: function2 } = self;
            file2 = file;
            function_ = function2;
            break arm2;
          }
          case QueryKind.ReturnAtFirstLook: {
            const { first: file, second: function2 } = self;
            file2 = file;
            function_ = function2;
            break arm2;
          }
          case QueryKind.ReturnOfSignature: {
            const sig = self.value;
            u32Hash(sig, state);
            return;
          }
          case QueryKind.Shape:
            u32Hash(self.value, state);
            return;
          case QueryKind.Properties:
            u32Hash(self.value, state);
            return;
          case QueryKind.Constraint:
            u32Hash(self.value, state);
            return;
          case QueryKind.InferredConstraint:
            u32Hash(self.value, state);
            return;
          case QueryKind.TypeArguments:
            u32Hash(self.value, state);
            return;
          case QueryKind.Pat: {
            const { first: file, second: pat2 } = self;
            file3 = file;
            pat = pat2;
            break arm3;
          }
          case QueryKind.ParameterSymbol: {
            const { first: file, second: pat2 } = self;
            file3 = file;
            pat = pat2;
            break arm3;
          }
          case QueryKind.LiteralProp: {
            const { first: file, second: prop } = self;
            u32Hash(file, state);
            u32Hash(prop, state);
            return;
          }
          case QueryKind.TypeNode: {
            const { first: file, second: node2 } = self;
            file4 = file;
            node = node2;
            break arm4;
          }
          case QueryKind.WriteType: {
            const { first: file, second: node2 } = self;
            file4 = file;
            node = node2;
            break arm4;
          }
          case QueryKind.MappedProp: {
            const { first: ty, second: name } = self;
            u32Hash(ty, state);
            u32Hash(name, state);
            return;
          }
          case QueryKind.Enum: {
            const { first: file, second: member } = self;
            u32Hash(file, state);
            u32Hash(member, state);
            return;
          }
          case QueryKind.Cond: {
            const { first: file, second: node, third: mapper } = self;
            u32Hash(file, state);
            u32Hash(node, state);
            u32Hash(mapper, state);
            return;
          }
          case QueryKind.InitializerIsUndefined: {
            const { first: file, second: param } = self;
            u32Hash(file, state);
            u32Hash(param, state);
            return;
          }
          case QueryKind.Comparison: {
            const names = wholeOf(self.value);
            state.writeU64(names);
            return;
          }
          case QueryKind.Variances:
            self.value.hash2(state);
            return;
        }
        u32Hash(file, state);
        u32Hash(e, state);
        return;
      }
      u32Hash(file2, state);
      u32Hash(function_, state);
      return;
    }
    u32Hash(file3, state);
    u32Hash(pat, state);
    return;
  }
  u32Hash(file4, state);
  u32Hash(node, state);
}

function mentionHash_1382(self: Mention, state: Pinned<FxHasher>): void {
  state.writeIsize(self.kind);
  switch (self.kind) {
    case MentionKind.Type: {
      const self0 = self.value;
      u32Hash(self0, state);
      return;
    }
    case MentionKind.Signature: {
      const self0 = self.value;
      u32Hash(self0, state);
      return;
    }
    case MentionKind.Mapper: {
      const self0 = self.value;
      u32Hash(self0, state);
      return;
    }
    case MentionKind.Components: {
      const self0 = self.value;
      u32Hash(self0, state);
      return;
    }
  }
}

/** A record that `Mentioned` still has to visit, or has visited. */
const enum MentionKind {
  Type,
  Signature,
  Mapper,
  Components,
}
type Mention =
  | { readonly kind: MentionKind.Type; readonly value: TypeId }
  | { readonly kind: MentionKind.Signature; readonly value: SigId }
  | { readonly kind: MentionKind.Mapper; readonly value: MapperId }
  | { readonly kind: MentionKind.Components; readonly value: ComponentsId };

/**
 * Searches a record, and the records it references, for a node or symbol of a file that `isNear` accepts. See
 * `Checker.isReachableOnlyByImporters`.
 */
export class Mentioned implements Value {
  constructor(
    readonly isNear: (a: FileId) => boolean,
    public isFound: boolean,
    readonly seen: Inline<Pinned<HashSet<Mention, typeof OfMention>>>,
    readonly toVisit: Inline<Pinned<Vec<Mention>>>,
  ) {}

  record(this: Pinned<Mentioned>, record: Mention): void {
    "use inline";
    if (!this.isFound && this.seen.insert(record)) this.toVisit.push(record);
  }

  components(this: Pinned<Mentioned>, id: ComponentsId): void {
    "use inline";
    this.record({ kind: MentionKind.Components, value: id });
  }

  mapper(this: Pinned<Mentioned>, id: MapperId): void {
    "use inline";
    this.record({ kind: MentionKind.Mapper, value: id });
  }

  sig(this: Pinned<Mentioned>, id: SigId): void {
    "use inline";
    this.record({ kind: MentionKind.Signature, value: id });
  }

  ty(this: Pinned<Mentioned>, id: TypeId): void {
    "use inline";
    this.record({ kind: MentionKind.Type, value: id });
  }

  file(this: Pinned<Mentioned>, file: FileId): void {
    "use inline";
    const more = this.isNear(file);
    this.isFound ||= more;
  }
}

/** True if tsgo detects a cycle that comes back to `q`. See `Checker.closeRingFrom`. */
export function isGuarded(q: Query): boolean {
  "use inline";
  return !(q.kind === QueryKind.TypeNode || q.kind === QueryKind.Cond || q.kind === QueryKind.InferredConstraint);
}

function queryDiscriminant(self: Query): int {
  return self.kind;
}

/** Returns the file whose syntax the key refers to, or `null` if the key is a type or a signature. */
export function queryFileThatNamesIt(self: Query): FileId | null {
  "use inline";
  switch (self.kind) {
    case QueryKind.AliasTarget:
      return self.value.file;
    case QueryKind.WriteType:
      return self.first;
    case QueryKind.Cond:
      return null;
    default:
      return querySyntax(self);
  }
}

export function querySyntax(self: Query): FileId | null {
  switch (self.kind) {
    case QueryKind.Expr:
      return self.first;
    case QueryKind.ExprInFlowLoop:
      return self.first;
    case QueryKind.Call:
      return self.first;
    case QueryKind.LiteralProp:
      return self.first;
    case QueryKind.Return:
      return self.first;
    case QueryKind.ReturnAtFirstLook:
      return self.first;
    case QueryKind.Pat:
      return self.first;
    case QueryKind.ParameterSymbol:
      return self.first;
    case QueryKind.InitializerIsUndefined:
      return self.first;
    case QueryKind.TypeNode:
      return self.first;
    case QueryKind.Cond:
      return self.first;
    case QueryKind.Enum:
      return self.first;
    case QueryKind.Symbol:
      return self.value.file;
    case QueryKind.Declared:
      return self.value.file;
    case QueryKind.Bases:
      return self.value.file;
    case QueryKind.BaseConstructor:
      return self.value.file;
    case QueryKind.Variances:
      return self.value.file;
    case QueryKind.ReturnOfSignature:
    case QueryKind.Shape:
    case QueryKind.Properties:
    case QueryKind.Constraint:
    case QueryKind.InferredConstraint:
    case QueryKind.MappedProp:
    case QueryKind.TypeArguments:
    case QueryKind.AliasTarget:
    case QueryKind.WriteType:
    case QueryKind.Comparison:
      return null;
  }
}

/** `ContextualInfo` */
export class ContextualInfo implements Value {
  constructor(
    readonly file: FileId,
    readonly node: ExprId,
    /** `null` for `pushCachedContextualType` of a node without a contextual type. */
    readonly t: TypeId | null,
    readonly isCache: boolean,
    /** See `Checker.areLiteralsAroundPushed`. */
    readonly areLiteralsAroundPushed: boolean | null,
  ) {}

  withAreLiteralsAroundPushed(value: boolean | null): ContextualInfo {
    "use inline";
    return new ContextualInfo(this.file, this.node, this.t, this.isCache, /* areLiteralsAroundPushed */ value);
  }
}

/** `InferenceContextInfo` */
export class InferenceContextInfo implements Value {
  constructor(
    readonly file: FileId,
    readonly node: ExprId,
    /**
     * `null` for `pushInferenceContext(node, nil)`. Boxed because it's moved back and forth
     * between here and the code that works on it.
     */
    readonly context: Pinned<Inference> | null,
  ) {}

  withContext(value: Pinned<Inference> | null): InferenceContextInfo {
    "use inline";
    return new InferenceContextInfo(this.file, this.node, value);
  }
}

/** The result of an `enter` call. */
export const enum EnterOutcome {
  Entered,
  /** Out of time, stack or depth, or a cycle that tsgo detects, defers or never runs into. */
  Rejected,
}

/** `Checker.currentNode` */
export const enum CurrentNodeKind {
  Expr,
  TypeNode,
  Node,
}
export type CurrentNode =
  | { readonly kind: CurrentNodeKind.Expr; readonly first: FileId; readonly second: ExprId }
  | { readonly kind: CurrentNodeKind.TypeNode; readonly first: FileId; readonly second: TypeNodeId }
  | { readonly kind: CurrentNodeKind.Node; readonly first: FileId; readonly second: Node };

/** What `markTaintedFrom` sets on a `QueryFrame`. */
export class Marks implements Value {
  constructor(
    /** A query it made re-entered an entry below it. */
    readonly tainted: boolean,
    /**
     * Its diagnostics are dropped because the result depends on a cycle, a speculative evaluation
     * or a provisional type, and will be recomputed.
     */
    readonly dropsReported: boolean,
  ) {}

  withTainted(value: boolean): Marks {
    "use inline";
    return new Marks(value, this.dropsReported);
  }

  withDropsReported(value: boolean): Marks {
    "use inline";
    return new Marks(this.tainted, value);
  }

  static default(): Marks {
    return new Marks(false, false);
  }

  static new(tainted: boolean, dropsReported: boolean): Marks {
    "use inline";
    return new Marks(tainted, dropsReported);
  }

  static both(): Marks {
    return new Marks(true, true);
  }
}

/**
 * The frames that have both marks because `markTaintedFrom` gave them to every frame from one up, and those
 * that `taintFrom` has marked in the same way.
 */
export class FullyMarked implements Value {
  constructor(
    readonly withBothMarks: Inline<Pinned<RangesInProgress>>,
    readonly taintedByIncompleteFlow: Inline<Pinned<RangesInProgress>>,
    /**
     * The frames in `taintedByIncompleteFlow` that aren't marked, in ascending order: their positions and serial
     * numbers.
     */
    readonly leftOut: Inline<Pinned<Vec<[usize, u64]>>>,
    /** The same for those that are no longer left out. The next call that marks frames from there or below marks them. */
    readonly toMark: Inline<Pinned<Vec<[usize, u64]>>>,
    /** No frame below this position is tainted. */
    public lowestTainted: usize,
    /** No frame below this position has `incompleteFlow`. */
    public lowestIncompleteFlow: usize,
  ) {}

  static default(): FullyMarked {
    "use inline";
    return new FullyMarked(RangesInProgress.default(), RangesInProgress.default(), new Vec<[usize, u64]>(), new Vec<[usize, u64]>(), 0, 0);
  }

  /** Gives both marks to every frame from `from` up that isn't known to have them. */
  markFrom(this: Pinned<FullyMarked>, frames: Lasting<QueryFrame[]>, from: usize): void {
    const unmarked = pinned(new Vec<[usize, usize]>(64));
    this.withBothMarks.addFrom(frames, from, new_ => {
      unmarked.push(new_);
    });
    for (const [from2, to] of unmarked.all()) {
      for (let i = from2; i < to; i++) frames[i] = frames[i].withMarks(Marks.both());
    }
    this.lowestTainted = Math.min(this.lowestTainted, from);
  }

  /**
   * Marks every frame from `from` up that isn't known to be marked, except those that `isLeftOut` is true of. Call
   * `endLeavingOutFrom` when it's no longer true of one of them.
   */
  taintByIncompleteFlowFrom(
    this: Pinned<FullyMarked>,
    frames: Lasting<QueryFrame[]>,
    from: usize,
    isLeftOut: (at: usize) => boolean,
  ): void {
    const { leftOut, toMark } = this;
    for (; leftOut.length > 0; leftOut.length--) {
      const last = leftOut.room[leftOut.length - 1];
      if (!isOnStack(frames, last)) continue;
      if (last[0] < from || isLeftOut(last[0])) break;
      taintByIncompleteFlow(frames, last[0]);
    }
    for (; toMark.length > 0; toMark.length--) {
      const last = toMark.room[toMark.length - 1];
      if (!isOnStack(frames, last)) continue;
      if (last[0] < from) break;
      if (isLeftOut(last[0]))
        leftOut.insert(
          partitionPoint(leftOut.all(), 0, leftOut.length, it => it[0] < last[0]),
          last,
        );
      else taintByIncompleteFlow(frames, last[0]);
    }
    const unmarked = pinned(new Vec<[usize, usize]>(64));
    this.taintedByIncompleteFlow.addFrom(frames, from, new_ => {
      unmarked.push(new_);
    });
    const known = leftOut.length;
    for (let part = unmarked.length; part > 0; part--) {
      const [from2, to] = unmarked.room[part - 1];
      for (let at = from2; at < to; at++) {
        if (isLeftOut(at)) leftOut.push([at, frames[at].serial]);
        else taintByIncompleteFlow(frames, at);
      }
    }
    if (known > 0 && known < leftOut.length && leftOut.room[known][0] < leftOut.room[known - 1][0])
      sharedSortUnstableByKey<[usize, u64], usize>(leftOut.all(), it => it[0], orderOf);
    this.lowestTainted = Math.min(this.lowestTainted, from);
    this.lowestIncompleteFlow = Math.min(this.lowestIncompleteFlow, from);
  }

  /** True if a frame from `from` up may be left out. */
  mayLeaveOutFrom(this: Pinned<FullyMarked>, from: usize): boolean {
    "use inline";
    return this.leftOut.length > 0 && this.leftOut.room[this.leftOut.length - 1][0] >= from;
  }

  /** Call when no frame from `from` up is left out any longer. */
  endLeavingOutFrom(this: Pinned<FullyMarked>, frames: Lasting<QueryFrame[]>, from: usize): void {
    const { leftOut, toMark } = this;
    while (toMark.length > 0 && !isOnStack(frames, toMark.room[toMark.length - 1])) toMark.length--;
    for (const it of leftOut.drainFrom(partitionPoint(leftOut.all(), 0, leftOut.length, other => other[0] < from))) {
      if (isOnStack(frames, it))
        toMark.insert(
          partitionPoint(toMark.all(), 0, toMark.length, other => other[0] < it[0]),
          it,
        );
    }
  }

  taint(this: Pinned<FullyMarked>, frames: Lasting<QueryFrame[]>, at: usize): void {
    "use inline";
    frames[at] = frames[at].withMarks(frames[at].marks.withTainted(true));
    this.lowestTainted = Math.min(this.lowestTainted, at);
  }

  /** Returns the position of the outermost tainted frame. A frame that's pushed as tainted is above a tainted one. */
  outermostTainted(this: Pinned<FullyMarked>, frames: Lasting<QueryFrame[]>): usize | null {
    const above: Lasting<QueryFrame[]> = this.lowestTainted <= frames.length ? subarray(frames, this.lowestTainted) : [];
    const tainted = positionFrom(0, above.length, i => above[i].marks.tainted);
    this.lowestTainted = tainted !== null ? this.lowestTainted + tainted : Math.max(this.lowestTainted, frames.length);
    return tainted !== null ? this.lowestTainted : null;
  }

  /**
   * Returns the position of the outermost frame that has `incompleteFlow`. A frame that's pushed with it is above
   * another one.
   */
  outermostWithIncompleteFlow(this: Pinned<FullyMarked>, frames: Lasting<QueryFrame[]>): usize | null {
    let at = this.lowestIncompleteFlow;
    while (at < frames.length && !frames[at].incompleteFlow) at++;
    this.lowestIncompleteFlow = at;
    return at < frames.length ? at : null;
  }
}

function taintByIncompleteFlow(frames: Lasting<QueryFrame[]>, at: usize): void {
  "use inline";
  frames[at] = frames[at].withMarks(frames[at].marks.withTainted(true));
  frames[at] = frames[at].withIncompleteFlow(true);
}

function isOnStack(frames: Lasting<QueryFrame[]>, it: [usize, u64]): boolean {
  "use inline";
  return it[0] < frames.length && frames[it[0]].serial === it[1];
}

export function marksDropReported(self: Ref<Marks>): void {
  self.value = self.value.withDropsReported(true);
}

export function marksClearTainted(self: Ref<Marks>, fullyMarked: Pinned<FullyMarked>): void {
  "use inline";
  self.value = self.value.withTainted(false);
  fullyMarked.withBothMarks.clear();
  fullyMarked.taintedByIncompleteFlow.clear();
  fullyMarked.leftOut.length = 0;
  fullyMarked.toMark.length = 0;
}

export function marksSetDropsReported(self: Ref<Marks>, drops: boolean, fullyMarked: Pinned<FullyMarked>): void {
  "use inline";
  if (self.value.dropsReported && !drops) fullyMarked.withBothMarks.clear();
  self.value = self.value.withDropsReported(drops);
}

/** Metadata for an entry of `Checker.stack`. */
export class QueryFrame implements Value {
  constructor(
    /** A number unique to this query. */
    readonly serial: u64,
    /** `instantiationDepth` when it was pushed. */
    readonly entryDepth: u32,
    readonly marks: Marks,
    /** It `isResolution`, and is part of a cycle of resolutions. See `markCycleFrom`. */
    readonly circular: boolean,
    /** The length of `Checker.reported` when it was pushed. Later entries belong to it. */
    readonly reportedFrom: u32,
    /** Its index in `Checker.inProgress`. */
    readonly class_: u32,
    /** What `Checker.inProgress` held for its class when it was pushed: the next entry of the class further down. */
    readonly nextOfClass: u32,
    /** `typeResolutionHasProperty`: this checker has cached a result for the same query since the frame was pushed. */
    readonly hasResult: boolean,
    /** Non-cacheable because an incomplete flow-loop type was read (`taintFrom`). */
    readonly incompleteFlow: boolean,
    /**
     * It's a `Query.Expr`, and a nested visit of the expression has stored its type since the
     * frame was pushed. Every later visit is a cache hit, which reports nothing.
     */
    readonly isStoredByNestedVisit: boolean,
    /**
     * It's a `Query.Expr` or a `Query.LiteralProp`, and has read members from `anonymousMembersInPlace`.
     * `checkExpression` doesn't store anything, and the next visit sees whatever members exist by then, so no
     * type is stored here either. Not set if there's no next visit, see `noteMembersInPlaceReadAbove`.
     */
    readonly hasReadMembersInPlace: boolean,
    /** The next visit gets another type for a name that was read under it. See `noteUnassignedType`. */
    readonly hasReadUnassignedType: boolean,
    /** The next visit doesn't report it again. See `keepErrorsAboutUnassignedType`. */
    readonly keepsReported: boolean,
    /** Something was reported while it was the innermost one. */
    readonly hasReported: boolean,
    /** It's `leftFrame`, and something that was reported under it hadn't been discarded when it was left. */
    readonly isLeftWithErrors: boolean,
    /**
     * `getNarrowableTypeForReference` reached `isConstraintPosition` under it, so whether the
     * constraints are substituted depends on the check mode and the contextual type. See `isRechecked`.
     */
    readonly maySubstituteConstraints: boolean,
    /**
     * It's the `Query.Expr` under which `getQuickTypeOfExpression` runs. That isn't a
     * `checkExpression`, so `c.currentNode` doesn't change.
     */
    readonly isQuickType: boolean,
    /** `Checker.currentSourceElement` when it was pushed. */
    readonly sourceElement: CurrentNode | null,
    /** `Task.heldBack` when it was pushed, for `Stored.since`. */
    readonly heldBack: u64,
  ) {}

  withHasReported(value: boolean): QueryFrame {
    "use inline";
    return new QueryFrame(
      this.serial,
      this.entryDepth,
      this.marks,
      this.circular,
      this.reportedFrom,
      this.class_,
      this.nextOfClass,
      this.hasResult,
      this.incompleteFlow,
      this.isStoredByNestedVisit,
      this.hasReadMembersInPlace,
      this.hasReadUnassignedType,
      this.keepsReported,
      /* hasReported */ value,
      this.isLeftWithErrors,
      this.maySubstituteConstraints,
      this.isQuickType,
      this.sourceElement,
      this.heldBack,
    );
  }

  withMarks(value: Marks): QueryFrame {
    "use inline";
    return new QueryFrame(
      this.serial,
      this.entryDepth,
      /* marks */ value,
      this.circular,
      this.reportedFrom,
      this.class_,
      this.nextOfClass,
      this.hasResult,
      this.incompleteFlow,
      this.isStoredByNestedVisit,
      this.hasReadMembersInPlace,
      this.hasReadUnassignedType,
      this.keepsReported,
      this.hasReported,
      this.isLeftWithErrors,
      this.maySubstituteConstraints,
      this.isQuickType,
      this.sourceElement,
      this.heldBack,
    );
  }

  withIncompleteFlow(value: boolean): QueryFrame {
    "use inline";
    return new QueryFrame(
      this.serial,
      this.entryDepth,
      this.marks,
      this.circular,
      this.reportedFrom,
      this.class_,
      this.nextOfClass,
      this.hasResult,
      /* incompleteFlow */ value,
      this.isStoredByNestedVisit,
      this.hasReadMembersInPlace,
      this.hasReadUnassignedType,
      this.keepsReported,
      this.hasReported,
      this.isLeftWithErrors,
      this.maySubstituteConstraints,
      this.isQuickType,
      this.sourceElement,
      this.heldBack,
    );
  }

  withIsLeftWithErrors(value: boolean): QueryFrame {
    "use inline";
    return new QueryFrame(
      this.serial,
      this.entryDepth,
      this.marks,
      this.circular,
      this.reportedFrom,
      this.class_,
      this.nextOfClass,
      this.hasResult,
      this.incompleteFlow,
      this.isStoredByNestedVisit,
      this.hasReadMembersInPlace,
      this.hasReadUnassignedType,
      this.keepsReported,
      this.hasReported,
      /* isLeftWithErrors */ value,
      this.maySubstituteConstraints,
      this.isQuickType,
      this.sourceElement,
      this.heldBack,
    );
  }

  withHasResult(value: boolean): QueryFrame {
    "use inline";
    return new QueryFrame(
      this.serial,
      this.entryDepth,
      this.marks,
      this.circular,
      this.reportedFrom,
      this.class_,
      this.nextOfClass,
      /* hasResult */ value,
      this.incompleteFlow,
      this.isStoredByNestedVisit,
      this.hasReadMembersInPlace,
      this.hasReadUnassignedType,
      this.keepsReported,
      this.hasReported,
      this.isLeftWithErrors,
      this.maySubstituteConstraints,
      this.isQuickType,
      this.sourceElement,
      this.heldBack,
    );
  }

  withClass(value: u32): QueryFrame {
    "use inline";
    return new QueryFrame(
      this.serial,
      this.entryDepth,
      this.marks,
      this.circular,
      this.reportedFrom,
      /* class_ */ value,
      this.nextOfClass,
      this.hasResult,
      this.incompleteFlow,
      this.isStoredByNestedVisit,
      this.hasReadMembersInPlace,
      this.hasReadUnassignedType,
      this.keepsReported,
      this.hasReported,
      this.isLeftWithErrors,
      this.maySubstituteConstraints,
      this.isQuickType,
      this.sourceElement,
      this.heldBack,
    );
  }

  withNextOfClass(value: u32): QueryFrame {
    "use inline";
    return new QueryFrame(
      this.serial,
      this.entryDepth,
      this.marks,
      this.circular,
      this.reportedFrom,
      this.class_,
      /* nextOfClass */ value,
      this.hasResult,
      this.incompleteFlow,
      this.isStoredByNestedVisit,
      this.hasReadMembersInPlace,
      this.hasReadUnassignedType,
      this.keepsReported,
      this.hasReported,
      this.isLeftWithErrors,
      this.maySubstituteConstraints,
      this.isQuickType,
      this.sourceElement,
      this.heldBack,
    );
  }

  withCircular(value: boolean): QueryFrame {
    "use inline";
    return new QueryFrame(
      this.serial,
      this.entryDepth,
      this.marks,
      /* circular */ value,
      this.reportedFrom,
      this.class_,
      this.nextOfClass,
      this.hasResult,
      this.incompleteFlow,
      this.isStoredByNestedVisit,
      this.hasReadMembersInPlace,
      this.hasReadUnassignedType,
      this.keepsReported,
      this.hasReported,
      this.isLeftWithErrors,
      this.maySubstituteConstraints,
      this.isQuickType,
      this.sourceElement,
      this.heldBack,
    );
  }

  withHasReadUnassignedType(value: boolean): QueryFrame {
    "use inline";
    return new QueryFrame(
      this.serial,
      this.entryDepth,
      this.marks,
      this.circular,
      this.reportedFrom,
      this.class_,
      this.nextOfClass,
      this.hasResult,
      this.incompleteFlow,
      this.isStoredByNestedVisit,
      this.hasReadMembersInPlace,
      /* hasReadUnassignedType */ value,
      this.keepsReported,
      this.hasReported,
      this.isLeftWithErrors,
      this.maySubstituteConstraints,
      this.isQuickType,
      this.sourceElement,
      this.heldBack,
    );
  }

  withKeepsReported(value: boolean): QueryFrame {
    "use inline";
    return new QueryFrame(
      this.serial,
      this.entryDepth,
      this.marks,
      this.circular,
      this.reportedFrom,
      this.class_,
      this.nextOfClass,
      this.hasResult,
      this.incompleteFlow,
      this.isStoredByNestedVisit,
      this.hasReadMembersInPlace,
      this.hasReadUnassignedType,
      /* keepsReported */ value,
      this.hasReported,
      this.isLeftWithErrors,
      this.maySubstituteConstraints,
      this.isQuickType,
      this.sourceElement,
      this.heldBack,
    );
  }

  withIsStoredByNestedVisit(value: boolean): QueryFrame {
    "use inline";
    return new QueryFrame(
      this.serial,
      this.entryDepth,
      this.marks,
      this.circular,
      this.reportedFrom,
      this.class_,
      this.nextOfClass,
      this.hasResult,
      this.incompleteFlow,
      /* isStoredByNestedVisit */ value,
      this.hasReadMembersInPlace,
      this.hasReadUnassignedType,
      this.keepsReported,
      this.hasReported,
      this.isLeftWithErrors,
      this.maySubstituteConstraints,
      this.isQuickType,
      this.sourceElement,
      this.heldBack,
    );
  }

  withIsQuickType(value: boolean): QueryFrame {
    "use inline";
    return new QueryFrame(
      this.serial,
      this.entryDepth,
      this.marks,
      this.circular,
      this.reportedFrom,
      this.class_,
      this.nextOfClass,
      this.hasResult,
      this.incompleteFlow,
      this.isStoredByNestedVisit,
      this.hasReadMembersInPlace,
      this.hasReadUnassignedType,
      this.keepsReported,
      this.hasReported,
      this.isLeftWithErrors,
      this.maySubstituteConstraints,
      /* isQuickType */ value,
      this.sourceElement,
      this.heldBack,
    );
  }

  withHasReadMembersInPlace(value: boolean): QueryFrame {
    "use inline";
    return new QueryFrame(
      this.serial,
      this.entryDepth,
      this.marks,
      this.circular,
      this.reportedFrom,
      this.class_,
      this.nextOfClass,
      this.hasResult,
      this.incompleteFlow,
      this.isStoredByNestedVisit,
      /* hasReadMembersInPlace */ value,
      this.hasReadUnassignedType,
      this.keepsReported,
      this.hasReported,
      this.isLeftWithErrors,
      this.maySubstituteConstraints,
      this.isQuickType,
      this.sourceElement,
      this.heldBack,
    );
  }

  withMaySubstituteConstraints(value: boolean): QueryFrame {
    "use inline";
    return new QueryFrame(
      this.serial,
      this.entryDepth,
      this.marks,
      this.circular,
      this.reportedFrom,
      this.class_,
      this.nextOfClass,
      this.hasResult,
      this.incompleteFlow,
      this.isStoredByNestedVisit,
      this.hasReadMembersInPlace,
      this.hasReadUnassignedType,
      this.keepsReported,
      this.hasReported,
      this.isLeftWithErrors,
      /* maySubstituteConstraints */ value,
      this.isQuickType,
      this.sourceElement,
      this.heldBack,
    );
  }
}

/** Which diagnostics of a file `checkFile` computes. */
export const enum Requested {
  /** `GetSyntacticDiagnostics`: the diagnostics of the parser and the scanner. */
  Syntactic,
  /**
   * The same, for a caller that then requests the types it needs, as typescript-eslint and tsgolint do,
   * and doesn't read diagnostics. A file that `hasTypesThatDependOnOrder` is checked in full, as
   * under `All`. If it's too large for control flow analysis (TS2563), that check turns the analysis off
   * one block at a time and stores the types of everything else before any rule requests them.
   */
  Types,
  /** `GetDeclarationDiagnostics` alone. The declaration transformer queries the checker only about what the file exports. */
  Declaration,
  /** `GetSyntacticDiagnostics`, `getBindAndCheckDiagnostics` and `GetDeclarationDiagnostics`. */
  All,
  /** `Syntactic`, and every diagnostic of class `EarlyError`. It computes no type. */
  EarlyErrors,
}

/** The ancestors of a node at which `conditionalFlowTypeOfType` finds nothing. */
export class FlowTypeSkip implements Value {
  constructor(
    /** The highest of them, or the node itself. */
    readonly below: Node,
    /** The highest type node among them. `NONE` if there's none. */
    readonly node: TypeNodeId,
    /** True if an odd number of them are parameters. */
    readonly flipsVariance: boolean,
  ) {}

  withNode(value: TypeNodeId): FlowTypeSkip {
    "use inline";
    return new FlowTypeSkip(this.below, value, this.flipsVariance);
  }

  withFlipsVariance(value: boolean): FlowTypeSkip {
    "use inline";
    return new FlowTypeSkip(this.below, this.node, value);
  }
}

const RECENT_THISLESS_MEMBERS: usize = 128;

const NO_MEMBER: Sym = new Sym(0xffffffff, SYMBOL_ID_NONE);

export class ThislessMembers implements Value {
  constructor(
    readonly known: Inline<Pinned<HashMap<Sym, boolean, typeof OfSym>>>,
    public recent: Lasting<[Sym, boolean][]>,
  ) {}

  static default(): ThislessMembers {
    "use inline";
    return new ThislessMembers(HashMap.default2(OfSym), filled(128, [NO_MEMBER, false]));
  }

  get(this: Pinned<ThislessMembers>, member: Sym): boolean | null {
    const at = member.id % RECENT_THISLESS_MEMBERS;
    if (!this.recent[at][0].equals(member)) {
      const equals = this.known.find(member);
      if (equals === null) return null;
      this.recent[at] = [member, this.known.rows.values.room[equals]];
    }
    return this.recent[at][1];
  }

  insert(this: Pinned<ThislessMembers>, member: Sym, isThisless: boolean): void {
    "use inline";
    this.recent[member.id % RECENT_THISLESS_MEMBERS] = [member, isThisless];
    this.known.insert(member, isThisless);
  }

  retain(this: Pinned<ThislessMembers>, isKept: (a: Sym, b: Ref<boolean>) => boolean): void {
    "use inline";
    this.recent = filled(128, [NO_MEMBER, false]);
    this.known.retain(isKept);
  }

  len(this: Pinned<ThislessMembers>): usize {
    return this.known.rows.keys.length;
  }
}

const RECENT_SYMBOL_TYPES: usize = 0x200;

class RecentSymbolType implements Value {
  constructor(
    readonly symbol: Sym,
    /** `View.snapshotOf` the symbol's file when it was looked up. */
    readonly snapshot: u32,
    /** `RecentSymbolTypes.visit` at that time. */
    readonly visit: u32,
    readonly ty: TypeId,
  ) {}

  withVisit(value: u32): RecentSymbolType {
    "use inline";
    return new RecentSymbolType(this.symbol, this.snapshot, /* visit */ value, this.ty);
  }
}

/**
 * FOR SPEED. What `Program.symbolTypes` has returned for symbols of files that the task isn't visiting. It returns the
 * same again during the visit, as long as the task sees the same commits in the symbol's file.
 */
export class RecentSymbolTypes implements Value {
  constructor(
    public entries: Lasting<RecentSymbolType[]>,
    /** Counts the visits, from 1 on. */
    public visit: u32,
  ) {}

  /** In the room of one that nothing uses any more */
  static after(last: Pinned<RecentSymbolTypes> | undefined): RecentSymbolTypes {
    if (last !== undefined) return new RecentSymbolTypes(last.entries, (last.visit + 1) >>> 0);
    const free = new RecentSymbolType(/* symbol */ NO_MEMBER, /* snapshot */ 0, /* visit */ 0, TYPE_ID_NEVER);
    return new RecentSymbolTypes(filled(512, free), 1);
  }

  beginVisit(this: Pinned<RecentSymbolTypes>): void {
    this.visit = (this.visit + 1) >>> 0;
  }

  static indexOf(symbol: Sym): usize {
    "use inline";
    const mixed = (symbol.id ^ Math.imul(symbol.file, 0x9e3779b1)) >>> 0;
    return mixed % RECENT_SYMBOL_TYPES;
  }

  get(this: Pinned<RecentSymbolTypes>, symbol: Sym, snapshot: u32): TypeId | null {
    "use inline";
    const entry = this.entries[RecentSymbolTypes.indexOf(symbol)];
    const isKnown = entry.symbol.equals(symbol) && entry.snapshot === snapshot && entry.visit === this.visit;
    return isKnown ? entry.ty : null;
  }

  put(this: Pinned<RecentSymbolTypes>, symbol: Sym, snapshot: u32, ty: TypeId): void {
    this.entries[RecentSymbolTypes.indexOf(symbol)] = new RecentSymbolType(symbol, snapshot, this.visit, ty);
  }

  forget(this: Pinned<RecentSymbolTypes>, symbol: Sym): void {
    "use inline";
    const at = RecentSymbolTypes.indexOf(symbol);
    this.entries[at] = this.entries[at].withVisit(0);
  }
}

/** How many entries of `Checker.stack` are searched before `StackIndex` is brought up to date. */
const FRAMES_BEFORE_INDEX: usize = 64;

/** Positions on `Checker.stack`, in ascending order, for searches that would go through most of it. */
export class StackIndex implements Value {
  constructor(
    /** `isResolution` */
    readonly resolutions: Inline<Pinned<Vec<usize>>>,
    /** `hasMembersInPlaceBeforeResult` */
    readonly withMembersInPlace: Inline<Pinned<Vec<usize>>>,
    /** How many entries were on the stack when it was last brought up to date. */
    public len: usize,
    /** `QueryFrame.serial` of the innermost query at that time. A query pushed since has a higher one. */
    public innermost: u64,
  ) {}

  static default(): StackIndex {
    "use inline";
    return new StackIndex(/* resolutions */ new Vec<usize>(), /* withMembersInPlace */ new Vec<usize>(), /* len */ 0, /* innermost */ 0n);
  }

  /** Looks at the entries that were pushed since the last time. */
  bringUpToDate(
    this: Pinned<StackIndex>,
    frames: Lasting<QueryFrame[]>,
    isResolution: (a: usize) => boolean,
    hasMembersInPlace: (a: usize) => boolean,
  ): void {
    const innermost: u64 = frames.length > 0 ? frames[frames.length - 1].serial : 0n;
    if (innermost === this.innermost && frames.length === this.len) return;
    const bottom = subarray(frames, 0, Math.min(this.len, frames.length));
    const kept = partitionPoint(bottom, 0, bottom.length, (frame): boolean => frame.serial <= this.innermost);
    const all: Lasting<Pinned<Vec<usize>>[]> = [this.resolutions, this.withMembersInPlace];
    for (const positions of all) {
      positions.truncate(partitionPoint(positions.room, 0, positions.length, (given): boolean => given < kept));
    }
    const end = frames.length;
    for (let item = kept; item < end; item++) {
      if (!isResolution(item)) continue;
      this.resolutions.push(item);
    }
    const framesEnd = frames.length;
    for (let item = kept; item < framesEnd; item++) {
      if (!hasMembersInPlace(item)) continue;
      this.withMembersInPlace.push(item);
    }
    this.len = frames.length;
    this.innermost = innermost;
  }

  firstResolutionFrom(this: Pinned<StackIndex>, from: usize, height: usize): usize {
    "use inline";
    const at = partitionPoint(this.resolutions.room, 0, this.resolutions.length, (given): boolean => given < from);
    return at < this.resolutions.length ? this.resolutions.room[at] : height;
  }

  hasMembersInPlace(this: Pinned<StackIndex>, positions: [usize, usize]): boolean {
    "use inline";
    const at = partitionPoint(this.withMembersInPlace.room, 0, this.withMembersInPlace.length, (given): boolean => given < positions[0]);
    return at < this.withMembersInPlace.length && this.withMembersInPlace.room[at] < positions[1];
  }
}

function outermostRangesIsEmpty(self: Pinned<Vec<[FileId, u32, u32]>>): boolean {
  return self.length === 0;
}

function outermostRangesClear(self: Pinned<Vec<[FileId, u32, u32]>>): void {
  self.length = 0;
}

/** Returns how many of the ranges `isBefore` is true of. */
function outermostRangesCountBefore(self: Pinned<Vec<[FileId, u32, u32]>>, isBefore: (a: [FileId, u32]) => boolean): usize {
  "use inline";
  return partitionPoint(self.room, 0, self.length, (given: [FileId, u32, u32]): boolean => {
    const file = given[0];
    const start = given[1];
    return isBefore([file, start]);
  });
}

/** True if the range of text from `start` to `end` is inside one of the ranges. */
function outermostRangesContains(self: Pinned<Vec<[FileId, u32, u32]>>, given: [FileId, u32, u32]): boolean {
  const file = given[0];
  const start = given[1];
  const end = given[2];
  // Of the ranges that don't start behind `start`, the last one ends last.
  const to = outermostRangesCountBefore(self, (it: [FileId, u32]): boolean => {
    const x = it[1];
    return (fileIdCmp(it[0], file) || orderOf(x, start)) <= 0;
  });
  const outer: [FileId, u32, u32] | null = to > 0 ? self.room[to - 1] : null;
  return outer !== null && outer[0] === file && end <= outer[2];
}

function outermostRangesAdd(self: Pinned<Vec<[FileId, u32, u32]>>, range: [FileId, u32, u32]): void {
  if (outermostRangesContains(self, range)) return;
  const file = range[0];
  const start = range[1];
  const end = range[2];
  const at: usize = outermostRangesCountBefore(self, (it: [FileId, u32]): boolean => {
    const x = it[1];
    return (fileIdCmp(it[0], file) || orderOf(x, start)) < 0;
  });
  const behind = positionFrom(at, self.length, i => {
    const it = self.room[i];
    return it[0] !== file || end < it[2];
  });
  const inside = behind ?? self.length - at;
  self.cut(at, at + inside);
  self.insert(at, range);
}

/** See `Checker.cachedInCycles`. */
export const enum CachedInCycleKind {
  Expr,
  /** A member of an object literal. */
  Member,
}
export type CachedInCycle =
  { readonly kind: CachedInCycleKind.Expr; readonly value: ExprId } | { readonly kind: CachedInCycleKind.Member; readonly value: PropId };

/**
 * Returns the thread's stack pointer minus a constant. Only the difference between two results is
 * used. `StackCheck` reads the register rather than the address of a local, because under a
 * sanitizer that detects use after return, locals whose address is taken aren't on the stack at all.
 */
export function stackPointer(): usize {
  "use inline";
  // Without a bound, `remaining` counts from address 0.
  return remaining(stackCheckDefault());
}

export function moduleTrees(self: Checker, file: FileId): ModuleTrees {
  "use inline";
  const visitedTrees = self.visitedTrees;
  if (visitedTrees[1] !== null) {
    const visited = visitedTrees[0];
    const trees = visitedTrees[1];
    if (visited === file) return trees;
  }
  return lookUpTrees(self, file);
}

function lookUpTrees(self: Checker, file: FileId): ModuleTrees {
  "use noinline";
  return treesOfAnyFile(self, file);
}

/** FOR SPEED: `moduleTrees` where `file` is rarely the visited one. */
export function treesOfAnyFile(self: Checker, file: FileId): ModuleTrees {
  "use inline";
  return self.modules[file].trees();
}

/** Call where `task` begins to visit `file`. */
export function noteVisitedTrees(self: Checker, file: FileId): void {
  self.visitedTrees = [file, lookUpTrees(self, file)];
}

export function checkerHir(self: Checker, file: FileId): Pinned<FileInInArena> {
  "use inline";
  return moduleTrees(self, file).hir;
}

export function checkerBound(self: Checker, file: FileId): Pinned<BoundInInArena> {
  "use inline";
  return moduleTrees(self, file).bound;
}

export function data(self: Checker, ty: TypeId): Pinned<Held> {
  return checkerTypes(self).get(ty);
}

/** A view of the published types plus the task-local ones, which is everything the task sees. */
export function checkerTypes(self: Checker): Types {
  return Types.new(self.p.types, self.task.own);
}

export function atoms(self: Checker): Atoms {
  "use inline";
  return Atoms.new(self.p.files.atoms, self.task.own);
}

export function intern(self: Checker, data: Pinned<Held>): TypeId {
  return checkerTypes(self).intern(data);
}

/** `intern` for a type with lists, which are copied to the arena only if the type is new. */
export function internKey(self: Checker, key: TypeKey): TypeId {
  return checkerTypes(self).internKey(key);
}

/** `internKey`. For `firstRequest`, see `Types.asFirstRequest`. */
export function internKeyAs(self: Checker, key: TypeKey, firstRequest: FirstRequest): TypeId {
  "use inline";
  const types = checkerTypes(self);
  return types.asFirstRequest(firstRequest, () => types.internKey(key));
}

/** Copies `items` into the arena, to store in a type, a signature or a table value. */
export function list<T_>(self: Checker, items: Lasting<T_[]>): Lasting<T_[]> {
  "use inline";
  return arenaBoxCopyFromSliceIn<T_>(items);
}

export function checkerListOf(self: Checker, items: Pinned<Vec<Pinned<Prop>>>): Lasting<Pinned<Prop>[]> {
  "use inline";
  return arenaBoxFromIterIn(items);
}

function checkerBoxed(self: Checker, value: Pinned<Shape>): Pinned<Shape> {
  return arenaBoxNewIn<Pinned<Shape>>(value);
}

/** `IndexInfo.components` */
export function indexComponents(self: Checker, id: ComponentsId): Lasting<IndexComponent[]> {
  return checkerTypes(self).components(id);
}

/** Returns the type parameter `tp` of `file`, as declared. */
export function typeParam(self: Checker, file: FileId, tp: TypeParamId): TypeId {
  "use inline";
  const at = tp % RECENT_TYPE_PARAMS;
  const pair = self.recentTypeParams[at][0];
  if (pair[0] === file && pair[1] === tp) return self.recentTypeParams[at][1];
  const declared = self.p.declaredTypeParams.get(self.task, [file, tp]) ?? internTypeParam(self, file, tp);
  self.recentTypeParams[at] = [[file, tp], declared];
  return declared;
}

function internTypeParam(self: Checker, file: FileId, tp: TypeParamId): TypeId {
  "use noinline";
  // `getDeclaredTypeOfTypeParameter(getSymbolOfDeclaration(tp))`: the declarations of a class
  // or an interface declare their type parameters in `symbol.Members`, so type parameters
  // with the same name are one symbol and one type.
  const bound = checkerBound(self, file);
  const files = self.files;
  const at = bound.typeParamScope[tp];
  const scope = at < bound.scopes.length ? bound.scopes[at] : null;
  const scopeKind = scope !== null ? scope.kind : null;
  const declarations =
    scopeKind !== null && (scopeKind.kind === ScopeKindTag.Class || scopeKind.kind === ScopeKindTag.Interface)
      ? files.declsOf(files.sym(file, bound.typeParamSymbol[tp]))
      : listDefault<[FileId, Decl]>();
  const all = listDeref<[FileId, Decl]>(declarations);
  let found: [u32, u32] | null = null;
  for (const [of, declaration] of all) {
    const fileId: [FileId, TypeParamId] | null = declaration.kind === DeclKind.TypeParam ? [of, declaration.value] : null;
    if (fileId !== null) {
      found = fileId;
      break;
    }
  }
  const [of, first]: [FileId, TypeParamId] = found ?? [file, tp];
  const created = intern(self, new Held({ kind: TypeDataKind.TypeParam, first: of, second: first, third: MAPPER_ID_IDENTITY }));
  return self.p.declaredTypeParams.insert(self.task, [file, tp], created, newStored());
}

/**
 * `cloneTypeParameter`: the type parameter `tp` of a signature found where the signature's outer
 * type parameters are mapped by `outerMapper`. With an identity mapping nothing was instantiated, so
 * it's the declared type parameter (`resolveObjectTypeMembers`, `getObjectTypeInstantiation`).
 */
export function clonedTypeParam(self: Checker, file: FileId, tp: TypeParamId, outerMapper: MapperId): TypeId {
  const outerMapper2 = checkerTypes(self)
    .mapping(outerMapper)
    .every(x => x[0] === x[1])
    ? MAPPER_ID_IDENTITY
    : outerMapper;
  return intern(self, new Held({ kind: TypeDataKind.TypeParam, first: file, second: tp, third: outerMapper2 }));
}

/** Sets which diagnostics `checkFile` computes from now on. */
export function setRequested(self: Checker, expected: Requested): void {
  self.expected = expected;
}

/**
 * From here on the stack that queries use is counted from where the caller stands: a question of whoever lowers gets as much
 * as a task, however much of the task's the asker has in use. Returns what `endStackOfQuestion` takes.
 */
export function beginStackOfQuestion(self: Checker): usize {
  "use inline";
  if (self.hasStackForQuestions) {
    const next = stackPointer();
    const old = self.stackBase;
    self.stackBase = next;
    return old;
  }
  return self.stackBase;
}

export function endStackOfQuestion(self: Checker, baseOfTask: usize): void {
  self.stackBase = baseOfTask;
}

export function stackInUse(self: Checker): int {
  return wrappingSub(self.stackBase, stackPointer());
}

function noteStackInUse(self: Checker, used: int): void {
  "use inline";
  if (used > self.deepestStack) self.deepestStack = usizeOfInt(used);
}

/** True if there's little stack left for recursion. */
export function isStackLow(self: Checker): boolean {
  "use inline";
  const used = stackInUse(self);
  noteStackInUse(self, used);
  if (used > self.stackLimitOfRings) {
    self.ranOutOfStack = true;
    self.timesCutShort = wrapU64(self.timesCutShort + 1n);
    noteGaveUp(self);
    return true;
  }
  return false;
}

/**
 * `isStackLow` for the printer. The printer elides what's nested too deeply, which doesn't
 * drop an error, so this doesn't count as running out of stack. The threshold leaves enough
 * stack for the queries that the printer makes.
 */
export function isStackLowForPrinting(self: Checker): boolean {
  "use inline";
  const limit = self.stackLimitOfRings;
  return Math.max(self.stackBase - stackPointer(), 0) > limit - Math.trunc(limit / 8);
}

function isMostOfStackOfRingsInUse(self: Checker): boolean {
  "use inline";
  const limit = self.stackLimitOfRings;
  return Math.max(self.stackBase - stackPointer(), 0) > limit - (0 + Math.trunc(limit / 4));
}

/** The same for what can't start over. */
export function isHalfOfStackOfRingsInUse(self: Checker): boolean {
  "use inline";
  return Math.max(self.stackBase - stackPointer(), 0) > 0 + Math.trunc(self.stackLimitOfRings / 2);
}

/**
 * Call when the printer elides a type for lack of stack. `inUse` was in use when it began. If most of it isn't the
 * printer's own, what is elided isn't nested deeply, and the last round has the stack for it.
 */
export function noteElidedForLackOfStack(self: Checker, inUse: int): void {
  "use cold";
  const own = stackInUse(self) - inUse;
  if (own < 0 + Math.trunc(self.stackLimit / 16) && !hasStackOfLastRound(self)) {
    self.ranOutOfStack = true;
    self.timesCutShort = wrapU64(self.timesCutShort + 1n);
    noteGaveUp(self);
  }
}

/**
 * True if half of the stack that queries may use is in use. It's for a recursion that
 * typescript-go ends at `instantiationCount`, on a stack that grows.
 */
export function isHalfOfStackInUse(self: Checker): boolean {
  "use inline";
  return Math.max(self.stackBase - stackPointer(), 0) > 0 + Math.trunc(self.stackLimit / 2);
}

/**
 * True if three quarters of the stack that queries may use are in use. A chain of declarations
 * starts over at this point (`startsOverFromLower`), while there's still stack for the
 * recursion between two queries, which only checks `isStackLow`.
 */
export function isMostOfStackInUse(self: Checker): boolean {
  "use inline";
  return Math.max(self.stackBase - stackPointer(), 0) > self.stackLimit - Math.trunc(self.stackLimit / 4);
}

/** Returns the most stack in use at any query. */
export function deepestStack(self: Checker): usize {
  return self.deepestStack;
}

/** What `takeRanOutOfStack` would answer. It changes nothing. */
export function ranOutOfStack(self: Checker): boolean {
  return self.ranOutOfStack;
}

/** Returns false if the query is already in progress further down the stack. */
export function enter(self: Checker, q: Query): boolean {
  const class_ = classInProgress(self, q);
  self.work = wrapU64(self.work + 1n);
  self.foundCycle = false;
  const used = stackInUse(self);
  const height = self.stack.length;
  if (
    self.work === self.workTrap ||
    used > 0 + Math.trunc(self.stackLimit / 2) ||
    height >= self.inProgress.length ||
    height === self.stack.capacity() ||
    self.frames.length === self.frames.capacity() ||
    self.inProgress.room[class_] !== 0
  )
    return enterSlowly(self, q);
  noteStackInUse(self, used);
  self.lastEnter = EnterOutcome.Entered;
  if (height === 0) resetInstantiationCountIfIdle(self);
  self.inProgress.room[class_] = height + 1;
  self.stack.push(q);
  pushFrame(self, class_, 0);
  return true;
}

function enterSlowly(self: Checker, q: Query): boolean {
  "use cold";
  const mayStartOver = q.kind === QueryKind.Symbol || q.kind === QueryKind.Return || q.kind === QueryKind.Declared;
  let isTrapped: boolean = self.work === self.workTrap;
  if (self.work === self.trapOfUnwound && !mayStartOver && self.unwindTo === USIZE_MAX) {
    isTrapped = false;
    self.workTrap = wrapU64(self.work + 1n);
    self.trapOfUnwound = wrapU64(self.work + 1n);
  }
  if ((isTrapped || isStackLow(self)) && rejectForLackOfStack(self, q)) return false;
  let class_: u32 = classInProgress(self, q);
  const from = self.resolutionStart;
  // `checkExpression` and `checkPropertyAssignment` have no re-entrancy guard, so an uncached
  // check runs again while it's in progress.
  if (!((q.kind === QueryKind.Expr || q.kind === QueryKind.LiteralProp) && isRechecking(self)) && self.inProgress.room[class_] !== 0) {
    const i = positionInProgress(self, q, from);
    if (i !== null && onReentry(self, q, i + from)) return false;
  }
  if (
    from !== 0 &&
    self.inProgress.room[class_] !== 0 &&
    self.task.commits() &&
    !self.task.isTrustedAboutEveryCycle() &&
    isResolution(self, q)
  ) {
    const at = positionInProgress(self, q, 0);
    if (at !== null && at < from) noteHiddenCycle(self, q, at);
  }
  if (mayStartOver && !self.lacksStackOfRings && self.unwound.length !== 0 && closesCycleAtUnwound(self, q)) return false;
  if (isHalfOfStackInUse(self)) {
    if (!self.isStackOfRingsKnown) {
      self.isStackOfRingsKnown = true;
      raiseStackLimitOfRings(self);
    }
    if (mayStartOver && !self.lacksStackOfRings) noteResolutionStart(self);
    if (isMostOfStackInUse(self) && startsOverFromLower(self, q)) return false;
  }
  self.lastEnter = EnterOutcome.Entered;
  if (self.stack.length === 0) resetInstantiationCountIfIdle(self);
  self.stack.push(q);
  if (self.stack.length > self.inProgress.length) class_ = growClassesInProgress(self, q);
  const nextOfClass = self.inProgress.room[class_];
  self.inProgress.room[class_] = self.stack.length;
  pushFrame(self, class_, nextOfClass);
  if (self.circularWhenUnwound.all.length !== 0 && self.circularWhenUnwound.removeFound(q)) {
    const last = self.frames.length - 1;
    if (self.frames.length > 0) self.frames.room[last] = self.frames.room[last].withCircular(true);
  }
  return true;
}

function pushFrame(self: Checker, class_: u32, nextOfClass: u32): void {
  // A query made under a context that a non-cacheable query has pushed is non-cacheable too.
  const tainted = self.inferenceContexts.length !== 0 && isInnermostTainted(self) && !isDeclaredOutsideOfInference(self);
  // Diagnostics reported under a loop in progress are kept (`taintFrom`).
  const dropsReported = tainted && self.frames.length > 0 && self.frames.room[self.frames.length - 1].marks.dropsReported;
  const incompleteFlow = tainted && self.frames.length > 0 && self.frames.room[self.frames.length - 1].incompleteFlow;
  self.frames.push(
    new QueryFrame(
      /* serial */ self.work,
      /* entryDepth */ self.instantiationDepth,
      Marks.new(tainted, dropsReported),
      /* circular */ false,
      self.reported.length,
      class_,
      nextOfClass,
      /* hasResult */ false,
      incompleteFlow,
      /* isStoredByNestedVisit */ false,
      /* hasReadMembersInPlace */ false,
      /* hasReadUnassignedType */ false,
      /* keepsReported */ false,
      /* hasReported */ false,
      /* isLeftWithErrors */ false,
      /* maySubstituteConstraints */ false,
      /* isQuickType */ false,
      self.currentSourceElement,
      self.task.getHeldBack(),
    ),
  );
}

/**
 * True if the innermost query is about the type of a variable that isn't declared in any of
 * the expressions being checked as arguments. If a loop is visible, it's in the variable's own function. If one is in
 * progress that isn't, the variable isn't in a function.
 * Nothing about those calls is a context for its initializer, and tsgo stores its type.
 */
function isDeclaredOutsideOfInference(self: Checker): boolean {
  "use cold";
  // The query has no frame yet.
  const isInLoop =
    self.flowLoops.length > 0 && self.isFlowLoopVisibleBelow(self.frames.length, self.flowLoops.room[self.flowLoops.length - 1].depth);
  const query = self.stack.length > 0 ? self.stack.room[self.stack.length - 1] : null;
  let declared: [FileId, PatId] | null;
  if (query !== null && query.kind === QueryKind.Symbol) {
    const sym = query.value;
    const valueDeclaration = self.files.valueDeclaration(sym);
    if (valueDeclaration !== null && valueDeclaration[1].kind === DeclKind.Var) {
      const file = valueDeclaration[0];
      const pat = getValueOfDecl(valueDeclaration[1]);
      declared = [file, pat];
    } else {
      declared = null;
    }
  } else if (query !== null && query.kind === QueryKind.Pat) {
    const { first: file, second: pat } = query;
    declared = [file, pat];
  } else {
    declared = null;
  }
  if (declared === null) return false;
  const [file, pat] = declared;
  const hir = checkerHir(self, file);
  const at = hir.pats[pat].pos;
  const declaration = rootDeclaration(checkerBound(self, file), pat);
  let isDeclaredOutside: boolean;
  if (declaration.kind === PatParentKind.Var) {
    const variable = declaration.value;
    if (isInLoop) {
      isDeclaredOutside = self.isInFunctionOfInnermostLoop(file, variable);
    } else {
      isDeclaredOutside = self.flowLoops.length === 0 || self.isOutsideOfFunctions(file, variable);
    }
  } else if (declaration.kind === PatParentKind.Param) {
    const p = declaration.value;
    const function_ = checkerBound(self, file).paramFn[p];
    const isPattern = hir.pats[hir.params[p].pat].kind.kind !== PatKindTag.Ident;
    isDeclaredOutside =
      self.flowLoops.length === 0 &&
      fnIdIsSome(function_) &&
      typeNodeIdIsNone(hir.params[p].ty) &&
      (exprIdIsSome(hir.params[p].default_) || pat !== hir.params[p].pat || isPattern);
  } else {
    isDeclaredOutside = false;
  }
  return (
    isDeclaredOutside &&
    self.inferenceContexts.all().every(x => x.file !== file || !(at >= startOf(self, file, x.node) && at < endOfExpr(self, file, x.node)))
  );
}

export function classInProgress(self: Checker, q: Query): u32 {
  "use inline";
  return int((fxHash(q, queryHash_1348) >> u64(self.inProgressShift)) & 0xffffffffn);
}

/** `q` has been pushed on `stack` and has no frame yet. Returns its class among four times as many. */
function growClassesInProgress(self: Checker, q: Query): u32 {
  "use cold";
  self.inProgressShift = (self.inProgressShift - 2) >>> 0;
  const classes = self.inProgress.length * 4;
  self.inProgress.length = 0;
  self.inProgress.resize(classes, 0);
  const end = self.frames.length;
  for (let at = 0; at < end; at++) {
    const class_ = classInProgress(self, self.stack.room[at]);
    self.frames.room[at] = self.frames.room[at].withClass(class_);
    self.frames.room[at] = self.frames.room[at].withNextOfClass(self.inProgress.room[class_]);
    self.inProgress.room[class_] = at + 1;
  }
  return classInProgress(self, q);
}

/** Returns the position of the innermost `q` in `stack[from..]`. */
export function positionInProgress(self: Checker, q: Query, from: usize): usize | null {
  "use cold";
  let next = self.inProgress.room[classInProgress(self, q)];
  const next2 = (): usize | null => {
    while (next !== 0) {
      const at = next - 1;
      next = self.frames.room[at].nextOfClass;
      if (equalsQuery(self.stack.room[at], q)) return at;
    }
    return null;
  };
  let next3: u32 = self.inProgress.room[classInProgress(self, q)];
  const next4 = (): usize | null => {
    while (next3 !== 0) {
      const at = next3 - 1;
      next3 = self.frames.room[at].nextOfClass;
      if (equalsQuery(self.stack.room[at], q)) return at;
    }
    return null;
  };
  let at: usize | null = null;
  for (let item = next4(); item !== null; item = next4()) {
    at = item;
    break;
  }
  if (at === null) return null;
  return at >= from ? at - from : null;
}

/** What the query that waits resolves before it starts over. */
export class Restart implements Value {
  constructor(
    readonly innermost: Query,
    /** Where its part of `Checker.unwound` begins. */
    readonly unwound: usize,
    readonly resolutionStart: usize,
    readonly hasResolutionsOfTypescript: boolean,
  ) {}
}

/** See `Checker.noteResolutionStart`. */
export class ResolutionStart implements Value {
  constructor(
    /** The position in `stack`. */
    readonly height: usize,
    /** `QueryFrame.serial` */
    readonly serial: u64,
    readonly start: usize,
  ) {}
}

/** See `Checker.unwound`. */
export class UnwoundQuery implements Value {
  constructor(
    public query: Query,
    /** False if it's a resolution that's here only so that it's circular when it's entered again. */
    public startsOver: boolean,
    public isTwice: boolean,
    /** The height of `stack` above the query that waits. */
    public height: usize,
    public isCircular: boolean,
    /** False if a call hides it from what starts over. */
    public isVisible: boolean,
    /** False if a function's body was in progress for its type predicate. TypeScript has no resolution of the function then. */
    public isResolutionOfTypescript: boolean,
  ) {}

  moved(): UnwoundQuery {
    return new UnwoundQuery(
      this.query,
      this.startsOver,
      this.isTwice,
      this.height,
      this.isCircular,
      this.isVisible,
      this.isResolutionOfTypescript,
    );
  }

  become(this: Pinned<UnwoundQuery>, other: UnwoundQuery): void {
    this.query = other.query;
    this.startsOver = other.startsOver;
    this.isTwice = other.isTwice;
    this.height = other.height;
    this.isCircular = other.isCircular;
    this.isVisible = other.isVisible;
    this.isResolutionOfTypescript = other.isResolutionOfTypescript;
  }
}

/**
 * `startsOverFromLower` has looked at `stack` up to `height`, while the frame below that had this serial, and found no
 * two queries that start over. Without it, every query made in the last quarter of the stack would look at the whole `stack`.
 */
export class FailedRestartSearch implements Value {
  constructor(
    readonly height: usize,
    readonly serial: u64,
    /** True if nothing above `height` starts over either. */
    readonly isFinal: boolean,
    /** True if it may start over when most of `stackLimitOfRings` is in use. */
    readonly isTwice: boolean,
    readonly contexts: Inline<Pinned<RestartContexts>>,
  ) {}

  static default(): Pinned<FailedRestartSearch> {
    return new FailedRestartSearch(/* height */ 0, /* serial */ 0n, /* isFinal */ false, /* isTwice */ false, RestartContexts.default());
  }
}

/**
 * What `startsOverFromLower` reads besides `stack`: the number of entries, and the last one. More entries than these
 * let nothing else start over.
 */
class RestartContexts implements Value {
  constructor(
    public floor: usize,
    public unwound: usize,
    public hasFlowLoops: boolean,
    public inferenceContext: [usize, [FileId, ExprId]] | null,
    public contextCheck: [usize, [FileId, FnId]] | null,
    public contextCheckedUnder: [usize, [u64, [FileId, FnId]]] | null,
    public quickInitializer: [usize, [usize, usize]] | null,
    public barrier: usize | null,
  ) {}

  copy(): RestartContexts {
    return new RestartContexts(
      this.floor,
      this.unwound,
      this.hasFlowLoops,
      this.inferenceContext,
      this.contextCheck,
      this.contextCheckedUnder,
      this.quickInitializer,
      this.barrier,
    );
  }

  become(this: Pinned<RestartContexts>, other: RestartContexts): void {
    this.floor = other.floor;
    this.unwound = other.unwound;
    this.hasFlowLoops = other.hasFlowLoops;
    this.inferenceContext = other.inferenceContext;
    this.contextCheck = other.contextCheck;
    this.contextCheckedUnder = other.contextCheckedUnder;
    this.quickInitializer = other.quickInitializer;
    this.barrier = other.barrier;
  }

  static default(): RestartContexts {
    "use inline";
    return new RestartContexts(
      /* floor */ 0,
      /* unwound */ 0,
      /* hasFlowLoops */ false,
      /* inferenceContext */ null,
      /* contextCheck */ null,
      /* contextCheckedUnder */ null,
      /* quickInitializer */ null,
      /* barrier */ null,
    );
  }

  /** Of two entries of the same list, the inner one ends first. */
  include(this: Pinned<RestartContexts>, other: Pinned<RestartContexts>): void {
    this.hasFlowLoops ||= other.hasFlowLoops;
    const ref = new Ref<[usize, [u32, u32]] | null>(this.inferenceContext);
    add<[FileId, ExprId]>(ref, other.inferenceContext);
    this.inferenceContext = ref.value;
    const ref2 = new Ref<[usize, [u32, u32]] | null>(this.contextCheck);
    add<[FileId, FnId]>(ref2, other.contextCheck);
    this.contextCheck = ref2.value;
    const ref3 = new Ref<[usize, [u64, [u32, u32]]] | null>(this.contextCheckedUnder);
    add<[u64, [FileId, FnId]]>(ref3, other.contextCheckedUnder);
    this.contextCheckedUnder = ref3.value;
    const ref4 = new Ref<[usize, [usize, usize]] | null>(this.quickInitializer);
    add<[usize, usize]>(ref4, other.quickInitializer);
    this.quickInitializer = ref4.value;
  }
}

/**
 * The slow path of the first test in `enter`. Returns false if `q` isn't rejected.
 *
 * After a rejection no query in flight is cacheable. Every later query about a part of the same
 * expression or type node would descend the same chain and be rejected again, which costs depth^3
 * for nested calls. So the outermost one in flight is recorded, and until the end of `checkFile`
 * every query about an expression or a type node inside it is rejected immediately.
 */
function rejectForLackOfStack(self: Checker, q: Query): boolean {
  "use cold";
  if (waitsForLastRound(self)) {
    self.workTrap = wrapU64(self.work + 1n);
    self.lastEnter = EnterOutcome.Rejected as EnterOutcome;
    bailedOut(self);
    return true;
  }
  if (self.unwindTo !== USIZE_MAX) {
    if (self.work === self.unwindWork && self.stack.length > self.unwindTo) {
      self.unwindWork = wrapU64(self.work + 1n);
      self.workTrap = wrapU64(self.work + 1n);
      self.lastEnter = EnterOutcome.Rejected;
      bailedOutFrom(self, self.unwindTo);
      return true;
    }
    // The frame has been popped, and it isn't one that starts over.
    self.unwindTo = USIZE_MAX;
    forgetRestart(self);
  }
  const isLow = isStackLow(self);
  if (isLow && !self.answersLowering && !hasStackOfLastRound(self)) self.needsStackOfLastRound = true as boolean;
  if (isLow || isRejected(self, q)) {
    if (!isLow) rejectTypesInFlight(self);
    rejectAllInFlight(self, q);
    self.lastEnter = EnterOutcome.Rejected;
    bailedOut(self);
    return true;
  }
  trapNextEnterIfNeeded(self);
  return false;
}

/**
 * `q` is the innermost query. Nothing in flight is cacheable now, and nothing that a query in flight would still ask
 * for is either, so every query is rejected until `stack` is empty.
 */
function rejectAllInFlight(self: Checker, q: Query): void {
  rejectOutermostInFlight(self, q);
  // Not every query is about an expression or a type node. One that continues regardless ends up here again.
  self.unwindTo = 0;
  self.unwindWork = wrapU64(self.work + 1n);
  self.workTrap = wrapU64(self.work + 1n);
  forgetRestart(self);
}

/**
 * Every type and every call in flight depends on a query that's rejected from any stack height until the end of
 * `checkFile`. In a ring of n functions each one would otherwise go around to the same rejected query again.
 */
function rejectTypesInFlight(self: Checker): void {
  "use cold";
  const end = self.stack.length;
  for (let at = 0; at < end; at++) {
    const q = self.stack.room[at];
    const isAboutOneDeclaration = q.kind === QueryKind.Symbol || q.kind === QueryKind.Return || q.kind === QueryKind.Declared;
    if ((q as Query).kind === QueryKind.Call || (isAboutOneDeclaration && !hasContextInProgress(self, q))) self.deeperThanStack.insert(q);
  }
}

/** Call when the queries that `startsOverFromLower` unwound last don't start over. */
function forgetRestart(self: Checker): void {
  "use inline";
  const restart = self.restartWith;
  self.restartWith = null;
  if (restart !== null) {
    truncateUnwound(self, restart.unwound, (given: Checker, given2: Query): void => {});
  }
}

/** Returns the file, start and end of the expression or type node that `q` is about. */
function spanOfQuery(self: Checker, q: Query): [FileId, u32, u32] | null {
  if (q.kind === QueryKind.Expr || q.kind === QueryKind.Call) {
    const { first: file, second: e } = q;
    return [file, startOf(self, file, e), endOfExpr(self, file, e)];
  }
  if (q.kind === QueryKind.TypeNode) {
    const { first: file, second: node } = q;
    const node2 = checkerHir(self, file).types[node];
    return [file, node2.pos, Math.max(node2.end, node2.pos)];
  }
  return null;
}

function add<T>(entry: Ref<[usize, T] | null>, other: [usize, T] | null): void {
  const x: [usize, T] | null = entry.value;
  if (orderOfOptions(other !== null ? other[0] : null, x !== null ? x[0] : null, (x, y) => orderOf(x, y)) > 0) {
    entry.value = other;
  }
}

/** An index of `inferenceContexts`, `contextChecking.checks` or `contextCheckedUnder`. */
const enum ContextInProgressKind {
  Inference,
  Check,
  CheckedUnder,
}
type ContextInProgress =
  | { readonly kind: ContextInProgressKind.Inference; readonly value: usize }
  | { readonly kind: ContextInProgressKind.Check; readonly value: usize }
  | { readonly kind: ContextInProgressKind.CheckedUnder; readonly value: usize };

/** None of `stack[from..to]` starts over until one of `contexts` has ended. */
export class UnrestartableRange implements Value {
  constructor(
    public from: usize,
    public to: usize,
    /** `Checker.work` when that was found. Every frame that was there has a lower `QueryFrame.serial`. */
    public work: u64,
    readonly contexts: Inline<Pinned<RestartContexts>>,
  ) {}

  moved(): UnrestartableRange {
    return new UnrestartableRange(this.from, this.to, this.work, this.contexts.copy());
  }

  become(this: Pinned<UnrestartableRange>, other: UnrestartableRange): void {
    this.from = other.from;
    this.to = other.to;
    this.work = other.work;
    this.contexts.become(other.contexts);
  }
}

function lastEntry<E, T>(entries: Lasting<E[]>, name: (a: E) => T): [usize, T] | null {
  "use inline";
  if (!(entries.length >= 1)) return null;
  const last = entries.length - 1;
  return [last, name(entries[last])];
}

function stillHas<E, U, V>(
  entries: Lasting<E[]>,
  last: [usize, [U, V]] | null,
  name: (a: E) => [U, V],
  eqU: (self: U, other: U) => boolean,
  eqV: (self: V, other: V) => boolean,
): boolean {
  return last === null || (last[0] < entries.length && parts2Eq<U, V>(name(entries[last[0]]), last[1], eqU, eqV));
}

function isInRejectedExpression(self: Checker, span: [FileId, u32, u32]): boolean {
  return outermostRangesContains(self.rejectedExpressions, span);
}

/** True if `q` is about part of one of the `rejectedExpressions`, or is `deeperThanStack`. */
export function isRejected(self: Checker, q: Query): boolean {
  const holds =
    self.deeperThanStack.has(q) ||
    (!outermostRangesIsEmpty(self.rejectedExpressions) &&
      isSomeAnd(spanOfQuery(self, q), spanOfQuery2 => isInRejectedExpression(self, spanOfQuery2)));
  return holds;
}

/** Adds the outermost expression or type node in flight to `rejectedExpressions`. `q` is the innermost. */
function rejectOutermostInFlight(self: Checker, q: Query): void {
  const all = self.stack.all();
  let outermost: [Query, [u32, u32, u32]] | null = null;
  outer: {
    for (const item of all) {
      const f = (given: Query): [Query, [FileId, u32, u32]] | null => {
        const span = spanOfQuery(self, given);
        if (span === null) return null;
        return [given, span];
      };
      const query = f(item);
      if (query !== null) {
        outermost = query;
        break outer;
      }
    }
    for (const item of [q] as const) {
      const f = (given: Query): [Query, [FileId, u32, u32]] | null => {
        const span = spanOfQuery(self, given);
        if (span === null) return null;
        return [given, span];
      };
      const query = f(item);
      if (query !== null) {
        outermost = query;
        break outer;
      }
    }
  }
  if (outermost !== null) {
    const [outermost2, span] = outermost;
    if (!isInRejectedExpression(self, span)) {
      const span2 = outermost2.kind === QueryKind.TypeNode ? enclosingStatementSpan(self, span) : span;
      outermostRangesAdd(self.rejectedExpressions, span2);
    }
  }
}

/**
 * Returns the span of the top-level statement that contains `span`. That's what is rejected for a type node.
 *
 * `checkSourceElement` isn't a query, and it requests a type node's type after visiting the node's
 * children. So the outermost type node in flight is the one it has just returned to, and the next
 * one it returns to encloses that. That one would descend to the rejected node and be cut short,
 * then the one around it, and so on, which costs depth^2, and more with the search in `stack`.
 */
function enclosingStatementSpan(self: Checker, span: [FileId, u32, u32]): [FileId, u32, u32] {
  const hir = checkerHir(self, span[0]);
  const range = hir.body.range();
  const all = hir.ids;
  const [from, to] = range;
  let left = subarray(all, from, to);
  let found: TextRange | null = null;
  for (;;) {
    const left2 = left;
    if (left2.length === 0) break;
    left = subarray(left2, 1);
    const item = left2[0];
    const loc = hir.stmts[item].loc;
    const x = span[1];
    if (x >= loc.pos && x < loc.end) {
      found = loc;
      break;
    }
  }
  if (found !== null) return [span[0], found.pos, Math.max(found.end, span[2])];
  return span;
}

/** A ring in the file before says nothing about the next. */
export function beginStackOfFile(self: Checker): void {
  "use inline";
  self.stackLimitOfRings = self.stackLimit;
  self.isStackOfRingsKnown = false;
  self.lacksStackOfRings = self.hasLittleMemory || (hasStackOfLastRound(self) && self.mostStackOfRings === self.stackLimit);
}

/**
 * Called when `isMostOfStackInUse` and `q` would use more. tsgo has a stack that grows.
 * Returns true if `q` is rejected.
 *
 * A variable's type, a function's return type and a symbol's declared type are the same from any stack
 * height, as long as nothing in progress is a context for them. The calls whose arguments are being checked are a
 * context for what's declared in those arguments and for nothing else, and a loop in progress is a context for what
 * sees it (`isFlowLoopVisible`). In that case the outermost such frame
 * resolves the innermost one from its own height, where it can use the stack that the frames in
 * between took, and then starts over (`retryTooDeepQuery`). The frames below it don't see a
 * rejection. That frame's query stays on `stack` meanwhile, so a ring that needs more stack than there is
 * closes when it comes back around to it.
 *
 * None of the frames in between cache their result. A frame that continued regardless would recompute,
 * from its lower height, what the frames above it couldn't finish, and a chain of functions that's n
 * links too long would cost n^3. So every query is rejected until `stack` is back at `unwindTo`.
 *
 * A task that's discarded when it gives up doesn't start over. Nothing of what it would compute is kept, and the last
 * round computes it. A question of lowering lacks stack then, so that the ones after it aren't asked.
 *
 * Anything else continues with the stack that's left. See `rejectForLackOfStack`.
 */
function startsOverFromLower(self: Checker, q: Query): boolean {
  "use cold";
  const hasNoContext =
    self.contextualBindingPatterns.length === 0 && self.printingFloors.length === 0 && self.assignedParameters.length === 0;
  if (!hasNoContext) return false;
  // Its type is its declaration: that takes no stack, and what starts over for it would end up here again.
  if (q.kind === QueryKind.Symbol) {
    const sym = q.value;
    const flags = self.files.flags(sym);
    const hasOtherType = (flags & (SYM_FLAGS_VARIABLE | SYM_FLAGS_PROPERTY | SYM_FLAGS_ACCESSOR)) !== 0;
    if ((flags & SYM_FLAGS_FUNCTION) !== 0 && !hasOtherType && !self.lacksStackOfRings) return false;
  }
  // TypeScript has no resolution of a function whose body is in progress for its type predicate.
  const hasResolutionsOfTypescript = !self.lacksStackOfRings && self.flowMemo.typePredicatesInProgress.rows.keys.length === 0;
  if (!hasResolutionsOfTypescript && !self.lacksStackOfRings && !self.task.getWasDiscarded() && !isMostOfStackOfRingsInUse(self))
    return false;
  const floor = Math.min(self.lowestToStartOver, self.stack.length);
  const known = self.failedRestartSearch;
  let frame: QueryFrame | null;
  if (known.height >= 1) {
    const at = known.height - 1;
    frame = at < self.frames.length ? self.frames.room[at] : null;
  } else {
    frame = null;
  }
  const isKnown =
    frame !== null &&
    frame.serial === known.serial &&
    areRestartContextsOpen(self, known.contexts, floor) &&
    (!known.isFinal || known.contexts.floor === floor);
  if (isKnown && known.isFinal && !(known.isTwice && isMostOfStackOfRingsInUse(self))) return false;
  const lookedAt = isKnown ? Math.max(known.height, floor) : floor;
  const nearest: usize | null = innermostRestartable(self, lookedAt);
  // `resolutionStart` where the innermost one was requested.
  let resolutionStart: usize = self.resolutionStart;
  const restartable = isRestartable(self, q);
  let innermost: Query | null;
  if (restartable) {
    innermost = q;
  } else {
    if (nearest !== null) {
      const start: usize | null = resolutionStartOf(self, nearest);
      if (start !== null) {
        resolutionStart = start as usize;
      } else if (
        start === null &&
        nearest < resolutionStart &&
        !self.lacksStackOfRings &&
        !self.answersLowering &&
        !self.task.getWasDiscarded()
      ) {
        // If a call above it has changed it, nobody knows what it was.
        return false;
      }
    }
    innermost = nearest !== null ? self.stack.room[nearest] : null;
  }
  let outermost2: usize | null;
  if (innermost !== null) {
    const floor2 = Math.max(floor, innermostBarrier(self) ?? 0);
    outermost2 = outermostRestartable(self, floor2);
  } else {
    outermost2 = null;
  }
  // Lowering asks for the types alone. Where the stack ends in a ring has no say in which of them it gets.
  const hasDeeper = !self.answersLowering && !(self.unwoundAt.rows.keys.length === 0 && self.deeperThanStack.all.length === 0);
  let isFinal: boolean;
  if (innermost !== null) {
    const innermost2 = innermost;
    let holds: boolean = hasDeeper;
    if (holds) {
      let equalsCheckQuery2: boolean = !equalsQuery(innermost2, q);
      if (equalsCheckQuery2) {
        equalsCheckQuery2 = hasDeeper;
        if (equalsCheckQuery2) {
          equalsCheckQuery2 = self.unwoundAt.has(innermost2);
          if (!equalsCheckQuery2) {
            equalsCheckQuery2 = self.deeperThanStack.has(innermost2);
          }
        }
      }
      let holds2: boolean = equalsCheckQuery2;
      if (!holds2) {
        let found: boolean = false;
        for (let i = floor; i < self.stack.length; i++) {
          const q = self.stack.room[i];
          if (hasDeeper) {
            let equalsCheckQuery2: boolean = self.unwoundAt.find(q) !== null;
            if (!equalsCheckQuery2) {
              equalsCheckQuery2 = self.deeperThanStack.has(q);
            }
            if (equalsCheckQuery2) {
              found = true;
              break;
            }
          }
        }
        holds2 = found;
      }
      holds = holds2;
    }
    isFinal = holds;
  } else {
    isFinal = false;
  }
  let hasComeAround: boolean = isFinal;
  if (!hasComeAround) {
    if (innermost !== null) {
      const q = innermost;
      hasComeAround = hasDeeper;
      if (hasComeAround) {
        hasComeAround = self.unwoundAt.has(q);
        if (!hasComeAround) {
          hasComeAround = self.deeperThanStack.find(q) !== null;
        }
      }
    } else {
      hasComeAround = false;
    }
  }
  let outermost: usize;
  let innermost2: Query;
  done: {
    if (outermost2 !== null && innermost !== null) {
      const at = outermost2 as usize;
      const innermost3 = innermost as Query;
      if (!equalsQuery(self.stack.room[at], innermost3) && !hasComeAround) {
        outermost = at;
        innermost2 = innermost3;
        break done;
      }
    }
    if (isFinal || outermost2 === null || !(innermost !== null && equalsQuery(innermost, q)))
      self.failedRestartSearch = new FailedRestartSearch(
        /* height */ self.stack.length,
        self.frames.length > 0 ? self.frames.room[self.frames.length - 1].serial : 0n,
        isFinal,
        /* isTwice */ false,
        restartContexts(self, floor),
      );
    return false;
  }
  // Every one of them is in progress twice: `resolutionStart` of a call hid the first one, and the second one ends at what
  // it finds above that. From a lower height it would end somewhere else.
  const to = self.stack.length;
  const x = self.task.getWasDiscarded() || self.answersLowering;
  let twice: usize | null;
  if (x) {
    twice = null;
  } else {
    let found: usize | null = null;
    for (let at = outermost; at < to; at++) {
      if (isInProgressBelow(self, at)) {
        found = at;
        break;
      }
    }
    twice = found;
  }
  if (self.lacksStackOfRings && twice !== null && twice < resolutionStart) self.ranOutOfStack = true as boolean;
  if (twice !== null) {
    const at = twice as usize;
    if (!self.lacksStackOfRings && !isMostOfStackOfRingsInUse(self)) {
      // What was found doesn't depend on the other contexts.
      const height = at + 1;
      const serial: u64 = self.frames.room[at].serial;
      const barrier: usize | null = innermostBarrier(self);
      self.failedRestartSearch = new FailedRestartSearch(
        height,
        serial,
        /* isFinal */ true,
        /* isTwice */ true,
        new RestartContexts(
          floor,
          /* unwound */ 0,
          /* hasFlowLoops */ false,
          /* inferenceContext */ null,
          /* contextCheck */ null,
          /* contextCheckedUnder */ null,
          /* quickInitializer */ null,
          barrier,
        ),
      );
      return false;
    }
  }
  const hasResolutionsOfTypescript2 = hasResolutionsOfTypescript && twice === null;
  noteGaveUp(self);
  if (self.task.getWasDiscarded()) {
    if (self.answersLowering as boolean) {
      self.ranOutOfStack = true;
    } else {
      self.needsStackOfLastRound = true;
    }
    rejectAllInFlight(self, q);
    self.lastEnter = EnterOutcome.Rejected as EnterOutcome;
    bailedOut(self);
    return true;
  }
  const unwound = self.unwound.length;
  const from = outermost + 1;
  const end = self.stack.length;
  for (let at = from; at < end; at++) {
    const query = self.stack.room[at];
    if (equalsQuery(query, innermost2)) continue;
    const startsOver = isRestartable(self, query);
    if (!startsOver && ((self.lacksStackOfRings as boolean) || !isResolution(self, query))) continue;
    const below: usize | null = startsOver ? self.unwoundAt.insert(query, self.unwound.length) : null;
    self.unwound.push(
      new UnwoundQuery(
        query,
        startsOver,
        /* isTwice */ below !== null,
        /* height */ outermost + 1,
        /* isCircular */ false,
        /* isVisible */ at >= resolutionStart,
        /* isResolutionOfTypescript */ hasResolutionsOfTypescript2,
      ),
    );
  }
  self.lastEnter = EnterOutcome.Rejected;
  self.unwindWork = wrapU64(self.work + 1n);
  self.workTrap = wrapU64(self.work + 1n);
  self.unwindTo = outermost;
  self.restartWith = new Restart(innermost2, unwound, Math.min(resolutionStart, outermost + 1), hasResolutionsOfTypescript2);
  bailedOutFrom(self, outermost);
  return true;
}

/**
 * Call after the `leave` of a `Query.Symbol`, a `Query.Return` or a `Query.Declared`, if
 * `stack.len() == unwind_to`. `waiting` is that query. Returns true if the caller should start over
 * because the query that `startsOverFromLower` rejected now has a result.
 */
export function retryTooDeepQuery(self: Checker, waiting: Query): boolean {
  "use cold";
  // Every `enter` since the rejection was rejected in turn.
  const isUnwinding = self.unwindWork === wrapU64(self.work + 1n);
  if (!isUnwinding) forgetRestart(self);
  const restartWith = self.restartWith;
  self.restartWith = null;
  self.unwindTo = USIZE_MAX;
  trapNextEnterIfNeeded(self);
  if (restartWith === null) return false;
  // For tsgo `waiting` is in progress all the while.
  const isWaiting = enter(self, waiting);
  const lowestToStartOver = self.lowestToStartOver;
  self.lowestToStartOver = self.stack.length;
  const resolutionStart = self.answersLowering || self.lacksStackOfRings ? self.resolutionStart : restartWith.resolutionStart;
  const resolutionStart2 = self.resolutionStart;
  self.resolutionStart = resolutionStart;
  const innermost = restartWith.innermost;
  let holds: boolean;
  switch (innermost.kind) {
    case QueryKind.Symbol: {
      const sym = innermost.value;
      typeOfSymbol(self, sym);
      holds = self.p.symbolTypes.get(self.task, sym) !== null;
      break;
    }
    case QueryKind.Declared: {
      const sym = innermost.value;
      declaredType(self, sym);
      holds = self.p.declaredTypes.get(self.task, sym) !== null;
      break;
    }
    case QueryKind.Return: {
      const { first: file, second: func } = innermost;
      returnTypeOfFn(self, file, func);
      holds = self.p.fnReturnTypes.get(self.task, [file, func]) !== null;
      break;
    }
    default:
      holds = false;
  }
  let isResolved: boolean = holds;
  self.resolutionStart = resolutionStart2;
  self.lowestToStartOver = lowestToStartOver;
  if (isWaiting) {
    leave(self, waiting);
    if (!(restartWith.hasResolutionsOfTypescript as boolean) && self.leftACycle && !self.answersLowering) {
      // tsgo reports every member, and the ones that were unwound don't know.
      // Every one of them has its type all the same, and lowering reads types alone.
      self.ranOutOfStack = true as boolean;
    } else if ((self.leftACycle as boolean) && !self.answersLowering) {
      self.circularWhenUnwound.insert(waiting);
    } else if ((self.answersLowering as boolean) && !isResolved) {
      let holds: boolean;
      if (waiting.kind === QueryKind.Return && (self.leftACycle as boolean)) {
        const { first: file, second: func } = waiting;
        // The result of a circular function is `any`, whatever its body has.
        storeCircularReturnType(self, file, func);
        holds = true;
      } else {
        // It's part of a cycle with what is below.
        holds = provisional(self, restartWith.innermost) !== null;
      }
      isResolved = holds;
    }
  }
  truncateUnwound(self, restartWith.unwound, (checker: Checker, q: Query): void => {
    if (!isResolved) {
      checker.deeperThanStack.insert(q);
      return;
    }
  });
  trapNextEnterIfNeeded(self);
  if (!isResolved) {
    self.ranOutOfStack = true;
    rejectAllInFlight(self, waiting);
    bailedOut(self);
  }
  return isResolved;
}

/**
 * Called when the checker has come back around to `stack[i]`. Calls `Task.closeCycle`, unless the ring
 * gives the same result no matter where it's entered. tsgo goes around until it reaches a member that it
 * guards. Type syntax and conditional types have no guard, so a ring with only one other member closes at
 * that member, wherever it was entered. And base constraints that lead to each other are all circular. The default
 * of a type parameter isn't a query, and is guarded. So is a mapped type, which has its type while the constraint of
 * its key is being resolved.
 */
export function closeRingFrom(self: Checker, i: usize): void {
  let left = subarray(self.stack.room, i, self.stack.length);
  let found: Query | null = null;
  for (;;) {
    const left2 = left;
    if (left2.length === 0) break;
    left = subarray(left2, 1);
    const q = left2[0];
    if (!isGuarded(q)) continue;
    found = q;
    break;
  }
  const areConstraints = found !== null && found.kind === QueryKind.Constraint;
  const hasDefault = self.defaultsInProgress.length > 0 && self.defaultsInProgress.room[self.defaultsInProgress.length - 1][1] > i;
  const hasMappedType =
    self.mappedTypeNodesInProgress.length > 0 && self.mappedTypeNodesInProgress.room[self.mappedTypeNodesInProgress.length - 1][0] > i;
  let holds: boolean = hasDefault || hasMappedType;
  if (!holds) {
    let holds2: boolean = false;
    for (;;) {
      const left2 = left;
      if (left2.length === 0) break;
      left = subarray(left2, 1);
      const q = left2[0];
      if (!isGuarded(q)) continue;
      if (!areConstraints || q.kind !== QueryKind.Constraint) {
        holds2 = true;
        break;
      }
    }
    holds = holds2;
  }
  if (holds) closeCycle(self, i);
}

/** Calls `Task.closeCycle` for a cycle whose queries are all in `stack[from..]`. */
export function closeCycle(self: Checker, from: usize): void {
  if (self.isPrintingDeclarations) leaveDeclaration(self, from);
  self.task.closeCycleInProgress(
    (positions: [usize, usize]) => isReachableOnlyByImporters(self, positions),
    self.stack.all(),
    self.frames.all(),
    from,
  );
  if (self.recordsCyclesEntered && !self.task.getWasDiscarded()) noteCycleEntered(self, from);
}

export function closeCycleOfMeasurement(self: Checker, given: UnfinishedMeasurement): void {
  "use cold";
  const { sym, stackHeight } = given;
  const serial: u64 = self.frames.length > 0 ? self.frames.room[self.frames.length - 1].serial : 0n;
  const last = self.lastMeasurementCycle;
  if ((last.innermostQuery === serial && last.stackHeight <= stackHeight) || self.task.getWasDiscarded()) return;
  self.lastMeasurementCycle = new MeasurementCycle(serial, stackHeight);
  self.hasUncommittedMeasurementCycle = true;
  let best: usize | null = null;
  let top: usize | null = null;
  for (let i = stackHeight; i < self.stack.length; i++) {
    const q = self.stack.room[i];
    let next: u32 = self.inProgress.room[classInProgress(self, q)];
    const next2 = (): usize | null => {
      while (next !== 0) {
        const at = next - 1;
        next = self.frames.room[at].nextOfClass;
        if (equalsQuery(self.stack.room[at], q)) return at;
      }
      return null;
    };
    let sum: usize | null = null;
    for (let item = next2(); item !== null; item = next2()) sum = item;
    if (sum === null) continue;
    if (top === null || orderOf(sum, top) < 0) {
      best = sum;
      top = sum;
    }
  }
  const from = best !== null ? Math.min(best, stackHeight) : stackHeight;
  self.task.closeCycleInProgress(
    (positions: [usize, usize]) => isReachableOnlyByImporters(self, positions),
    self.stack.all(),
    self.frames.all(),
    from,
  );
  if (self.recordsCyclesEntered && !self.task.getWasDiscarded()) {
    if (from === stackHeight) {
      addCycleEntered(self, { kind: QueryKind.Variances, value: sym });
      return;
    }
    noteCycleEntered(self, from);
  }
}

function noteCycleEntered(self: Checker, from: usize): void {
  "use cold";
  const below = subarray(self.stack.room, 0, from);
  const members = subarray(self.stack.room, from, self.stack.length);
  const entry =
    positionFrom(0, below.length, i => {
      const item = below[i];
      return members.some(other => equalsQuery(other, item));
    }) ?? from;
  const to = entry + 1;
  let entry2: Query | null = null;
  for (let i = to - 1; i >= 0; i--) {
    const checkQuery = self.stack.room[i];
    if (queryFileThatNamesIt(checkQuery) !== null) {
      entry2 = checkQuery;
      break;
    }
  }
  if (entry2 === null) return;
  addCycleEntered(self, entry2);
}

function addCycleEntered(self: Checker, entry: Query): void {
  "use inline";
  const entered = self.cyclesEntered;
  if (!(entered.length > 0 && equalsQuery(entered.room[entered.length - 1], entry))) entered.push(entry);
}

/**
 * True if only files that import the current file can run any query in `stack[positions]`.
 *
 * That's the case when every query is about, or mentions, a declaration in the current file's import cycle
 * (`Components`), and those files declare nothing global. An importer comes after the files it imports in program
 * order, unless they import each other.
 *
 * The target of an alias is an exception. A file that prints the name of a type it doesn't import resolves the
 * exports of every module in the program (`exportingModules`), whether it imports them or not.
 */
export function isReachableOnlyByImporters(self: Checker, positions: [usize, usize]): boolean {
  "use inline";
  return areReachableOnlyByImporters(self, subarray(self.stack.room, positions[0], positions[1]));
}

export function areReachableOnlyByImporters(self: Checker, queries: Lasting<Query[]>): boolean {
  const visited = self.task.file;
  if (visited === null) return false;
  const files = self.files;
  const isNear = (file: FileId): boolean =>
    (file < files.components.ofFile.length ? files.components.ofFile[file] : null) ===
      (visited < files.components.ofFile.length ? files.components.ofFile[visited] : null) && files.module(file).isClosed;
  const mentioned = pinned(
    new Mentioned(isNear, /* isFound */ false, /* seen */ HashSet.default2(OfMention), /* toVisit */ new Vec<Mention>()),
  );
  let found: boolean = true;
  for (const query of queries) {
    let holds: boolean;
    block: {
      const fileId = querySyntax(query);
      mentioned.isFound = fileId !== null && isNear(fileId);
      const query2 = query as Query;
      switch (query2.kind) {
        case QueryKind.Shape:
          mentioned.ty(query2.value);
          break;
        case QueryKind.Properties:
          mentioned.ty(query2.value);
          break;
        case QueryKind.Constraint:
          mentioned.ty(query2.value);
          break;
        case QueryKind.InferredConstraint:
          mentioned.ty(query2.value);
          break;
        case QueryKind.TypeArguments:
          mentioned.ty(query2.value);
          break;
        case QueryKind.MappedProp:
          mentioned.ty(query2.first);
          break;
        case QueryKind.ReturnOfSignature: {
          const signature = query2.value;
          mentioned.sig(signature);
          break;
        }
        case QueryKind.Cond: {
          const mapper = query2.third;
          mentioned.mapper(mapper);
          break;
        }
        case QueryKind.AliasTarget: {
          const alias = query2.value;
          if (isSearchedForExports(self, alias.file)) {
            holds = false;
            break block;
          }
          const alias2 = query2.value;
          mentioned.file(alias2.file);
          break;
        }
        case QueryKind.WriteType: {
          const file = query2.first;
          mentioned.file(file);
          break;
        }
      }
      for (;;) {
        const record = mentioned.toVisit.length > 0 ? mentioned.toVisit.pop() : null;
        if (!(record !== null && !mentioned.isFound)) break;
        switch (record.kind) {
          case MentionKind.Type: {
            const ty = record.value;
            heldVisit(
              data(self, ty),
              mentioned,
              fnsVisit_ElemFlagsCheckMentioned2,
              optionVisit_FileIdAndU32AndExprIdCheckMentioned2,
              optionVisit_SymCheckMentioned2,
              optionVisit_TypesTypeIdCheckMentioned2,
              optionVisit_TypesTypeIdAndTypesTypeIdCheckMentioned2,
              optionVisit_FileIdAndU32CheckMentioned2,
              fnsVisit_FileIdAndFnIdCheckMentioned2,
              fnsVisit_IndexInfoCheckMentioned2,
            );
            break;
          }
          case MentionKind.Signature: {
            const signature = record.value;
            sigDataVisit(
              checkerTypes(self).sig(signature),
              mentioned,
              optionVisit_SigIdCheckMentioned2,
              optionVisit_TypesTypeIdCheckMentioned2,
              sigParamVisit_CheckMentioned,
            );
            break;
          }
          case MentionKind.Mapper: {
            const mapper = record.value;
            const all = checkerTypes(self).mapping(mapper);
            for (const [from, to] of all) {
              mentioned.ty(from);
              mentioned.ty(to);
            }
            break;
          }
          case MentionKind.Components: {
            const list = record.value;
            fnsVisit_AtomAtomMentionsOwn<IndexComponent, Pinned<Mentioned>>(
              checkerTypes(self).components(list),
              mentioned,
              indexComponentVisit,
            );
            break;
          }
        }
      }
      mentioned.toVisit.length = 0;
      mentioned.seen.places.clear();
      mentioned.seen.all.length = 0;
      holds = mentioned.isFound;
    }
    if (!holds) {
      found = false;
      break;
    }
  }
  return found;
}

/**
 * Like `closeRingFrom`, for in-progress state that isn't a query and was started when `stack` had
 * `height` entries. tsgo silently continues with the partial state. If it had entered the cycle at
 * one of the resolutions in between, it would have reported a circular reference there instead.
 */
export function closeCycleAbove(self: Checker, height: usize): void {
  "use inline";
  self.task.holdBack();
  if (hasResolutionFrom(self, height)) closeCycle(self, height);
}

/**
 * True if repeating the path from `stack[i]` ends at a call that has been assigned its signature since
 * (`resolvedMeanwhile`), and the return type of that is written. The path gets there before it reaches a resolution, or
 * the call is in `q`, an expression or a member of an object literal.
 */
function endsAtResolvedCall(self: Checker, q: Query, i: usize): boolean {
  if (self.resolvedMeanwhile.length === 0) return false;
  const resolution = firstResolutionFrom(self, i);
  const all = self.resolvedMeanwhile.all();
  let found: boolean = false;
  for (let i2 = all.length - 1; i2 >= 0; i2--) {
    const it = all[i2];
    const call: Query = { kind: QueryKind.Expr, first: it.file, second: it.call };
    const isOnPath = it.height <= resolution || equalsQuery(q, call) || (querySyntax(q) === it.file && isPartOf(self, call, q));
    if (it.height > i && isOnPath) {
      const sig = it.resolved.sig;
      if (
        sig !== null &&
        isSomeAnd(sigDecl(self, checkerTypes(self).sigOrigin(sig)), declaration =>
          typeNodeIdIsSome(checkerHir(self, declaration[0]).fns[declaration[1]].ret),
        )
      ) {
        found = true;
        break;
      }
    }
  }
  return found;
}

/** Handles an `enter` of a `q` that's in progress at `stack[i]`. Returns false if `q` is restarted. */
function onReentry(self: Checker, q: Query, i: usize): boolean {
  "use cold";
  closeRingFrom(self, i);
  if (
    self.returnsBeforePredicates.length > 0 &&
    self.returnsBeforePredicates.room[self.returnsBeforePredicates.length - 1] > i &&
    !self.answersLowering
  )
    self.ranOutOfStack = true as boolean;
  // `findResolutionCycleStartIndex` doesn't search below a resolution that has its result, so
  // the query is restarted and arrives at that result.
  if (isResolution(self, q) && isResolvedSince(self, i)) return false;
  // `assignParameterType` and `assignBindingElementTypes` don't push a type resolution, and
  // they assign `links.resolvedType` at the end. A request in the meantime resolves the
  // declaration itself. That doesn't apply to a request that tsgo might not make (`eager`).
  if (self.assignedParameters.all().includes(i) && !checkerIsBehindBarrier(self, i + 1)) return false;
  // `contextuallyCheckFunctionExpressionOrObjectLiteralMethod` sets `NodeCheckFlagsContextChecked` before it
  // assigns the parameter types. So the function expression is checked again and gets its type immediately.
  if (isFunctionInContextCheck(self, q)) return false;
  // `getConditionalTypeInstantiation` has no re-entrancy check and caches its result only when it
  // returns, so the conditional type is evaluated again. The recursion ends at a type resolution
  // that detects a cycle, at members that are already installed, or at an instantiation limit.
  if (q.kind === QueryKind.Cond) return false;
  // `getDeclaredTypeOfEnum`, `getDeclaredTypeOfEnumMember` and `getTypeOfEnumMember` have no
  // re-entrancy check either. The second visit uses the values that `computeEnumMemberValues`
  // has assigned so far (`enumValuesInProgress`).
  let isEnumQuery: boolean;
  if (q.kind === QueryKind.Declared) {
    const sym = q.value;
    const flags = self.files.flags(sym);
    isEnumQuery = (flags & (SYM_FLAGS_ENUM | SYM_FLAGS_ENUM_MEMBER)) !== 0;
  } else if (q.kind === QueryKind.Symbol) {
    const sym = q.value;
    isEnumQuery = (self.files.flags(sym) & SYM_FLAGS_ENUM_MEMBER) !== 0;
  } else {
    isEnumQuery = false;
  }
  if (isEnumQuery && !isResolution(self, q)) return false;
  // Neither does `getTypeFromTypeNode`. The result gets one more level per round, up to the limit.
  if (q.kind === QueryKind.TypeNode && isRunaway(self, i)) return false;
  // `checkExpression`, `checkPropertyAssignment`, `getTypeFromTypeNode` and, for a declaration
  // whose name is a pattern, `getTypeForVariableLikeDeclaration` have no re-entrancy guard. The
  // second visit doesn't close a cycle if it ends in one of these ways:
  // - It gets `any` for the return type that's being resolved.
  // - It does without the base constraint that's being resolved.
  // - It finds the members in place, the intersection as is, no equivalent base type, or a
  //   function that gets its type immediately.
  // - It gets the signature that a call has been assigned since, before the call's errors are reported.
  // - It gets no predicate (`noTypePredicate`) from the function whose predicate is being inferred.
  // - It gets the type that a read through a class has assigned to the property.
  // - It gets no variances for the type whose variances are being measured.
  // - It gets the mapped type whose key's constraint is being resolved.
  // - It gets the conditional type that a nested evaluation has cached.
  // - It gets the members that have the error type for the type arguments that are being resolved.
  // - It's below a stale entry, where `findResolutionCycleStartIndex` stops.
  // - It's a type node below a parameter that has its result, where `findResolutionCycleStartIndex` also stops.
  // - It looks for the name that isn't found again, without the aliases in progress.
  // - It reaches the `typeToStringEx` call that led here, with no type resolution on the way, and
  //   prints one serialization level higher. That can close a cycle through what the first call
  //   is resolving. At `maxSerializationLevel` the printer returns "?" and resolves nothing.
  const firstPrinting = self.printingFloors.all().find(item => item > i) ?? null;
  const isThroughPrinting = firstPrinting !== null && !anyFrom(i, firstPrinting, i2 => isResolution(self, self.stack.room[i2]));
  if (
    (q.kind === QueryKind.Expr || q.kind === QueryKind.LiteralProp || q.kind === QueryKind.TypeNode || q.kind === QueryKind.Pat) &&
    !isResolution(self, q)
  ) {
    let holds: boolean =
      (isThroughPrinting && !self.reprinting) ||
      endsAtNonCircularReturn(self, i) ||
      endsAtArrayOrTupleConstraint(self, i) ||
      endsAtMembersInPlace(self, i) ||
      endsAtReductionInProgress(self, i) ||
      endsAtReverseMappedInferenceInProgress(self, i) ||
      endsAtDefaultInProgress(self, i) ||
      endsAtMappedTypeInProgress(self, i) ||
      endsAtCachedConditional(self, i) ||
      endsAtCircularTypeArguments(self, i) ||
      endsAtIdenticalBaseTypeInProgress(self, i) ||
      endsAtFunctionInContextCheck(self, i) ||
      endsAtSignatureRequestForInference(self, i) ||
      endsAtResolvedCall(self, q, i) ||
      endsAtPredicateInProgress(self, i) ||
      endsAtInstantiatedProperty(self, i) ||
      endsAtMeasurementInProgress(self, i) ||
      isBelowStaleResolution(self, i) ||
      endsBehindResult(self, i);
    if (!holds) {
      // `resolveIntersectionTypeMembers` has no guard either, and calls `setStructuredTypeMembers` at the end.
      // The same goes for `getPropertiesOfUnionOrIntersectionType`, which sets `resolvedProperties` at the end.
      holds = q.kind === QueryKind.TypeNode && isBelowParameterWithResult(self, i);
    }
    if (holds || endsAtReportedName(self, i)) return false;
  }
  let holds: boolean;
  if (q.kind === QueryKind.Shape && data(self, q.value).it.kind === TypeDataKind.Intersection) {
    holds = true;
  } else {
    done3: {
      if (q.kind === QueryKind.Properties) {
        const again = data(self, q.value);
        if (again.it.kind === TypeDataKind.Intersection) {
          holds = true;
          break done3;
        }
      }
      holds = false;
    }
  }
  if (holds && endsAtReductionInProgress(self, i)) return false;
  self.lastEnter = EnterOutcome.Rejected;
  // Everything in progress between there and here is computed without the result, so it's provisional.
  const from = i + bitOf(!isRequestedEagerly(self, i));
  // The exception is a repeated request for base types. `getBaseTypes` ends by resetting the
  // members of the class or interface itself, and whatever else was resolved stays. In
  // `interface D extends M<D>`, that's the members that `M<D>` got from `D` without a base type.
  let from2: usize;
  if (q.kind === QueryKind.Bases) {
    const sym = q.value;
    // `t.objectFlags &^= ObjectFlagsMembersResolved` applies only to the declared type.
    // Its shape can also be keyed with the declared type as the `this` argument.
    const get2 = self.p.declaredTypes.get(self.task, sym);
    const declared = get2 !== null ? get2[0] : null;
    let ownArguments: Lasting<TypeId[]> | null;
    if (declared !== null) {
      const declaredData = data(self, declared);
      const typeIds = declaredData.it.kind === TypeDataKind.Ref ? typeArgumentsActual(declaredData.it.args) : null;
      ownArguments = typeIds;
    } else {
      ownArguments = null;
    }
    const count = self.stack.length - from;
    let own: usize | null = null;
    for (let item = count - 1; item >= 0; item--) {
      const x = self.stack.room[from + item];
      if (x.kind === QueryKind.Shape) {
        const t = x.value;
        const data2 = data(self, t);
        if (data2.it.kind === TypeDataKind.Ref) {
          const { target, args } = data2.it;
          if (target.equals(sym)) {
            let holds: boolean = declared === null || declared === t;
            if (!holds) {
              const args2 = typeArgumentsActual(args);
              let holds2: boolean = false;
              if (args2 !== null && ownArguments !== null) {
                const typeIds: [TypeId, Lasting<TypeId[]>] | null =
                  args2.length > 0 ? [args2[args2.length - 1], subarray(args2, 0, args2.length - 1)] : null;
                const typeIds2: [TypeId, Lasting<TypeId[]>] | null = declared !== null ? [declared, ownArguments] : null;
                if (
                  typeIds === null || typeIds2 === null
                    ? typeIds === null && typeIds2 === null
                    : typeIds[0] === typeIds2[0] && isSameList<u32>(typeIds[1], typeIds2[1], (x, y) => x === y)
                ) {
                  holds2 = true;
                }
              }
              holds = holds2;
            }
            if (holds) {
              own = item;
              break;
            }
          }
        }
      }
    }
    from2 = own !== null ? from + own : self.stack.length;
  } else {
    from2 = from;
  }
  if (from2 < self.stack.length) {
    const lowestTaint = self.lowestTaint;
    markTaintedFrom(self, from2);
    // A comparison that requested those members began below them, so its result stays.
    if (q.kind === QueryKind.Bases) self.lowestTaint = Math.min(lowestTaint, from2 + 1);
  }
  // TypeScript doesn't detect an expression that's rechecked while it's being checked. It follows
  // the same path again, and the first resolution on that path becomes circular. A call that's
  // queried for an argument's contextual type while it's being resolved is different
  // (`resolvingSignature`): the caller gets no result, and that isn't an error. The same holds
  // for members that are already installed, and for a path that leads to `typeToStringEx` first.
  const marked = !endsAtMembersInPlace(self, i) && (isResolution(self, q) || !isThroughPrinting) && markCycleFrom(self, i);
  self.foundCycle = marked && isResolution(self, q);
  if (hasMembersInPlace(self, q)) noteMembersInPlace(self);
  else noteCycle(self);
  self.task.closedACycle = true;
  // `checkExpression` has no re-entrancy guard. The expression is checked again, up to the resolution
  // on that path that has just become circular, which is `any` there. So when a call is resolved
  // again, its callee has its type and its arguments have their contextual types. See
  // `recheckInFlowLoop` for a path that ends at a visible loop. `getTypeFromTypeNode` has no guard
  // either, so the node has its type for the next request. Neither do `checkPropertyAssignment` and,
  // for a declaration whose name is a pattern, `getTypeForVariableLikeDeclaration`.
  const restarts =
    (q.kind === QueryKind.Expr || q.kind === QueryKind.TypeNode || q.kind === QueryKind.Pat || q.kind === QueryKind.LiteralProp) &&
    !isResolution(self, q);
  // From the top: the innermost resolution is the nearest.
  let holds2: boolean = marked && restarts;
  if (holds2) {
    const from2 = i + 1;
    let holds: boolean = false;
    for (let i2 = self.frames.length - 1; i2 >= from2; i2--) {
      if (self.frames.room[i2].circular) {
        holds = true;
        break;
      }
    }
    holds2 = holds;
  }
  return !holds2;
}

/**
 * True if `q` requests the members of a type literal, of a function, class, enum or module as a value,
 * or of a mapped type. For a type literal, `resolveAnonymousTypeMembers` begins with
 * `setStructuredTypeMembers(t, nil, nil, nil, nil)`. `resolveAnonymousTypeMembers` calls
 * `setStructuredTypeMembers` before it requests the base constructor type or a signature, and
 * `resolveMappedTypeMembers` before anything else ("such that recursive references see an empty object
 * type"). So for any caller in the meantime, `resolveStructuredTypeMembers` returns immediately.
 */
function hasMembersInPlace(self: Checker, q: Query): boolean {
  if (q.kind === QueryKind.Shape) {
    const data2 = data(self, q.value);
    if (
      data2.it.kind === TypeDataKind.Anon &&
      (data2.it.origin.kind === OriginKind.TypeLiteral ||
        data2.it.origin.kind === OriginKind.ClassStatic ||
        data2.it.origin.kind === OriginKind.Function ||
        data2.it.origin.kind === OriginKind.EnumObject ||
        data2.it.origin.kind === OriginKind.Module ||
        data2.it.origin.kind === OriginKind.GlobalThis ||
        data2.it.origin.kind === OriginKind.Mapped)
    )
      return true;
  }
  return false;
}

/**
 * True if the first resolution on the path from `stack[i]` is a return type that
 * `getNonCircularReturnTypeOfSignature` or `getContextualReturnType` has requested.
 */
function endsAtNonCircularReturn(self: Checker, i: usize): boolean {
  if (self.nonCircularReturns.length === 0) return false;
  const at = firstResolutionFrom(self, i);
  const query: Query | null = at < self.stack.length ? self.stack.room[at] : null;
  return (
    query !== null &&
    (query.kind === QueryKind.Return || query.kind === QueryKind.ReturnOfSignature) &&
    self.nonCircularReturns.all().includes(at)
  );
}

/**
 * True if the path from `stack[i]` leads to the body of a function whose type predicate is being inferred, with no
 * type resolution on the way.
 */
function endsAtPredicateInProgress(self: Checker, i: usize): boolean {
  const first = self.predicateFloors.all().find(item => item > i) ?? null;
  return first !== null && !anyFrom(i, first, i2 => isResolution(self, self.stack.room[i2]));
}

/**
 * True if the first resolution on the path from `stack[i]` is a base constraint that `instantiateMappedType`
 * has requested. It doesn't request one that `findResolutionCycleStartIndex` finds.
 */
function endsAtArrayOrTupleConstraint(self: Checker, i: usize): boolean {
  if (self.arrayOrTupleConstraintRequests.length === 0) return false;
  const at = firstResolutionFrom(self, i);
  const query: Query | null = at < self.stack.length ? self.stack.room[at] : null;
  return query !== null && query.kind === QueryKind.Constraint && self.arrayOrTupleConstraintRequests.all().includes(at);
}

/**
 * True if repeating the path from `stack[i]` ends before it reaches a resolution, at an
 * intersection whose properties `getReducedType` is examining. `getReducedType` sets
 * `ObjectFlagsIsNeverIntersectionComputed` first, and returns the intersection the next time.
 */
function endsAtReductionInProgress(self: Checker, i: usize): boolean {
  if (self.neverInProgressFrom.length === 0) return false;
  const resolution = firstResolutionFrom(self, i);
  return self.neverInProgressFrom.all().some(x => x > i && x <= resolution);
}

/**
 * True if repeating the path from `stack[i]` ends before it reaches a resolution, at an
 * `inferReverseMappedType` whose worker is running. The next one for the same source and
 * target has both `reverseExpandingFlags` and infers nothing.
 */
function endsAtReverseMappedInferenceInProgress(self: Checker, i: usize): boolean {
  if (self.reverseMappedInferencesFrom.length === 0) return false;
  const resolution = firstResolutionFrom(self, i);
  return self.reverseMappedInferencesFrom.all().some(x => x > i && x <= resolution);
}

/** Returns the index in `stack` of the first resolution from `stack[i]` up, or `stack.len()` if there is none. */
export function firstResolutionFrom(self: Checker, i: usize): usize {
  const near = Math.min(self.stack.length, i + FRAMES_BEFORE_INDEX);
  const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([i, near]);
  const from = ref.value[0];
  const end = ref.value[1];
  let found: usize | null = null;
  for (let item = from; item < end; item++) {
    if (isResolution(self, self.stack.room[item])) {
      found = item;
      break;
    }
  }
  const resolution: usize | null = found;
  return resolution ?? (near === self.stack.length ? near : indexedStack(self).firstResolutionFrom(near, self.stack.length));
}

/**
 * True if repeating the path from `stack[i]` ends before it reaches a resolution, at a type
 * parameter whose default is being resolved. `getResolvedTypeParameterDefault` assigns
 * `resolvingDefaultType` first, and returns `circularConstraintType` the next time.
 */
function endsAtDefaultInProgress(self: Checker, i: usize): boolean {
  if (self.defaultsInProgress.length === 0) return false;
  const resolution = firstResolutionFrom(self, i);
  return self.defaultsInProgress.all().some(([, height]) => {
    return height > i && height <= resolution;
  });
}

/**
 * Call before `q` is resolved again in a task that isn't the first in order, where `resolutionStart` hides `stack[at]`,
 * which is `q` too. What is found from here on may depend on where the cycle was entered. So nothing is written before
 * the task commits. It's discarded if the cycle leads through an earlier file, whose check enters it elsewhere.
 *
 * The arguments of a call are checked with the types that were assigned to the parameters first, so the task is also
 * discarded if the type of a variable or a property leads to itself through a parameter, and if the type of a parameter
 * that is read early leads to a query from before that: TypeScript reads it later, where `resolutionStart` may not hide
 * that query.
 */
function noteHiddenCycle(self: Checker, q: Query, at: usize): void {
  "use cold";
  self.task.stopWritingImmediately();
  let found: boolean = false;
  for (let i = at; i < self.stack.length; i++) {
    const q = self.stack.room[i];
    const file = querySyntax(q);
    if (file !== null && !isCheckedForGood(self, file) && self.task.file !== null && !isCheckedNoLaterThan(self, self.task.file, file)) {
      found = true;
      break;
    }
  }
  if (found) self.task.discardUnlessFirst(() => false);
  let holds: boolean = self.earlyParameters.length > 0 && at < self.earlyParameters.room[0];
  if (!holds) {
    let holds2: boolean = q.kind === QueryKind.Symbol || q.kind === QueryKind.Return;
    if (holds2) {
      let holds: boolean = false;
      for (let i = at; i < self.stack.length; i++) {
        const q = self.stack.room[i];
        const query = q as Query;
        let holds2: boolean;
        if (query.kind === QueryKind.ParameterSymbol) {
          holds2 = true;
        } else if (query.kind === QueryKind.Pat) {
          const { first: file, second: pat } = query;
          if (rootDeclaration(checkerBound(self, file), pat).kind === PatParentKind.Param) {
            holds2 = true;
          } else {
            holds2 = false;
          }
        } else {
          holds2 = false;
        }
        if (holds2) {
          holds = true;
          break;
        }
      }
      holds2 = holds;
    }
    holds = holds2;
  }
  if (holds) {
    self.task.discard();
  }
}

/**
 * True if repeating the path from `stack[i]` ends before it reaches a resolution, at a type
 * reference whose base types `getSingleBaseForNonAugmentingSubtype` has requested. It sets
 * `ObjectFlagsIdenticalBaseTypeCalculated` first, and returns nil the next time.
 */
function endsAtIdenticalBaseTypeInProgress(self: Checker, i: usize): boolean {
  if (self.identicalBaseTypesInProgress.length === 0) return false;
  const resolution = firstResolutionFrom(self, i);
  return self.identicalBaseTypesInProgress.all().some(([, height]) => {
    return height > i && height <= resolution;
  });
}

/**
 * True if `q` is the check of a function expression or of a method of an object literal for
 * which `contextuallyCheckFunctionExpressionOrObjectLiteralMethod` has set
 * `NodeCheckFlagsContextChecked` and hasn't returned.
 */
function isFunctionInContextCheck(self: Checker, q: Query): boolean {
  if (q.kind === QueryKind.Expr) {
    const { first: file, second: e } = q;
    const kind = checkerHir(self, file).exprs[e].kind;
    if (kind.kind === ExprKindTag.Fn && self.contextChecking.contains(file, kind.value)) return true;
  }
  return false;
}

/** Nothing is rejected any longer because something was rejected before. */
export function forgetRejected(self: Checker): void {
  "use inline";
  outermostRangesClear(self.rejectedExpressions);
  self.deeperThanStack.places.clear();
  self.deeperThanStack.all.length = 0;
}

export function forgetUnwound(self: Checker): void {
  self.restartWith = null;
  self.unwound.length = 0;
  self.unwoundAt.clear();
  self.unwoundMarked = [0, 0];
  self.circularWhenUnwound.places.clear();
  self.circularWhenUnwound.all.length = 0;
}

/**
 * True if nothing that the rest of the visit computes is kept, and the last round is going to compute it. Every query
 * is rejected then. The members of a class are one statement, and each of them would descend the chain again.
 */
export function waitsForLastRound(self: Checker): boolean {
  return self.needsStackOfLastRound && self.task.getWasDiscarded();
}

/**
 * True if repeating the path from `stack[i]` ends before it reaches a resolution, at such a
 * function. It gets its type immediately, and neither its parameters nor its return type are
 * requested again. False for a request that tsgo might not make (`eager`).
 */
function endsAtFunctionInContextCheck(self: Checker, i: usize): boolean {
  "use inline";
  if (self.contextChecking.isEmpty() || checkerIsBehindBarrier(self, i + 1)) return false;
  const resolution = firstResolutionFrom(self, i);
  return anyFrom(i, resolution, i2 => isFunctionInContextCheck(self, self.stack.room[i2]));
}

/**
 * True if repeating the path from `stack[i]` ends before it reaches a resolution, at members
 * that are already installed or at the values of an enum declaration that are being computed.
 */
function endsAtMembersInPlace(self: Checker, i: usize): boolean {
  const resolution = firstResolutionFrom(self, i);
  // `resolveDeclaredMembers` has them in place while it resolves the index signatures,
  // and `getResolvedMembersOrExportsOfSymbol` has the early-bound ones in place while it
  // binds the rest. `computeEnumMemberValues` has set `NodeCheckFlagsEnumValuesComputed`.
  let holds: boolean = self.declaredIndexInfosInProgress.all().some(x => {
    const height = x[0];
    return height > i && height <= resolution;
  });
  if (!holds) {
    holds = self.lateBinding.all().some(x => {
      const height = x[0];
      return height > i && height <= resolution;
    });
  }
  if (holds) return true;
  const x = resolution - i > FRAMES_BEFORE_INDEX;
  return x
    ? indexedStack(self).hasMembersInPlace([i, resolution])
    : anyFrom(i, resolution, i2 => hasMembersInPlaceBeforeResult(self, self.stack.room[i2]));
}

/**
 * True if re-entering `stack[i]` is a recursion that tsgo doesn't detect. `getTypeFromTypeNode`,
 * `getTypeAliasInstantiation` and `getConditionalType` don't push a type resolution and cache their result
 * only when they return, so a cycle that consists only of type nodes and conditional types runs into an
 * instantiation limit. tsgo ends the cycle where it defers a type reference
 * (`getObjectTypeInstantiation`), which here is an `instantiate` nested in the reference's `instantiate`.
 */
function isRunaway(self: Checker, i: usize): boolean {
  const cycle = subarray(self.stack.room, i, self.stack.length);
  const frames = subarray(self.frames.room, i, self.frames.length);
  // Every round adds an instantiation level. That can happen without a conditional type,
  // because `instantiateMappedArrayType` instantiates the template immediately.
  let holds: boolean =
    cycle.every(x => x.kind === QueryKind.TypeNode || x.kind === QueryKind.Cond) &&
    (cycle.some(x2 => {
      return (x2 as Query).kind === QueryKind.Cond;
    }) ||
      self.instantiationDepth > frames[0].entryDepth);
  if (holds) {
    const count = Math.min(frames.length, frames.length - 1);
    holds = allFrom(0, count, i2 => frames[1 + i2].entryDepth <= (frames[i2].entryDepth + 1) >>> 0);
  }
  return holds && frames.length > 0 && self.instantiationDepth <= (frames[frames.length - 1].entryDepth + 1) >>> 0;
}

/**
 * True if the query at `stack[i]` is itself one that TypeScript wouldn't have made there (`eager`). What it finds
 * in progress differs from what TypeScript finds where it does make the query. For example, the parameter types of
 * `a` are computed for `a()` behind the barrier of `getResolvedSignature`, and TypeScript requests one after that
 * call has returned. So a cycle that closes at this query isn't marked, and the query has no result either.
 */
export function isRequestedEagerly(self: Checker, i: usize): boolean {
  "use inline";
  return self.eager.all().includes(i) && !self.loopValues.all().includes(i);
}

/**
 * Every `enter` takes the slow path while there are `rejectedExpressions`, or queries that were unwound, or the last
 * round is waited for.
 */
function trapNextEnterIfNeeded(self: Checker): void {
  const rejects = !outermostRangesIsEmpty(self.rejectedExpressions) || self.deeperThanStack.all.length !== 0 || waitsForLastRound(self);
  const hasUnwound = self.unwound.length !== 0 || self.circularWhenUnwound.all.length !== 0;
  const isNeeded = rejects || hasUnwound;
  self.workTrap = isNeeded ? wrapU64(self.work + 1n) : WORK_TRAP_DISARMED;
  const isNeeded2 = hasUnwound && !rejects;
  self.trapOfUnwound = isNeeded2 ? wrapU64(self.work + 1n) : WORK_TRAP_DISARMED;
}

/**
 * Handles an `enter` of a `q` that a waiting query has unwound. For tsgo it's in progress, with the ones that were unwound
 * after it and everything above the waiting query inside. Returns false if `q` isn't circular.
 */
function closesCycleAtUnwound(self: Checker, q: Query): boolean {
  "use cold";
  // Lowering asks for the types alone, and every one of them has its type when it's entered once more.
  if (self.answersLowering) return false;
  const at = self.unwoundAt.lookUp(q);
  if (at === undefined) return false;
  const unwound = self.unwound.room[at];
  const height = unwound.height;
  if (!unwound.isVisible) return false;
  // TypeScript goes around once more then, from where it is. What has started over does that from a lower height, and the
  // cycles that it finds may be others.
  const goesAroundOnceMore =
    !unwound.isResolutionOfTypescript || (isResolution(self, q) && (height < self.resolutionStart || isResolvedSince(self, height)));
  if (goesAroundOnceMore) self.ranOutOfStack = true as boolean;
  if (goesAroundOnceMore || !isResolution(self, q)) return false;
  if (checkerIsBehindBarrier(self, height)) return false;
  closeCycle(self, height - 1);
  self.lastEnter = EnterOutcome.Rejected;
  if (height < self.stack.length) markTaintedFrom(self, height);
  markFramesCircularFrom(self, height);
  markUnwoundCircularFrom(self, at);
  self.foundCycle = true;
  noteCycle(self);
  self.task.closedACycle = true;
  return true;
}

/**
 * `pushTypeResolution` when the query is already in progress at `i`. Every resolution from
 * there up is in the cycle and resolves to `any`. Returns false and marks nothing if
 * TypeScript doesn't search that far down, or wouldn't have made the query.
 */
export function markCycleFrom(self: Checker, i: usize): boolean {
  if (i < self.resolutionStart || isResolvedSince(self, i)) return false;
  if (isRequestedEagerly(self, i) || checkerIsBehindBarrier(self, i + 1)) {
    self.unmarkedRejections = wrapU64(self.unmarkedRejections + 1n);
    noteInterruptedBarrier(self, i);
    return false;
  }
  if (isInterruptedSince(self, i)) {
    self.unmarkedRejections = wrapU64(self.unmarkedRejections + 1n);
    self.interruptedCycleAt = self.work;
    return false;
  }
  markFramesCircularFrom(self, i);
  if (self.unwound.length !== 0 && !self.answersLowering && !self.lacksStackOfRings) {
    const above = partitionOfRecords(self.unwound.room, 0, self.unwound.length, (it: Pinned<UnwoundQuery>) => it.height <= i);
    markUnwoundCircularFrom(self, above);
  }
  const all = self.mappedConstraintsInProgress.all();
  for (let i2 = 0; i2 < all.length; i2++) {
    all[i2] = [all[i2][0], all[i2][1], either(all[i2][2], all[i2][1] > i)];
  }
  return true;
}

/** The end of `getTypeOfMappedSymbol`, where `popTypeResolution` finds the cycle. Reports 2615 at `c.currentNode`. */
export function circularMappedProperty(self: Checker, mapped: TypeId, name: SemaAtom, reenteredThroughMembers: boolean): void {
  // `resolveMappedTypeMembers` resolves the constraint `keyof R` first, and
  // `resolveReverseMappedTypeMembers` resolves the type of every property of `R`'s source.
  // tsgo finds a cycle through one of those there, with no mapped symbol in progress.
  if (
    reenteredThroughMembers &&
    (checkerTypes(self).objectFlags(mapped) & OBJECT_FLAGS_HAS_REVERSE_MAPPED) === OBJECT_FLAGS_HAS_REVERSE_MAPPED
  )
    return;
  const current = currentNode(self) ?? self.currentSourceElement;
  let at: [FileId, u32, u32];
  if (current !== null) {
    at = spanOfCurrentNode(self, current);
  } else {
    // A check after `checkSourceFile`. See `errorAtCurrentNode`.
    const outermostComparison = self.outermostComparison;
    const errorNode = outermostComparison !== undefined ? outermostComparison : null;
    if (errorNode !== null) at = errorNode;
    else return;
  }
  const ref = propRef(self, mapped, name);
  const property: Arg = ref !== null ? { kind: ArgKind.Prop, value: ref[0] } : { kind: ArgKind.Atom, value: name };
  const diagnostic = pinned(newDiagnostic(self, at, 2615, [property, { kind: ArgKind.Type, value: mapped }]));
  // The id of `mapped` can be task-local, and each task is at a different node.
  const it = mappedOrigin(self, mapped);
  const declaration: [FileId, TypeNodeId] | null = it !== null ? [it[0], it[1]] : null;
  const entry = fxHash<[u32, [FileId, TypeNodeId] | null, Lasting<Bytes[]>]>(
    [diagnostic.code, declaration, diagnostic.args],
    u32AndOptionFileIdAndTypeNodeIdAndBoxU8ssHash,
  );
  addDiagnosticOf(self, { kind: QueryKind.Comparison, value: halvesOf(entry) }, diagnostic);
}

function markUnwoundCircularFrom(self: Checker, from: usize): void {
  const len = self.unwound.length;
  const marked: [usize, usize] = self.unwoundMarked;
  const new_: [[usize, usize], [usize, usize]] =
    from <= marked[1]
      ? [
          [from, Math.max(marked[0], from)],
          [marked[1], len],
        ]
      : [
          [from, len],
          [0, 0],
        ];
  for (const part of [new_[0], new_[1]] as const) {
    const partFrom = part[0];
    const end = part[1];
    for (let at = partFrom; at < end; at++) {
      const q = self.unwound.room[at].query;
      const more = isResolution(self, q);
      self.unwound.room[at].isCircular ||= more;
    }
  }
  self.unwoundMarked = from <= marked[1] ? [Math.min(from, marked[0]), len] : [from, len];
}

export function heightOfNearestResolution(self: Checker, below: usize): usize {
  const known = self.nearestResolutions;
  if (known.length < below) known.resize(below, [0n, 0]);
  let height: usize = below;
  let nearest: usize;
  let askedFrom: usize;
  for (;;) {
    if (height === 0) {
      nearest = 0;
      askedFrom = 0;
      break;
    }
    const [serial, nearest2] = known.room[height - 1];
    if (serial === self.frames.room[height - 1].serial) {
      nearest = nearest2;
      askedFrom = height;
      break;
    }
    if (isResolution(self, self.stack.room[height - 1])) {
      nearest = height;
      askedFrom = height - 1;
      break;
    }
    height--;
  }
  for (let at = askedFrom; at < below; at++) known.room[at] = [self.frames.room[at].serial, nearest >>> 0];
  return nearest;
}

/** Removes `unwound[from..]`. Calls `forget` with each. */
function truncateUnwound(self: Checker, from: usize, forget: (a: Checker, b: Query) => void): void {
  while (self.unwound.length > from) {
    const unwound = (self.unwound.length > 0 ? pinned(self.unwound.pop()) : null)!;
    const equalsCheckQuery2 = self.unwoundAt.lookUp(unwound.query);
    if (equalsCheckQuery2 !== undefined && equalsCheckQuery2 === self.unwound.length) {
      self.unwoundAt.delete(unwound.query);
    }
    if (unwound.isTwice) {
      const all: Lasting<UnwoundQuery[]> = self.unwound.all();
      const below = lastPositionFrom(0, all.length, i => {
        const it = all[i];
        return it.startsOver && equalsQuery(it.query, unwound.query);
      });
      if (below !== null) self.unwoundAt.insert(unwound.query, below);
    }
    if (unwound.isCircular) self.circularWhenUnwound.insert(unwound.query);
    if (unwound.startsOver) forget(self, unwound.query);
  }
  self.unwoundMarked = [Math.min(self.unwoundMarked[0], from), self.unwoundMarked[1]];
  self.unwoundMarked = [self.unwoundMarked[0], Math.min(self.unwoundMarked[1], from)];
}

/**
 * True if `q` is a query that TypeScript tracks as well (`TypeSystemPropertyName`): the type of a named
 * declaration, the return type of a function, the base types of a class or an interface, the target of a
 * type alias, the base constraint of a type, or whether a parameter's initializer can be `undefined`. In
 * TypeScript a circular one is an error and resolves to `any`. Here, any other circular query is unresolved.
 */
export function isResolution(self: Checker, q: Query): boolean {
  switch (q.kind) {
    case QueryKind.Return:
    case QueryKind.ReturnOfSignature:
    case QueryKind.MappedProp:
    case QueryKind.Bases:
    case QueryKind.BaseConstructor:
    case QueryKind.Constraint:
    case QueryKind.InitializerIsUndefined:
    case QueryKind.TypeArguments:
    case QueryKind.AliasTarget:
    case QueryKind.WriteType:
    case QueryKind.ParameterSymbol:
      return true;
    case QueryKind.Symbol: {
      const sym = q.value;
      // `getTypeOfSymbol` tests for a variable or a property first.
      // `getTypeOfFuncClassEnumModule` and `getTypeOfEnumMember` don't push a resolution.
      const flags = self.files.flags(sym);
      return (
        (flags & (SYM_FLAGS_VARIABLE | SYM_FLAGS_PROPERTY | SYM_FLAGS_MODULE_EXPORTS)) !== 0 ||
        (flags & (SYM_FLAGS_FUNCTION | SYM_FLAGS_CLASS | SYM_FLAGS_ENUM | SYM_FLAGS_VALUE_MODULE | SYM_FLAGS_ENUM_MEMBER)) === 0
      );
    }
    case QueryKind.Pat: {
      const { first: file, second: pat } = q;
      // A missing name is an identifier.
      const kind = checkerHir(self, file).pats[pat].kind;
      if (kind.kind === PatKindTag.Ident || kind.kind === PatKindTag.Missing) return true;
      return false;
    }
    case QueryKind.LiteralProp: {
      const { first: file, second: p } = q;
      // `getTypeOfAccessors` of an accessor of an object literal. `Query.Return` of the
      // getter is only `getReturnTypeOfSignature`.
      const kind = checkerHir(self, file).props[p].kind;
      if (kind === PropKind.Getter || kind === PropKind.Setter) return true;
      return false;
    }
    case QueryKind.Declared: {
      const sym = q.value;
      // `getDeclaredTypeOfTypeAlias` is the only one to push `TypeSystemPropertyNameDeclaredType`.
      return (self.files.flags(sym) & SYM_FLAGS_TYPE_ALIAS) !== 0;
    }
    default:
      return false;
  }
}

/**
 * `typeResolutionHasProperty` for the frames from `i` up. In tsgo, `links` belong to one
 * checker. A result that another thread has cached in the meantime is a valid value for any
 * caller, but it's unrelated to the queries this checker has in flight.
 */
function isResolvedSince(self: Checker, i: usize): boolean {
  "use inline";
  const highestFrame = highestFrameWithResult(self);
  return (highestFrame !== null && highestFrame >= i) || isBelowStaleResolution(self, i);
}

/** A frame that is still there has everything below it still there. */
function highestFrameWithResult(self: Checker): usize | null {
  const withResult = self.framesWithResult;
  while (withResult.length > 0) {
    const at = withResult.room[withResult.length - 1][0];
    const serial = withResult.room[withResult.length - 1][1];
    const frame = at < self.frames.length ? self.frames.room[at] : null;
    if (frame !== null && frame.serial === serial) return at;
    if (withResult.length > 0) withResult.pop();
  }
  return null;
}

/** True if there's a stale entry on `typeResolutions` above `stack[i]`. */
export function isBelowStaleResolution(self: Checker, i: usize): boolean {
  "use inline";
  return self.staleResolutions.length > 0 && self.staleResolutions.room[self.staleResolutions.length - 1][0] > i;
}

/** False if `q` isn't on `stack`. Reads the per-class counter that `enter` tests before it scans the stack. */
export function mayBeInFlight(self: Checker, q: Query): boolean {
  return self.inProgress.room[classInProgress(self, q)] !== 0;
}

/** True if `q` is on `stack`. It goes through the entries of the class of `q` alone. */
export function isInFlight(self: Checker, q: Query): boolean {
  "use inline";
  if (!mayBeInFlight(self, q)) return false;
  let next = self.inProgress.room[classInProgress(self, q)];
  const next2 = (): usize | null => {
    while (next !== 0) {
      const at = next - 1;
      next = self.frames.room[at].nextOfClass;
      if (equalsQuery(self.stack.room[at], q)) return at;
    }
    return null;
  };
  let next3: u32 = self.inProgress.room[classInProgress(self, q)];
  const next4 = (): usize | null => {
    while (next3 !== 0) {
      const at = next3 - 1;
      next3 = self.frames.room[at].nextOfClass;
      if (equalsQuery(self.stack.room[at], q)) return at;
    }
    return null;
  };
  let found: usize | null = null;
  for (let item = next4(); item !== null; item = next4()) {
    found = item;
    break;
  }
  return found !== null;
}

/** The position of the innermost `q` on `stack`. */
export function innermostInFlight(self: Checker, q: Query): usize | null {
  let next = self.inProgress.room[classInProgress(self, q)];
  const next2 = (): usize | null => {
    while (next !== 0) {
      const at = next - 1;
      next = self.frames.room[at].nextOfClass;
      if (equalsQuery(self.stack.room[at], q)) return at;
    }
    return null;
  };
  let next3: u32 = self.inProgress.room[classInProgress(self, q)];
  const next4 = (): usize | null => {
    while (next3 !== 0) {
      const at = next3 - 1;
      next3 = self.frames.room[at].nextOfClass;
      if (equalsQuery(self.stack.room[at], q)) return at;
    }
    return null;
  };
  let found: usize | null = null;
  for (let item = next4(); item !== null; item = next4()) {
    found = item;
    break;
  }
  return found;
}

/** The position of the outermost `q` in `stack[from..]`, counted from the bottom of `stack`. */
export function outermostInFlight(self: Checker, q: Query, from: usize): usize | null {
  let next: u32 = self.inProgress.room[classInProgress(self, q)];
  const next2 = (): usize | null => {
    while (next !== 0) {
      const at = next - 1;
      next = self.frames.room[at].nextOfClass;
      if (equalsQuery(self.stack.room[at], q)) return at;
    }
    return null;
  };
  let sum: usize | null = null;
  for (let item = next2(); item !== null; item = next2()) {
    if (item < from) break;
    sum = item;
  }
  return sum;
}

/** `resolvedX == nil && findResolutionCycleStartIndex(target, property) >= 0`, from this checker's own state. */
export function isResolving(self: Checker, q: Query): boolean {
  const from = Math.min(self.resolutionStart, self.stack.length);
  if (!mayBeInFlight(self, q)) return false;
  const position = positionInProgress(self, q, from);
  return position !== null && !isResolvedSince(self, from + position);
}

/** Call when this checker has cached a result for `q`. Marks the frames of `q` that are still on the stack. */
export function noteResult(self: Checker, q: Query): void {
  "use cold";
  if (isResolution(self, q)) {
    highestFrameWithResult(self);
    let next: u32 = self.inProgress.room[classInProgress(self, q)];
    while (next !== 0) {
      const at = next - 1;
      next = self.frames.room[at].nextOfClass;
      if (equalsQuery(self.stack.room[at], q) && !self.frames.room[at].hasResult) {
        self.frames.room[at] = self.frames.room[at].withHasResult(true);
        const withResult = self.framesWithResult;
        const behind = partitionPoint(withResult.room, 0, withResult.length, it => it[0] < at);
        withResult.insert(behind, [at, self.frames.room[at].serial]);
      }
    }
  }
}

/** See `QueryFrame.isStoredByNestedVisit`. */
export function noteStoredByNestedVisit(self: Checker, q: Query): void {
  "use inline";
  if (!mayBeInFlight(self, q)) return;
  let next: u32 = self.inProgress.room[classInProgress(self, q)];
  while (next !== 0) {
    const at = next - 1;
    next = self.frames.room[at].nextOfClass;
    if (!equalsQuery(self.stack.room[at], q)) continue;
    self.frames.room[at] = self.frames.room[at].withIsStoredByNestedVisit(true);
    // To print the message of an error in this frame, the expression was checked again.
    const floors = self.printingFloors;
    if (floors.length > 0 && at < floors.room[floors.length - 1]) self.frames.room[at] = self.frames.room[at].withKeepsReported(true);
  }
}

/**
 * See `QueryFrame.hasReadMembersInPlace`. `height` is that of the
 * `anonymousMembersInPlace` entry that was read. A comparison that began since then isn't
 * stored either, because in tsgo the entry of one that began earlier replaces it.
 */
export function noteMembersInPlaceReadAbove(self: Checker, height: usize): void {
  self.lowestTaint = Math.min(self.lowestTaint, height);
  const end = self.stack.length;
  for (let at = height; at < end; at++) {
    const q = self.stack.room[at];
    // `checkExpressionCached` does store, and then nothing visits the expression or any
    // part of it again, except a visit that's already in progress further down.
    if (q.kind === QueryKind.Expr) {
      const file = q.first;
      if (isCheckedByCheckExpressionCached(self, file, q.second)) {
        if (!self.quickInitializers.all().some(x => x[1] === at) && !subarray(self.stack.room, 0, at).some(other => equalsQuery(other, q)))
          break;
      }
    }
    self.frames.room[at] = self.frames.room[at].withHasReadMembersInPlace(
      either(self.frames.room[at].hasReadMembersInPlace, q.kind === QueryKind.Expr || q.kind === QueryKind.LiteralProp),
    );
  }
}

/**
 * `getTypeOfVariableOrParameterOrProperty` has returned a type that isn't `links.resolvedType`, which a request in between
 * has assigned. The caller gets the one type, and the next check of the expressions in progress gets the other. So they
 * are stored only where tsgo stores them. What is stored doesn't follow from the assigned type, so another task must see
 * both or neither.
 */
export function noteUnassignedType(self: Checker): void {
  "use cold";
  self.task.keepResultsOfCycle(0);
  keepErrorsAboutUnassignedType(self);
  markUnassignedType(self);
}

/**
 * True if every check of `e` is a `checkExpressionCached`, because it's the initializer of a variable,
 * parameter or property (`checkDeclarationInitializer`, `checkVariableLikeDeclaration`), or the
 * expression of a `return` statement (`checkAndAggregateReturnExpressionTypes`, `checkReturnStatement`).
 */
export function isCheckedByCheckExpressionCached(self: Checker, file: FileId, e: ExprId): boolean {
  const hir = checkerHir(self, file);
  const parentOfExpr = checkerBound(self, file).parentOfExpr(e);
  switch (parentOfExpr.kind) {
    case ParentKind.VarInit:
    case ParentKind.ParamDefault:
      return true;
    case ParentKind.MemberInit: {
      const m = parentOfExpr.value;
      return hir.members[m].init === e;
    }
    case ParentKind.Stmt: {
      const s = parentOfExpr.value;
      return stmtIdIsSome(s) && hir.stmts[s].kind.kind === StmtKindTag.Return;
    }
    default:
      return false;
  }
}

/**
 * Changes whenever a computation is cut short at a point that depends on the depth of the
 * caller: an instantiation limit was hit, or the native stack ran low.
 */
export function cuts(self: Checker): u64 {
  return wrapU64(self.limits + self.timesCutShort);
}

/**
 * Changes whenever a query is rejected or a computation is cut short. If it's the same before
 * and after, what was computed in between is complete and may outlive the frames around it.
 */
export function interruptions(self: Checker): [u64, u64, u64] {
  return [self.unmarkedRejections, cuts(self), self.rejectedAt];
}

/**
 * Call when a result that was cut short has been read. Records the same marks as recomputing
 * it would, so that results computed from it are recorded in turn.
 */
export function cutShortAgain(self: Checker): void {
  if (!self.isComparingForQuery && self.earlyParameters.length !== 0) {
    noteGaveUp(self);
    markTaintedByLimit(self);
    return;
  }
  // An instantiation limit has cut it short, and the stack has nothing to do with it.
  if (!self.isComparingForQuery && !self.ranOutOfStack) {
    noteGaveUp(self);
    markTaintedByLimit(self);
    return;
  }
  self.timesCutShort = wrapU64(self.timesCutShort + 1n);
  // Every other cut discards the task.
  if (self.isComparingForQuery) {
    self.task.stopWritingImmediately();
    markRejectedFrom(self, 0);
    return;
  }
  bailedOut(self);
}

/**
 * Call when a query was rejected only because of the depth at which it was made. Made from
 * elsewhere it would have a result, so nothing computed from the missing result may be cached.
 */
export function bailedOut(self: Checker): void {
  bailedOutFrom(self, 0);
}

/** `bailedOut` for the case where the frame at `from` makes the query again. See `startsOverFromLower`. */
export function bailedOutFrom(self: Checker, from: usize): void {
  "use inline";
  noteGaveUp(self);
  markRejectedFrom(self, from);
}

/** What `bailedOutFrom` leaves in the checker. */
function markRejectedFrom(self: Checker, from: usize): void {
  markTaintedFrom(self, from);
  noteCycle(self);
  self.rejectedAt = self.work;
}

/**
 * True if `q` is a `checkExpression` call. A method or accessor of an object literal isn't an expression,
 * and `checkObjectLiteralMethod` calls `checkFunctionExpressionOrObjectLiteralMethod` itself.
 */
function isCheckExpression(self: Checker, q: Query): boolean {
  if (q.kind === QueryKind.Expr) {
    const { first: file, second: e } = q;
    const kind = checkerHir(self, file).exprs[e].kind;
    if (kind.kind === ExprKindTag.Fn) {
      const func = kind.value;
      const kind2 = checkerHir(self, file).fns[func].kind;
      if (!(kind2 === FnKind.Expr || kind2 === FnKind.Arrow)) return false;
    }
    return true;
  }
  return false;
}

/**
 * `c.currentNode`. What `checkExpression` sets is derived from the queries in progress. `getTypeFromTypeNode`
 * never sets it, but `checkSourceElement` visits a type node before anything resolves it: a type node in an
 * expression (`checkAssertion`), the type arguments of a call (`resolveCall`), the signature of a function
 * expression (`lookedAtTypeNode`), and the type nodes that the checks after `checkSourceFile` query. A
 * type node reached through any other query is resolved on demand and doesn't change `currentNode`. Returns
 * `null` if `currentNode` is what `checkSourceElement` set, see `currentSourceElement`.
 */
export function currentNode(self: Checker): CurrentNode | null {
  const instantiatingGenericArgument = self.instantiatingGenericArgument;
  if (instantiatingGenericArgument !== null) {
    const [file, e, depth] = instantiatingGenericArgument;
    const all = self.stack.all();
    const queryFrames = self.frames.all();
    const count = Math.min(all.length, queryFrames.length);
    if (!anyFrom(depth, count, i => !queryFrames[i].isQuickType && isCheckExpression(self, all[i]))) {
      return { kind: CurrentNodeKind.Expr, first: file, second: e };
    }
  }
  const all = self.stack.all();
  const queryFrames = self.frames.all();
  const count = Math.min(all.length, queryFrames.length);
  const innermostExpr = lastPositionFrom(0, count, i => !queryFrames[i].isQuickType && isCheckExpression(self, all[i]));
  // `checkSourceElement` has set it since the innermost `checkExpression` began.
  const before = innermostExpr !== null ? self.frames.room[innermostExpr].sourceElement : null;
  if (
    !(self.currentSourceElement === null || before === null
      ? self.currentSourceElement === null && before === null
      : equalsCurrentNode(self.currentSourceElement, before))
  )
    return null;
  let inner = subarray(self.stack.room, innermostExpr ?? 0, self.stack.length);
  let current: CurrentNode | null = null;
  if (innermostExpr !== null) {
    const item = inner.length >= 1 ? inner[0] : null;
    if (inner.length >= 1 && item !== null && item.kind === QueryKind.Expr) {
      const { first: file, second: e } = item;
      const rest = subarray(inner, 1);
      current = { kind: CurrentNodeKind.Expr, first: file, second: e } as CurrentNode | null;
      switch (checkerHir(self, file).exprs[e].kind.kind) {
        case ExprKindTag.As:
        case ExprKindTag.Satisfies:
        case ExprKindTag.Instantiation:
        case ExprKindTag.Call:
        case ExprKindTag.New:
        case ExprKindTag.TaggedTemplate:
        case ExprKindTag.Jsx:
          break;
        default: {
          const item = rest.length >= 1 ? rest[0] : null;
          const x =
            rest.length >= 1 &&
            item !== null &&
            item.kind === QueryKind.TypeNode &&
            self.lookedAtTypeNode !== null &&
            self.lookedAtTypeNode[0] === item.first &&
            self.lookedAtTypeNode[1] === item.second;
          if (!x) return current;
        }
      }
      const restItem = rest.length >= 1 ? rest[0] : null;
      if (rest.length >= 1 && restItem !== null && restItem.kind === QueryKind.Call) {
        const rest2 = subarray(rest, 1);
        inner = rest2;
      } else {
        inner = rest;
      }
    }
  }
  for (const q of inner) {
    if (q.kind !== QueryKind.TypeNode) break;
    const { first: file, second: node } = q;
    current = { kind: CurrentNodeKind.TypeNode, first: file, second: node } as CurrentNode | null;
  }
  return current;
}

/** Notes `resolutionStart` of the query that's entered, because it's of use only when the stack is full. */
function noteResolutionStart(self: Checker): void {
  "use cold";
  const height = self.stack.length;
  while (self.resolutionStarts.length > 0 && self.resolutionStarts.room[self.resolutionStarts.length - 1].height >= height) {
    self.resolutionStarts.length > 0 ? self.resolutionStarts.pop() : null;
  }
  self.resolutionStarts.push(new ResolutionStart(height, self.work, self.resolutionStart));
}

/** `IsPartOfTypeNode(c.currentNode)` */
export function isCurrentNodePartOfTypeNode(self: Checker): boolean {
  const current = currentNode(self) ?? self.currentSourceElement;
  if (current === null) return false;
  const [file, node]: [FileId, Node] = nodeOfCurrentNode(self, current);
  return checkerHir(self, file).isPartOfTypeNode(node);
}

/** `resolutionStart` when `stack[at]` was entered, if less than half of the stack was left then. */
function resolutionStartOf(self: Checker, at: usize): usize | null {
  const above = partitionPoint(
    self.resolutionStarts.room,
    0,
    self.resolutionStarts.length,
    (noted: ResolutionStart): boolean => noted.height <= at,
  );
  if (!(above >= 1)) return null;
  const noted = self.resolutionStarts.room[above - 1];
  const isNoted = noted.height === at && self.frames.room[at].serial === noted.serial;
  return isNoted ? noted.start : null;
}

export function nodeOfCurrentNode(self: Checker, current: CurrentNode): [FileId, Node] {
  switch (current.kind) {
    case CurrentNodeKind.Expr: {
      const { first: file, second: e } = current;
      return [file, checkerHir(self, file).node<ExprId>(e, exprIdToNode)];
    }
    case CurrentNodeKind.TypeNode: {
      const { first: file, second: node } = current;
      return [file, checkerHir(self, file).node<TypeNodeId>(node, typeNodeIdToNode)];
    }
    case CurrentNodeKind.Node: {
      const { first: file, second: node } = current;
      return [file, node];
    }
  }
}

/**
 * Every function in the files of what is in flight may be part of the same ring. If that would need more stack
 * than `mostStackOfRings`, `stackLimit` is all it gets, because stack that has been used once takes memory.
 */
function raiseStackLimitOfRings(self: Checker): void {
  "use cold";
  if (self.mostStackOfRings === self.stackLimit) return;
  const symbols = pinned(HashSet.default2<Query, typeof OfCheckQuery>(OfCheckQuery));
  const returns = pinned(HashSet.default2<Query, typeof OfCheckQuery>(OfCheckQuery));
  const calls = pinned(HashSet.default2<Query, typeof OfCheckQuery>(OfCheckQuery));
  const files = pinned(HashSet.default2<FileId, typeof OfFileId>(OfFileId));
  for (const q of self.stack.all()) {
    let file: FileId;
    switch (q.kind) {
      case QueryKind.Return: {
        const file2 = q.first;
        returns.insert(q);
        file = file2;
        break;
      }
      case QueryKind.Symbol: {
        const sym = q.value;
        symbols.insert(q);
        file = sym.file;
        break;
      }
      case QueryKind.Call: {
        const file2 = q.first;
        calls.insert(q);
        file = file2;
        break;
      }
      default:
        continue;
    }
    files.insert(file);
  }
  const inFlight = Math.max(Math.max(symbols.all.length, returns.all.length), calls.all.length);
  if (inFlight === 0) return;
  const iterator: Pinned<HashSetIter<FileId>> = new HashSetIter<FileId>(files.all.all(), 0);
  let sum: usize = 0;
  for (let next: FileId | null = iterator.next(); next !== null; next = iterator.next()) {
    sum = sum + checkerHir(self, next).fns.length;
  }
  // A ring of calls, or of variables, goes around once more for what the functions return.
  const rounds = returns.all.length < 0 + Math.trunc(inFlight / 2) ? 2 : 1;
  const needed = (0 + Math.trunc(usizeOfInt(stackInUse(self)) / inFlight)) * sum * rounds;
  if (needed <= self.mostStackOfRings - (0 + Math.trunc(self.mostStackOfRings / 8))) {
    self.stackLimitOfRings = self.mostStackOfRings as usize;
  }
}

/** `GetErrorRangeForNode(c.currentNode)` */
export function spanOfCurrentNode(self: Checker, current: CurrentNode): [FileId, u32, u32] {
  switch (current.kind) {
    case CurrentNodeKind.Expr: {
      const { first: file, second: e } = current;
      return [file, errorStartInsideParentheses(self, file, e), errorEndInsideParentheses(self, file, e)];
    }
    case CurrentNodeKind.TypeNode: {
      const { first: file, second: node } = current;
      return [file, checkerHir(self, file).skipTriviaOfNodeAt(checkerHir(self, file).types[node].pos), endOfTypeNode(self, file, node)];
    }
    case CurrentNodeKind.Node: {
      const { first: file, second: node } = current;
      const [start, end]: [u32, u32] = getErrorRangeForNode(self, file, node);
      return [file, start, end];
    }
  }
}

/**
 * `instantiateTypeWithAlias`, `getConditionalType`: an instantiation limit was hit. Reports
 * 2589 at `currentNode` and returns the error type. Safe to call after any rejected `enter`.
 * Returns `UNRESOLVED` where the recursion here isn't evidence of recursion in tsgo: after a
 * rejection, and more than 60 levels of `instantiate` deep under a conditional type.
 */
export function excessivelyDeep(self: Checker): TypeId {
  "use inline";
  noteGaveUp(self);
  if (!isLimitInTsgo(self)) return TYPE_ID_BLANK;
  errorAtCurrentNode(self, 2589);
  return TYPE_ID_ERROR;
}

/**
 * `excessivelyDeep` for `tailCount == 1000` in `getConditionalType`. Every call counts from 0, so the result is
 * the same at any depth, and the queries in progress store theirs. The next request finds the error type in
 * `root.instantiations` and reports nothing.
 */
export function tooManyTailCalls(self: Checker): TypeId {
  "use inline";
  if (!isLimitInTsgo(self)) {
    noteGaveUp(self);
    return TYPE_ID_BLANK;
  }
  noteLimitForEveryCaller(self);
  reportLimitAtCurrentNode(self, 2589);
  return TYPE_ID_ERROR;
}

/** True if the query at `stack[at]` is a resolution that's in progress further down too. */
function isInProgressBelow(self: Checker, at: usize): boolean {
  const q = self.stack.room[at];
  let next: u32 = self.frames.room[at].nextOfClass;
  while (next !== 0 && isResolution(self, q)) {
    const below = next - 1;
    if (equalsQuery(self.stack.room[below], q)) return true;
    next = self.frames.room[below].nextOfClass;
  }
  return false;
}

function isLimitInTsgo(self: Checker): boolean {
  // Only the call right after a rejected `enter` sees the rejection.
  const old = self.lastEnter;
  self.lastEnter = EnterOutcome.Entered;
  if (old === EnterOutcome.Rejected) return false;
  // `getConditionalType` loops where `conditionalType` recurses, so a tail call costs one
  // level of `instantiate` here and none in tsgo. `instantiate` allows at least 60 levels.
  return self.instantiationDepth <= 60 || !self.stack.all().some(x => x.kind === QueryKind.Cond);
}

function restartContexts(self: Checker, floor: usize): RestartContexts {
  "use inline";
  return new RestartContexts(
    floor,
    self.unwoundAt.rows.keys.length,
    self.flowLoops.length !== 0,
    lastEntry(self.inferenceContexts.all(), (it: InferenceContextInfo): [FileId, ExprId] => [it.file, it.node]),
    lastEntry(self.contextChecking.checks.all(), (it: ContextCheck): [FileId, FnId] => it.function_),
    lastEntry<[usize, u64, [FileId, FnId], [SigId | null, boolean], TypeId | null], [u64, [FileId, FnId]]>(
      self.contextCheckedUnder.all(),
      (it: [usize, u64, [FileId, FnId], [SigId | null, boolean], TypeId | null]): [u64, [FileId, FnId]] => [it[1], it[2]],
    ),
    lastEntry<[usize, usize], [usize, usize]>(self.quickInitializers.all(), (it: [usize, usize]): [usize, usize] => it),
    innermostBarrier(self),
  );
}

/**
 * `instantiateTypeWithAlias`: `instantiationDepth == 100`. `instantiationDepth` counts what tsgo counts under a
 * conditional type too, because `resolveConditional` follows a tail call in a loop, as `getConditionalType` does.
 */
export function instantiationTooDeep(self: Checker): TypeId {
  // The depth is tested in front of every cache, so the refused one itself would be refused again.
  if (self.leavesDepthLimitUnreported && self.instantiationCount < 0x4c4b40) {
    const at = Math.trunc(self.instantiationChain.length / 2);
    if (at < self.instantiationChain.length) {
      const middle = self.instantiationChain.room[at];
      let holds: boolean = false;
      if (self.refusedInstantiations.length > 0) {
        const refusedInstantiation = self.refusedInstantiations.room[self.refusedInstantiations.length - 1];
        holds = refusedInstantiation[0] === middle[0] && refusedInstantiation[1] === middle[1];
      }
      if (!holds) self.refusedInstantiations.push(middle);
    }
  }
  noteGaveUp(self);
  self.instantiationLimitHits = wrapU64(self.instantiationLimitHits + 1n);
  const old = self.lastEnter;
  self.lastEnter = EnterOutcome.Entered;
  if (old === EnterOutcome.Rejected) return TYPE_ID_BLANK;
  if (self.leavesDepthLimitUnreported && self.instantiationCount < 0x4c4b40) {
    noteLimit(self);
    markTaintedFrom(self, 0);
    return TYPE_ID_ERROR;
  }
  errorAtCurrentNode(self, 2589);
  return TYPE_ID_ERROR;
}

function isRestartable(self: Checker, q: Query): boolean {
  "use inline";
  return (
    (q.kind === QueryKind.Symbol || q.kind === QueryKind.Return || q.kind === QueryKind.Declared) &&
    !hasContextInProgress(self, q) &&
    (self.flowLoops.length === 0 || isResolution(self, q))
  );
}

/** Returns None if `stack[at]` starts over. Otherwise, it doesn't before one of these has ended. */
function contextsPreventingRestart(self: Checker, at: usize): Pinned<RestartContexts> | null {
  const q = self.stack.room[at];
  const contexts = pinned(RestartContexts.default());
  if (!(q.kind === QueryKind.Symbol || q.kind === QueryKind.Return || q.kind === QueryKind.Declared)) return contexts.copy();
  const context: ContextInProgress | null = contextInProgress(self, q);
  if (context !== null && context.kind === ContextInProgressKind.Inference) {
    const at = context.value;
    const it = self.inferenceContexts.room[at];
    contexts.inferenceContext = [at, [it.file, it.node]];
    return contexts.copy();
  }
  if (context !== null && context.kind === ContextInProgressKind.Check) {
    const at = context.value;
    contexts.contextCheck = [at, self.contextChecking.checks.room[at].function_];
    return contexts.copy();
  }
  if (context !== null && context.kind === ContextInProgressKind.CheckedUnder) {
    const at = context.value;
    const it = self.contextCheckedUnder.room[at];
    contexts.contextCheckedUnder = [at, [it[1], it[2]]];
    return contexts.copy();
  }
  if (self.flowLoops.length === 0) return null;
  contexts.hasFlowLoops = true;
  if (isResolution(self, q)) {
    const all = self.quickInitializers.all();
    const x = positionFrom(0, all.length, i => {
      const it = all[i];
      return at >= it[0] && at < it[1];
    });
    if (x === null) return null;
    contexts.quickInitializer = [x, self.quickInitializers.room[x]];
  }
  return contexts.copy();
}

/**
 * `checkSourceElement`, `checkDeferredNode` and `checkExpressionEx` begin with
 * `c.instantiationCount = 0`, so the limit of 5,000,000 applies to one statement or expression. The
 * checks that `checkFile` runs after `checkSourceFile` are parts of those functions. They visit the
 * nodes in their own loops, and nothing marks where the check of a node begins. But whatever such a
 * check requests begins while nothing is in progress. `enter`, `beginComparison` and `instantiate`
 * call this, and every instantiation is under one of them. Returns true if nothing is in progress.
 */
export function resetInstantiationCountIfIdle(self: Checker): boolean {
  "use inline";
  const isIdle =
    self.stack.length === 0 &&
    self.instantiationDepth === 0 &&
    self.currentSourceElement === null &&
    self.outermostComparison === undefined;
  if (isIdle) self.instantiationCount = 0;
  return isIdle;
}

/**
 * Call at the start of a `checkTypeRelatedToEx` run, or of `checkTypeAssignableToAndOptionallyElaborate`,
 * which has several runs. `errorNode` is its `errorNode`. Returns true if no query, instantiation or
 * comparison is in progress. Pass the result to `endComparison`.
 */
export function beginComparison(self: Checker, errorNode: [FileId, u32, u32] | null): boolean {
  const isOutermost = self.stack.length === 0 && self.instantiationDepth === 0 && self.outermostComparison === undefined;
  if (isOutermost) {
    resetInstantiationCountIfIdle(self);
    self.outermostComparison = errorNode;
  }
  return isOutermost;
}

/** Returns where the part of `known` that still holds ends. */
function validEndOf(self: Checker, known: Pinned<UnrestartableRange>): usize {
  if (areRestartContextsOpen(self, known.contexts, 0)) {
    const there = partitionPoint(self.frames.room, 0, self.frames.length, (frame): boolean => frame.serial < known.work);
    return Math.min(known.to, there);
  }
  return 0;
}

export function endComparison(self: Checker, isOutermost: boolean): void {
  "use inline";
  if (isOutermost) self.outermostComparison = undefined;
}

/**
 * Returns the position of the innermost query in `stack[floor..]` that starts over. It looks at each query in flight
 * once, unless a context that kept it from starting over has ended.
 */
function innermostRestartable(self: Checker, floor: usize): usize | null {
  let at: usize = self.stack.length;
  const contexts = pinned(RestartContexts.default());
  for (;;) {
    if (self.unrestartableRanges.length > 0) {
      const known = self.unrestartableRanges.room[self.unrestartableRanges.length - 1];
      const end = validEndOf(self, known);
      const isOver = end <= known.from;
      if (isOver || end === at) {
        if (!isOver) {
          at = known.from;
          contexts.include(known.contexts);
        }
        self.unrestartableRanges.length > 0 ? pinned(self.unrestartableRanges.pop()) : null;
        continue;
      }
    }
    if (at <= floor) break;
    const it: Pinned<RestartContexts> | null = contextsPreventingRestart(self, at - 1);
    if (it !== null) {
      contexts.include(it);
    } else {
      break;
    }
    at--;
  }
  const last = self.unrestartableRanges.length - 1;
  if (self.unrestartableRanges.length > 0) {
    const below = self.unrestartableRanges.room[last];
    below.to = Math.min(below.to, at);
  }
  if (at < self.stack.length)
    self.unrestartableRanges.push(new UnrestartableRange(/* from */ at, /* to */ self.stack.length, self.work, contexts.copy()));
  return at > floor ? at - 1 : null;
}

/**
 * `c.errorAt(c.currentNode, ..)`: the computation in progress has reached a limit. Like a
 * tsgo checker, the task reports it once, at the node it's checking at that moment, and stores
 * the results of the queries that began at depth 0. What a task sees is a function of the
 * program, so which task reaches the limit, and at which node, is too.
 */
export function errorAtCurrentNode(self: Checker, code: u32): void {
  "use cold";
  if (!reportAtCurrentNode(self, code)) return;
  // A query that began under an instantiation had less depth left than the same query has
  // from depth 0, where a finite type doesn't reach the limit. tsgo stores its result
  // regardless, and which types that breaks depends on the order in which it checks files.
  const all = self.frames.all();
  const from = positionFrom(0, all.length, i => all[i].entryDepth > 0);
  if (from !== null) {
    markTaintedFrom(self, from);
    // That doesn't apply to an infinite type (`isRunaway`), that is, a type node that's in
    // progress several times.
    const end = self.stack.length;
    for (let i = from; i < end; i++) {
      const q = self.stack.room[i];
      if (
        q.kind === QueryKind.TypeNode &&
        (subarray(self.stack.room, 0, i).some(other => equalsQuery(other, q)) ||
          subarray(self.stack.room, i + 1, self.stack.length).some(other => equalsQuery(other, q)))
      ) {
        const ref = new Ref<Marks>(self.frames.room[i].marks);
        marksClearTainted(ref, self.fullyMarked);
        self.frames.room[i] = self.frames.room[i].withMarks(ref.value);
      }
    }
  }
}

/** Returns false if there's no node to report at. Nothing in progress is stored then. */
function reportAtCurrentNode(self: Checker, code: u32): boolean {
  "use inline";
  noteGaveUp(self);
  return reportLimitAtCurrentNode(self, code);
}

/** Returns the position of the outermost one. */
function outermostRestartable(self: Checker, floor: usize): usize | null {
  let at: usize = floor;
  while (at < self.stack.length) {
    const next = partitionOfRecords(
      self.unrestartableRanges.room,
      0,
      self.unrestartableRanges.length,
      (known: Pinned<UnrestartableRange>) => known.from <= at,
    );
    const known: Pinned<UnrestartableRange> | null = next >= 1 ? self.unrestartableRanges.room[next - 1] : null;
    const end = known !== null ? validEndOf(self, known) : 0;
    if (end > at) {
      at = end as usize;
    } else {
      if (contextsPreventingRestart(self, at) === null) return at;
      at++;
    }
  }
  return null;
}

/**
 * Call in front of `reportLimitAtCurrentNode` at a limit that every evaluation of the type reaches, whatever was
 * computed before. Only the node to report at depends on which file gets there first. So the task is trusted if every
 * earlier file is final, and the file doesn't wait for the last round.
 */
function noteLimitForEveryCaller(self: Checker): void {
  "use cold";
  if (spanToReportLimitAt(self) === null) {
    noteGaveUp(self);
    return;
  }
  noteStateWasRead(self);
  self.task.commitOnlyBetweenFiles();
  self.task.discardUnlessFirst(() => false);
}

/** `errorAtCurrentNode(2590)` for a cross product of unions. */
export function refuseCrossProduct(self: Checker): void {
  "use cold";
  // `errorAtCurrentNode` doesn't let these queries store their results.
  if (self.frames.all().some(x => x.entryDepth > 0)) {
    errorAtCurrentNode(self, 2590);
    return;
  }
  noteLimitForEveryCaller(self);
  reportLimitAtCurrentNode(self, 2590);
}

/** False if one of `contexts` has ended. */
function areRestartContextsOpen(self: Checker, contexts: Pinned<RestartContexts>, floor: usize): boolean {
  return (
    contexts.floor <= floor &&
    contexts.unwound <= self.unwoundAt.rows.keys.length &&
    (!contexts.hasFlowLoops || self.flowLoops.length !== 0) &&
    stillHas<InferenceContextInfo, u32, u32>(
      self.inferenceContexts.all(),
      contexts.inferenceContext,
      (it: InferenceContextInfo): [FileId, ExprId] => [it.file, it.node],
      atomEq,
      atomEq,
    ) &&
    stillHas<ContextCheck, u32, u32>(
      self.contextChecking.checks.all(),
      contexts.contextCheck,
      (it: ContextCheck): [FileId, FnId] => it.function_,
      atomEq,
      atomEq,
    ) &&
    stillHas<[usize, u64, [FileId, FnId], [SigId | null, boolean], TypeId | null], u64, [FileId, FnId]>(
      self.contextCheckedUnder.all(),
      contexts.contextCheckedUnder,
      (it: [usize, u64, [FileId, FnId], [SigId | null, boolean], TypeId | null]): [u64, [FileId, FnId]] => [it[1], it[2]],
      idEq,
      fileIdAndFnIdEqPartialEq2,
    ) &&
    stillHas<[usize, usize], usize, usize>(
      self.quickInitializers.all(),
      contexts.quickInitializer,
      (it: [usize, usize]): [usize, usize] => it,
      usizeEqPartialEq,
      usizeEqPartialEq,
    ) &&
    orderOfOptions(contexts.barrier, innermostBarrier(self), (x, y) => orderOf(x, y)) <= 0
  );
}

/** `errorAtCurrentNode(2590)` for the intersection of two unions, neither of which has primitive types alone. */
export function refuseCrossProductOfTwoUnions(self: Checker): void {
  "use cold";
  if (!self.isComparingForQuery || spanToReportLimitAt(self) !== null) {
    errorAtCurrentNode(self, 2590);
    return;
  }
  self.sizeRefusalsInQueries = wrapU64(self.sizeRefusalsInQueries + 1n);
  noteStateWasRead(self);
  self.task.stopWritingImmediately();
  reportLimitAtCurrentNode(self, 2590);
}

/**
 * Returns the innermost entry of `eager` that isn't one of `loopValues`. A query from below it isn't asked for what is
 * above it: a cycle through it is unresolved, and it would be an error without it.
 */
export function innermostBarrier(self: Checker): usize | null {
  let loops = self.loopValues.all();
  const all = self.eager.all();
  let found: usize | null = null;
  for (let i = all.length - 1; i >= 0; i--) {
    const at = all[i];
    const left: Lasting<usize[]> = loops;
    let x: usize | null;
    if (left.length > 0 && left[left.length - 1] === at) {
      loops = subarray(left, 0, left.length - 1);
      x = left[left.length - 1];
    } else {
      x = null;
    }
    if (x === null) {
      found = at;
      break;
    }
  }
  return found ?? null;
}

/**
 * True if what `q` is about is declared in one of the expressions being checked as arguments, or in a function whose
 * first check is in progress or isn't published yet.
 */
function hasContextInProgress(self: Checker, q: Query): boolean {
  if (self.inferenceContexts.length === 0 && self.contextChecking.isEmpty() && self.contextCheckedUnder.length === 0) return false;
  if (q.kind === QueryKind.Return || q.kind === QueryKind.Symbol || q.kind === QueryKind.Declared)
    return contextInProgress(self, q) !== null;
  return true;
}

/** Where `reportAtCurrentNode` reports. `null`: nowhere. */
function spanToReportLimitAt(self: Checker): [FileId, u32, u32] | null {
  // Under `eager`, tsgo evaluates this later or never, with another `currentNode`. It does evaluate `loopValues` there.
  if (self.eager.length > self.loopValues.length) return null;
  // Outside of an expression, `c.currentNode` is the statement or declaration that `checkSourceElement`
  // is at. The checks after `checkSourceFile` don't know it. The `errorNode` of their comparison
  // begins at the same position for an assignment, a variable declaration and a `return` statement.
  const current = currentNode(self);
  if (current !== null) return spanOfCurrentNode(self, current);
  // A comparison without an `errorNode` that `checkSourceFile` makes: of a rest
  // parameter with an array type (2370), of the two types of an assertion.
  const outermostComparison = self.outermostComparison;
  const fileId = outermostComparison !== undefined ? outermostComparison : null;
  if (fileId !== null) return fileId;
  const f = (): [FileId, u32, u32] | null => {
    const current = self.currentSourceElement;
    if (current === null) return null;
    return spanOfCurrentNode(self, current);
  };
  return f();
}

/** `reportAtCurrentNode`, but for what becomes of the task. */
function reportLimitAtCurrentNode(self: Checker, code: u32): boolean {
  const at = spanToReportLimitAt(self);
  if (at === null) {
    // The result is the error type, to which everything is related, and tsgo reports 2589.
    // The count is reset as in tsgo, so the file isn't reported as clean.
    if (self.eager.length === 0 && self.instantiationCount >= 0x4c4b40) self.ranOutOfStack = true;
    markTaintedByLimit(self);
    return false;
  }
  // Past the limit of 5,000,000, every further instantiation in the statement reports the same error.
  // `sortAndDeduplicateDiagnostics` would keep only one, so don't accumulate millions until then.
  if (!isLastDiagnosticOfTask(self, at, code)) addDiagnosticOf(self, null, Reported.bare(at, code));
  return true;
}

/** Returns the first of them, for the type of one declaration. */
function contextInProgress(self: Checker, q: Query): ContextInProgress | null {
  if (q.kind === QueryKind.Return) {
    const { first: file, second: func } = q;
    const f = (file: FileId, at: u32): ContextInProgress | null => {
      const all = self.inferenceContexts.all();
      const at2 = positionFrom(0, all.length, i => {
        const it = all[i];
        const { file: of, node: e } = it;
        return of === file && at >= startOf(self, of, e) && at < endOfExpr(self, of, e);
      });
      if (at2 !== null) {
        return { kind: ContextInProgressKind.Inference, value: at2 };
      }
      const contextChecks: Lasting<ContextCheck[]> = self.contextChecking.checks.all();
      let found: usize | null = null;
      let count = 0;
      for (const contextCheck of contextChecks) {
        const of = contextCheck.function_[0];
        const func = contextCheck.function_[1];
        if (of === file) {
          const context = takesContext(self, of, func);
          if (context === null || (of === file && at >= startOf(self, of, context) && at < endOfExpr(self, of, context))) {
            found = count;
            break;
          }
        }
        count++;
      }
      const check_: usize | null = found;
      if (check_ !== null) {
        return { kind: ContextInProgressKind.Check, value: check_ };
      }
      const all2 = self.contextCheckedUnder.all();
      let found2: usize | null = null;
      let count2 = 0;
      for (const item of all2) {
        const of = item[2][0];
        const func = item[2][1];
        if (of === file) {
          const context = takesContext(self, of, func);
          if (context === null || (of === file && at >= startOf(self, of, context) && at < endOfExpr(self, of, context))) {
            found2 = count2;
            break;
          }
        }
        count2++;
      }
      const at3: usize | null = found2;
      if (at3 === null) return null;
      return { kind: ContextInProgressKind.CheckedUnder, value: at3 };
    };
    return f(file, checkerHir(self, file).fns[func].start);
  }
  if (q.kind === QueryKind.Symbol || q.kind === QueryKind.Declared) {
    const sym = q.value;
    const declarations = self.files.declsOf(sym);
    const all = listDeref<[FileId, Decl]>(declarations);
    let found: ContextInProgress | null = null;
    for (const item of all) {
      const file = item[0];
      const f = (file: FileId, at: u32): ContextInProgress | null => {
        const inferenceContextInfos = self.inferenceContexts.all();
        const at2 = positionFrom(0, inferenceContextInfos.length, i => {
          const it = inferenceContextInfos[i];
          const { file: of, node: e } = it;
          return of === file && at >= startOf(self, of, e) && at < endOfExpr(self, of, e);
        });
        if (at2 !== null) {
          return { kind: ContextInProgressKind.Inference, value: at2 };
        }
        const contextChecks: Lasting<ContextCheck[]> = self.contextChecking.checks.all();
        let found: usize | null = null;
        let count = 0;
        for (const contextCheck of contextChecks) {
          const of = contextCheck.function_[0];
          const func = contextCheck.function_[1];
          if (of === file) {
            const context = takesContext(self, of, func);
            if (context === null || (of === file && at >= startOf(self, of, context) && at < endOfExpr(self, of, context))) {
              found = count;
              break;
            }
          }
          count++;
        }
        const check_: usize | null = found;
        if (check_ !== null) {
          return { kind: ContextInProgressKind.Check, value: check_ };
        }
        const all = self.contextCheckedUnder.all();
        let found2: usize | null = null;
        let count2 = 0;
        for (const item of all) {
          const of = item[2][0];
          const func = item[2][1];
          if (of === file) {
            const context = takesContext(self, of, func);
            if (context === null || (of === file && at >= startOf(self, of, context) && at < endOfExpr(self, of, context))) {
              found2 = count2;
              break;
            }
          }
          count2++;
        }
        const at3: usize | null = found2;
        if (at3 === null) return null;
        return { kind: ContextInProgressKind.CheckedUnder, value: at3 };
      };
      const f2 = f(file, filesStartOfDeclaration(self.files, file, item[1]));
      if (f2 !== null) {
        found = f2;
        break;
      }
    }
    return found;
  }
  return null;
}

/** 2859 in `checkTypeRelatedToEx` without an error node: `errorNode = c.currentNode`. */
export function errorAboutComparisonAtCurrentNode(self: Checker, args: Lasting<Arg[]>): void {
  "use cold";
  const current = currentNode(self) ?? self.currentSourceElement;
  const x = self.eager.length === 0;
  if (current !== null && x) {
    const diagnostic = pinned(newDiagnostic(self, spanOfCurrentNode(self, current), 2859, args));
    // tsgo caches the overflow in the relation cache, so the next comparison of the two
    // types is a cache hit and reports nothing.
    const hasher = pinned(FxHasher.default());
    hasher.writeUsize(diagnostic.args.length);
    for (const arg of diagnostic.args) {
      hasher.writeUsize(arg.length);
      hasher.write(arg);
    }
    const comparison: Query = { kind: QueryKind.Comparison, value: halvesOf(hasher.finish()) };
    addDiagnosticOf(self, comparison, diagnostic);
  }
}

/** See `pullsContextualTypesAt`. */
export function pullsContextualTypes(self: Checker): boolean {
  return self.stack.length === self.pullsContextualTypesAt;
}

/**
 * Pops the frame of `q`. Returns `Ok` if the result is final, with a token that permits storing it. Returns
 * `Err` if the result depends on a frame that's still in progress, so it may only go to `cacheProvisionally`.
 */
export function leave(self: Checker, q: Query): Stored | ThrownTaskOpen {
  if (self.frames.length > 0) {
    const frame = self.frames.room[self.frames.length - 1];
    if (
      frame.nextOfClass === 0 &&
      !frame.marks.tainted &&
      self.reported.length <= frame.reportedFrom &&
      self.staleResolutions.length === 0 &&
      self.task.cyclesEndBelow(self.stack.length)
    ) {
      const { class_, circular, heldBack } = frame;
      const popped = self.stack.length > 0 ? self.stack.pop() : null;
      if (self.frames.length > 0) self.frames.pop();
      self.lastEnter = EnterOutcome.Entered;
      self.inProgress.room[class_] = 0;
      self.leftACycle = circular;
      return storedSince(heldBack);
    }
  }
  const result = leaveSlowly(self, q);
  if (result instanceof ThrownTaskOpen) return result;
  return result;
}

function leaveSlowly(self: Checker, q: Query): Stored | ThrownTaskOpen {
  "use cold";
  const popped = self.stack.length > 0 ? self.stack.pop() : null;
  self.task.leavesTheCyclesBelow(self.stack.length);
  self.lastEnter = EnterOutcome.Entered;
  let frame: QueryFrame = (self.frames.length > 0 ? self.frames.pop() : null)!;
  frame = frame.withIsLeftWithErrors(self.reported.length > frame.reportedFrom);
  // It's still in progress for what starts over, and circular when it's entered again.
  if (
    frame.circular &&
    !self.answersLowering &&
    !self.lacksStackOfRings &&
    self.restartWith !== null &&
    self.unwindTo <= self.stack.length &&
    self.unwindWork === wrapU64(self.work + 1n)
  ) {
    frame = frame.withCircular(false);
    self.circularWhenUnwound.insert(q);
  }
  self.inProgress.room[frame.class_] = frame.nextOfClass;
  if (frame.nextOfClass !== 0) {
    if ((!frame.marks.tainted || frame.circular) && !isParameterBeingAssigned(self, q)) noteResult(self, q);
  }
  self.leftACycle = self.staleResolutions.length === 0 ? frame.circular : popTypeResolution(self, q, frame.circular);
  if (self.reported.length > frame.reportedFrom) settleReported(self, frame, q);
  if (frame.marks.tainted) {
    self.leftFrame = frame;
    return new ThrownTaskOpen(true);
  }
  return storedSince(frame.heldBack);
}

/** `leave` has just returned `Err`. */
export function isLeftWithErrors(self: Checker): boolean {
  "use inline";
  const leftFrame: QueryFrame | null = self.leftFrame;
  return leftFrame !== null && leftFrame.isLeftWithErrors;
}

/**
 * `leave` for `module` or `exports`. The first time, its entry stays on `typeResolutions`. Only its
 * own file refers to it, and `checkSourceFile` checks every reference. So for a single checker,
 * which visits the files in program order, the first time is no later than the check of that file.
 */
export function leaveWithoutPop(self: Checker, symbol: Sym): Stored | ThrownTaskOpen {
  const current = self.task.file;
  const isResolvedByCheck = current !== null && current !== symbol.file && isCheckedNoLaterThan(self, symbol.file, current);
  if (!isResolvedByCheck && self.frames.length > 0) {
    const frame = self.frames.room[self.frames.length - 1];
    if (self.unpoppedResolutions.insert(symbol)) {
      const height = self.frames.length - 1;
      const circular = frame.circular;
      const above = partitionPoint(self.staleResolutions.room, 0, self.staleResolutions.length, stale => stale[0] <= height);
      self.staleResolutions.insert(above, [height, circular]);
      // Which of the resolutions around it are circular depends on which file gets here first.
      const outermost = positionFrom(0, height, i => isPoppedResolution(self, self.stack.room[i]));
      if (outermost !== null) closeCycle(self, outermost);
    }
  }
  const result = leave(self, { kind: QueryKind.Symbol, value: symbol });
  if (result instanceof ThrownTaskOpen) return result;
  return result;
}

/** True if TypeScript calls `popTypeResolution` for `q`. */
function isPoppedResolution(self: Checker, q: Query): boolean {
  "use cold";
  const isModuleExports = q.kind === QueryKind.Symbol && (self.files.flags(q.value) & SYM_FLAGS_MODULE_EXPORTS) !== 0;
  return !isModuleExports && isResolution(self, q);
}

/**
 * `popTypeResolution` for the frame of `q`, which `leave` has just popped, while there are
 * `staleResolutions`. It pops the last entry, so a resolution with stale entries above its
 * own gets the result of the last of them, and its own entry stays behind in their place.
 * `circular` is `!result` of `q`'s entry. Returns `!result` of the popped entry.
 */
function popTypeResolution(self: Checker, q: Query, circular: boolean): boolean {
  "use cold";
  const height = self.stack.length;
  const above = partitionPoint(self.staleResolutions.room, 0, self.staleResolutions.length, stale => stale[0] <= height);
  for (let i = above; i < self.staleResolutions.length; i++) self.staleResolutions.room[i] = [height, self.staleResolutions.room[i][1]];
  const patResult = self.poppedForSymbol;
  self.poppedForSymbol = null as boolean | null;
  let popped: boolean = patResult ?? circular;
  if (patResult === null && isPoppedResolution(self, q) && above < self.staleResolutions.length) {
    const x = self.staleResolutions.length > 0 ? self.staleResolutions.pop() : null;
    if (x !== null) {
      const last = x[1];
      self.staleResolutions.insert(above, [height, circular]);
      popped = last;
      // The two queries are one resolution in tsgo.
      if (q.kind === QueryKind.Pat) {
        const { first: file, second: pat } = q;
        const symbol = checkerBound(self, file).patSymbol[pat];
        if (
          symbolIdIsSome(symbol) &&
          self.stack.length > 0 &&
          equalsQuery(self.stack.room[self.stack.length - 1], { kind: QueryKind.Symbol, value: self.files.sym(file, symbol) })
        )
          self.poppedForSymbol = popped;
      }
    }
  }
  // Nothing is going to pop them, and there's no entry below them to close a cycle at.
  if (!self.stack.all().some(x => isResolution(self, x))) self.staleResolutions.length = 0;
  return popped;
}

/** Returns the argument for `restoreTainted`. */
export function saveTainted(self: Checker): [Pinned<Vec<boolean>>, usize, Pinned<Vec<[u64, u32]>>] {
  const frames = mappedList<QueryFrame, boolean>(self.frames.all(), item => item.marks.tainted);
  return [frames, self.lowestTaint, self.taintEvents.clone()];
}

/**
 * Whatever the queries since `saveTainted` re-entered, the results of the frames that were in progress then are only
 * provisional if they were so then.
 */
export function restoreTainted(self: Checker, given: [Pinned<Vec<boolean>>, usize, Pinned<Vec<[u64, u32]>>]): void {
  const saved = given[0];
  const lowest = given[1];
  const events = given[2];
  const all = self.frames.all();
  const savedAll = saved.all();
  const count = Math.min(all.length, savedAll.length);
  for (let i = 0; i < count; i++) {
    const tainted = savedAll[i];
    if (!tainted) {
      const ref = new Ref<Marks>(all[i].marks);
      marksClearTainted(ref, self.fullyMarked);
      all[i] = all[i].withMarks(ref.value);
    }
  }
  self.lowestTaint = lowest;
  self.taintEvents.become(events);
}

/** See `rechecksAt`. */
export function isRechecking(self: Checker): boolean {
  return self.stack.length === self.rechecksAt;
}

/**
 * The `checkMode` parameter of `checkExpression`. Cached results are checked in
 * `CheckModeNormal`.
 */
export function checkMode(self: Checker): CheckMode {
  "use inline";
  if (isRechecking(self)) return self.modeOfRecheck;
  return 0;
}

/**
 * Starts rechecking: while `stack` stays at its current height, expressions are rechecked with
 * nothing pushed. Returns the argument for `endRecheck`.
 */
export function beginRecheck(self: Checker): [usize, usize] {
  "use inline";
  const height = self.stack.length;
  const old = self.pullsContextualTypesAt;
  self.pullsContextualTypesAt = height;
  const oldRechecksAt = self.rechecksAt;
  self.rechecksAt = height;
  return [old, oldRechecksAt];
}

/**
 * Suspends rechecking: while `stack` stays at its current height, expressions are checked once
 * (`checkExpressionCached`). Returns the argument for `endRecheck`.
 */
export function suspendRecheck(self: Checker): [usize, usize] {
  "use inline";
  const old = self.pullsContextualTypesAt;
  self.pullsContextualTypesAt = USIZE_MAX;
  const oldRechecksAt = self.rechecksAt;
  self.rechecksAt = USIZE_MAX;
  return [old, oldRechecksAt];
}

export function endRecheck(self: Checker, outer: [usize, usize]): void {
  "use inline";
  const [lhs, outerLhs] = outer;
  self.pullsContextualTypesAt = lhs;
  self.rechecksAt = outerLhs;
}

/** Marks the results of the queries from `stack[from]` up as not valid for every caller. */
export function markTaintedFrom(self: Checker, from: usize): void {
  "use inline";
  self.taints = wrapU64(self.taints + 1n);
  markTaintedByPatternFrom(self, from);
}

/**
 * A limit was hit where nothing can be reported. A caller that needs the type of a parameter requests it again
 * where TypeScript does, so what's below an early read of one doesn't depend on the limit.
 */
export function markTaintedByLimit(self: Checker): void {
  noteLimit(self);
  if (self.earlyParameters.length === 0) {
    markTaintedFrom(self, 0);
    return;
  }
  const from = self.earlyParameters.room[self.earlyParameters.length - 1];
  const outer = self.lowestTaint;
  self.lowestTaint = USIZE_MAX;
  markTaintedFrom(self, from);
  self.lowestTaint = Math.min(outer, from + 1);
}

export function beginEarlyParameter(self: Checker): [u64, u64, usize] {
  "use inline";
  self.eager.push(self.stack.length);
  self.earlyParameters.push(self.stack.length);
  const outer = self.lowestTaint;
  self.lowestTaint = USIZE_MAX;
  return [self.limits, self.limitAt, outer];
}

export function endEarlyParameter(self: Checker, given: [u64, u64, usize]): void {
  const [limits, limitAt, outer] = given;
  if (self.eager.length > 0) self.eager.pop();
  if (self.earlyParameters.length > 0) self.earlyParameters.pop();
  if (self.limits !== limits && self.lowestTaint > self.stack.length) {
    self.limits = limits;
    self.limitAt = limitAt;
    self.cutParameters = (self.cutParameters + 1) >>> 0;
  }
  self.lowestTaint = Math.min(self.lowestTaint, outer);
}

/**
 * Identifies the outermost query in progress, or the outermost of the innermost early read of a parameter's type.
 * What was cut short under it is valid until it ends.
 */
export function serialOfOutermost(self: Checker): u64 {
  let early: QueryFrame | null;
  if (self.earlyParameters.length > 0) {
    const at = self.earlyParameters.room[self.earlyParameters.length - 1];
    early = at < self.frames.length ? self.frames.room[at] : null;
  } else {
    early = null;
  }
  const queryFrame = early ?? (self.frames.length > 0 ? self.frames.room[0] : null);
  return queryFrame !== null ? queryFrame.serial : 0n;
}

/**
 * `markTaintedFrom` for the case where an identifier declared in a pattern in
 * `contextualBindingPatterns` evaluated to `any`. Not counted in `taints`.
 */
export function markTaintedByPatternFrom(self: Checker, from: usize): void {
  self.lowestTaint = Math.min(self.lowestTaint, from);
  noteTaintEvent(self, from);
  noteStateWasRead(self);
  // While the stack unwinds for lack of room, every query that is turned away marks the same frames again, and so
  // does every step of a walk through functions that call one another.
  self.fullyMarked.markFrom(self.frames.all(), from);
}

/** Returns the argument for `restoreDropsReported`. */
export function saveDropsReported(self: Checker): Vec<boolean> {
  return mappedList<QueryFrame, boolean>(self.frames.all(), item => item.marks.dropsReported).moved();
}

/**
 * Whatever the queries since `saveDropsReported` re-entered, the frames that were in progress then drop what they
 * reported only if they did so then.
 */
export function restoreDropsReported(self: Checker, saved: Pinned<Vec<boolean>>): void {
  const all = self.frames.all();
  const savedAll = saved.all();
  const count = Math.min(all.length, savedAll.length);
  for (let i = 0; i < count; i++) {
    const drops = savedAll[i];
    const ref = new Ref<Marks>(all[i].marks);
    marksSetDropsReported(ref, drops, self.fullyMarked);
    all[i] = all[i].withMarks(ref.value);
  }
}

function noteTaintEvent(self: Checker, from: usize): void {
  "use inline";
  while (self.taintEvents.length > 0 && self.taintEvents.room[self.taintEvents.length - 1][1] >= from) {
    if (self.taintEvents.length > 0) self.taintEvents.pop();
  }
  self.taintEvents.push([self.work, from >>> 0]);
}

/**
 * Returns the lowest index from which frames were tainted since the frame with the serial
 * number `serial` was pushed, or `usize::MAX` if there was no such event.
 */
export function lowestTaintSince(self: Checker, serial: u64): usize {
  const first = partitionPoint(self.taintEvents.room, 0, self.taintEvents.length, event => event[0] < serial);
  const event = first < self.taintEvents.length ? self.taintEvents.room[first] : null;
  return event !== null ? event[1] : USIZE_MAX;
}

/** Drops the innermost query's diagnostics, whether or not its result is cached. */
export function dropReported(self: Checker): void {
  const last = self.frames.length - 1;
  if (self.frames.length > 0) {
    const ref = new Ref<Marks>(self.frames.room[last].marks);
    marksDropReported(ref);
    self.frames.room[last] = self.frames.room[last].withMarks(ref.value);
  }
}

/** Begins a computation that isn't a query on `stack` but whose result is cached, such as a type comparison. */
export function beginScope(self: Checker): Scope {
  "use inline";
  self.scopesBegun = wrapU64(self.scopesBegun + 1n);
  const old = self.lowestTaint;
  self.lowestTaint = USIZE_MAX;
  return new Scope(/* outerTaint */ old, self.frames.length, /* counters */ nonCacheableMark(self), self.task.getHeldBack());
}

/**
 * `leave`, for the computation since `beginScope`. It counts as a frame on top of those in
 * flight when it began. A cycle among queries that were entered and left since then is closed,
 * so those queries have their final results, and so does the computation.
 */
export function endScope(self: Checker, scope: Scope): Stored | ThrownTaskOpen {
  "use inline";
  const isOpen = self.lowestTaint <= scope.frames;
  const result = endScopeAs(self, scope, isOpen);
  if (result instanceof ThrownTaskOpen) return result;
  return result;
}

/**
 * `endScope` for a memo that's guarded only by the counters. Returns `Ok` iff `nonCacheableMark()`
 * hasn't changed since `beginScope`. A taint event that doesn't change a counter is ignored here.
 */
export function endScopeByCounters(self: Checker, scope: Scope): Stored | ThrownTaskOpen {
  "use inline";
  const cacheableMark = nonCacheableMark(self);
  const isOpen = !(cacheableMark[0] === scope.counters[0] && cacheableMark[1] === scope.counters[1]);
  const result = endScopeAs(self, scope, isOpen);
  if (result instanceof ThrownTaskOpen) return result;
  return result;
}

/** `endScope` for a memo with its own test. */
export function endScopeAs(self: Checker, given: Scope, isOpen: boolean): Stored | ThrownTaskOpen {
  "use inline";
  const { outerTaint, heldBack } = given;
  self.lowestTaint = Math.min(self.lowestTaint, outerTaint);
  if (isOpen) return new ThrownTaskOpen(true);
  return storedSince(heldBack);
}

/**
 * Returns permission to store the result that a member of a resolution cycle gets, which is `any` or the error
 * type. tsgo caches it for every member (`!popTypeResolution()`) and after a failed `pushTypeResolution`, even
 * where `leave` returns `Err`. The value is a constant, so it isn't derived from an unfinished result.
 *
 * The entry waits for a commit, but what the task computes from it until then looks like any
 * other result, hence `Task.stopWritingImmediately`. Which member gets it can depend on where
 * the task entered the cycle, see `closeRingFrom`.
 */
export function cycleResult(self: Checker): Stored {
  "use inline";
  self.task.stopWritingImmediately();
  return newStored();
}

/**
 * Returns permission to store the result of `q`, for which `leave` has just returned `Err`, if
 * the only reason is a loop's incomplete type (`taintFrom`). It's for a result that tsgo
 * computes with `flowLoopStack` as it is and stores anyway. Nothing computes it again, so what
 * was reported for it belongs to the entry, as after an `Ok`, and no frame below drops it.
 */
export function incompleteFlowResult(self: Checker, q: Query): Stored | null {
  const frame = self.leftFrame;
  self.leftFrame = null;
  if (frame === null) return null;
  if (!frame.incompleteFlow || frame.marks.dropsReported) return null;
  if (self.reported.length > frame.reportedFrom) {
    const finished = new QueryFrame(
      frame.serial,
      frame.entryDepth,
      Marks.default(),
      frame.circular,
      frame.reportedFrom,
      frame.class_,
      frame.nextOfClass,
      frame.hasResult,
      frame.incompleteFlow,
      frame.isStoredByNestedVisit,
      frame.hasReadMembersInPlace,
      frame.hasReadUnassignedType,
      frame.keepsReported,
      frame.hasReported,
      frame.isLeftWithErrors,
      frame.maySubstituteConstraints,
      frame.isQuickType,
      frame.sourceElement,
      frame.heldBack,
    );
    settleReported(self, finished, q);
  }
  return newStored();
}

export function isInnermostTainted(self: Checker): boolean {
  "use inline";
  return self.frames.length > 0 && self.frames.room[self.frames.length - 1].marks.tainted;
}

/**
 * Returns the expressions of `file` grouped by kind, for callers that need a few kinds and would
 * otherwise iterate over all expressions. It's built once per file. The handle doesn't borrow
 * `self`, so this works: `let index = self.exprs_by_kind(file); for &e in index.of(ExprTag::Call)`.
 */
export function exprsByKind(self: Checker, file: FileId): Pinned<ExprsByKind> {
  for (const item of self.exprsByKind) {
    if (item === null) continue;
    const [of, index] = item;
    if (of === file) return ownedAgain(index, index.others);
  }
  const index = sharedExprsByKind(self, file);
  const isVisited = self.task.file === file;
  const next = ownedAgain(index, index.others);
  self.exprsByKind[bitOf(isVisited)] = [file, next];
  return index;
}

/**
 * Changes whenever an event makes the computation in progress invalid for the next caller: a
 * query was circular, a result was read that depends on a candidate being tried, or an
 * instantiation went too deep, which is reported again to every caller that gets there.
 */
export function nonCacheableMark(self: Checker): [u64, u64] {
  return [self.cycles, self.limits];
}

/**
 * Stores `raw`, the result of `q`, for which `leave` has just returned `Err(open)`.
 * `provisional` returns it while it's valid.
 *
 * A frame is non-cacheable if its result depends on a query in flight (a cycle), on a rejected query (native
 * stack, instantiation depth) or on a binding pattern whose implied type is being computed. Nothing is
 * written to a shared cache then. The result stays valid until the outermost non-cacheable frame is popped,
 * because everything it depends on is unchanged until then. It's stored in `provisional` for that time.
 * Otherwise it would be recomputed on every use, and a computation that uses each sub-result twice would
 * cost 2^depth. After that frame is popped, the next use computes the result from a clean state.
 *
 * A result that depends on an incomplete flow-loop type is valid for a shorter time. The
 * incomplete type of a loop changes when the traversal of one of its back edges returns. So
 * the scope is a frame that was pushed during the traversal in progress of the innermost loop:
 * the frame at the stack height at which that loop was pushed, or the outermost frame marked
 * by `taintFrom` if that is higher.
 *
 * A result that depends on a rejected query (`bailedOut`) is reused only at the same or a
 * greater stack height, where recomputing it would be rejected again. A query from a lower
 * height has more capacity and may succeed, so it recomputes.
 *
 * A hit has the same effects as recomputing the result, and no more. A type comparison in
 * flight isn't stored in `relations` if a frame at or below its own height is tainted before
 * it ends, so a hit that taints too much turns that memo table off.
 * - A frame that `enter` pushed as tainted, and that no taint event reached, doesn't taint a caller when it's
 *   recomputed. So a hit taints nothing. It's a hit only where `enter` would push a tainted frame again.
 * - Otherwise a hit taints from the lowest index of the events since the frame was pushed, which
 *   is one above the cycle head. The entry is valid only while the head is in flight too.
 */
export function cacheProvisionally(self: Checker, q: Query, raw: u64): void {
  "use cold";
  const frame = self.leftFrame;
  self.leftFrame = null;
  if (frame === null) return;
  if (frame.hasReadUnassignedType) {
    cacheUnassignedType(self, q, raw);
    return;
  }
  // What starts over would find it: a frame below may be tainted by something else, and then that's the one that is
  // looked at.
  if (!self.lacksStackOfRings && self.restartWith !== null && self.rejectedAt >= frame.serial) return;
  // A frame that `enter` pushed above a resolution inherits the mark of the frame below it, but it hasn't seen a
  // loop from below the resolution (`isFlowLoopVisible`). So its result is no more short-lived than that of
  // any other non-cacheable frame. It's also requested from places where the loop isn't visible, where a result
  // that follows from a loop isn't a hit. Every use would then recompute it, and nested uses cost uses ^ depth.
  const flow = frame.incompleteFlow && self.isInFlowLoop();
  // tsgo recomputes it, and then finds the loop in `flowLoopCache`, whereas this computation
  // only saw the types collected so far.
  if (flow && self.isFlowLoopCachedSince(frame.serial)) return;
  let scope: usize | null;
  if (flow) {
    const innermostLoop = self.flowLoops.length > 0 ? self.flowLoops.room[self.flowLoops.length - 1].depth : null;
    const outermost = self.fullyMarked.outermostWithIncompleteFlow(self.frames.all());
    scope = outermost !== null && innermostLoop !== null ? Math.max(outermost, innermostLoop) : null;
  } else {
    scope = self.fullyMarked.outermostTainted(self.frames.all());
  }
  // An event from the frame's own index up hasn't tainted a caller.
  const from = lowestTaintSince(self, frame.serial);
  const from2 = from < self.frames.length ? from : null;
  const isBehindBarrier = flow
    ? self.cycleAt >= frame.serial && scope !== null && checkerIsBehindBarrier(self, scope)
    : from2 !== null && checkerIsBehindBarrier(self, from2);
  let scope2: usize | null;
  if (scope !== null) {
    const depth = scope;
    scope2 = from2 !== null && !flow ? Math.max(depth, Math.max(from2 - 1, 0)) : depth;
  } else {
    scope2 = null;
  }
  // `checkExpressionCached` doesn't check it again, so it's valid until the query at which the cycle closed ends.
  const scope3: usize | null =
    from2 !== null && !flow && from2 !== 0 && self.rejectedAt < frame.serial && scope2 === from2 && isAssignedInExpression(self, q)
      ? from2 - 1
      : scope2;
  // TypeScript makes another query instead of the one behind the barrier, and that one marks the cycle.
  const barrier: usize | null = !isBehindBarrier && self.interruptedCycleAt >= frame.serial ? interruptedBarrierInProgress(self) : null;
  const scope4: usize | null = scope3 !== null ? (barrier !== null ? Math.max(scope3, barrier) : scope3) : null;
  if (scope4 === null && from2 === null && !flow && !frame.circular) rememberEarlyRead(self, q, raw, frame);
  if (!frame.circular && scope4 !== null && scope4 < self.frames.length) {
    const scope = self.frames.room[scope4];
    self.provisional.insert(
      q,
      new Provisional(
        raw,
        /* depth */ scope4 >>> 0,
        from2 !== null && flow ? scope4 >>> 0 : from2 !== null ? from2 >>> 0 : 0xffffffff,
        /* height */ self.stack.length,
        /* eventBits */ bitOf(self.cycleAt >= frame.serial) |
          ((bitOf(self.limitAt >= frame.serial) << 1) & 0xffff) |
          (bitOf(flow) << 2) |
          ((bitOf(self.rejectedAt >= frame.serial) << 3) & 0xffff) |
          (bitOf(isBehindBarrier) << 4) |
          ((bitOf(self.membersInPlaceHitAt >= frame.serial) << 5) & 0xffff) |
          ((bitOf(self.anySignatureReadAt >= frame.serial) << 6) & 0xffff) |
          (bitOf(frame.hasReported) << 7),
        scope.serial,
      ),
    );
  }
}

/**
 * `cacheProvisionally` for a result that `noteUnassignedType` has marked. One check of an expression gets it once. Only
 * the next check of the whole expression computes it again.
 */
function cacheUnassignedType(self: Checker, q: Query, raw: u64): void {
  if (self.isInFlowLoop()) return;
  const all = self.frames.all();
  const unmarked: usize | null = lastPositionFrom(0, all.length, i => !all[i].hasReadUnassignedType);
  const depth = unmarked !== null ? unmarked + 1 : 0;
  if (depth < self.frames.length) {
    const scope = self.frames.room[depth];
    const entry = new Provisional(
      raw,
      depth >>> 0,
      /* from */ depth >>> 0,
      /* height */ self.stack.length,
      /* eventBits */ 0x100,
      scope.serial,
    );
    self.provisional.insert(q, entry);
  }
}

/** True if `noteUnassignedType` has marked the query that `leave` has just returned `Err` for. */
export function hasLeftUnassignedType(self: Checker): boolean {
  "use cold";
  const leftFrame: QueryFrame | null = self.leftFrame;
  return leftFrame !== null && leftFrame.hasReadUnassignedType;
}

/** The result that `cacheUnassignedType` stored for `q`, for a caller that doesn't read what else `provisional` returns. */
export function provisionalUnassignedType(self: Checker, q: Query): u64 | null {
  if (self.provisional.rows.keys.length === 0) return null;
  const equalsCheckQuery2 = self.provisional.lookUp(q);
  if (equalsCheckQuery2 !== undefined && (equalsCheckQuery2.eventBits & 0x100) !== 0) return provisionalHit(self, q);
  return null;
}

/**
 * Returns permission to store the result of the query that `leave` has just returned `Err` for, because it depends on
 * resolutions in progress. It's for a result that tsgo assigns anyway. `null` if a limit, a rejected query, a barrier or a
 * loop has changed the result.
 */
export function storedInCycle(self: Checker): Stored | null {
  "use cold";
  const frame: QueryFrame | null = self.leftFrame;
  if (frame === null) return null;
  if (frame.incompleteFlow as boolean) return null;
  return storedInCycleSince(self, frame.serial);
}

/** `storedInCycle` for a result whose first query had the serial number `serial`. */
export function storedInCycleSince(self: Checker, serial: u64): Stored | null {
  "use cold";
  if (
    self.limitAt >= serial ||
    self.rejectedAt >= serial ||
    self.anySignatureReadAt >= serial ||
    self.eager.length > self.loopValues.length ||
    self.isInFlowLoop()
  )
    return null;
  self.task.stopWritingImmediately();
  return newStored();
}

/**
 * Stores `raw`, the result of `q`, which was an early read of the type of a pattern that is a parameter
 * (`beginEarlyParameter`). It depended on no query in progress but `q` itself, at which a cycle closed that
 * isn't marked. Another early read of `q` closes the same cycle, so until the outermost query ends, it gets `raw`.
 * Otherwise each caller of the function computes the type again, and a ring of `n` functions takes `2^n` of them.
 */
function rememberEarlyRead(self: Checker, q: Query, raw: u64, frame: QueryFrame): void {
  const isEarly = self.earlyParameters.length > 0 && self.earlyParameters.room[self.earlyParameters.length - 1] === self.stack.length;
  if (!(self.frames.length > 0)) return;
  const outermost = self.frames.room[0];
  const outermost2 = outermost.serial;
  if (
    !isEarly ||
    isResolution(self, q) ||
    self.limitAt >= frame.serial ||
    self.rejectedAt >= frame.serial ||
    interruptedBarrierInProgress(self) !== null
  )
    return;
  if (self.earlyReadsSerial !== outermost2) {
    self.earlyReads.clear();
    self.earlyReadsSerial = outermost2;
  }
  self.earlyReads.insert(
    q,
    new EarlyRead(
      raw,
      /* hasCycle */ self.cycleAt >= frame.serial,
      /* hasMembersInPlace */ self.membersInPlaceHitAt >= frame.serial,
      /* hasAnySignature */ self.anySignatureReadAt >= frame.serial,
    ),
  );
}

/**
 * True if the type of the parameter whose pattern is `q` is being resolved. A cycle closes there instead of at an
 * early read of `q`.
 */
function isParameterRequested(self: Checker, q: Query): boolean {
  "use inline";
  if (q.kind === QueryKind.Pat) {
    const { first: file, second: pat } = q;
    return isInFlight(self, q) || isInFlight(self, { kind: QueryKind.ParameterSymbol, first: file, second: pat });
  }
  return false;
}

/** The result that `rememberEarlyRead` stored for `q`, for an early read of it. */
export function earlyRead(self: Checker, q: Query): u64 | null {
  "use noinline";
  if (!(self.earlyParameters.length > 0 && self.earlyParameters.room[self.earlyParameters.length - 1] === self.stack.length)) return null;
  if (!(self.frames.length > 0)) return null;
  const outermost = self.frames.room[0].serial;
  if (self.earlyReadsSerial !== outermost || interruptedBarrierInProgress(self) !== null || isParameterRequested(self, q)) return null;
  const entry = self.earlyReads.lookUp(q);
  if (entry === undefined) return null;
  const { raw, hasCycle: cycle, hasMembersInPlace: members, hasAnySignature: anySignature } = entry;
  self.unmarkedRejections = wrapU64(self.unmarkedRejections + 1n);
  if (cycle) noteCycle(self);
  if (members) noteMembersInPlace(self);
  if (anySignature) noteAnySignature(self);
  return raw;
}

/** True if `markCycleFrom` rejects a cycle whose head is `stack[from - 1]` because of `eager`. */
export function checkerIsBehindBarrier(self: Checker, from: usize): boolean {
  // Every entry of `loopValues` is an entry of `eager` too.
  const above = (barriers: Lasting<usize[]>): usize => barriers.length - partitionPoint(barriers, 0, barriers.length, at => at < from);
  return above(self.eager.all()) > above(self.loopValues.all());
}

/**
 * True if `stack[i]` has begun to measure the variances of a type, with no resolution in between. `getVariances` returns an
 * empty list until it's done, and types that need it are assumed to be related.
 */
function endsAtMeasurementInProgress(self: Checker, i: usize): boolean {
  const first = self.unfinishedMeasurements.all().find(item => item.stackHeight > i) ?? null;
  return first !== null && first.stackHeight <= firstResolutionFrom(self, i);
}

/** Returns the result that `cacheProvisionally` stored for `q`, if it's still valid. */
export function provisional(self: Checker, q: Query): u64 | null {
  "use inline";
  if (self.provisional.rows.keys.length === 0) return null;
  return provisionalHit(self, q);
}

/**
 * True if the first resolution above `stack[i]` is that of a property that has since been read through its class.
 * `getTypeOfInstantiatedSymbol` has assigned the type then, although the property is still being resolved.
 */
function endsAtInstantiatedProperty(self: Checker, i: usize): boolean {
  if (self.instantiatedSymbolLinks.rows.keys.length === 0) return false;
  const from = i + 1;
  let found: Query | null = null;
  for (let i2 = from; i2 < self.stack.length; i2++) {
    const item = self.stack.room[i2];
    if (isResolution(self, item)) {
      found = item;
      break;
    }
  }
  const result: Query | null = found;
  if (result !== null && result.kind === QueryKind.Symbol) {
    const property = result.value;
    if (self.instantiatedSymbolLinks.has(property)) return true;
  }
  return false;
}

/** True if `resolveAliasesInReach` comes before every resolution on the path from `stack[i]`. */
function endsAtReportedName(self: Checker, i: usize): boolean {
  "use inline";
  return self.resolvingAliasesInReach.all().some(x => x > i && !anyFrom(i, x, i2 => isResolution(self, self.stack.room[i2])));
}

/**
 * True if a resolution that has its result is above the first one on the path from `stack[i]`.
 * `findResolutionCycleStartIndex` doesn't search below it, so that one is restarted as well.
 */
function endsBehindResult(self: Checker, i: usize): boolean {
  "use inline";
  const at = highestFrameWithResult(self);
  return at !== null && at >= i && at >= firstResolutionFrom(self, i);
}

function provisionalHit(self: Checker, q: Query): u64 | null {
  "use noinline";
  if (self.stack.length === 0) {
    // `clear` costs O(capacity).
    if (self.provisional.rows.keys.length > 0x400) self.provisional = HashMap.default2(OfCheckQuery);
    self.provisional.clear();
    return null;
  }
  const entry = self.provisional.lookUp(q);
  if (entry === undefined) return null;
  const depth = entry.depth;
  if (!(depth < self.frames.length && self.frames.room[depth].serial === entry.serial)) {
    self.provisional.delete(q);
    return null;
  }
  if ((entry.eventBits & 0x100) !== 0) {
    markUnassignedType(self);
    return entry.raw;
  }
  if ((entry.eventBits & 8) !== 0 && self.stack.length < entry.height) return null;
  // `getResolvedSignature` has reset `resolutionStart` since, so the cycle isn't visible, and only the signature of a call
  // and what `checkExpressionCached` returned are kept.
  let holds: boolean =
    (entry.eventBits & 1) !== 0 && entry.from !== 0 && entry.from <= self.resolutionStart && self.earlyParameters.length === 0;
  if (holds) {
    if (q.kind === QueryKind.Expr) {
      const { first: file, second: e } = q;
      // After the error of a cycle, its return type is requested again.
      holds = !isAssignedByCheckExpressionCached(self, file, e);
      if (holds) {
        const kind = checkerHir(self, file).exprs[e].kind;
        holds =
          kind.kind === ExprKindTag.Call || kind.kind === ExprKindTag.New
            ? entry.raw === u64(TYPE_ID_ERROR) && isResolvedSignatureAssigned(self, file, e)
            : true;
      }
    } else if (q.kind === QueryKind.LiteralProp) {
      const { first: file, second: p } = q;
      holds = entry.raw === u64(TYPE_ID_ERROR) && !isMemberOfAssignedExpression(self, file, p);
    } else {
      holds = false;
    }
  }
  if (holds) return null;
  // `findResolutionCycleStartIndex` doesn't search below a resolution that has its result, and the rest is checked again.
  if (
    (entry.eventBits & 1) !== 0 &&
    (entry.from as u32) !== 0 &&
    q.kind === QueryKind.Expr &&
    !isAssignedByCheckExpressionCached(self, q.first, q.second)
  ) {
    const highestFrame = highestFrameWithResult(self);
    if (highestFrame !== null && highestFrame >= entry.from) return null;
  }
  // What it reported may have been dropped with an argument that was checked as one candidate expects it.
  if ((entry.eventBits & 128) !== 0 && self.isCheckingInFlowLoop && q.kind === QueryKind.Expr) return null;
  // `checkExpressionCached` empties `flowLoopStack`, so what follows from a loop's incomplete
  // type is recomputed where the loop isn't visible.
  if ((entry.eventBits & 4) !== 0 && !self.isFlowLoopVisible(depth)) return null;
  // Without the barrier the cycle is marked.
  if ((entry.eventBits & 16) !== 0 && !checkerIsBehindBarrier(self, entry.from)) return null;
  // A limit that an early read of a parameter's type hit isn't one for other callers.
  const hasLimit = (entry.eventBits & 2) !== 0 && !(entry.from === 0 || entry.from === 0xffffffff);
  const early = self.earlyParameters.length > 0 ? self.earlyParameters.room[self.earlyParameters.length - 1] : null;
  if (hasLimit && (early === null || early < entry.from)) return null;
  // The same test as in `enter`.
  if (entry.from === 0xffffffff && (self.inferenceContexts.length === 0 || !isInnermostTainted(self))) return null;
  if ((entry.eventBits & 8) !== 0) self.rejectedAt = self.work;
  const interruptedBarrier: usize | null = interruptedBarrierInProgress(self);
  if (interruptedBarrier !== null && interruptedBarrier <= depth) self.interruptedCycleAt = self.work;
  // The counters that guard the other memo tables change if they changed then.
  const isEarlyLimit = hasLimit && early === entry.from && (entry.eventBits & 5) === 0;
  const x = entry.eventBits & 4;
  if (entry.from !== 0xffffffff) {
    if (isEarlyLimit) {
      markTaintedByLimit(self);
    } else if (x === 0) {
      const from = entry.from;
      markTaintedFrom(self, from);
    } else {
      const from = entry.from;
      taintFrom(self, from);
    }
  }
  if ((entry.eventBits & 1) !== 0) noteCycle(self);
  if ((entry.eventBits & 32) !== 0) noteMembersInPlace(self);
  if ((entry.eventBits & 2) !== 0 && !isEarlyLimit) noteLimit(self);
  if ((entry.eventBits & 64) !== 0) noteAnySignature(self);
  return entry.raw;
}

/**
 * True if `provisional` has a result for `q` that depends on a cycle through a query below a resolution that has its result.
 * `findResolutionCycleStartIndex` doesn't find that cycle.
 */
export function isCycleBehindResult(self: Checker, q: Query): boolean {
  "use cold";
  const entry = self.provisional.lookUp(q);
  if (entry === undefined) return false;
  return (
    (entry.eventBits & 1) !== 0 &&
    (entry.from as u32) !== 0 &&
    isSomeAnd(highestFrameWithResult(self), highestFrameWithResult2 => highestFrameWithResult2 >= entry.from)
  );
}

/**
 * `provisional` for a caller that reads what tsgo assigned when the computation returned.
 * Nothing is recomputed, so a hit has no side effects. Also returns `null` for a result that
 * depends on more than a cycle and members in place.
 */
export function provisionalAsAssigned(self: Checker, q: Query): u64 | null {
  const entry = self.provisional.lookUp(q);
  if (entry === undefined) return null;
  const at = entry.depth;
  if (at >= self.frames.length) return null;
  const scope = self.frames.room[at];
  const isValid = scope.serial === entry.serial && entry.from !== 0xffffffff && (entry.eventBits & 65374) === 0;
  return isValid ? entry.raw : null;
}

/**
 * Calls `Task.holdBack`. The computations in progress have read something that's only valid for this
 * checker's current stack: a query in progress, members that are in place, `anySignature`, the incomplete
 * type of a loop, a limit, or a result that follows from one of these. Most of them don't store anything
 * then. Some do, as tsgo does, based on their own test (`endScopeAs`, `endScopeByCounters`, a frame
 * that members in place don't taint). What they store is only for this task.
 */
export function noteStateWasRead(self: Checker): void {
  self.task.holdBack();
}

/** True if there's a resolution in `stack[i..]`. */
export function hasResolutionFrom(self: Checker, i: usize): boolean {
  if (self.stack.length - i > FRAMES_BEFORE_INDEX) {
    const all = indexedStack(self).resolutions;
    return all.length > 0 && all.room[all.length - 1] >= i;
  }
  return anyFrom(i, self.stack.length, i2 => isResolution(self, self.stack.room[i2]));
}

/**
 * Call when the checker gives up: at an instantiation limit (2589), a union size limit (2590) or a
 * comparison limit (2859), for lack of native stack, or at a depth at which a query is rejected. The
 * result then isn't a function of the question alone. How far from the limit a computation begins, and
 * how much of it is left to do, depends on what was computed before, which for a task that sees commits
 * includes what it found there. Such a task is discarded. The exceptions are `refuseCrossProductOfTwoUnions` and
 * `noteLimitForEveryCaller`.
 */
export function noteGaveUp(self: Checker): void {
  "use cold";
  noteStateWasRead(self);
  shareVariancesAwaitingCommit(self);
  self.task.discard();
}

/** Increments `cycles`. */
export function noteCycle(self: Checker): void {
  "use inline";
  self.cycles = wrapU64(self.cycles + 1n);
  self.cycleAt = self.work;
  noteStateWasRead(self);
}

function indexedStack(self: Checker): Pinned<StackIndex> {
  "use cold";
  const index = self.stackIndex;
  index.bringUpToDate(
    self.frames.all(),
    (at: usize): boolean => isResolution(self, self.stack.room[at]),
    (at: usize): boolean => hasMembersInPlaceBeforeResult(self, self.stack.room[at]),
  );
  return index;
}

/** Increments `cycles` for a request for members that got the members in place. See `membersInPlaceHits`. */
export function noteMembersInPlace(self: Checker): void {
  "use inline";
  closeCycle(self, 0);
  countMembersInPlace(self);
}

function hasMembersInPlaceBeforeResult(self: Checker, q: Query): boolean {
  "use inline";
  return hasMembersInPlace(self, q) || q.kind === QueryKind.Enum;
}

/**
 * Like `noteMembersInPlace`, when the partial members belong to `key`, so the cycle starts
 * at its `Query.Shape`.
 */
export function noteMembersInPlaceOf(self: Checker, key: TypeId): void {
  const from = innermostInFlight(self, { kind: QueryKind.Shape, value: key });
  closeCycle(self, from ?? 0);
  countMembersInPlace(self);
}

function countMembersInPlace(self: Checker): void {
  "use inline";
  self.cycles = wrapU64(self.cycles + 1n);
  self.membersInPlaceHits = wrapU64(self.membersInPlaceHits + 1n);
  self.membersInPlaceHitAt = self.work;
  noteStateWasRead(self);
}

/** Increments `anySignatureReads`. */
export function noteAnySignature(self: Checker): void {
  "use inline";
  self.anySignatureReads = (self.anySignatureReads + 1) >>> 0;
  self.anySignatureReadAt = self.work;
  noteStateWasRead(self);
}

/**
 * True if repeating the path from `stack[i]` ends before it reaches a resolution, at a mapped
 * type node whose key's constraint is being resolved. `getTypeFromMappedTypeNode` sets
 * `links.resolvedType` first.
 */
function endsAtMappedTypeInProgress(self: Checker, i: usize): boolean {
  if (self.mappedTypeNodesInProgress.length === 0) return false;
  const resolution = firstResolutionFrom(self, i);
  return self.mappedTypeNodesInProgress.all().some(x => {
    const height = x[0];
    return height > i && height <= resolution;
  });
}

/** Increments `limits`. */
function noteLimit(self: Checker): void {
  "use inline";
  self.limits = wrapU64(self.limits + 1n);
  self.limitAt = self.work;
  noteStateWasRead(self);
}

/**
 * True if repeating the path from `stack[i]` ends before it reaches a resolution, at a conditional type that has been
 * evaluated again since. `getConditionalTypeInstantiation` caches its result when it returns.
 */
function endsAtCachedConditional(self: Checker, i: usize): boolean {
  if (self.provisional.rows.keys.length === 0) return false;
  const resolution = firstResolutionFrom(self, i);
  let found: boolean = false;
  for (let i2 = i; i2 < resolution; i2++) {
    const q = self.stack.room[i2];
    let holds: boolean = (q as Query).kind === QueryKind.Cond;
    if (holds) {
      const entry = self.provisional.lookUp(q);
      if (entry !== undefined) {
        const at = entry.depth;
        const frame = at < self.frames.length ? self.frames.room[at] : null;
        holds = frame !== null && frame.serial === entry.serial;
      } else {
        holds = false;
      }
    }
    if (holds) {
      found = true;
      break;
    }
  }
  return found;
}

/**
 * True if the first resolution on the path from `stack[i]` is of type arguments, and the members
 * of the type reference have been requested since.
 */
function endsAtCircularTypeArguments(self: Checker, i: usize): boolean {
  if (self.circularTypeArguments.length === 0) return false;
  const at = firstResolutionFrom(self, i);
  const query: Query | null = at < self.stack.length ? self.stack.room[at] : null;
  if (query !== null && query.kind === QueryKind.TypeArguments) {
    const ty = query.value;
    return self.circularTypeArguments.all().includes(ty);
  }
  return false;
}

/**
 * Call when a provisional value was just read that was stored when `stack` was `depth` deep. The results of
 * the queries started since then aren't cached. This applies to a loop in progress: `getResolvedSignature`
 * doesn't store anything while `flowLoopStack` isn't empty, and `checkExpressionCached` empties it first.
 * Their diagnostics are kept, because `getTypeOfExpression` reports as usual.
 */
export function taintFrom(self: Checker, depth: usize): void {
  if (depth >= self.frames.length) return;
  self.lowestTaint = Math.min(self.lowestTaint, depth);
  noteTaintEvent(self, depth);
  // `getTypeOfVariableOrParameterOrProperty` stores what `getQuickTypeOfExpression` returns,
  // which checks the callee with the loops visible, and the type of a `...rest`. Nothing stores
  // the type of a pattern around a binding element, which is recomputed for the next element.
  self.fullyMarked.taintByIncompleteFlowFrom(
    self.frames.all(),
    depth,
    at => self.isInQuickInitializer(at) && isResolution(self, self.stack.room[at]),
  );
  self.taints = wrapU64(self.taints + 1n);
  self.incompleteFlowTaints = wrapU64(self.incompleteFlowTaints + 1n);
  noteCycle(self);
}

export function isAny(self: Checker, ty: TypeId): boolean {
  "use inline";
  return ty === TYPE_ID_BLANK || hasAnyFlag(self, ty);
}

/** `TypeFlagsAny`: `anyType`, `errorType`, or the type of a type name that doesn't resolve. */
export function hasAnyFlag(self: Checker, ty: TypeId): boolean {
  "use inline";
  return typeIdIsAny(ty) || isUnresolvedName(self, ty);
}

/** `isErrorType` */
export function isErrorType(self: Checker, ty: TypeId): boolean {
  "use inline";
  return ty === TYPE_ID_ERROR || isUnresolvedName(self, ty);
}

export function isUnresolvedName(self: Checker, ty: TypeId): boolean {
  return checkerTypes(self).isUnresolvedName(ty);
}

/**
 * True if repeating the path from `stack[i]` ends before it reaches a resolution, because it goes through
 * `instantiateTypeWithSingleGenericCallSignature`, and `checkExpressionEx` doesn't call that in `CheckModeNormal`. False
 * for a request that tsgo might not make (`eager`).
 */
function endsAtSignatureRequestForInference(self: Checker, i: usize): boolean {
  if (self.signatureRequestsForInference.length === 0 || checkerIsBehindBarrier(self, i + 1) || checkMode(self) !== 0) return false;
  return self.signatureRequestsForInference.all().some(
    x =>
      x > i &&
      allFrom(i, x, i2 => {
        const q = self.stack.room[i2];
        return q.kind === QueryKind.Expr || q.kind === QueryKind.LiteralProp;
      }),
  );
}

/** `getUnresolvedSymbolForEntityName`, `getTypeFromTypeAliasReference` */
export function unresolvedNameType(self: Checker, names: Lasting<SemaAtom[]>, args: Lasting<TypeId[]>): TypeId {
  // A missing identifier has no text. It resolves to `unknownSymbol`, for which
  // `getTypeReferenceType` returns `errorType`.
  if (names.length > 0 && names[names.length - 1] === empty) return TYPE_ID_ERROR;
  const path = pinned(new Buf());
  for (let i = 0; i < names.length; i++) {
    const name = names[i];
    if (i > 0) path.push(ch("."));
    path.add(atoms(self).bytes(name));
  }
  const name = atoms(self).intern(path.bytes());
  return intern(self, new Held({ kind: TypeDataKind.UnresolvedName, name, args: list<TypeId>(self, args) }));
}

export function hasTypeVariables(self: Checker, ty: TypeId): boolean {
  return (checkerTypes(self).objectFlags(ty) & OBJECT_FLAGS_COULD_CONTAIN_TYPE_VARIABLES) === OBJECT_FLAGS_COULD_CONTAIN_TYPE_VARIABLES;
}

/** `Type.flags` */
export function checkerFlags(self: Checker, ty: TypeId): u32 {
  return checkerTypes(self).flags(ty);
}

export function isUnion(self: Checker, ty: TypeId): boolean {
  "use inline";
  return (checkerFlags(self, ty) & TF_UNION) !== 0;
}

/** Returns a union's members, nothing for `never`, and the type itself for anything else. */
export function parts(self: Checker, ty: TypeId): Lasting<TypeId[]> {
  return checkerTypes(self).parts(ty);
}

/** `TypeFlagsObject`, except for an evolving array. */
export function isObjectType(self: Checker, ty: TypeId): boolean {
  "use inline";
  return checkerTypes(self).isObjectType(ty);
}

export function isTypeVariable(self: Checker, ty: TypeId): boolean {
  "use inline";
  return (checkerFlags(self, ty) & TYPE_VARIABLE) !== 0;
}

/** `ObjectFlagsAnonymous` */
export function isAnonymousObjectType(self: Checker, ty: TypeId): boolean {
  const tyData = data(self, ty);
  if (tyData.it.kind === TypeDataKind.Anon) return tyData.it.origin.kind !== OriginKind.Mapped;
  if (tyData.it.kind === TypeDataKind.Fns || tyData.it.kind === TypeDataKind.Synth || tyData.it.kind === TypeDataKind.ReverseMapped)
    return true;
  return false;
}

/** Call for a cycle that isn't marked because of a barrier at or above `stack[i]`. */
function noteInterruptedBarrier(self: Checker, i: usize): void {
  const barrier: usize | null = isRequestedEagerly(self, i)
    ? i
    : (self.eager.all().find(item => item > i && !self.loopValues.all().includes(item)) ?? null);
  const firstPredicate = self.predicateFloors.length > 0 ? self.predicateFloors.room[0] : USIZE_MAX;
  if (barrier === null) return;
  const barrier2: usize | null = barrier < self.frames.length && firstPredicate <= barrier ? barrier : null;
  if (barrier2 === null) return;
  const innermost: u64 = self.frames.length > 0 ? self.frames.room[self.frames.length - 1].serial : 0n;
  const it: [usize, u64, u64] | null = self.interruptedBarrier;
  const around: [usize, u64, u64] | null =
    it !== null ? (it[0] < barrier2 && it[0] < self.frames.length && self.frames.room[it[0]].serial === it[1] ? it : null) : null;
  const x: [usize, u64] = around !== null ? [around[0], around[1]] : [barrier2, self.frames.room[barrier2].serial];
  const barrier3 = x[0];
  const serial = x[1];
  self.interruptedBarrier = [barrier3, serial, innermost];
}

/** True for a type whose members can't be resolved until its type parameters are instantiated. */
export function isDeferred(self: Checker, ty: TypeId): boolean {
  "use inline";
  return (checkerFlags(self, ty) & (INSTANTIABLE_NON_PRIMITIVE | INDEX)) !== 0;
}

export function isLiteral(self: Checker, ty: TypeId): boolean {
  "use inline";
  return (checkerFlags(self, ty) & LITERAL) !== 0;
}

export function isUnit(self: Checker, ty: TypeId): boolean {
  "use inline";
  return (checkerFlags(self, ty) & UNIT) !== 0;
}

export function isStringLike(self: Checker, ty: TypeId): boolean {
  "use inline";
  return (checkerFlags(self, ty) & STRING_LIKE) !== 0;
}

export function isNumberLike(self: Checker, ty: TypeId): boolean {
  "use inline";
  return (checkerFlags(self, ty) & NUMBER_LIKE) !== 0;
}

/**
 * True if a cycle hasn't been marked because of a barrier that's still there, below `stack[i]`, since `stack[i]` was entered.
 * TypeScript makes another query instead of the one behind the barrier, and that one closes that cycle first.
 */
function isInterruptedSince(self: Checker, i: usize): boolean {
  const interruptedBarrier: [usize, u64, u64] | null = self.interruptedBarrier;
  return (
    interruptedBarrier !== null &&
    interruptedBarrier[0] < i &&
    self.frames.room[interruptedBarrier[0]].serial === interruptedBarrier[1] &&
    self.frames.room[i].serial <= interruptedBarrier[2]
  );
}

export function isBigintLike(self: Checker, ty: TypeId): boolean {
  "use inline";
  return (checkerFlags(self, ty) & BIGINT_LIKE) !== 0;
}

/** The index of `interruptedBarrier` if it's still there. */
function interruptedBarrierInProgress(self: Checker): usize | null {
  const interruptedBarrier: [usize, u64, u64] | null = self.interruptedBarrier;
  if (interruptedBarrier === null) return null;
  const barrier = interruptedBarrier[0];
  const serial = interruptedBarrier[1];
  if (!(barrier < self.frames.length)) return null;
  const frame = self.frames.room[barrier];
  return frame.serial === serial ? barrier : null;
}

/**
 * `getUnionTypeFromSortedList` sets the flag on the union of the two boolean literal types,
 * regardless of its alias or origin.
 */
export function checkerIsBoolean(self: Checker, ty: TypeId): boolean {
  "use inline";
  return (checkerFlags(self, ty) & BOOLEAN) !== 0;
}

export function isBooleanLike(self: Checker, ty: TypeId): boolean {
  "use inline";
  return (checkerFlags(self, ty) & BOOLEAN_LITERAL) !== 0;
}

export function isSymbolLike(self: Checker, ty: TypeId): boolean {
  "use inline";
  return (checkerFlags(self, ty) & ES_SYMBOL_LIKE) !== 0;
}

export function isNullish(self: Checker, ty: TypeId): boolean {
  "use inline";
  return (checkerFlags(self, ty) & (NULLABLE | VOID)) !== 0;
}

/** `TypeFlagsPrimitive`, except for the unions that have it: `boolean`, an enum. */
export function isPrimitive(self: Checker, ty: TypeId): boolean {
  "use inline";
  const flags = checkerFlags(self, ty);
  return (flags & PRIMITIVE) !== 0 && (flags & TF_UNION) === 0;
}

/** True if `f` holds for every member of `ty`. */
export function everyType(self: Checker, ty: TypeId, f: (a: Checker, b: TypeId) => boolean): boolean {
  const tyData = data(self, ty);
  if (tyData.it.kind === TypeDataKind.Union) {
    const members = tyData.it.value;
    return members.every(x => f(self, x));
  }
  return f(self, ty);
}

/** Rejects a request for a decorator in progress since `height`, if TypeScript wouldn't have made it there (`eager`). */
export function rejectDecoratorBehindBarrier(self: Checker, height: usize): boolean {
  if (!checkerIsBehindBarrier(self, height)) return false;
  closeRingFrom(self, height);
  if (height < self.stack.length) markTaintedFrom(self, height);
  noteCycle(self);
  self.task.closedACycle = true;
  return true;
}

/** `everyType(ty, isUnit)` */
export function isEveryTypeUnit(self: Checker, ty: TypeId): boolean {
  "use inline";
  // An enum member has `ENUM_LITERAL` in addition to its value's flag. An intersection is never a unit type.
  const others = (checkerTypes(self).memberFlags(ty) & ~(UNIT | ENUM_LITERAL)) >>> 0;
  return others === 0 && !mayBeReduced(self, ty);
}

export function someType(self: Checker, ty: TypeId, f: (a: Checker, b: TypeId) => boolean): boolean {
  const tyData = data(self, ty);
  if (tyData.it.kind === TypeDataKind.Union) {
    const members = tyData.it.value;
    return members.some(x => f(self, x));
  }
  return f(self, ty);
}

function markFramesCircularFrom(self: Checker, i: usize): void {
  // Nearly every member of one cycle is a member of the cycle before.
  const unmarked = pinned(new Vec<[usize, usize]>(64));
  if (self.assignedParameters.length === 0) {
    const marked = self.resolutionsMarkedCircular;
    marked.addFrom(self.frames.all(), i, new_ => {
      unmarked.push(new_);
    });
  } else {
    unmarked.push([i, self.stack.length]);
  }
  for (const part of unmarked.all()) {
    const from = part[0];
    const end = part[1];
    for (let j = from; j < end; j++) {
      const q = self.stack.room[j];
      if (!isResolution(self, q) || (j !== i && self.assignedParameters.all().includes(j))) continue;
      if (!self.frames.room[j].circular) {
      }
      self.frames.room[j] = self.frames.room[j].withCircular(true);
    }
  }
}

export function stringLiteral(self: Checker, value: SemaAtom, fresh: boolean): TypeId {
  return intern(self, new Held({ kind: TypeDataKind.StringLit, value, fresh }));
}

/** `getNumberLiteralType`: there is one `NaN` and one zero. */
export function numberLiteral(self: Checker, value: number, fresh: boolean): TypeId {
  const value2 = !rawEquals(value, value) ? floatOf(0x7ff8000000000000n) : value === 0 ? 0 : value;
  return intern(self, new Held({ kind: TypeDataKind.NumberLit, bits: bitsOf(value2), fresh }));
}

export function boolLiteral(self: Checker, value: boolean, fresh: boolean): TypeId {
  "use inline";
  if (!value && !fresh) return TYPE_ID_FALSE;
  if (value && !fresh) return TYPE_ID_TRUE;
  if (!value && fresh) return TYPE_ID_FRESH_FALSE;
  return TYPE_ID_FRESH_TRUE;
}

/** `t.freshType` or `t.regularType` of a literal type. Any other type is returned unchanged. */
export function withFreshness(self: Checker, ty: TypeId, fresh: boolean): TypeId {
  if (!fresh && hasNoFreshLiteral(self, ty)) return ty;
  const tyData = data(self, ty);
  switch (tyData.it.kind) {
    case TypeDataKind.StringLit: {
      const value = tyData.it.value;
      if (tyData.it.fresh !== fresh) return intern(self, new Held({ kind: TypeDataKind.StringLit, value, fresh }));
      break;
    }
    case TypeDataKind.NumberLit: {
      const bits = tyData.it.bits;
      if (tyData.it.fresh !== fresh) return intern(self, new Held({ kind: TypeDataKind.NumberLit, bits, fresh }));
      break;
    }
    case TypeDataKind.BigIntLit: {
      const { text, negative } = tyData.it;
      if (tyData.it.fresh !== fresh) return intern(self, new Held({ kind: TypeDataKind.BigIntLit, text, negative, fresh }));
      break;
    }
    case TypeDataKind.BoolLit: {
      const value = tyData.it.value;
      if (tyData.it.fresh !== fresh) return boolLiteral(self, value, fresh);
      break;
    }
    case TypeDataKind.EnumLit: {
      const { member, value } = tyData.it;
      if (tyData.it.fresh !== fresh) return intern(self, new Held({ kind: TypeDataKind.EnumLit, member, value, fresh }));
      break;
    }
    case TypeDataKind.Enum: {
      const symbol = tyData.it.symbol;
      if (tyData.it.fresh !== fresh) return intern(self, new Held({ kind: TypeDataKind.Enum, symbol, fresh }));
      break;
    }
  }
  return ty;
}

export function isFreshLiteral(self: Checker, ty: TypeId): boolean {
  "use inline";
  return !hasNoFreshLiteral(self, ty) && isFreshLiteralKind(data(self, ty));
}

/** Returns the literal type as an annotation would denote it. */
export function regular(self: Checker, ty: TypeId): TypeId {
  if (hasNoFreshLiteral(self, ty)) return ty;
  const it = data(self, ty).it;
  if (it.kind === TypeDataKind.Union) {
    const members = it.value;
    const all = members;
    if (all.some(x => isFreshLiteral(self, x))) return mapType(self, ty, (c, m) => withFreshness(c, m, false));
  }
  return withFreshness(self, ty, false);
}

export function fresh(self: Checker, ty: TypeId): TypeId {
  return withFreshness(self, ty, true);
}

/**
 * `getBaseTypeOfLiteralType`: `"a"` becomes `string`, fresh or not, and so do
 * `` `a${string}` `` and `Uppercase<T>`.
 */
export function baseOfLiteral(self: Checker, ty: TypeId): TypeId {
  const it = data(self, ty).it;
  switch (it.kind) {
    case TypeDataKind.StringLit:
    case TypeDataKind.Template:
    case TypeDataKind.StringMapping:
      return TYPE_ID_STRING;
    case TypeDataKind.NumberLit:
      return TYPE_ID_NUMBER;
    case TypeDataKind.BigIntLit:
      return TYPE_ID_BIGINT;
    case TypeDataKind.BoolLit:
      return TYPE_ID_BOOLEAN;
    case TypeDataKind.EnumLit:
      // `getBaseTypeOfEnumLikeType`: an enum without members is its own base type.
      return enumTypeOfMember(self, it.member);
    case TypeDataKind.Enum: {
      const symbol = it.symbol;
      if ((self.files.flags(symbol) & SYM_FLAGS_ENUM_MEMBER) !== 0) return enumTypeOfMember(self, symbol);
      break;
    }
    case TypeDataKind.Union:
      return mapType(self, ty, (c, m) => baseOfLiteral(c, m));
  }
  return ty;
}

/** Returns the type of a mutable location initialized with `ty`. A fresh `"a"` becomes `string`. */
export function widenLiteral(self: Checker, ty: TypeId): TypeId {
  if (hasNoFreshLiteral(self, ty)) return ty;
  const it = data(self, ty).it;
  if (it.kind === TypeDataKind.Union) {
    const members = it.value;
    if (!members.some(x => isFreshLiteral(self, x))) return ty;
    return mapType(self, ty, (c, m) => widenLiteral(c, m));
  }
  if (isFreshLiteral(self, ty)) return baseOfLiteral(self, ty);
  return ty;
}

/**
 * Reports an error that isn't in any file: `c.error(nil, ..)`. It belongs to the entry of the
 * innermost query, or to the task.
 */
export function reportGlobalError(self: Checker, code: u32, args: Pinned<Vec<Pinned<Buf>>>): void {
  const owner = self.stack.length > 0 ? self.stack.room[self.stack.length - 1] : null;
  const diagnostic = pinned(Reported.new(NOWHERE, code, sinkHeld(args)));
  addDiagnosticOf(self, owner, diagnostic);
}

/** `highest_frame_with_result() >= i`, and that's the frame of a parameter that has a type annotation. */
function isBelowParameterWithResult(self: Checker, i: usize): boolean {
  const highestFrame = highestFrameWithResult(self);
  const at: usize | null = highestFrame !== null && highestFrame >= i ? highestFrame : null;
  const query: Query | null = at !== null ? self.stack.room[at] : null;
  if (!(query !== null && query.kind === QueryKind.Pat)) return false;
  const { first: file, second: pat } = query;
  const x = checkerBound(self, file).patParent[pat];
  if (x.kind === PatParentKind.Param) {
    const p = x.value;
    if (typeNodeIdIsSome(checkerHir(self, file).params[p].ty)) return true;
  }
  return false;
}

/**
 * `getGlobalSymbol`. `diagnostic` is the message to report if there's no such symbol.
 * `resolveName` has no location, so `onFailedToResolveSymbol` reports outside any file.
 */
export function getGlobalSymbol(self: Checker, name: SemaAtom, meaning: SymFlags, diagnostic: u32 | null): Sym | null {
  const symbol = self.files.global(name, meaning);
  if (symbol === null && diagnostic !== null) {
    const nullDiagnostic = pinned(
      nameNotFoundDiagnostic(self, null, NOWHERE, { kind: ArgKind.Atom, value: name }, name, meaning, diagnostic),
    );
    const owner = self.stack.length > 0 ? self.stack.room[self.stack.length - 1] : null;
    addDiagnosticOf(self, owner, nullDiagnostic);
  }
  return symbol;
}

export function globalTypeSymbol(self: Checker, name: SemaAtom): Sym | null {
  "use inline";
  return self.files.globalTypeSymbol(name);
}

/**
 * `getGlobalType`: the global class or interface `name` that has `arity` type parameters. Any
 * other declaration of that name counts as missing.
 */
export function globalTypeOfArity(self: Checker, name: SemaAtom, arity: usize): Sym | null {
  "use inline";
  return self.files.globalTypeOfArity(name, arity);
}

/** `getGlobalType` with `reportErrors`. `null` means `emptyGenericType`, or `emptyObjectType` for an `arity` of 0. */
export function getGlobalType(self: Checker, name: SemaAtom, arity: usize): Sym | null {
  const symbol2 = self.files.getGlobalType(name, arity);
  if (!(symbol2 instanceof ThrownU32AndOptionSym)) return symbol2;
  const [code, symbol] = symbol2.error;
  if (symbol === null) return getGlobalSymbol(self, name, SYM_FLAGS_TYPE, code);
  const declaration = self.files.globalTypeDeclaration(symbol);
  const errorNode = declaration !== null ? errorSpanOfDeclaration(self, declaration[0], declaration[1]) : null;
  // Only 2317 mentions the number.
  const args: Arg = { kind: ArgKind.Atom, value: name };
  const args2: Arg = { kind: ArgKind.Number, value: arity } as Arg;
  const args3 = subarray([args, args2], 0, 1 + bitOf(code === 2317));
  const diagnostic = pinned(newDiagnostic(self, errorNode ?? NOWHERE, code, args3));
  const owner = self.stack.length > 0 ? self.stack.room[self.stack.length - 1] : null;
  addDiagnosticOf(self, owner, diagnostic);
  return null;
}

/**
 * Reports what `initializeChecker`'s `getGlobalType` calls report at a declaration in `file`,
 * or outside any file for `null`.
 */
export function checkRequiredGlobalTypes(self: Checker, file: FileId | null): void {
  const strict: Lasting<[SemaAtom, usize][]> = self.p.files.options.strictBindCallApply
    ? [
        [CallableFunction, 0],
        [NewableFunction, 0],
      ]
    : [];
  const first: [[SemaAtom, usize], [SemaAtom, usize], [SemaAtom, usize], [SemaAtom, usize]] = [
    [IArguments, 0],
    [KNOWN_Array, 1],
    [KNOWN_Object, 0],
    [KNOWN_Function, 0],
  ];
  const last: [[SemaAtom, usize], [SemaAtom, usize], [SemaAtom, usize], [SemaAtom, usize]] = [
    [KNOWN_String, 0],
    [KNOWN_Number, 0],
    [KNOWN_Boolean, 0],
    [KNOWN_RegExp, 0],
  ];
  const all: Lasting<[u32, usize][]> = [first[0], first[1], first[2], first[3]];
  const all2: Lasting<[u32, usize][]> = [last[0], last[1], last[2], last[3]];
  for (const [name, arity] of all) {
    const result = self.files.getGlobalType(name, arity);
    if (result instanceof ThrownU32AndOptionSym) {
      const symbol = result.error[1];
      const declaration = symbol !== null ? self.files.globalTypeDeclaration(symbol) : null;
      if ((declaration !== null ? declaration[0] : null) === file) getGlobalType(self, name, arity);
    }
  }
  for (const [name, arity] of strict) {
    const result: Sym | ThrownU32AndOptionSym = self.files.getGlobalType(name, arity);
    if (result instanceof ThrownU32AndOptionSym) {
      const symbol = result.error[1];
      const declaration: [FileId, Decl] | null = symbol !== null ? self.files.globalTypeDeclaration(symbol) : null;
      if ((declaration !== null ? declaration[0] : null) === file) getGlobalType(self, name, arity);
    }
  }
  for (const [name, arity] of all2) {
    const result = self.files.getGlobalType(name, arity);
    if (result instanceof ThrownU32AndOptionSym) {
      const symbol = result.error[1];
      const declaration = symbol !== null ? self.files.globalTypeDeclaration(symbol) : null;
      if ((declaration !== null ? declaration[0] : null) === file) getGlobalType(self, name, arity);
    }
  }
}

/**
 * True if `assignParameterType`, without a contextual type, has requested `q` further down the stack. Until it assigns
 * `links.resolvedType`, nothing does.
 */
export function isParameterBeingAssigned(self: Checker, q: Query): boolean {
  "use cold";
  return self.assignedFromDeclarations.all().some(x => x < self.stack.length && equalsQuery(self.stack.room[x], q));
}

/**
 * Returns `Name<args>` for a global class or interface. If it doesn't exist the result is
 * `{}`, which is a valid result, not a missing one (`createTypeFromGenericGlobalType`, and
 * `getGlobalType` itself for one without type parameters).
 */
export function globalRef(self: Checker, name: SemaAtom, args: Lasting<TypeId[]>): TypeId {
  const target = globalTypeOfArity(self, name, args.length);
  if (target !== null) return internKey(self, { kind: TypeKeyKind.Ref, target, args });
  return TYPE_ID_EMPTY_OBJECT;
}

/** `globalRef` for the case where the global type's resolver has `reportErrors`. */
export function globalRefChecked(self: Checker, name: SemaAtom, args: Lasting<TypeId[]>): TypeId {
  const target = getGlobalType(self, name, args.length);
  if (target !== null) return internKey(self, { kind: TypeKeyKind.Ref, target, args });
  return TYPE_ID_EMPTY_OBJECT;
}

export function arrayOf(self: Checker, element: TypeId): TypeId {
  return arrayAs(self, element, false, FIRST_REQUEST_NONE);
}

export function readonlyArrayOf(self: Checker, element: TypeId): TypeId {
  return arrayAs(self, element, true, FIRST_REQUEST_NONE);
}

/**
 * `globalRef` for `Array` or `ReadonlyArray`. `globalReadonlyArrayType` is `globalArrayType`
 * if `ReadonlyArray` doesn't exist. For `firstRequest`, see `Types.asFirstRequest`.
 */
export function arrayAs(self: Checker, element: TypeId, readonly: boolean, firstRequest: FirstRequest): TypeId {
  const name = readonly && globalTypeOfArity(self, ReadonlyArray, 1) !== null ? ReadonlyArray : KNOWN_Array;
  const target = globalTypeOfArity(self, name, 1);
  if (target !== null) return internKeyAs(self, { kind: TypeKeyKind.Ref, target, args: [element] }, firstRequest);
  return TYPE_ID_EMPTY_OBJECT;
}

/** `createPromiseType` */
export function promiseOf(self: Checker, promisedType: TypeId): TypeId {
  // `getGlobalPromiseTypeChecked`
  const target = getGlobalType(self, KNOWN_Promise, 1);
  if (target === null) return TYPE_ID_UNKNOWN;
  const unwrapped = unwrapAwaitedType(self, promisedType);
  const promisedType2 = awaitedNoAlias(self, unwrapped) ?? TYPE_ID_UNKNOWN;
  return internKey(self, { kind: TypeKeyKind.Ref, target, args: [promisedType2] });
}

/**
 * `createPromiseReturnType`. `errorNode` is `fn`, which is an `import()` call
 * (`isImportCall`) or an async function.
 */
export function createPromiseReturnType(self: Checker, errorNode: [FileId, u32, u32], isImportCall: boolean, promisedType: TypeId): TypeId {
  const promiseType = promiseOf(self, promisedType);
  if (promiseType === TYPE_ID_UNKNOWN) {
    errorAt(self, errorNode, isImportCall ? 2711 : 2697, []);
    return TYPE_ID_ERROR;
  }
  // `getGlobalPromiseConstructorSymbol`
  const constructor_ = getGlobalSymbol(self, KNOWN_Promise, SYM_FLAGS_VALUE, 2468);
  if (constructor_ === null) errorAt(self, errorNode, isImportCall ? 2712 : 2705, []);
  return promiseType;
}

/** `noteUnassignedType`, for a caller that has read a result computed from such a type. */
function markUnassignedType(self: Checker): void {
  "use cold";
  const isInLoop = self.isInFlowLoop();
  const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, self.stack.length]);
  const from = ref.value[0];
  const end = ref.value[1];
  const count = Math.max(end - from, 0);
  let found: usize | null = null;
  for (let item = count - 1; item >= 0; item--) {
    const at = from + item;
    const item2 = self.stack.room[at];
    let holds: boolean;
    switch (item2.kind) {
      case QueryKind.Expr: {
        const { first: file, second: e } = item2;
        // `checkExpressionCached` stores nothing with a check mode.
        const holds2 = self.frames.room[at].isQuickType || self.quickInitializers.all().some(x => x[1] === at);
        const holds3 =
          !holds2 &&
          holdsFor(
            isCheckedByCheckExpressionCached(self, file, e) && !(at > 0 && self.stack.room[at - 1].kind === QueryKind.ReturnAtFirstLook),
            it =>
              it ||
              (!isInLoop &&
                holdsFor(checkerHir(self, file).exprs[e].kind, kind => kind.kind === ExprKindTag.Call || kind.kind === ExprKindTag.New)),
          );
        holds = holds3;
        break;
      }
      case QueryKind.Call:
        // `getResolvedSignature` doesn't store it then.
        holds = !isInLoop;
        break;
      case QueryKind.LiteralProp:
        holds = false;
        break;
      default:
        holds = true;
    }
    if (holds) {
      found = item;
      break;
    }
  }
  const innermost: usize | null = found;
  const from2 = innermost !== null ? innermost + 1 : 0;
  if (from2 === self.stack.length) return;
  // Nothing checks the expression of a statement again.
  if (!isInLoop && innermost === null) return;
  // The rest of the call sees the type that its callee got. An argument is checked again where its error is reported.
  if (!isInLoop && innermost !== null) {
    const item = self.stack.room[innermost];
    if ((item.kind === QueryKind.Call || item.kind === QueryKind.Expr) && !isArgumentOfCall(self, innermost)) return;
  }
  self.taints = wrapU64(self.taints + 1n);
  self.lowestTaint = Math.min(self.lowestTaint, from2);
  noteTaintEvent(self, from2);
  noteStateWasRead(self);
  const end2 = self.frames.length;
  for (let at = from2; at < end2; at++) {
    self.fullyMarked.taint(self.frames.all(), at);
    self.frames.room[at] = self.frames.room[at].withHasReadUnassignedType(true);
    self.frames.room[at] = self.frames.room[at].withKeepsReported(true);
  }
}

/** `createGeneratorType` */
export function generatorOf(self: Checker, yielded: TypeId, returned: TypeId, next: TypeId, isAsync: boolean): TypeId {
  let generator: u32;
  let iterableIterator: u32;
  if (isAsync) {
    generator = AsyncGenerator;
    iterableIterator = AsyncIterableIterator;
  } else {
    generator = KNOWN_Generator;
    iterableIterator = IterableIterator;
  }
  // `resolveIterationType`
  let yielded2: u32;
  let returned2: u32;
  if (isAsync) {
    yielded2 = awaitedOrNone(self, yielded) ?? TYPE_ID_UNKNOWN;
    returned2 = awaitedOrNone(self, returned) ?? TYPE_ID_UNKNOWN;
  } else {
    yielded2 = yielded;
    returned2 = returned;
  }
  if (globalTypeOfArity(self, generator, 3) !== null) return globalRef(self, generator, [yielded2, returned2, next]);
  // "Fall back to the global IterableIterator type."
  return globalRefChecked(self, iterableIterator, [yielded2, returned2, next]);
}

/** True if `ty` is a reference to `getGlobalType(name, arity)`. */
export function isReferenceToGlobal(self: Checker, ty: TypeId, name: SemaAtom, arity: usize): boolean {
  const it = data(self, ty).it;
  if (it.kind === TypeDataKind.Ref) {
    const target = it.target;
    if (self.files.symbol(target).name === name && globalTypeOfArity(self, name, arity)?.equals(target) === true) return true;
  }
  return false;
}

/** True if `stack[at]` is the resolution of a call, and the next query is for one of its arguments. */
function isArgumentOfCall(self: Checker, at: usize): boolean {
  const item = self.stack.room[at];
  if (item.kind !== QueryKind.Call) return false;
  const { first: file, second: call } = item;
  const hir = checkerHir(self, file);
  const kind = hir.exprs[call].kind;
  if (!(kind.kind === ExprKindTag.Call || kind.kind === ExprKindTag.New)) return false;
  const c = kind.value;
  const range = hir.calls[c].args.range();
  const all = hir.ids;
  const from = range[0];
  const to = range[1];
  return anyFrom(from, to, i => {
    const at2 = at + 1;
    return at2 < self.stack.length && equalsQuery(self.stack.room[at2], { kind: QueryKind.Expr, first: file, second: exprIdFrom(all[i]) });
  });
}

/** Returns the type arguments of `ty`, if it's a reference to `getGlobalType(name, arity)`. */
export function isGlobalRef(self: Checker, ty: TypeId, name: SemaAtom, arity: usize): Lasting<TypeId[]> | null {
  "use inline";
  if (isReferenceToGlobal(self, ty, name, arity)) return typeArguments(self, ty);
  return null;
}

/** Returns the element type of `T[]` or `readonly T[]`. */
export function arrayElement(self: Checker, ty: TypeId): TypeId | null {
  if (isArray(self, ty)) {
    const all = typeArguments(self, ty);
    return all.length > 0 ? all[0] : null;
  }
  return null;
}

/**
 * Call where the innermost query gets a type that isn't `links.resolvedType`. No later check of the expression sees that
 * type, and tsgo doesn't drop the errors about it.
 */
function keepErrorsAboutUnassignedType(self: Checker): void {
  const end = self.stack.length;
  for (let at = end - 1; at >= 0; at--) {
    self.frames.room[at] = self.frames.room[at].withKeepsReported(true);
    const item = self.stack.room[at];
    if (item.kind === QueryKind.Expr) {
      const { first: file, second: e } = item;
      const kind = checkerHir(self, file).exprs[e].kind;
      if (kind.kind === ExprKindTag.Ident || kind.kind === ExprKindTag.NonNull) {
      } else {
        return;
      }
    } else if (item.kind === QueryKind.Pat) {
      const { first: file, second: pat } = item;
      const kind = checkerHir(self, file).pats[pat].kind;
      if (kind.kind === PatKindTag.Object || kind.kind === PatKindTag.Array) {
      } else {
        return;
      }
    } else {
      return;
    }
  }
}

function isGlobalArray(self: Checker, target: Sym): boolean {
  const name = self.files.symbol(target).name;
  return (name === KNOWN_Array || name === ReadonlyArray) && globalTypeOfArity(self, name, 1)?.equals(target) === true;
}

/** `isArrayType` */
export function isArray(self: Checker, ty: TypeId): boolean {
  "use inline";
  const it = data(self, ty).it;
  if (it.kind === TypeDataKind.Ref) {
    if (isGlobalArray(self, it.target)) return true;
  }
  return false;
}

export function isTuple(self: Checker, ty: TypeId): boolean {
  "use inline";
  if (data(self, ty).it.kind === TypeDataKind.Tuple) return true;
  return false;
}

export function isArrayOrTuple(self: Checker, ty: TypeId): boolean {
  "use inline";
  const tyData = data(self, ty);
  if (tyData.it.kind === TypeDataKind.Ref) return isGlobalArray(self, tyData.it.target);
  if (tyData.it.kind === TypeDataKind.Tuple) return true;
  return false;
}

/** `createNormalizedTupleTypeEx`, once the variadic elements that are known have been spread (`normalizedTuple`). */
export function tuple(self: Checker, elems: Lasting<TypeId[]>, flags: Lasting<Wide[]>, readonly: boolean): TypeId {
  return tupleAs(self, elems, flags, readonly, FIRST_REQUEST_NONE);
}

/** `tuple`. `firstRequest` applies to the result, see `Types.asFirstRequest`. */
export function tupleAs(
  self: Checker,
  elems: Lasting<TypeId[]>,
  flags: Lasting<Wide[]>,
  readonly: boolean,
  firstRequest: FirstRequest,
): TypeId {
  if (!flags.some(x => !x.and(ELEM_FLAGS_OPTIONAL.or(ELEM_FLAGS_REST).or(ELEM_FLAGS_VARIADIC)).equals(new Wide(0n, 0n)))) {
    const key: TypeKey = { kind: TypeKeyKind.Tuple, elems, flags, readonly };
    return internKeyAs(self, key, firstRequest);
  }
  // `TupleNormalizer.add`: an optional element may be undefined.
  const types = pinned(roomy<u32>(elems.length));
  const count = Math.min(elems.length, flags.length);
  for (let i = 0; i < count; i++) {
    const elem = elems[i];
    const flag = flags[i];
    types.push(flag.and(ELEM_FLAGS_OPTIONAL).equals(ELEM_FLAGS_OPTIONAL) ? optionalProperty(self, elem) : elem);
  }
  const infos = pinned(vecCopied(flags));
  const lastRequired = lastPositionFrom(0, flags.length, i => flags[i].and(ELEM_FLAGS_REQUIRED).equals(ELEM_FLAGS_REQUIRED)) ?? 0;
  const firstRest = positionFrom(0, flags.length, i => flags[i].and(ELEM_FLAGS_REST).equals(ELEM_FLAGS_REST));
  const lastLoose = lastPositionFrom(0, flags.length, i => !flags[i].and(ELEM_FLAGS_OPTIONAL.or(ELEM_FLAGS_REST)).equals(new Wide(0n, 0n)));
  // `TupleNormalizer.normalize`: an element before a required element is required too.
  for (let i = 0; i < lastRequired; i++) {
    if (infos.room[i].and(ELEM_FLAGS_OPTIONAL).equals(ELEM_FLAGS_OPTIONAL))
      infos.room[i] = elemFlagsWithLabel(ELEM_FLAGS_REQUIRED, elemFlagsLabeledDeclaration(infos.room[i]));
  }
  // Everything from the first rest element to the last optional or rest element collapses
  // into one rest element.
  if (firstRest !== null && lastLoose !== null && firstRest < lastLoose) {
    const end = lastLoose + 1;
    const merged = pinned(new Vec<u32>());
    merged.reserve(Math.max(end - firstRest, 0));
    for (let i = firstRest; i < end; i++) {
      merged.push(
        infos.room[i].and(ELEM_FLAGS_VARIADIC).equals(ELEM_FLAGS_VARIADIC)
          ? indexedAccess(self, types.room[i], TYPE_ID_NUMBER)
          : types.room[i],
      );
    }
    const next = checkerUnion(self, merged.all());
    types.room[firstRest] = next;
    types.cut(firstRest + 1, lastLoose + 1);
    infos.cut(firstRest + 1, lastLoose + 1);
  }
  // `getTupleTargetType`: `[...X[]]` is `X[]`.
  if (types.length === 1 && infos.length === 1) {
    const element = types.room[0];
    const only = infos.room[0];
    if (only.and(ELEM_FLAGS_REST).equals(ELEM_FLAGS_REST)) return arrayAs(self, element, readonly, firstRequest);
  }
  const key: TypeKey = { kind: TypeKeyKind.Tuple, elems: types.all(), flags: infos.all(), readonly };
  return internKeyAs(self, key, firstRequest);
}

/**
 * True if `checkExpressionCached` assigns the type of `e`, even if that isn't the only check of `e`, as for the body of
 * an arrow function. If that body is in parentheses, `checkIfExpressionRefinesAnyParameter` assigns the type of what's
 * in them, and `getReturnTypeFromBody` reads that of the whole.
 */
function isAssignedByCheckExpressionCached(self: Checker, file: FileId, e: ExprId): boolean {
  return (
    isCheckedByCheckExpressionCached(self, file, e) ||
    (checkerBound(self, file).parentOfExpr(e).kind === ParentKind.FnBody && !isParenthesized(checkerHir(self, file), e))
  );
}

/** Returns the expression that the object literal member `p` is part of and whose type `checkExpressionCached` assigns. */
function cachedExpressionAround(self: Checker, file: FileId, p: PropId): ExprId | null {
  const bound = checkerBound(self, file);
  let e: ExprId = bound.propOwner[p];
  while (exprIdIsSome(e)) {
    if (isAssignedByCheckExpressionCached(self, file, e)) return e;
    const parentExpr: ExprId | null = bound.parentExpr(e);
    if (parentExpr === null) return null;
    e = parentExpr;
  }
  return null;
}

/** True if `checkExpressionCached` assigns the result of `q`, or the type of an object literal that it's a member of. */
function isAssignedInExpression(self: Checker, q: Query): boolean {
  if (q.kind === QueryKind.Expr) {
    const file = q.first;
    return isAssignedByCheckExpressionCached(self, file, q.second);
  }
  if (q.kind === QueryKind.LiteralProp) {
    const file = q.first;
    return cachedExpressionAround(self, file, q.second) !== null;
  }
  return false;
}

/**
 * True if `checkExpressionCached` has assigned a type, in a cycle that's in progress, to an expression that the object
 * literal member `p` is part of. So nothing checks `p` again.
 */
function isMemberOfAssignedExpression(self: Checker, file: FileId, p: PropId): boolean {
  const expressionAround: ExprId | null = cachedExpressionAround(self, file, p);
  if (expressionAround === null) return false;
  const entry2: Provisional | null = self.provisional.get({ kind: QueryKind.Expr, first: file, second: expressionAround });
  if (entry2 === null) return false;
  const entry = entry2;
  const at = entry.depth;
  const scope = at < self.frames.length ? self.frames.room[at] : null;
  return scope !== null && scope.serial === entry.serial;
}

export function synth(self: Checker, shape: Pinned<Shape>): TypeId {
  // A symbol that's given its type has no mapper (`createSymbolWithType`, `getSpreadSymbol`).
  // Keeping the mapper of the property it was made from would make the shape look generic forever.
  for (const prop of shape.props.all()) {
    const source = prop.source;
    if (source.kind === PropSourceKind.Type || source.kind === PropSourceKind.Copy) prop.mapper = MAPPER_ID_IDENTITY;
  }
  return intern(self, new Held({ kind: TypeDataKind.Synth, value: checkerBoxed(self, shape) }));
}

/** `addOptionality`: `T | undefined`, which only strictNullChecks distinguishes from `T`. */
export function optional(self: Checker, ty: TypeId): TypeId {
  "use inline";
  if (!self.p.files.options.strictNullChecks) return ty;
  return checkerUnion(self, [ty, TYPE_ID_UNDEFINED]);
}

/**
 * Returns the type read through an index signature that may have no entry, under noUncheckedIndexedAccess:
 * `getUnionType([ty, missingType])`, regardless of strictNullChecks and exactOptionalPropertyTypes.
 */
export function withMissing(self: Checker, ty: TypeId): TypeId {
  return checkerUnion(self, [ty, TYPE_ID_MISSING]);
}

/** `undefinedOrMissingType` */
function undefinedOrMissing(self: Checker): TypeId {
  "use inline";
  if (self.p.files.options.exactOptionalPropertyTypes) return TYPE_ID_MISSING;
  return TYPE_ID_UNDEFINED;
}

/** `addOptionalityEx(ty, isProperty = true, true)`: the type of an optional property or element of type `ty`. */
export function optionalProperty(self: Checker, ty: TypeId): TypeId {
  if (!self.p.files.options.strictNullChecks) return ty;
  const missing = undefinedOrMissing(self);
  return checkerUnion(self, [ty, missing]);
}

/** `removeMissingType` */
export function removeMissingType(self: Checker, ty: TypeId, isOptional: boolean): TypeId {
  "use inline";
  if (isOptional && self.p.files.options.exactOptionalPropertyTypes) return filter(self, ty, (given, m) => m !== TYPE_ID_MISSING);
  return ty;
}

/** `removeMissingOrUndefinedType` */
export function removeMissingOrUndefinedType(self: Checker, ty: TypeId): TypeId {
  if (self.p.files.options.exactOptionalPropertyTypes) return filter(self, ty, (given, m) => m !== TYPE_ID_MISSING);
  return self.typeWithNeUndefined(ty);
}

/** `containsMissingType` */
export function containsMissingType(self: Checker, ty: TypeId): boolean {
  return parts(self, ty).includes(TYPE_ID_MISSING);
}

class Room6I32 implements Value {
  constructor(readonly all: Inline<Lasting<i32[]>, 6>) {}
}

export class OfCheckQuery {
  static hashOne(self: Query): u64 {
    "use inline";
    return partsHashOne<Query>(self, queryHash_1348);
  }

  static eq(self: Query, other: Query): boolean {
    "use inline";
    return queryEq(self, other);
  }
}

class OfMention {
  static hashOne(self: Mention): u64 {
    "use inline";
    return partsHashOne<Mention>(self, mentionHash_1382);
  }

  static eq(self: Mention, other: Mention): boolean {
    "use inline";
    return mentionEq(self, other);
  }
}
