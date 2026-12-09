"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, isSame, isText } from "../../../rust/bytes.ts";
import { Ref, USIZE_MAX, holdsFor, orderOf, unreachable } from "../../../rust/core.ts";
import { rotateLeftU64, saturatingAddU32, saturatingMulU32 } from "../../../rust/integers.ts";
import { ThrownUsize, allFrom, anyFrom, at3, lastPositionFrom, positionFrom, with3 } from "../../../rust/lists.ts";
import { ownedAgain, unshared } from "../../../rust/pointers.ts";
import { Records, areSameRecords, recordsMade, recordsOver, reverseRecords } from "../../../rust/records.ts";
import { makeOnce } from "../../../rust/threads.ts";
import { Vec, filled, isSameList, mappedList, partitionPoint, pinned, roomy, searchBy, sortPart, vecOf } from "../../../rust/vec.ts";
import { Wide } from "../../../rust/wide.ts";
import { bitOf, ch, copyOver, ctz64, floatOf, int, letters, subarray, u64, wrapU64 } from "dough";
import { Places, returnTypeOfFn } from "../../ahead.ts";
import { u32Cmp } from "../../common/answers.ts";
import {
  type OfEnclosingAndMaybeU32AndU32AndU32,
  type OfFileIdAndClassId,
  OfFileIdAndExprId,
  type OfFileIdAndExprIdAndTypesTypeId,
  OfFileIdAndFlowId,
  OfFileIdAndFnId,
  type OfFileIdAndPatId,
  type OfFileIdAndPropId,
  OfFileIdAndSemaNodeNode,
  OfFileIdAndStmtId,
  OfFileIdAndSymbolId,
  type OfFileIdAndTypeNodeId,
  type OfFileIdAndTypeNodeIdAndMapperId,
  type OfFileIdAndU32,
  type OfFileIdAndVarDeclId,
  type OfSigIdAndU32,
  type OfSymAndBoolean,
  type OfSymAndSym,
  type OfSymAndTypesEnumValue,
  type OfSymAndTypesTypeId,
  type OfTypesTypeIdAndBoolean,
  type OfTypesTypeIdAndMapperId,
  type OfTypesTypeIdAndMapperIdAndAtomAtom,
  type OfTypesTypeIdAndTypesTypeId,
  OfTypesTypeIdAndU32,
  type OfU32AndBindDecl,
  type OfU32AndErrorsPassed,
  OfU32AndMaybeU32,
  OfU32AndReducedLabels,
  type OfU32AndU32AndBoolean2,
  OfU32AndU32AndBooleanAndBoolean,
  type OfU32AndU32AndMaybeU32,
  type OfU32AndU32AndU16,
  OfU32AndU32AndU32AndU32AndU32,
  OfU32AndU32AndU32AndU32AndU32AndU64,
  OfU32AndU32AndU32AndU64,
  OfU32AndU32AndU64AndU32AndReducedLabels,
  type OfU32AndU8,
} from "../../common/manuals.ts";
import type { VecDeque } from "../../model/alloc/collections/vec-deque.ts";
import { Rc } from "../../model/alloc/rcs/rc.ts";
import { Held } from "../../model/held.ts";
import { type FxHasher, fxBuildHasherBuildHasher } from "../../model/rustc-hash.ts";
import type { SignatureLinks } from "../../model/sema/check/signature-links.ts";
import { sortByU32, sortByU64 } from "../../model/sort-by-number.ts";
import { type Entry, EntryKind, HashMap, Rows, type VacantEntry, Values } from "../../model/std/collections/hash/map.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import {
  ATOM_NONE,
  KNOWN_Array,
  KNOWN_Function,
  KNOWN_Object,
  KNOWN_Record,
  KNOWN_bigint,
  KNOWN_boolean,
  KNOWN_function,
  KNOWN_number,
  KNOWN_object,
  KNOWN_string,
  KNOWN_symbol,
  KNOWN_undefined,
  NonNullable,
  type OfU32,
  type SemaAtom,
  atomIsSome,
  bind,
  constructor,
  empty as atomEmpty,
  length,
  prototype as atomPrototype,
  push,
  unshift,
} from "../atom.ts";
import {
  AssignmentKind,
  AssignmentTargetKind,
  type BoundInInArena,
  ClassOwnerKind,
  type Decl,
  DeclKind,
  FLOW_ID_NONE,
  FLOW_NO_CLAUSE,
  type Flow,
  type FlowId,
  FlowKind,
  type FlowTarget,
  FlowTargetKind,
  FnOwnerKind,
  MAX_FLOW_DEPTH,
  MemberOwnerKind,
  type OfBindDecl,
  OfFlowId,
  type Parent,
  ParentKind,
  type PatParent,
  PatParentKind,
  SYM_FLAGS_ACCESSOR,
  SYM_FLAGS_ASSIGNED,
  SYM_FLAGS_ASSIGNMENT,
  SYM_FLAGS_CLASS,
  SYM_FLAGS_CONST,
  SYM_FLAGS_ENUM_MEMBER,
  SYM_FLAGS_FUNCTION,
  SYM_FLAGS_FUNCTION_SCOPED_VARIABLE,
  SYM_FLAGS_MERGED,
  SYM_FLAGS_METHOD,
  SYM_FLAGS_PARAMETER,
  SYM_FLAGS_PROPERTY,
  SYM_FLAGS_VALUE,
  SYM_FLAGS_VALUE_MODULE,
  SYM_FLAGS_VARIABLE,
  type ScopeId,
  type SymFlags,
  type SymbolId,
  UNREACHABLE,
  enteredClauses,
  equalsMemberOwner,
  flowAntecedents,
  flowEntersNoClause,
  flowIdCmp,
  flowIdDefault,
  flowIdHash,
  flowIdIsNone,
  flowIdIsSome,
  getValueOfDecl,
  patParentHasTypeAnnotation,
  patParentInitializer,
  scopeIdFrom,
  symbolIdIsNone,
  symbolIdIsSome,
} from "../bind/index.ts";
import { lacksBunTypes, moduleOptions, reportsNullChecks } from "./aot/compiled-file.ts";
import { instanceTypeOfConstructorFunction } from "./aot/constructor-functions.ts";
import type { DeadCodeRanges } from "./aot/dead-code.ts";
import type { KeptAnswers } from "./aot/kept-answers.ts";
import type { LeftOutOfCheck } from "./aot/left-out-bodies.ts";
import {
  type FlowLoopCheck,
  type InstantiationExpressionInError,
  type ResolvedCall,
  type ResolvedMeanwhile,
  checkExpressionWithContextualType,
  resolvedSignature,
  symbolHasInstanceMethodOfObjectType,
} from "./call.ts";
import type { ClassMembersByName } from "./class-members-by-name.ts";
import {
  type PushedContextualTypes,
  assignedContextualSignature,
  contextualSignature,
  contextualType,
  enclosingFn,
  enclosingFnOfExpr,
  getInferenceContext,
  isInstantiableNonPrimitive,
  takesContext,
  withInferenceContext,
} from "./context.ts";
import {
  type Evaluated,
  Predicate,
  declaredType,
  resolveEntityNameExpression,
  sigDecl,
  sigParams as declSigParams,
  sigPredicate,
  sigReturn,
  sigThisType,
  sigTypeParams,
  typeFromNode,
  typeReference,
} from "./decl.ts";
import type { Enclosing } from "./enclosing-declaration.ts";
import {
  type CheckedLeaves,
  type Container,
  ContainerKind,
  type Passed,
  type SuggestionCache,
  type UnusedImport,
  assumesInitialized,
  checkNonNullType,
  containerEq,
  getControlFlowContainer,
  isMutableLocalVariableDeclaration,
} from "./errors.ts";
import { reducedApparentType } from "./errors-access.ts";
import type { AliasesInTables, EmitResolverLinks } from "./errors-declaration-emit.ts";
import type { InterfaceDeclarations, LocalProperties } from "./errors-heritage.ts";
import { rootDeclaration as errorsNamesAndExportsRootDeclaration, rootPattern } from "./errors-names-and-exports.ts";
import { isBlockScopedNameDeclaredBeforeUse } from "./errors-order.ts";
import { SymbolAtLocationKind, equalsSymbolAtLocation, symbolOfType } from "./errors-small.ts";
import { atomText, sourceText } from "./explain.ts";
import { propertiesOfType } from "./explain-relation.ts";
import {
  type TargetKind,
  cachedTypeOfExpr,
  chainReceiver,
  checkExpressionCachedEx,
  checkExpressionEx,
  classSym,
  isContextSensitiveFunctionOrMethod,
  isDefiniteAssignmentTarget,
  maybeTypeOfKind,
  quickTypeOfExpr,
  symbolOfIdentifier,
  targetKind,
  thisContainer,
  typeOfExpr,
  typeOfThisParameter,
} from "./expr.ts";
import {
  type DominatorIndex,
  FlowDominators,
  type TestRoots,
  countAntecedentsBelowDominatorWithTypeOf,
  countInvocationsPassedBySkip,
  skipToDominator,
} from "./flow/dominators.ts";
import {
  CHECK_MODE_INFERENTIAL,
  CHECK_MODE_REST_BINDING_ELEMENT,
  CHECK_MODE_SKIP_CONTEXT_SENSITIVE,
  CHECK_MODE_TYPE_ONLY,
  CONTEXT_FLAGS_SKIP_BINDING_PATTERNS,
  type CachedInCycle,
  type CheckMode,
  type ContextChecks,
  type CurrentNode,
  type EarlyRead,
  type EnterOutcome,
  type FailedRestartSearch,
  type FlowTypeSkip,
  type FullyMarked,
  type InferenceContextInfo,
  type MeasurementCycle,
  type OfCheckQuery,
  type Program,
  Provisional,
  type Query,
  type QueryFrame,
  QueryKind,
  type RecentSymbolTypes,
  type Requested,
  type ResolutionStart,
  type Restart,
  type Scope,
  type Spare,
  type StackIndex,
  type ThislessMembers,
  type UnfinishedMeasurement,
  type UnrestartableRange,
  type UnwoundQuery,
  arrayOf,
  atoms,
  baseOfLiteral,
  beginScope,
  cacheProvisionally,
  checkMode,
  checkerBound,
  checkerFlags,
  checkerHir,
  checkerIsBoolean,
  checkerTypes,
  closeCycleAbove,
  containsMissingType,
  cycleResult,
  data,
  endScopeByCounters,
  enter,
  everyType,
  fresh,
  globalRef,
  hasAnyFlag,
  hasTypeVariables,
  heightOfNearestResolution,
  innermostInFlight,
  intern,
  interruptions,
  isAnonymousObjectType,
  isAny,
  isBelowStaleResolution,
  isBigintLike,
  isBooleanLike,
  isDeferred,
  isErrorType,
  isEveryTypeUnit,
  isHalfOfStackOfRingsInUse,
  isInFlight,
  isLiteral,
  isNullish,
  isNumberLike,
  isObjectType,
  isRechecking,
  isReferenceToGlobal,
  isResolution,
  isStackLow,
  isStringLike,
  isTuple,
  isUnion,
  isUnit as check_IsUnit,
  isUnresolvedName,
  leave,
  nonCacheableMark,
  numberLiteral,
  optional,
  parts as check_Parts,
  provisional,
  readonlyArrayOf,
  regular,
  removeMissingType,
  stringLiteral,
  taintFrom,
  widenLiteral,
  withFreshness,
  withMissing,
} from "./index.ts";
import { type Inference, nonFixingMapper } from "./infer.ts";
import { type ActiveMappers, Recent, type TypeParametersIn, instantiate } from "./instantiate.ts";
import { isTupleLike } from "./jsx.ts";
import type { LateBoundSides } from "./late-bound.ts";
import type { TypeLinks } from "./links.ts";
import {
  type ConditionalRoot,
  type MappedInstantiation,
  indexedAccess,
  isGeneric,
  isGenericIndexType,
  syntheticOrigin,
  totalFixedElementCount,
} from "./mapped.ts";
import { type SerializedTypeEntry, propToString } from "./print.ts";
import { ThrownClassIdAndBool, ThrownTaskOpen } from "./records.ts";
import {
  type Key,
  type OfRelateKey,
  type Question,
  type Relater,
  areComparable,
  areDifferentLiterals,
  baseConstraintOf,
  baseConstraintOrType,
  erasedSig,
  fixedLength,
  hasPrimitiveFlag,
  isAssignable,
  isEmptyAnonymousObjectType,
  isEmptyObjectType,
  isInstantiable,
  isIntersection,
  isStrictSubtype,
  isSubtype,
  isTypeParam,
  matchingUnionConstituentForType,
} from "./relate.ts";
import { errorSpanOfDeclaration, spanOfSymbol, spanOfToken } from "./related.ts";
import {
  type Built,
  type DeclaredNames,
  type Declaring,
  type FlowContainers,
  type IndexInfosInInstantiation,
  type MembersInPlace,
  type RecentMembers,
  type Resolved,
  type UntypedProperty,
  UntypedPropertyKind,
  apparentType,
  applicableIndexInfoForName,
  baseConstraint,
  baseTypes,
  checkerMembers,
  getPropertyOfType,
  hasBase,
  isMemberSymbol,
  isReadonlySymbol,
  isSymbolOrSymbolForCall,
  mayBeReduced,
  memberName,
  membersForIndexInfos,
  numberName,
  propertyNameOfType,
  reduced,
  regularTypeOfObjectLiteral,
  signatures,
  spanOfUntypedProperty,
  tupleElementUnion,
  typeArguments,
  typeOfProp,
  typeOfProperty,
  typeOfPropertyOfType,
  typeOfPropertyOrIndexSignatureOfType,
  valueDeclaration,
  valueDeclarationOfProp,
  writtenName,
} from "./shape.ts";
import { type SharedIndexes, indexesOfParts } from "./shared-indexes.ts";
import { type TypeNumbers, counterSnapshot, isEveryTypeOfKind, isSomeTypeOfKind } from "./shortcuts.ts";
import type { SiblingIntersections } from "./sibling-intersections.ts";
import { type Arg, ArgKind, type Reported, errorAt, newDiagnostic } from "./sink.ts";
import { endOfExpr, endOfTokenBefore } from "./spans.ts";
import {
  AliasTargetKind,
  type Iter3,
  IterationUse,
  type WideningContext,
  checkExpressionInFlowLoop,
  getGlobalTypeAliasSymbol,
  iteratedType,
  iteratedTypeOfDestructuringInFlow,
  iteratedTypeOfSpread,
  iteratedTypeOrElementType,
  literalTypeFromPropertyName,
  nonUndefinedType,
  reportCircularityErrorOfPat,
  resolveAlias,
  typeAnnotationOfPat,
  typeForBindingElementParent,
  typeOfBindingElement,
  typeOfDeclarationInitializerEx,
  typeOfParam,
  typeOfSymbol,
  withFlowLoopsVisible,
} from "./symbols.ts";
import { type RangesInProgress, type Stored, type Task, newStored } from "./task.ts";
import { type UnionMembers, unionProperty } from "./union-property.ts";
import {
  GROWTH_MIN_MEMBERS,
  type Growth,
  Loss,
  MANY_MEMBERS,
  type UnionCalls,
  type UnrelatedClasses,
  checkerUnion,
  containsType,
  containsUndefined,
  filter,
  filterGrownUnion,
  growthOf,
  hasManyMembers,
  hasNamedUnions,
  intersection,
  isPatternLiteral,
  mapType,
  unionReduced,
} from "./unions.ts";
import type { UnlistedIntersections } from "./unlisted-intersections.ts";
import {
  BinOp,
  type CallId,
  type CaseId,
  Chain,
  type ClassId,
  type DecoratorOwner,
  EXPR_ID_NONE,
  type EnumId,
  type EnumMemberId,
  type ExprId,
  ExprKindTag,
  type ExprsByKind,
  FLAGS_ABSTRACT,
  FLAGS_AMBIENT,
  FLAGS_ASYNC,
  FLAGS_DEFINITE,
  FLAGS_EXPORT,
  FLAGS_GENERATOR,
  FLAGS_REST,
  FLAGS_STATIC,
  type Flags,
  FnBodyKind,
  type FnId,
  FnKind,
  Keyword,
  type MemberId,
  MemberKind,
  NameKind,
  type OfExprId,
  OfStmtId,
  PAT_ID_NONE,
  type ParamId,
  type PatId,
  PatKindTag,
  type PatPropId,
  type PropId,
  type PropKey,
  PropKeyKind,
  PropKind,
  type ResolutionMode,
  STMT_ID_NONE,
  type Span,
  type StmtId,
  StmtKindTag,
  TYPE_NODE_ID_NONE,
  type TextRange,
  type TypeNodeId,
  TypeNodeKindTag,
  type TypeParamId,
  UnOp,
  type VarDeclId,
  VarKind,
  arenaFewMapGet,
  caseIdFrom,
  equalsPropKey,
  exportSpecIdFrom,
  exprIdFrom,
  exprIdIsNone,
  exprIdIsSome,
  exprIdSome,
  fileInIdAt,
  fileInIsInCopiedFactory,
  fileInIsInWith,
  fileInListAt,
  fileInNamePos,
  fileInPositionOfEvaluation,
  fileInTemplateTexts,
  getOperandOfExprKind,
  getValueOfExprKind,
  isNarrowableReference,
  isParenthesized,
  isPrivateNameAt,
  isStringLiteralLike,
  memberIdFrom,
  paramIdFrom,
  paramIdIsSome,
  paramIdSome,
  patElemIdFrom,
  patPropIdFrom,
  stmtIdIsSome,
  stmtIdSome,
  typeNodeIdFrom,
  typeNodeIdIsNone,
  typeNodeIdIsSome,
} from "../hir.ts";
import { fileInCheckedKind } from "../hir/expr-flags.ts";
import {
  type FileInInArena,
  Kind,
  NODE_NONE,
  type Node,
  NodeDataKind,
  type OfSemaNodeNode,
  enumMemberIdToNode,
  exprIdToNode,
  fnIdToNode,
  kindIsFunctionLike,
  kindIsTypeNode,
  nodeIsNone,
  nodeIsSome,
  patIdToNode,
  varDeclIdToNode,
} from "../node.ts";
import { type FileId, type Files, type OfFileId, type OfSym, type Sym, fileIdHash } from "../program.ts";
import type { ModuleCell, ModuleTrees } from "../program/retire.ts";
import "../table.ts";
import {
  ANY,
  BIGINT,
  BIGINT_LITERAL,
  ENUM_LITERAL,
  ES_SYMBOL,
  type EnumValue,
  EnumValueKind,
  INDEX,
  INSTANTIABLE,
  INSTANTIABLE_NON_PRIMITIVE,
  Intrinsic,
  MAPPER_ID_IDENTITY,
  type MapperId,
  NON_PRIMITIVE,
  NULLABLE,
  NUMBER,
  NUMBER_LITERAL,
  OBJECT,
  type OfSigId,
  OfTypesTypeId,
  type Origin,
  PRIMITIVE,
  PROP_FLAGS_ACCESSOR,
  PROP_FLAGS_HAS_LITERAL_TYPE,
  PROP_FLAGS_HAS_NON_UNIFORM_TYPE,
  PROP_FLAGS_METHOD,
  PROP_FLAGS_OPTIONAL,
  PROP_FLAGS_READ_PARTIAL,
  PROP_FLAGS_WRITE_PARTIAL,
  type Prop,
  PropSourceKind,
  STRING,
  STRING_LITERAL,
  STRING_MAPPING,
  type Shape,
  type SigId,
  type SigParam,
  TEMPLATE_LITERAL,
  TYPE_ID_ANY,
  TYPE_ID_AUTO,
  TYPE_ID_BIGINT,
  TYPE_ID_BLANK,
  TYPE_ID_BOOLEAN,
  TYPE_ID_EMPTY_OBJECT,
  TYPE_ID_ERROR,
  TYPE_ID_NEVER,
  TYPE_ID_NULL,
  TYPE_ID_NUMBER,
  TYPE_ID_OBJECT,
  TYPE_ID_SILENT_NEVER,
  TYPE_ID_STRING,
  TYPE_ID_SYMBOL,
  TYPE_ID_UNDEFINED,
  TYPE_ID_UNKNOWN,
  TYPE_ID_UNKNOWN_EMPTY_OBJECT,
  TYPE_ID_UNREACHABLE_NEVER,
  TypeDataKind,
  type TypeId,
  UNDEFINED,
  UNKNOWN,
  equalsPropSource,
  typeIdIsNever,
  typeIdIsNull,
  typeIdIsUndefined,
} from "../types.ts";
import { isListed, listDeref, listIntoIter, sharedSortUnstable3 } from "../util.ts";
import { numberOfPair } from "../../sort-by-number/index.ts";
import { RowRoom, RowStack } from "../local.ts";
import { Spares } from "../../../rust/scraps.ts";
import type { DecoratorInProgress } from "./decorators.ts";
import { isCheckedNoLaterThan } from "./errors-duplicates.ts";

const UNKNOWN_UNION_TYPE_TABLE: Lasting<u32[]> = [TYPE_ID_UNDEFINED, TYPE_ID_NULL, TYPE_ID_UNKNOWN_EMPTY_OBJECT];

function equalsAccessedName(accessedName: AccessedName, accessedName2: AccessedName): boolean {
  switch (accessedName.kind) {
    case AccessedNameKind.Some:
      return accessedName2.kind === AccessedNameKind.Some && accessedName.value === accessedName2.value;
    case AccessedNameKind.None:
      return accessedName2.kind === AccessedNameKind.None;
    case AccessedNameKind.Unresolved:
      return accessedName2.kind === AccessedNameKind.Unresolved && accessedName.value === accessedName2.value;
  }
}

function equalsRoot(root: Root, root2: Root): boolean {
  switch (root.kind) {
    case RootKind.Symbol:
      return root2.kind === RootKind.Symbol && root.value === root2.value;
    case RootKind.Global:
      return root2.kind === RootKind.Global && root.value === root2.value;
    case RootKind.This:
      return root2.kind === RootKind.This;
    case RootKind.Super:
      return root2.kind === RootKind.Super;
    case RootKind.ImportMeta:
      return root2.kind === RootKind.ImportMeta;
    case RootKind.NewTarget:
      return root2.kind === RootKind.NewTarget && root.value === root2.value;
    case RootKind.Pattern:
      return root2.kind === RootKind.Pattern && root.value === root2.value;
    case RootKind.Params:
      return root2.kind === RootKind.Params && root.value === root2.value;
    case RootKind.Other:
      return root2.kind === RootKind.Other;
  }
}

/** See `Checker.accessKey`. */
export const enum AccessKeyKind {
  Name,
  /**
   * `this[k]`, where `k` has no literal type but is a variable whose value never changes
   * (`isConstantKey`).
   */
  Variable,
}
export type AccessKey =
  { readonly kind: AccessKeyKind.Name; readonly value: SemaAtom } | { readonly kind: AccessKeyKind.Variable; readonly value: Root };

const enum RootKind {
  Symbol,
  /** A name that isn't declared in the file. */
  Global,
  This,
  Super,
  /** `import.meta` */
  ImportMeta,
  /** `new.target`, or whatever name follows `new.` */
  NewTarget,
  /**
   * The value a pattern destructures. No expression refers to it. Tests of the variables the
   * pattern binds narrow it.
   */
  Pattern,
  /**
   * The argument list of a function whose contextual signature has a single rest parameter that
   * is a union of tuples. Tests of its parameters narrow it.
   */
  Params,
  /** Any other expression, like `f()` in `f()["a"]`. `isMatchingReference` never matches it. */
  Other,
}
type Root =
  | { readonly kind: RootKind.Symbol; readonly value: SymbolId }
  | { readonly kind: RootKind.Global; readonly value: SemaAtom }
  | { readonly kind: RootKind.This }
  | { readonly kind: RootKind.Super }
  | { readonly kind: RootKind.ImportMeta }
  | { readonly kind: RootKind.NewTarget; readonly value: SemaAtom }
  | { readonly kind: RootKind.Pattern; readonly value: PatId }
  | { readonly kind: RootKind.Params; readonly value: FnId }
  | { readonly kind: RootKind.Other };

/** `getAccessedPropertyName` of an access in a reference. */
export const enum AccessedNameKind {
  Some,
  None,
  /**
   * The name of `[k]`, for this `k`, hasn't been requested yet. Computing it (`literalKey`) may
   * resolve a type.
   */
  Unresolved,
}
export type AccessedName =
  | { readonly kind: AccessedNameKind.Some; readonly value: SemaAtom }
  | { readonly kind: AccessedNameKind.None }
  | { readonly kind: AccessedNameKind.Unresolved; readonly value: ExprId };

function accessedNameFrom(name: SemaAtom | null): AccessedName {
  "use inline";
  return name !== null ? { kind: AccessedNameKind.Some, value: name } : { kind: AccessedNameKind.None };
}

/** `.name` or `[k]` in a reference. */
class Step implements Value {
  constructor(
    /** See `nameOfStep`. */
    public name: AccessedName,
    /**
     * The variable `k` refers to, if it's an identifier. `isMatchingReference` compares the symbols of two
     * keys unless both have a name. `Root.Other` matches no key.
     */
    public variable: Root,
  ) {}

  moved(): Step {
    return new Step(this.name, this.variable);
  }

  become(this: Pinned<Step>, other: Step): void {
    this.name = other.name;
    this.variable = other.variable;
  }

  clone(this: Pinned<Step>): Step {
    return new Step(this.name, this.variable);
  }

  static fromName(name: SemaAtom): Step {
    "use inline";
    return new Step({ kind: AccessedNameKind.Some, value: name }, { kind: RootKind.Other });
  }

  eq(this: Pinned<Step>, other: Pinned<Step>): boolean {
    "use inline";
    const a = this.name;
    const b = other.name;
    if (a.kind === AccessedNameKind.None && b.kind === AccessedNameKind.None) return equalsRoot(this.variable, other.variable);
    return equalsAccessedName(a, b);
  }
}

/** `x`, `this`, `x.a.b`: something whose type can be narrowed. */
export class Reference implements Value {
  constructor(
    public file: FileId,
    public root: Root,
    readonly path: Inline<Pinned<Records<Step>>>,
    /** How many names in `path` are `AccessedName.Unresolved`. */
    public unresolved: u32,
    /** Its expression, if it has one. Two references that differ only in position are equal. */
    public at: ExprId,
    /**
     * Without an expression: the pattern, function or name it is, or the parent of the node
     * synthesized for it.
     */
    public node: Node,
    /**
     * True if `writeFlowCacheKey` reaches its root and has a key for it. It has none for `super`,
     * `import.meta` or `new.target`. See `hasFlowReferenceKey`.
     */
    public hasKey: boolean,
    /**
     * How many steps of `path` are inside the outermost comma, `satisfies` or assignment in the
     * reference, which is where `writeFlowCacheKey` fails. `usize::MAX` if there's none.
     */
    public unkeyed: usize,
    /**
     * The same for the outermost `satisfies`: 0 for `(o satisfies T).y`. `isMatchingReference`
     * only looks through one in its source.
     */
    public satisfies: usize,
    /**
     * The same for the outermost assignment: 1 for `(o.x = v).y`. `isMatchingReference` only looks
     * through one in its target.
     */
    public assigned: usize,
    /**
     * How many consecutive access expressions there are from the outermost one inwards, with no
     * `!` or parentheses in between. `containsMatchingReference` stops there. 0 for the qualified
     * name `a.b` in `typeof a.b`.
     */
    public accesses: usize,
  ) {}

  moved(): Reference {
    return new Reference(
      this.file,
      this.root,
      this.path.moved(),
      this.unresolved,
      this.at,
      this.node,
      this.hasKey,
      this.unkeyed,
      this.satisfies,
      this.assigned,
      this.accesses,
    );
  }

  become(this: Pinned<Reference>, other: Reference): void {
    this.file = other.file;
    this.root = other.root;
    this.path.become(other.path);
    this.unresolved = other.unresolved;
    this.at = other.at;
    this.node = other.node;
    this.hasKey = other.hasKey;
    this.unkeyed = other.unkeyed;
    this.satisfies = other.satisfies;
    this.assigned = other.assigned;
    this.accesses = other.accesses;
  }

  /** Keeps the room of its path. */
  copyFrom(this: Pinned<Reference>, other: Pinned<Reference>): void {
    const path = pinned(this.path.moved());
    path.length = 0;
    path.add(other.path.all());
    this.become(other);
    this.path.become(path);
  }

  clone(this: Pinned<Reference>): Reference {
    return new Reference(
      this.file,
      this.root,
      recordsOver(recordsMade(this.path.length, i => this.path.room[i].clone())),
      this.unresolved,
      this.at,
      this.node,
      this.hasKey,
      this.unkeyed,
      this.satisfies,
      this.assigned,
      this.accesses,
    );
  }

  /** A hash of `path` that agrees with `==`. */
  pathKey(this: Pinned<Reference>): u64 {
    const all = this.path.all();
    let sum: u64 = 0n;
    for (const item of all) {
      const name = item.name;
      let part: u64;
      switch (name.kind) {
        case AccessedNameKind.Some: {
          const name2 = name.value;
          part = wrapU64(u64(name2) << 2n) | 1n;
          break;
        }
        case AccessedNameKind.None:
          part = wrapU64(u64(rootKey(item.variable)) << 2n) | 2n;
          break;
        case AccessedNameKind.Unresolved:
          part = wrapU64(u64(name.value) << 2n) | 3n;
          break;
      }
      sum = wrapU64((rotateLeftU64(sum, 5) ^ part) * 0x517cc1b727220a95n);
    }
    return sum;
  }

  /** `x`, `this`, `x.a.b`: two of them that are equal match the same expressions. */
  isPlainChain(this: Pinned<Reference>): boolean {
    const root = this.root;
    let holds: boolean =
      (root.kind === RootKind.Symbol || root.kind === RootKind.This) &&
      this.hasKey &&
      this.unresolved === 0 &&
      this.unkeyed === USIZE_MAX &&
      this.satisfies === USIZE_MAX &&
      this.assigned === USIZE_MAX &&
      this.accesses === this.path.length;
    if (holds) {
      holds = this.path.all().every(x => {
        return x.name.kind === AccessedNameKind.Some;
      });
    }
    return holds;
  }

  /** A reference that isn't an expression in the source: `root`, or `root.a.b`. */
  static synthetic(file: FileId, root: Root, path: Pinned<Records<Step>>, node: Node): Reference {
    "use inline";
    return new Reference(
      file,
      root,
      path.moved(),
      /* unresolved */ 0,
      /* at */ EXPR_ID_NONE,
      node,
      /* hasKey */ true,
      /* unkeyed */ USIZE_MAX,
      /* satisfies */ USIZE_MAX,
      /* assigned */ USIZE_MAX,
      /* accesses */ path.length,
    );
  }

  eq(this: Pinned<Reference>, other: Pinned<Reference>): boolean {
    return (
      this.file === other.file && equalsRoot(this.root, other.root) && areSameRecords(this.path.all(), other.path.all(), (x, y) => x.eq(y))
    );
  }
}

/**
 * Flow analysis memo tables that aren't keyed by just a node. They belong to the checker, so
 * they're dropped at the end of the task. The tables keyed by a node are fields of `Program`.
 * Those are stored with `rewrite`, because tsgo assigns the link when the computation ends,
 * overwriting what a nested computation for the same node assigned.
 */
export class FlowMemo {
  /** A reference, as an index into `flowLoopReferences`, its type, and the next entry for the key or 0. */
  private readonly flowLoopTypes: Inline<Pinned<Vec<[u32, TypeId, u32]>>> = new Vec<[u32, TypeId, u32]>();
  /** Another checker's, for the room of its lists */
  spareNarrowing: Pinned<NarrowingIndex> | null = null;

  constructor(
    public narrowingIndexFile: FileId | null,
    public narrowing: Pinned<NarrowingIndex>,
    readonly inCallStatements: Inline<Pinned<Vec<u64>>>,
    /**
     * Indexed as `callStatementsBySymbol`, at the first entry of a symbol: how many of its entries, from there on, were
     * found idle.
     */
    readonly idleCallStatementsInFront: Inline<Pinned<Vec<u32>>>,
    /**
     * While the checker reads types alone. For a function, or for the file outside of them: the position of the first
     * reference whose walk went too deep. A check of the file has the analysis off for the rest of that body. A question
     * begins with it on, so each reference behind that one would walk as deep again.
     */
    readonly tooDeepSince: Inline<Pinned<HashMap<[FileId, FnId | null], u32, typeof OfU32AndMaybeU32>>>,
    /**
     * In a check: a walk of this file that took `skipToDominator` or leapt over antecedents below a dominator got too
     * deep by what those add, and an exact walk had to decide. The walks after it do without the two.
     */
    public farShortCutsGetTooDeepIn: FileId | null,
    /**
     * Indexed by flow node. See `highestUnsettledCall` and `firstUnsettledCall`. Every bit is inverted, so 0 stands for
     * `u32::MAX`, which means not computed: the list of a large file takes no memory where nobody asks. An entry whose call
     * has been settled since is stale and gets recomputed.
     */
    readonly unsettledCallBefore: Inline<Pinned<Vec<u32>>>,
    readonly unsettledCallOnFirstPath: Inline<Pinned<Vec<u32>>>,
    /**
     * One bit per flow node, set for a settled call at which both searches stop no matter what's
     * settled later. An entry that points to such a call isn't recomputed.
     */
    readonly stoppingCalls: Inline<Pinned<Vec<u64>>>,
    /**
     * The functions whose `typePredicatesFromBody` is being computed
     * (`sig.resolvedTypePredicate = c.noTypePredicate`), and the length of `Checker.stack` at that point.
     */
    readonly typePredicatesInProgress: Inline<Pinned<HashMap<[FileId, FnId], usize, typeof OfFileIdAndFnId>>>,
    /** `flowNodePostSuper` */
    readonly flowNodePostSuper: Inline<Pinned<HashMap<[FileId, FlowId], boolean, typeof OfFileIdAndFlowId>>>,
    /** `finalArrayType` of an evolving array type whose element type is a union. */
    readonly finalArrayTypes: Inline<Pinned<HashMap<TypeId, TypeId, typeof OfTypesTypeId>>>,
    /**
     * Not in tsgo. Keyed by a flow node, which is an array mutation or shared, and the `rootKey`
     * and the `pathKey` of a reference. See `evolvedArrayAt`.
     */
    readonly evolvedArrays: Inline<Pinned<HashMap<[FileId, FlowId, u32, u64], EvolvedArray, typeof OfU32AndU32AndU32AndU64>>>,
    public startsOfLongWalks: [FileId | null, Pinned<Vec<u64>>],
    readonly afterFinallyBlocks: Inline<
      Pinned<HashMap<[FileId, u32, u64, [FlowId, ReducedLabels]], KnownAfterFinallyBlock, typeof OfU32AndU32AndU64AndU32AndReducedLabels>>
    >,
    /** The references with a path that those two have entries for. */
    readonly referencesOfKeptWalks: Inline<Pinned<Records<Reference>>>,
    readonly evolvingElements: Inline<Pinned<Records<EvolvingElements>>>,
    /**
     * Two bits per flow node of the file `settledCallsOf`. The first marks a `Flow.Call` node
     * whose call has an entry in `effectsSignatures` (settled). The second marks one whose entry
     * is `null` (idle).
     */
    readonly settledCalls: Inline<Pinned<Vec<[u64, u64]>>>,
    public settledCallsOf: FileId | null,
    /**
     * Indexed by flow node of the same file, or empty. For a call from which a walk passed a long
     * run of idle calls: the node where the run ended, and how many calls it passed. See
     * `beforeIdleCalls`.
     */
    readonly idleRuns: Inline<Pinned<Vec<[u32, u32]>>>,
    /**
     * The subjects of each test in the file `testsOf`, indexed by the test's flow node. `NarrowingIndex.tests` has those of the
     * file `narrowingIndexFile`.
     */
    readonly tests: Inline<Pinned<Vec<TestSubjects>>>,
    public testsOf: FileId | null,
    /**
     * `getTypeWithFacts`, keyed by the type and the facts, and `getAdjustedTypeWithFacts`, keyed
     * by the type and the facts with `ADJUSTED` set.
     */
    readonly typesWithFacts: Inline<Pinned<Recent>>,
    /** `getNarrowedType`, keyed by type, candidate, `assumeTrue` and `checkDerived`. */
    readonly narrowedTypes: Inline<Pinned<HashMap<[TypeId, TypeId, boolean, boolean], TypeId, typeof OfU32AndU32AndBooleanAndBoolean>>>,
    /**
     * `narrowTypeByEquality`, keyed by the type, the unmodified type of the other operand, whether
     * the operator is `==`, and whether the operands are equal.
     */
    readonly equalTypes: Inline<Pinned<HashMap<[TypeId, TypeId, boolean, boolean], TypeId, typeof OfU32AndU32AndBooleanAndBoolean>>>,
    readonly switchValues: Inline<Pinned<HashMap<[FileId, StmtId, u32, u32, TypeId], TypeId, typeof OfU32AndU32AndU32AndU32AndU32>>>,
    public unknownUnionType: TypeId | null,
    /**
     * `flowLoopCache`, keyed by the loop label and `getFlowReferenceKey`: the declared and the
     * initial type. The first of its entries in `flowLoopTypes`.
     */
    readonly flowLoopCache: Inline<
      Pinned<HashMap<[FileId, FlowId, TypeId, TypeId, u32, u64], u32, typeof OfU32AndU32AndU32AndU32AndU32AndU64>>
    >,
    /** A walk leaves its reference at every loop that it passes. */
    readonly flowLoopReferences: Inline<Pinned<Records<Reference>>>,
    /** `Checker.work` when it got its latest entry. */
    public flowLoopCachedAt: u64,
    /**
     * Not in tsgo. These three are for unions of `Growth.MIN_MEMBERS` or more, so that one that has grown by a member is
     * only asked about that member. `getTypeFacts`, by the union and the mask.
     */
    readonly factsOfUnions: Inline<Pinned<HashMap<[TypeId, u32], u32, typeof OfTypesTypeIdAndU32>>>,
    /** `getTypeWithFacts`, by the union and the facts. */
    readonly unionsWithFacts: Inline<Pinned<HashMap<[TypeId, u32], TypeId, typeof OfTypesTypeIdAndU32>>>,
    /** The unions in which no member may be `undefined` or `null`, so `getAdjustedTypeWithFacts` leaves them as they are. */
    readonly unionsOfNonNullableMembers: Inline<Pinned<HashSet<TypeId, typeof OfTypesTypeId>>>,
    /** `switchStatementLinks` */
    readonly switchStatementLinks: Inline<
      Pinned<HashMap<[FileId, StmtId], Pinned<SwitchStatementLinks>, typeof OfFileIdAndStmtId, Records<SwitchStatementLinks>>>
    >,
    /**
     * `contextFreeTypes`, for the results that depend on the incomplete type of a loop in
     * progress. The others are in `Program.contextFreeExprTypes`.
     */
    readonly contextFreeTypesInLoops: Inline<Pinned<HashMap<[FileId, ExprId], TypeId, typeof OfFileIdAndExprId>>>,
    /** How many times one of them was read. */
    public readsOfTypesInLoops: u64,
    /** How many times `getNarrowableTypeForReference` may have returned another type than it was given. */
    public narrowableTypesNotAsGiven: u64,
    /** How many times `isConstantReference` looked at where a reference with a path stands. */
    public chainsAskedWhereTheyStand: u64,
    /** The depth of `stack` when each `ExhaustiveState.Computing` was set, the innermost last. */
    readonly exhaustiveStatesComputing: Inline<Pinned<Vec<usize>>>,
    /** `lastAssignmentPos` */
    readonly lastAssignmentPositions: Inline<Pinned<HashMap<[FileId, SymbolId], u32, typeof OfFileIdAndSymbolId>>>,
    readonly runs: Inline<Pinned<FlowRuns>>,
    readonly dominators: Inline<Pinned<FlowDominators>>,
    /** Instead of `FAR_WALK`, for a test. */
    readonly farWalk: u32 | null,
    /** How many steps the long walks of the file have taken. See `stepsBeforeFarSkip`. */
    public stepsOfLongWalks: [FileId | null, u64],
    /** See `parentOfWholeExpression`. */
    readonly parentsOfLongExpressions: Inline<Pinned<HashMap<[FileId, Node], Node, typeof OfFileIdAndSemaNodeNode>>>,
    /** See `checkTestingKnownTruthyLeftOperand`. */
    readonly parentsOfLogicalChains: Inline<Pinned<HashMap<[FileId, ExprId], Parent, typeof OfFileIdAndExprId>>>,
    readonly instanceTypesOfConstructorFunctions: Inline<Pinned<HashMap<[FileId, FnId], TypeId | null, typeof OfFileIdAndFnId>>>,
  ) {}

  takeRoomsOf(last: FlowMemo): void {
    this.flowLoopCache.takeRoomOf(last.flowLoopCache);
    this.flowLoopTypes.takeRoomOf(last.flowLoopTypes);
    this.flowLoopReferences.takeRoomOf(last.flowLoopReferences);
    this.referencesOfKeptWalks.takeRoomOf(last.referencesOfKeptWalks);
    this.spareNarrowing = last.spareNarrowing ?? last.narrowing;
    this.runs.lastBusyCall.takeRoomOf(last.runs.lastBusyCall);
    this.dominators.lastBusyCall.takeRoomOf(last.dominators.lastBusyCall);
    this.inCallStatements.takeRoomOf(last.inCallStatements);
    this.idleCallStatementsInFront.takeRoomOf(last.idleCallStatementsInFront);
    this.unsettledCallBefore.takeRoomOf(last.unsettledCallBefore);
    this.unsettledCallOnFirstPath.takeRoomOf(last.unsettledCallOnFirstPath);
    this.stoppingCalls.takeRoomOf(last.stoppingCalls);
    this.settledCalls.takeRoomOf(last.settledCalls);
    this.idleRuns.takeRoomOf(last.idleRuns);
    this.tests.takeRoomOf(last.tests);
    this.tooDeepSince.takeRoomOf(last.tooDeepSince);
    this.typePredicatesInProgress.takeRoomOf(last.typePredicatesInProgress);
    this.flowNodePostSuper.takeRoomOf(last.flowNodePostSuper);
    this.finalArrayTypes.takeRoomOf(last.finalArrayTypes);
    this.narrowedTypes.takeRoomOf(last.narrowedTypes);
    this.equalTypes.takeRoomOf(last.equalTypes);
    this.switchValues.takeRoomOf(last.switchValues);
    this.factsOfUnions.takeRoomOf(last.factsOfUnions);
    this.unionsWithFacts.takeRoomOf(last.unionsWithFacts);
    this.unionsOfNonNullableMembers.takeRoomOf(last.unionsOfNonNullableMembers);
    this.contextFreeTypesInLoops.takeRoomOf(last.contextFreeTypesInLoops);
    this.exhaustiveStatesComputing.takeRoomOf(last.exhaustiveStatesComputing);
    this.lastAssignmentPositions.takeRoomOf(last.lastAssignmentPositions);
    this.parentsOfLongExpressions.takeRoomOf(last.parentsOfLongExpressions);
    this.parentsOfLogicalChains.takeRoomOf(last.parentsOfLogicalChains);
    this.instanceTypesOfConstructorFunctions.takeRoomOf(last.instanceTypesOfConstructorFunctions);
  }

  static default(): FlowMemo {
    return new FlowMemo(
      /* narrowingIndexFile */ null,
      NarrowingIndex.default(),
      /* inCallStatements */ new Vec<u64>(),
      /* idleCallStatementsInFront */ new Vec<u32>(),
      /* tooDeepSince */ HashMap.default2(OfU32AndMaybeU32),
      /* farShortCutsGetTooDeepIn */ null,
      /* unsettledCallBefore */ new Vec<u32>(),
      /* unsettledCallOnFirstPath */ new Vec<u32>(),
      /* stoppingCalls */ new Vec<u64>(),
      /* typePredicatesInProgress */ HashMap.default2(OfFileIdAndFnId),
      /* flowNodePostSuper */ HashMap.default2(OfFileIdAndFlowId),
      /* finalArrayTypes */ HashMap.default2(OfTypesTypeId),
      /* evolvedArrays */ HashMap.default2(OfU32AndU32AndU32AndU64),
      /* startsOfLongWalks */ [null, new Vec<u64>()],
      /* afterFinallyBlocks */ HashMap.default2(OfU32AndU32AndU64AndU32AndReducedLabels),
      /* referencesOfKeptWalks */ new Records<Reference>(),
      new Records<EvolvingElements>(),
      /* settledCalls */ new Vec<[u64, u64]>(),
      /* settledCallsOf */ null,
      /* idleRuns */ new Vec<[u32, u32]>(),
      new Vec<TestSubjects>(),
      /* testsOf */ null,
      /* typesWithFacts */ Recent.default(),
      /* narrowedTypes */ HashMap.default2(OfU32AndU32AndBooleanAndBoolean),
      /* equalTypes */ HashMap.default2(OfU32AndU32AndBooleanAndBoolean),
      /* switchValues */ HashMap.default2(OfU32AndU32AndU32AndU32AndU32),
      /* unknownUnionType */ null,
      /* flowLoopCache */ HashMap.default2(OfU32AndU32AndU32AndU32AndU32AndU64),
      /* flowLoopReferences */ new Records<Reference>(),
      /* flowLoopCachedAt */ 0n,
      /* factsOfUnions */ HashMap.default2(OfTypesTypeIdAndU32),
      /* unionsWithFacts */ HashMap.default2(OfTypesTypeIdAndU32),
      /* unionsOfNonNullableMembers */ HashSet.default2(OfTypesTypeId),
      /* switchStatementLinks */ HashMap.default2_2(OfFileIdAndStmtId),
      /* contextFreeTypesInLoops */ HashMap.default2(OfFileIdAndExprId),
      /* readsOfTypesInLoops */ 0n,
      /* narrowableTypesNotAsGiven */ 0n,
      /* chainsAskedWhereTheyStand */ 0n,
      /* exhaustiveStatesComputing */ new Vec<usize>(64),
      /* lastAssignmentPositions */ HashMap.default2(OfFileIdAndSymbolId),
      FlowRuns.default(),
      FlowDominators.default(),
      /* farWalk */ null,
      /* stepsOfLongWalks */ [null, 0n],
      /* parentsOfLongExpressions */ HashMap.default2(OfFileIdAndSemaNodeNode),
      /* parentsOfLogicalChains */ HashMap.default2(OfFileIdAndExprId),
      /* instanceTypesOfConstructorFunctions */ HashMap.default2(OfFileIdAndFnId),
    );
  }

  isStartOfLongWalk(file: FileId, flow: FlowId): boolean {
    "use inline";
    const [of, starts] = this.startsOfLongWalks;
    return of === file && ((starts.room[Math.trunc(flow / 64)] >> u64(flow % 64)) & 1n) !== 0n;
  }

  noteStartOfLongWalk(file: FileId, flow: FlowId, nodes: usize): void {
    const starts = this.startsOfLongWalks[1];
    if (this.startsOfLongWalks[0] !== file) {
      this.startsOfLongWalks = [file, this.startsOfLongWalks[1]];
      starts.length = 0;
      starts.resize(Math.trunc(nodes / 64) + 1, 0n);
    }
    starts.room[Math.trunc(flow / 64)] |= wrapU64(1n << u64(flow % 64));
  }

  isIdleCall(file: FileId, flow: FlowId): boolean {
    "use inline";
    return this.settledCallsOf === file && (this.settledCalls.room[Math.trunc(flow / 64)][1] & wrapU64(1n << u64(flow % 64))) !== 0n;
  }

  isSettledCall(file: FileId, flow: FlowId): boolean {
    "use inline";
    return this.settledCallsOf === file && (this.settledCalls.room[Math.trunc(flow / 64)][0] & wrapU64(1n << u64(flow % 64))) !== 0n;
  }

  /**
   * True if `known`, an entry of `unsettledCallBefore` or `unsettledCallOnFirstPath`, is
   * still valid.
   */
  isUpToDate(file: FileId, known: u32): boolean {
    "use inline";
    return (
      known === 0 ||
      known === NEVER_RETURNS ||
      (known !== 0xffffffff &&
        (!this.isSettledCall(file, known) || (this.stoppingCalls.room[Math.trunc(known / 64)] & wrapU64(1n << u64(known % 64))) !== 0n))
    );
  }

  buildsUnion(flow: FlowId): boolean {
    "use inline";
    return (
      this.narrowing.unionNodes.length !== 0 && !(searchBy(this.narrowing.unionNodes.all(), x => orderOf(x, flow)) instanceof ThrownUsize)
    );
  }

  /**
   * True if the loop label `flow` is inside a `finally` block. A walk that passes it then leaves
   * a type in `flowLoopCache` that a walk starting after the block wouldn't compute itself,
   * because for that walk the block has fewer antecedents.
   */
  isInFinallyBlock(flow: FlowId): boolean {
    "use inline";
    return this.narrowing.finallyBlocks.all().some(x => x[0] < flow && flow < x[1]);
  }

  cachedFlowLoopType(key: [FileId, FlowId, TypeId, TypeId, u32, u64], reference: Pinned<Reference>): TypeId | null {
    const x = this.flowLoopCache.lookUp(key);
    if (x === undefined) return null;
    let at = x;
    do {
      const [known, ty, next] = this.flowLoopTypes.room[at];
      if (this.flowLoopReferences.room[known].eq(reference)) return ty;
      at = next;
    } while (at !== 0);
    return null;
  }

  keepReferenceOfWalk(reference: Pinned<Reference>): u32 {
    return keepReference(this.referencesOfKeptWalks, reference);
  }

  /** Only walks in the file that is being checked or lowered find what earlier walks have left. */
  letKeptWalksGo(): void {
    if (this.evolvedArrays.rows.keys.length > ROOM_KEPT)
      this.evolvedArrays.become(
        HashMap.default2<[FileId, FlowId, u32, u64], EvolvedArray, typeof OfU32AndU32AndU32AndU64>(OfU32AndU32AndU32AndU64),
      );
    if (this.referencesOfKeptWalks.capacity() > ROOM_KEPT) this.referencesOfKeptWalks.become(new Records<Reference>());
    this.evolvedArrays.clear();
    this.afterFinallyBlocks.clear();
    this.referencesOfKeptWalks.length = 0;
  }

  cacheFlowLoopType(key: [FileId, FlowId, TypeId, TypeId, u32, u64], reference: Pinned<Reference>, ty: TypeId): void {
    const types = this.flowLoopTypes;
    const added = types.length;
    types.push([keepReference(this.flowLoopReferences, reference), ty, 0]);
    const entry = this.flowLoopCache.entry(key);
    if (entry.kind === EntryKind.Vacant) {
      const it = entry.value;
      it.rows.add(it.hash, it.key, added);
      return;
    }
    let last = entry.value.rows.values.room[entry.value.at];
    while (types.room[last][2] !== 0) last = types.room[last][2];
    types.room[last] = [types.room[last][0], types.room[last][1], added];
  }
}

function keepReference(kept: Pinned<Records<Reference>>, reference: Pinned<Reference>): u32 {
  if (kept.length === 0 || !kept.room[kept.length - 1].eq(reference)) {
    kept.pushAgain(
      () => reference.clone(),
      it => it.copyFrom(reference),
    );
  }
  return kept.length - 1;
}

/** What `indexNarrowingSubjects` finds out about a file. */
class NarrowingIndex implements Value {
  readonly others: Inline<Lasting<i32[]>, 1> = [0];

  constructor(
    readonly firstNarrowingNode: Inline<Pinned<Vec<u32>>>,
    /**
     * The same for the nodes that name a property of the symbol. `a !== b` and `a = b` leave `a[0]` as declared:
     * without this, n reads `a[0]` to `a[n]` behind n loops that assign to `a` take n * n steps.
     */
    readonly firstNarrowingNodeOfProperty: Inline<Pinned<Vec<u32>>>,
    /** `firstNarrowingNode` without the assignments. */
    readonly firstTestNode: Inline<Pinned<Vec<u32>>>,
    readonly callStatementsBySymbol: Inline<Pinned<Vec<[SymbolId, FlowId]>>>,
    /**
     * Indexed by flow node: an upper bound on the node numbers reachable through its antecedents.
     * (Only the back edge of a loop leads to a higher one.)
     */
    readonly maxAntecedent: Inline<Pinned<Vec<u32>>>,
    /** The same for a lower bound, up to the start of its function. */
    readonly minAntecedent: Inline<Pinned<Vec<u32>>>,
    readonly someWalkMayGoTooDeep: boolean,
    /** The flow nodes at which a walk resolves the name of a key, in ascending order. */
    readonly computedKeyNodes: Inline<Pinned<Vec<[u32, ResolvesKey]>>>,
    /**
     * The call statements and the clauses of a `switch (true)` with a union
     * (`NarrowingSubjects::addUnion`), in ascending order.
     */
    readonly unionNodes: Inline<Pinned<Vec<u32>>>,
    /**
     * For each `Flow.Reduce`: the label at the start of the `finally` block, and the node itself.
     * The nodes of the block have the numbers in between.
     */
    readonly finallyBlocks: Inline<Pinned<Vec<[u32, u32]>>>,
    /** The last node of each `finally` block, in ascending order. See `flowTypeAfterFinallyBlock`. */
    readonly finallyBlockEnds: Inline<Pinned<Vec<u32>>>,
    /** Indexed by symbol: the flow node at which its declaration initializes it. */
    readonly declarationNode: Inline<Pinned<Vec<u32>>>,
    /** The subjects of each test, indexed by the test's flow node. */
    readonly tests: Inline<Pinned<Vec<TestSubjects>>>,
  ) {}

  static default(): NarrowingIndex {
    "use inline";
    return new NarrowingIndex(
      /* firstNarrowingNode */ new Vec<u32>(),
      /* firstNarrowingNodeOfProperty */ new Vec<u32>(),
      /* firstTestNode */ new Vec<u32>(),
      /* callStatementsBySymbol */ new Vec<[u32, u32]>(),
      /* maxAntecedent */ new Vec<u32>(),
      /* minAntecedent */ new Vec<u32>(),
      /* someWalkMayGoTooDeep */ false,
      /* computedKeyNodes */ new Vec<[u32, ResolvesKey]>(),
      /* unionNodes */ new Vec<u32>(),
      /* finallyBlocks */ new Vec<[u32, u32]>(),
      /* finallyBlockEnds */ new Vec<u32>(),
      /* declarationNode */ new Vec<u32>(),
      new Vec<TestSubjects>(),
    );
  }
}

/** Indexes of one file that its checkers share. */
export class FlowIndexes implements Value {
  readonly narrowingAt: Inline<Lasting<(Pinned<NarrowingIndex> | null)[]>, 1>;

  get narrowing(): Pinned<NarrowingIndex> | null {
    return this.narrowingAt[0];
  }

  set narrowing(x: Pinned<NarrowingIndex> | null) {
    this.narrowingAt[0] = x;
  }

  readonly runsAt: Inline<Lasting<(Pinned<FlowRunsIndex> | null)[]>, 1>;

  get runs(): Pinned<FlowRunsIndex> | null {
    return this.runsAt[0];
  }

  set runs(x: Pinned<FlowRunsIndex> | null) {
    this.runsAt[0] = x;
  }

  readonly dominatorsAt: Inline<Lasting<(Pinned<DominatorIndex> | null)[]>, 1>;

  get dominators(): Pinned<DominatorIndex> | null {
    return this.dominatorsAt[0];
  }

  set dominators(x: Pinned<DominatorIndex> | null) {
    this.dominatorsAt[0] = x;
  }

  constructor(narrowing: Pinned<NarrowingIndex> | null, runs: Pinned<FlowRunsIndex> | null, dominators: Pinned<DominatorIndex> | null) {
    this.narrowingAt = [narrowing];
    this.runsAt = [runs];
    this.dominatorsAt = [dominators];
  }
}

class FlowRuns implements Value {
  constructor(
    public file: FileId | null,
    public index: Pinned<FlowRunsIndex>,
    /**
     * Indexed like `FlowRunsIndex.nodes`: the last node at or before this one in its run that can be a call
     * that isn't idle, or `u32::MAX`, each combined with its own index by an exclusive or, so that the list begins with zeros.
     * Calls only become idle, so an entry only moves down.
     */
    readonly lastBusyCall: Inline<Pinned<Vec<u32>>>,
  ) {}

  become(this: Pinned<FlowRuns>, other: FlowRuns): void {
    this.file = other.file;
    this.index = other.index;
    this.lastBusyCall.become(other.lastBusyCall);
  }

  static default(): FlowRuns {
    "use inline";
    return new FlowRuns(null, FlowRunsIndex.default(), new Vec<u32>());
  }
}

/**
 * Not in tsgo. The runs of a file's flow graph: assignments, call statements and array mutations,
 * each the antecedent of the next. Most of them leave a given reference alone. See
 * `skipUnrelatedNodes`.
 */
class FlowRunsIndex implements Value {
  readonly others: Inline<Lasting<i32[]>, 1> = [0];
  /** While it's being built */
  readonly lengths: Inline<Pinned<Vec<u32>>> = new Vec<u32>();

  constructor(
    /** Indexed by flow node: its index in `nodes`, or `u32::MAX`. */
    readonly position: Inline<Pinned<Vec<u32>>>,
    /** The runs, one after another. Node numbers ascend within a run. */
    readonly nodes: Inline<Pinned<Vec<RunNode>>>,
    /**
     * For each assignment and declaration: the `rootKey` of its target, the target's first
     * property as in `TestSubjects.chains`, and the node. Sorted.
     */
    readonly assignments: Inline<Pinned<Vec<[u32, u32, u32]>>>,
    /**
     * The assignments to `x.a.b` and longer, written with names and constant keys alone: `pathWithStep`
     * of the root and every step, and the node. Sorted. They are not in `assignments`: such a target is the
     * reference or a prefix of it only if the reference begins with the same path. Without
     * this, n assignments `F.prototype.m = ..` take n * n steps.
     */
    readonly deepAssignments: Inline<Pinned<Vec<[u64, u32]>>>,
    /**
     * Indexed like `assignments`. For `x += 1` or `x++`: the first of the assignments like it that
     * lead up to it in its run, with nothing else that concerns `x` in between, calls aside. For
     * any other entry: the entry itself. See `skipCompoundAssignments`.
     */
    readonly firstCompoundAssignment: Inline<Pinned<Vec<u32>>>,
    /** The assignments at which a walk resolves the name of a key, in ascending order. */
    readonly computedKeyNodes: Inline<Pinned<Vec<u32>>>,
    readonly computedKeyNodesAboutNames: Inline<Pinned<Vec<u32>>>,
    /**
     * The array mutations, sorted: the `rootKey` of the array, or 0 if that doesn't tell whose it
     * is, and the node. A walk for a reference of an automatic type may have something to do at
     * each with its root, and at each with 0.
     */
    readonly arrayMutations: Inline<Pinned<Vec<[u32, u32]>>>,
    /**
     * Indexed like `Bound.flowEdges`: where the stretch of edges from this one on ends, in which
     * each edge is a later node of the same run than the edge before it.
     */
    readonly ascendingEdgesEnd: Inline<Pinned<Vec<u32>>>,
  ) {}

  clear(this: Pinned<FlowRunsIndex>): void {
    this.lengths.length = 0;
    this.position.length = 0;
    this.ascendingEdgesEnd.length = 0;
    this.nodes.length = 0;
    this.assignments.length = 0;
    this.deepAssignments.length = 0;
    this.firstCompoundAssignment.length = 0;
    this.computedKeyNodes.length = 0;
    this.computedKeyNodesAboutNames.length = 0;
    this.arrayMutations.length = 0;
  }

  static default(): FlowRunsIndex {
    "use inline";
    return new FlowRunsIndex(
      /* position */ new Vec<u32>(),
      /* nodes */ new Vec<RunNode>(),
      /* assignments */ new Vec<[u32, u32, u32]>(),
      /* deepAssignments */ new Vec<[u64, u32]>(),
      /* firstCompoundAssignment */ new Vec<u32>(),
      /* computedKeyNodes */ new Vec<u32>(),
      /* computedKeyNodesAboutNames */ new Vec<u32>(),
      /* arrayMutations */ new Vec<[u32, u32]>(),
      /* ascendingEdgesEnd */ new Vec<u32>(),
    );
  }

  lastMutationAbout(this: Pinned<FlowRunsIndex>, root: u32, upTo: u32): u32 {
    const mutations = this.arrayMutations;
    const after = partitionPoint(mutations.room, 0, mutations.length, ([x, givenX]) => {
      return (orderOf(x, root) || orderOf(givenX, upTo)) <= 0;
    });
    let x: u32 = 0;
    if (after > 0) {
      const itsRoot = mutations.room[after - 1][0];
      const node = mutations.room[after - 1][1];
      if (itsRoot === root) x = node;
    }
    const root2 = 0 as u32;
    const mutations2 = this.arrayMutations;
    const after2 = partitionPoint(mutations2.room, 0, mutations2.length, ([x, givenX]) => {
      return (orderOf(x, root2) || orderOf(givenX, upTo)) <= 0;
    });
    let x2: u32 = 0;
    if (after2 > 0) {
      const itsRoot = mutations2.room[after2 - 1][0];
      const node = mutations2.room[after2 - 1][1];
      if (itsRoot === root2) x2 = node;
    }
    return Math.max(x, x2);
  }

  /**
   * The last node up to `flow` and the first node after it at which a walk for `reference` has
   * something to do, calls aside. 0 and `u32::MAX` if there is none.
   */
  nodesAbout(this: Pinned<FlowRunsIndex>, root: u32, reference: Pinned<Reference>, flow: FlowId): [u32, u32] {
    let last: u32 = 0;
    let next: u32 = 0xffffffff;
    const lookAt = (first: u32): void => {
      const after = partitionPoint(this.assignments.room, 0, this.assignments.length, ([x, givenX, x2]) => {
        return (orderOf(x, root) || orderOf(givenX, first) || orderOf(x2, flow)) <= 0;
      });
      if (after > 0) {
        const itsRoot = this.assignments.room[after - 1][0];
        const itsFirst = this.assignments.room[after - 1][1];
        const node = this.assignments.room[after - 1][2];
        if (itsRoot === root && itsFirst === first) last = Math.max(last, node);
      }
      if (after < this.assignments.length) {
        const itsRoot = this.assignments.room[after][0];
        const itsFirst = this.assignments.room[after][1];
        const node = this.assignments.room[after][2];
        if (itsRoot === root && itsFirst === first) {
          next = Math.min(next, node);
          return;
        }
      }
    };
    lookAt(TEST_SUBJECTS_NO_PROPERTY);
    lookAt(0);
    if (reference.path.length !== 0) lookAt(TEST_SUBJECTS_UNWRITTEN_KEY);
    const accessedName = reference.path.length > 0 ? reference.path.room[0].name : null;
    if (accessedName !== null && accessedName.kind === AccessedNameKind.Some) {
      const name = accessedName.value;
      lookAt((name + 1) >>> 0);
    }
    let path = u64(root);
    const all = reference.path.all();
    for (let index = 0; index < all.length; index++) {
      const step = all[index];
      const name = step.name;
      let key: u64 | null;
      switch (name.kind) {
        case AccessedNameKind.Some: {
          const name2 = name.value;
          key = keyOfName(name2);
          break;
        }
        case AccessedNameKind.None:
          key = keyOfVariable(step.variable);
          break;
        case AccessedNameKind.Unresolved:
          key = null;
          break;
      }
      if (key === null) break;
      path = pathWithStep(path, key);
      if (index === 0) continue;
      const deep = this.deepAssignments;
      const after = partitionPoint(deep.room, 0, deep.length, ([x, givenX]) => {
        return (orderOf(x, path) || orderOf(givenX, flow)) <= 0;
      });
      if (after > 0) {
        const itsPath = deep.room[after - 1][0];
        const node = deep.room[after - 1][1];
        if (itsPath === path) last = Math.max(last, node);
      }
      if (after < deep.length) {
        const itsPath = deep.room[after][0];
        const node = deep.room[after][1];
        if (itsPath === path) next = Math.min(next, node);
      }
    }
    const keys = reference.path.length === 0 ? this.computedKeyNodesAboutNames : this.computedKeyNodes;
    const after = partitionPoint(keys.room, 0, keys.length, given => given <= flow);
    if (after > 0) {
      const node = keys.room[after - 1];
      last = Math.max(last, node);
    }
    if (after < keys.length) {
      const node = keys.room[after];
      next = Math.min(next, node);
    }
    return [last, next];
  }
}

class RunNode implements Value {
  constructor(
    readonly flow: u32,
    /** The index of the run's first node. */
    readonly runStart: u32,
    /** The index of the first shared node at or after this one in the run, or `u32::MAX`. */
    readonly nextShared: u32,
  ) {}

  withFlow(value: u32): RunNode {
    "use inline";
    return new RunNode(value, this.runStart, this.nextShared);
  }

  withRunStart(value: u32): RunNode {
    "use inline";
    return new RunNode(this.flow, value, this.nextShared);
  }

  withNextShared(value: u32): RunNode {
    "use inline";
    return new RunNode(this.flow, this.runStart, value);
  }
}

class KnownAfterFinallyBlock implements Value {
  constructor(
    readonly declared: TypeId,
    readonly initial: TypeId,
    readonly reference: u32,
    readonly found: FlowType,
    readonly invocations: u32,
    readonly furthest: u32,
  ) {}
}

/**
 * What a walk that has `Walk.marks` finds at a flow node, if every walk for the reference finds
 * the same there. See `Walk.isUnshareable`.
 */
class EvolvedArray implements Value {
  constructor(
    /** The declared type of the name and `initialOf`. */
    readonly declared: TypeId,
    readonly initial: TypeId,
    /** The reference, if it has a path, as an index into `FlowMemo.referencesOfKeptWalks`. */
    readonly reference: u32,
    /** The type at the node. With `unmade`, the type that those elements are added to. */
    readonly ty: TypeId,
    readonly unmade: ElementsSoFar | null,
    /**
     * How many `getTypeAtFlowNode` invocations the walk nests from the node on, and how many
     * steps it takes after it.
     */
    readonly invocations: u32,
    readonly steps: u32,
    /** One of the nodes after it is shared or has several antecedents. */
    readonly passesSharedNode: boolean,
    /** `invocations` may be too high. See `Walk.mayBeTooDeep`. */
    readonly mayBeTooDeep: boolean,
    /** See `Walk.hasLeftFinallyBlock`. */
    readonly followsFinallyBlock: boolean,
  ) {}
}

/**
 * Not in tsgo. The types that one mutation after another adds to the element type of an evolving
 * array. Their union is made when something asks for it. `a.push(x)` only asks whether `a` is an
 * evolving array.
 */
class EvolvingElements implements Value {
  constructor(
    /** The evolving array type they're added to. */
    public base: TypeId,
    readonly added: Inline<Pinned<Vec<TypeId>>>,
    /** The members of `base`'s element type, and `added`. */
    readonly members: Inline<Pinned<HashSet<TypeId, typeof OfTypesTypeId>>>,
    /**
     * The evolving array types made so far, each with how many of `added` it has, in ascending
     * order.
     */
    readonly made: Inline<Pinned<Vec<[u32, TypeId]>>>,
  ) {}

  moved(): EvolvingElements {
    return new EvolvingElements(this.base, this.added.moved(), this.members.moved(), this.made.moved());
  }

  become(this: Pinned<EvolvingElements>, other: EvolvingElements): void {
    this.base = other.base;
    this.added.become(other.added);
    this.members.become(other.members);
    this.made.become(other.made);
  }
}

/** The first `count` of `FlowMemo::evolving_elements[list].added`. */
class ElementsSoFar implements Value {
  constructor(
    readonly list: u32,
    readonly count: u32,
  ) {}
}

/**
 * `SwitchStatementLinks`. tsgo assigns both unconditionally, so they keep the first computation's
 * result even if it saw a loop's incomplete types.
 */
class SwitchStatementLinks implements Value {
  constructor(
    public exhaustiveState: ExhaustiveState,
    /** `null` until `switchTypesComputed`. */
    public switchTypes: Pinned<Rc<Lasting<TypeId[]>, Lasting<TypeId[]>>> | null,
  ) {}

  moved(): SwitchStatementLinks {
    return new SwitchStatementLinks(this.exhaustiveState, this.switchTypes);
  }

  become(this: Pinned<SwitchStatementLinks>, other: SwitchStatementLinks): void {
    this.exhaustiveState = other.exhaustiveState;
    this.switchTypes = other.switchTypes;
  }

  static default(): SwitchStatementLinks {
    return new SwitchStatementLinks(ExhaustiveState.Unknown, null);
  }
}

/** `ExhaustiveState` */
const enum ExhaustiveState {
  Unknown,
  Computing,
  False,
  True,
}

const ROOM_KEPT: usize = 0x1000;

/**
 * `getNarrowedType`'s `checkDerived`. `Yes` means the test is `instanceof` or `#x in`, which uses
 * the declared `extends` relations. `No` means it's a type guard, which uses the subtype relation.
 */
const enum CheckDerived {
  No,
  Yes,
}

/** How far narrowing from outside a function stays valid inside it. */
const enum CrossingKind {
  No,
  /** `flowContainer` is nil. */
  Yes,
  /** `flowContainer` is this many functions out from that of the reference. */
  Times,
  /**
   * The expression reads a constant, so narrowing is valid up to `declarationContainer`. That's
   * evaluated when a walk reaches the start of a function.
   */
  UpToDeclaration,
  /** The same, if the variable is no longer assigned after the expression is reached. */
  PastLastAssignment,
}
type Crossing =
  | { readonly kind: CrossingKind.No }
  | { readonly kind: CrossingKind.Yes }
  | { readonly kind: CrossingKind.Times; readonly value: u32 }
  | { readonly kind: CrossingKind.UpToDeclaration; readonly first: SymbolId; readonly second: ExprId }
  | { readonly kind: CrossingKind.PastLastAssignment; readonly first: SymbolId; readonly second: ExprId };

/** `FlowType` */
class FlowType implements Value {
  constructor(
    readonly ty: TypeId,
    /** It depends on the types collected so far by a loop whose analysis is in progress. */
    readonly incomplete: boolean,
  ) {}

  /** `newFlowType` */
  static new(ty: TypeId, incomplete: boolean): FlowType {
    "use inline";
    return new FlowType(incomplete && typeIdIsNever(ty) ? TYPE_ID_SILENT_NEVER : ty, incomplete);
  }
}

/** Tables for `SharedFlows.overflowEntries` */
type SpareOverflows = Pinned<Vec<Lasting<[FlowId, FlowType, u32][]>>>;

/** `sharedFlows[sharedFlowStart:]` */
class SharedFlows implements Value {
  constructor(
    /**
     * The first entries. Only the first `count` are in use. Each has `EvolvedArray.invocations`
     * too.
     */
    readonly firstEntries: Inline<Lasting<[u32, FlowType, u32][]>, 8>,
    public count: usize,
    /**
     * The entries added once `firstEntries` was full: a table with open addressing, at most half full. Its length is
     * zero or a power of two. A free slot has no node.
     */
    readonly overflowEntries: Inline<Pinned<Vec<[FlowId, FlowType, u32]>>>,
    public overflowCount: usize,
  ) {}

  moved(): SharedFlows {
    return new SharedFlows(this.firstEntries.slice(), this.count, this.overflowEntries.moved(), this.overflowCount);
  }

  become(this: Pinned<SharedFlows>, other: SharedFlows): void {
    copyOver(this.firstEntries, 0, other.firstEntries);
    this.count = other.count;
    this.overflowEntries.become(other.overflowEntries);
    this.overflowCount = other.overflowCount;
  }

  static default(): SharedFlows {
    "use inline";
    return new SharedFlows(
      /* firstEntries */ new Array<[u32, FlowType, u32]>(8).fill([FLOW_ID_NONE, FlowType.new(TYPE_ID_NEVER, false), 0]),
      /* count */ 0,
      /* overflowEntries */ new Vec<[u32, FlowType, u32]>(),
      /* overflowCount */ 0,
    );
  }

  get(this: Pinned<SharedFlows>, flow: FlowId): [FlowType, u32] | null {
    "use inline";
    const firstEntries = subarray(this.firstEntries, 0, this.count);
    const known = firstEntries.find(item => item[0] === flow) ?? null;
    if (known !== null) return [known[1], known[2]];
    if (known === null && this.overflowEntries.length === 0) return null;
    return this.getOverflow(flow);
  }

  getOverflow(this: Pinned<SharedFlows>, flow: FlowId): [FlowType, u32] | null {
    "use noinline";
    const known = this.overflowEntries.room[this.overflowSlot(flow)];
    return flowIdIsSome(known[0]) ? [known[1], known[2]] : null;
  }

  /** Where `flow` is in `overflowEntries`, which isn't empty, or the free slot where it belongs. */
  overflowSlot(this: Pinned<SharedFlows>, flow: FlowId): usize {
    "use inline";
    const entries = this.overflowEntries.all();
    const mask = entries.length - 1;
    let at: usize = Math.imul(flow, 0x9e3779b1) >>> ((32 - ctz64(u64(entries.length))) >>> 0);
    for (;;) {
      const node = entries[at & mask][0];
      if (node === flow || flowIdIsNone(node)) return at & mask;
      at++;
    }
  }

  growOverflow(this: Pinned<SharedFlows>, spare: SpareOverflows): void {
    "use cold";
    const free: [FlowId, FlowType, u32] = [FLOW_ID_NONE, FlowType.new(TYPE_ID_NEVER, false), 0];
    const old = this.overflowEntries.all();
    const len = Math.max(old.length * 4, 64);
    const at = spare.all().findLastIndex(table => table.length === len);
    this.overflowEntries.become(vecOf(at >= 0 ? spare.swapRemove(at).fill(free) : filled(len, free)));
    for (const known of old) if (flowIdIsSome(known[0])) this.overflowEntries.room[this.overflowSlot(known[0])] = known;
    if (old.length !== 0) spare.push(old);
  }

  push(this: Pinned<SharedFlows>, flow: FlowId, ty: FlowType, invocations: u32, spare: SpareOverflows): void {
    "use inline";
    const at = this.count;
    if (at < 8) {
      this.firstEntries[at] = [flow, ty, invocations];
      this.count++;
      return;
    }
    this.pushOverflow(flow, ty, invocations, spare);
  }

  /**
   * In tsgo, a node that's visited again while its type is computed gets two entries, and the
   * search finds the first. So a second entry is dropped here.
   */
  pushOverflow(this: Pinned<SharedFlows>, flow: FlowId, ty: FlowType, invocations: u32, spare: SpareOverflows): void {
    "use noinline";
    if (this.overflowCount * 2 >= this.overflowEntries.length) this.growOverflow(spare);
    const at = this.overflowSlot(flow);
    if (flowIdIsNone(this.overflowEntries.room[at][0])) {
      this.overflowEntries.room[at] = [flow, ty, invocations];
      this.overflowCount++;
    }
  }

  /** The walk is over. */
  end(this: Pinned<SharedFlows>, spare: SpareOverflows): void {
    "use inline";
    if (this.overflowEntries.length === 0) return;
    spare.push(this.overflowEntries.all());
    this.overflowEntries.become(new Vec<[FlowId, FlowType, u32]>(0));
  }
}

/** The union reduction that `getUnionOrEvolvingArrayType` uses. */
const enum FlowJoin {
  /** `UnionReductionLiteral` */
  Literal,
  /** `UnionReductionSubtype` */
  Subtype,
}

/** The operation a `getTypeAtFlowNode` invocation applies to the type at `flow.Antecedent`. */
const enum PendingKind {
  Cond,
  Switch,
  Assert,
  /** `a.push(x)`, `a[i] = x`, its flow node, and `Walk.steps` at that node. */
  Mutation,
  /** `x += 1`, `x++` */
  Compound,
  /** `for (const k in x)`: `x` isn't null or undefined. */
  NonNull,
  Nothing,
}
type Pending =
  | { readonly kind: PendingKind.Cond; readonly first: ExprId; readonly second: boolean }
  | { readonly kind: PendingKind.Switch; readonly first: StmtId; readonly second: u32 }
  | { readonly kind: PendingKind.Assert; readonly value: ExprId }
  | { readonly kind: PendingKind.Mutation; readonly first: ExprId; readonly second: FlowId; readonly third: u32 }
  | { readonly kind: PendingKind.Compound }
  | { readonly kind: PendingKind.NonNull }
  | { readonly kind: PendingKind.Nothing };

/** `getTypeAtFlowAssignment`'s result. */
const enum AtAssignmentKind {
  Type,
  /** The type at `flow.Antecedent`, with this operation applied. */
  Antecedent,
  /** "Assignment doesn't affect reference" */
  Unaffected,
}
type AtAssignment =
  | { readonly kind: AtAssignmentKind.Type; readonly value: TypeId }
  | { readonly kind: AtAssignmentKind.Antecedent; readonly value: Pending }
  | { readonly kind: AtAssignmentKind.Unaffected };

/** How far the initial type of a walk has been determined. */
const enum Start {
  /** From `Walk.initial`. */
  Known,
  /**
   * `Walk.initial` if `assumesInitialized`, which hasn't been evaluated yet, and `declared |
   * undefined` otherwise.
   */
  Unsettled,
  /** `declared | undefined`, which differs from `declared` and hasn't been created yet. */
  Unassigned,
}

export class ReducedLabels implements Value {
  constructor(
    readonly first: u64,
    readonly second: u64,
  ) {}

  equals(reducedLabels: ReducedLabels): boolean {
    return this.first === reducedLabels.first && this.second === reducedLabels.second;
  }

  eq(other: ReducedLabels): boolean {
    return this.equals(other);
  }

  hash(other: Pinned<FxHasher>): void {
    this.hash2(other);
  }

  static default(): ReducedLabels {
    return new ReducedLabels(0n, 0n);
  }

  hash2(state: Pinned<FxHasher>): void {
    "use inline";
    state.writeU64(this.first);
    state.writeU64(this.second);
  }

  static of(label: FlowId, instead: FlowId): ReducedLabels {
    const pair: u64 = wrapU64(u64(label) << 32n) | u64(instead);
    const word = wrapU64(pair + 0x9e3779b97f4a7c15n);
    let word2 = word;
    word2 = wrapU64((word2 ^ (word2 >> 30n)) * 0xbf58476d1ce4e5b9n);
    word2 = wrapU64((word2 ^ (word2 >> 27n)) * 0x94d049bb133111ebn);
    const x: u64 = word2 ^ (word2 >> 31n);
    const word3 = wrapU64(wrapU64(pair * 0xd1b54a32d192ed03n) + 1n);
    let word4 = word3;
    word4 = wrapU64((word4 ^ (word4 >> 30n)) * 0xbf58476d1ce4e5b9n);
    word4 = wrapU64((word4 ^ (word4 >> 27n)) * 0x94d049bb133111ebn);
    return new ReducedLabels(x, word4 ^ (word4 >> 31n));
  }

  with(other: ReducedLabels): ReducedLabels {
    "use inline";
    return new ReducedLabels(wrapU64(this.first + other.first), wrapU64(this.second + other.second));
  }

  without(other: ReducedLabels): ReducedLabels {
    "use inline";
    return new ReducedLabels(wrapU64(this.first - other.first), wrapU64(this.second - other.second));
  }
}

/** An entry of `flowLoopStack` */
export class FlowLoop implements Value {
  constructor(
    public flow: FlowId,
    readonly reference: Inline<Pinned<Reference>>,
    public declared: TypeId,
    public initial: TypeId,
    public soFar: TypeId,
    /** The length of `Checker.stack` when it was pushed */
    public depth: usize,
  ) {}

  moved(): FlowLoop {
    return new FlowLoop(this.flow, this.reference.moved(), this.declared, this.initial, this.soFar, this.depth);
  }

  become(this: Pinned<FlowLoop>, other: FlowLoop): void {
    this.reference.become(other.reference);
    this.set(other.flow, other.declared, other.initial, other.soFar, other.depth);
  }

  set(this: Pinned<FlowLoop>, flow: FlowId, declared: TypeId, initial: TypeId, soFar: TypeId, depth: usize): void {
    this.flow = flow;
    this.declared = declared;
    this.initial = initial;
    this.soFar = soFar;
    this.depth = depth;
  }
}

export class Walk implements Value {
  constructor(
    readonly reference: Inline<Pinned<Reference>>,
    /** `refKey != nonDottedNameCacheKey`. `null` until a loop label needs it. */
    public hasReferenceKey: boolean | null,
    public declared: TypeId,
    /**
     * The type of the reference where the walk ends without reaching an assignment. See
     * `initialOf`.
     */
    public initial: TypeId,
    public start: Start,
    public crossing: Crossing,
    /**
     * How many function starts the path to the current flow node has crossed. Each antecedent of a
     * label reaches its function's start on its own path.
     */
    public crossed: u32,
    readonly sharedFlows: Inline<Pinned<SharedFlows>>,
    public furthestFromSharedFlows: u32,
    public furthestLeftUnpushed: u32,
    /**
     * What `skipToDominator` has passed in a check and the walk has not yet counted. See
     * `countInvocationsPassedBySkip`.
     */
    public invocationsPassedBySkip: [u32, u32],
    /**
     * The highest `depth` since a mark that `flowType` sets at an antecedent of a label, with what
     * the walk has found in `sharedFlows` taken as found. tsgo has found it there too.
     */
    public reached: u32,
    public firstLabelReduced: u32,
    /**
     * `reduceLabels`: the start of each `finally` block being traversed backwards, and the label
     * whose antecedents are used instead.
     */
    readonly reduced: Inline<Pinned<Vec<[FlowId, FlowId]>>>,
    /**
     * How many entries of `reduced` have a label that isn't lower than the one below them. Without
     * a loop there are none: the walk goes back through an outer block first.
     */
    public reducedOutOfOrder: u32,
    readonly insteadOf: Inline<Pinned<HashMap<FlowId, FlowId, typeof OfFlowId>>>,
    public reducedLabels: ReducedLabels,
    public highestReduced: u32,
    /** See `flowTypeAfterFinallyBlock`. */
    readonly afterFinallyBlocks: Inline<Pinned<HashMap<[FlowId, ReducedLabels], [FlowType, u32], typeof OfU32AndReducedLabels>>>,
    /** How many back edges of loops are being followed. */
    public backEdges: u32,
    public steps: u32,
    /** The walk tries to skip once `steps` is past this. See `skipUnrelatedNodes`. */
    public nextSkip: u32,
    /** How many steps the walk takes before it tries again, after a try that passed few nodes. */
    public stepsBetweenSkips: u32,
    /** The same two for `skipToDominator`. */
    public nextFarSkip: u32,
    public stepsBetweenFarSkips: u32,
    public farSkipped: [u32, u32],
    /** How many of `steps` are in `FlowMemo.stepsOfLongWalks`. */
    public stepsCounted: u32,
    /** The number of nested `getTypeAtFlowNode` invocations that would be in progress. */
    public depth: u32,
    /** The depth reached `MAX_FLOW_DEPTH` (`flowAnalysisDisabled`), so the result is errorType. */
    public tooDeep: boolean,
    /** What is to be added to the evolving array type that the walk returned. */
    public unmade: ElementsSoFar | null,
    /**
     * The highest `depth` since the invocation in progress began. Unless the walk `isExact`, as
     * if it had found nothing in `sharedFlows`.
     */
    public deepest: u32,
    /**
     * `marksOfWalk` when the walk began, if it's for a name of an automatic type or, while the
     * checker reads types alone, for a plain chain. While they stay the same, what it has found is
     * final.
     */
    public marks: [[u64, u64], [u64, u64, u64], [u64, u64], [u64, u32]] | null,
    /**
     * What the walk has found isn't final, or depends on where its reference is, other than
     * through `initialOf`.
     */
    public isUnshareable: boolean,
    /**
     * The walk has gone back through a `finally` block. `sharedFlows` then has what it found in the
     * block with the antecedents it had at the time, and an invocation that goes through the block
     * with other antecedents ends there. So what is found from now on depends on what the walk
     * has visited, except in a walk that begins with it.
     */
    public hasLeftFinallyBlock: boolean,
    /** The walk only takes from `FlowMemo.evolvedArrays` what leaves `depth` as it is in tsgo. */
    public isExact: boolean,
    /**
     * The walk has taken something else from there, so it may get deeper than in tsgo, where an
     * invocation ends at a shared node that an earlier one has visited. It never gets less deep.
     * If it gets too deep, an exact walk decides.
     */
    public mayBeTooDeep: boolean,
  ) {}

  become(this: Pinned<Walk>, other: Walk): void {
    this.reference.become(other.reference);
    this.hasReferenceKey = other.hasReferenceKey;
    this.declared = other.declared;
    this.initial = other.initial;
    this.start = other.start;
    this.crossing = other.crossing;
    this.crossed = other.crossed;
    this.sharedFlows.become(other.sharedFlows);
    this.furthestFromSharedFlows = other.furthestFromSharedFlows;
    this.furthestLeftUnpushed = other.furthestLeftUnpushed;
    this.invocationsPassedBySkip = other.invocationsPassedBySkip;
    this.reached = other.reached;
    this.firstLabelReduced = other.firstLabelReduced;
    this.reduced.become(other.reduced);
    this.reducedOutOfOrder = other.reducedOutOfOrder;
    this.insteadOf.become(other.insteadOf);
    this.reducedLabels = other.reducedLabels;
    this.highestReduced = other.highestReduced;
    this.afterFinallyBlocks.become(other.afterFinallyBlocks);
    this.backEdges = other.backEdges;
    this.steps = other.steps;
    this.nextSkip = other.nextSkip;
    this.stepsBetweenSkips = other.stepsBetweenSkips;
    this.nextFarSkip = other.nextFarSkip;
    this.stepsBetweenFarSkips = other.stepsBetweenFarSkips;
    this.farSkipped = other.farSkipped;
    this.stepsCounted = other.stepsCounted;
    this.depth = other.depth;
    this.tooDeep = other.tooDeep;
    this.unmade = other.unmade;
    this.deepest = other.deepest;
    this.marks = other.marks;
    this.isUnshareable = other.isUnshareable;
    this.hasLeftFinallyBlock = other.hasLeftFinallyBlock;
    this.isExact = other.isExact;
    this.mayBeTooDeep = other.mayBeTooDeep;
  }

  static new(reference: Pinned<Reference>, declared: TypeId, initial: TypeId, crossing: Crossing): Walk {
    const reducedLabels = ReducedLabels.default();
    return new Walk(
      reference.moved(),
      /* hasReferenceKey */ null,
      declared,
      initial,
      Start.Known,
      crossing,
      /* crossed */ 0,
      SharedFlows.default(),
      /* furthestFromSharedFlows */ 0,
      /* furthestLeftUnpushed */ 0,
      /* invocationsPassedBySkip */ [0, 0],
      /* reached */ 0,
      /* firstLabelReduced */ 0xffffffff,
      /* reduced */ new Vec<[u32, u32]>(),
      /* reducedOutOfOrder */ 0,
      /* insteadOf */ HashMap.default2(OfFlowId),
      reducedLabels,
      /* highestReduced */ 0,
      /* afterFinallyBlocks */ HashMap.default2(OfU32AndReducedLabels),
      /* backEdges */ 0,
      /* steps */ 0,
      /* nextSkip */ FLOW_LONG_WALK,
      /* stepsBetweenSkips */ 0,
      /* nextFarSkip */ 0,
      /* stepsBetweenFarSkips */ 0,
      /* farSkipped */ [0, 0],
      /* stepsCounted */ 0,
      /* depth */ 0,
      /* tooDeep */ false,
      /* unmade */ null,
      /* deepest */ 0,
      /* marks */ null,
      /* isUnshareable */ false,
      /* hasLeftFinallyBlock */ false,
      /* isExact */ false,
      /* mayBeTooDeep */ false,
    );
  }

  hasFarSkipped(this: Pinned<Walk>, flow: FlowId): boolean {
    "use inline";
    return this.farSkipped[0] < flow && flow <= this.farSkipped[1];
  }

  furthest(this: Pinned<Walk>): u32 {
    return Math.max(this.furthestFromSharedFlows, this.furthestLeftUnpushed);
  }

  /** Starts over, as an exact walk if `isExact`. */
  startOver(this: Pinned<Walk>, isExact: boolean): void {
    const reference = pinned(this.reference.clone());
    const fresh = pinned(Walk.new(reference, this.declared, this.initial, this.crossing));
    this.become(
      new Walk(
        fresh.reference.moved(),
        this.hasReferenceKey,
        fresh.declared,
        fresh.initial,
        this.start,
        fresh.crossing,
        fresh.crossed,
        fresh.sharedFlows.moved(),
        fresh.furthestFromSharedFlows,
        fresh.furthestLeftUnpushed,
        fresh.invocationsPassedBySkip,
        fresh.reached,
        fresh.firstLabelReduced,
        fresh.reduced.moved(),
        fresh.reducedOutOfOrder,
        fresh.insteadOf.moved(),
        fresh.reducedLabels,
        fresh.highestReduced,
        fresh.afterFinallyBlocks.moved(),
        fresh.backEdges,
        fresh.steps,
        fresh.nextSkip,
        fresh.stepsBetweenSkips,
        fresh.nextFarSkip,
        fresh.stepsBetweenFarSkips,
        fresh.farSkipped,
        fresh.stepsCounted,
        fresh.depth,
        fresh.tooDeep,
        fresh.unmade,
        fresh.deepest,
        this.marks,
        fresh.isUnshareable,
        fresh.hasLeftFinallyBlock,
        isExact,
        fresh.mayBeTooDeep,
      ),
    );
  }
}

const MAX_STEPS: u32 = 0x1e8480;

/** See `flowTypeAfterFinallyBlock`. */
const LONG_EXACT_WALK: u32 = 10000;

/** A walk that has taken this many steps starts to skip. See `skipUnrelatedNodes`. */
const FLOW_LONG_WALK: u32 = 32;

/** A walk that has taken this many steps pays for the index of `skipToDominator`. */
const FAR_WALK: u32 = 0x400;

/** So do the long walks of a file together, once they have taken this many steps for each of its nodes. */
const STEPS_A_NODE_FOR_INDEX: u64 = 8n;

/** A try of `skipToDominator` costs about as much as this many steps. */
export const WORTHWHILE_FAR_SKIP: u32 = 64;

/** A try to skip costs about as much as this many steps. */
const WORTHWHILE_SKIP: u32 = 8;

/**
 * A walk that has this many antecedents of a label ahead of it is long. See
 * `countAntecedentsWithTypeOf`.
 */
const MANY_ANTECEDENTS: usize = 16;

/** A key for a name or for `this`, not necessarily unique. 0 for any other root of a reference. */
export function rootKey(root: Root): u32 {
  "use inline";
  switch (root.kind) {
    case RootKind.Symbol: {
      const symbol = root.value;
      return ((symbol << 2) | 1) >>> 0;
    }
    case RootKind.Global: {
      const name = root.value;
      return ((name << 2) | 2) >>> 0;
    }
    case RootKind.This:
      return 3;
    case RootKind.Super:
    case RootKind.ImportMeta:
    case RootKind.NewTarget:
    case RootKind.Pattern:
    case RootKind.Params:
    case RootKind.Other:
      return 0;
  }
}

function keyOfName(name: SemaAtom): u64 {
  return u64(name) + 1n;
}

function keyOfVariable(variable: Root): u64 | null {
  const key = rootKey(variable);
  if (key === 0) return null;
  return 0x100000000n | u64(key);
}

function pathWithStep(path: u64, step: u64): u64 {
  "use inline";
  return rotateLeftU64(wrapU64((path ^ step) * 0x9e3779b97f4a7c15n), 29);
}

const enum PlainChainKind {
  No,
  MatchesNothing,
  Path,
}
type PlainChain =
  | { readonly kind: PlainChainKind.No }
  | { readonly kind: PlainChainKind.MatchesNothing }
  | { readonly kind: PlainChainKind.Path; readonly value: u64 };

function refilled<T_>(list: Pinned<Vec<T_>>, len: usize, value: T_): Vec<T_> {
  let list2 = pinned(emptied(list));
  if (list2.capacity() < len) list2 = roomy<T_>(len);
  list2.resize(len, value);
  return list2.moved();
}

/** Memory that is asked for anew stays with the system until it is written to. */
function fillWithZeros(list: Pinned<Vec<u32>>, len: usize): void {
  "use inline";
  if (list.capacity() < len || len > FEW) {
    list.become(new Vec<u32>());
    list.become(vecOf(filled(len, 0)));
    return;
  }
  list.length = 0;
  list.resize(len, 0);
}

const FEW: usize = 1 << 16;

function emptied<T_>(list: Pinned<Vec<T_>>): Vec<T_> {
  "use inline";
  const list2 = pinned(list.taken());
  list2.length = 0;
  return list2.moved();
}

/** The references a test can narrow. */
class TestSubjects implements Value {
  constructor(
    /** 0 means the test hasn't been analyzed. */
    readonly state: u32,
    /**
     * The expressions `narrow` compares a reference with. For each: its root's `rootKey`, and its
     * first property's atom number plus one (`NO_PROPERTY` if it has no property, 0 if that's unknown or
     * irrelevant).
     */
    readonly chains: [[u32, u32], [u32, u32], [u32, u32]],
  ) {}

  withState(value: u32): TestSubjects {
    "use inline";
    return new TestSubjects(value, this.chains);
  }

  withChains(value: [[u32, u32], [u32, u32], [u32, u32]]): TestSubjects {
    "use inline";
    return new TestSubjects(this.state, value);
  }

  static default(): TestSubjects {
    return new TestSubjects(0, [
      [0, 0],
      [0, 0],
      [0, 0],
    ]);
  }

  add(root: u32, first: u32): TestSubjects {
    let self: TestSubjects = this;
    for (let i = 0; i < 3; i++) {
      if (at3(self.chains, i)[0] === 0) {
        self = self.withChains(with3(self.chains, i, [root, first]));
        return self;
      }
      if (at3(self.chains, i)[0] === root && (at3(self.chains, i)[1] === first || at3(self.chains, i)[1] === 0)) return self;
    }
    self = self.withState((self.state | TEST_SUBJECTS_ANYTHING) >>> 0);
    return self;
  }

  isFull(): boolean {
    return (this.state & TEST_SUBJECTS_ANYTHING) !== 0;
  }

  /**
   * True if one of `chains` can be `reference`, have it as a prefix, or be the object of its
   * last property.
   */
  concerns(reference: Pinned<Reference>): boolean {
    const root = rootKey(reference.root);
    if (root === 0 || (this.state & TEST_SUBJECTS_ANYTHING) !== 0) return true;
    if (reference.path.length === 0) {
      const all: Lasting<[u32, u32][]> = [this.chains[0], this.chains[1], this.chains[2]];
      return all.some(x => x[0] === root);
    }
    const first = reference.path.room[0];
    const name = first.name;
    const nameFirst: u32 = name.kind === AccessedNameKind.Some ? (name.value + 1) >>> 0 : 0;
    const all: Lasting<[u32, u32][]> = [this.chains[0], this.chains[1], this.chains[2]];
    return all.some(x => x[0] === root && (x[1] === 0 || x[1] === nameFirst));
  }
}

/** No further subjects need to be reported. */
function isFull<Self>(self: Self): boolean {
  return false;
}

function resolvesKeyCmp(self: ResolvesKey, other: ResolvesKey): int {
  return orderOf(self, other);
}

/** The references for which a walk resolves a key's name when it passes a flow node. */
export const enum ResolvesKey {
  Never,
  /**
   * `a[k] = v`, `if (a[k])`: only if the reference is an access. `isMatchingReference` compares
   * the names of two accesses before their objects.
   */
  ForAccess,
  /**
   * `a[k]?.b` (`optionalChainContainsReference`), `a[k] === c`
   * (`isMatchingConstructorReference`)
   */
  Always,
}

function testSubjectsBailsOnComputedKey(self: Ref<TestSubjects>, given: ResolvesKey): boolean {
  "use inline";
  self.value = self.value.withState((self.value.state | TEST_SUBJECTS_ANYTHING) >>> 0);
  return true;
}

function testSubjectsAddUnion(self: Ref<TestSubjects>): void {
  "use inline";
  self.value = self.value.withState((self.value.state | TEST_SUBJECTS_ANYTHING) >>> 0);
}

/**
 * Fields: by symbol, the first flow node that concerns a reference rooted at it, whatever its
 * path; the current node; what the node's keys require; whether `addUnion` was called; by symbol,
 * the first flow node that concerns a reference rooted at it that has a path
 * (`TestSubjects.concerns`); by symbol, the first flow node that concerns it and is no assignment; whether the
 * current node is an assignment.
 */
class FirstNarrowingNodes implements Value {
  constructor(
    public first: Lasting<u32[]>,
    readonly second: u32,
    public third: ResolvesKey,
    public part3: boolean,
    readonly part4: Lasting<u32[]>,
    public part5: TestSubjects,
    readonly part6: Lasting<u32[]>,
    readonly part7: boolean,
  ) {}

  add(this: Pinned<FirstNarrowingNodes>, root: u32, firstProperty: u32): void {
    if (this.part5.state !== 0) this.part5 = this.part5.add(root, firstProperty);
    if ((root & 3) === 1) {
      const at = root >>> 2;
      this.first[at] = Math.min(this.first[at], this.second);
      if (!this.part7) {
        const at = root >>> 2;
        this.part6[at] = Math.min(this.part6[at], this.second);
      }
      if (firstProperty !== TEST_SUBJECTS_NO_PROPERTY) {
        const at = root >>> 2;
        this.part4[at] = Math.min(this.part4[at], this.second);
      }
    }
  }

  bailsOnComputedKey(this: Pinned<FirstNarrowingNodes>, resolves: ResolvesKey): boolean {
    "use inline";
    this.part5 = this.part5.withState((this.part5.state | TEST_SUBJECTS_ANYTHING) >>> 0);
    const other = this.third;
    this.third = resolvesKeyCmp(resolves, other) < 0 ? other : resolves;
    return false;
  }

  addUnion(this: Pinned<FirstNarrowingNodes>): void {
    "use inline";
    this.part5 = this.part5.withState((this.part5.state | TEST_SUBJECTS_ANYTHING) >>> 0);
    this.part3 = true;
  }
}

/**
 * Collects the symbols a call statement references, each once. Fields: by symbol, the last call
 * that referenced it; the current call; the collected list; what the call's keys require; whether
 * `addUnion` was called.
 */
class CallStatementSubjects implements Value {
  constructor(
    public first: Lasting<u32[]>,
    readonly second: u32,
    readonly third: Pinned<Vec<[SymbolId, FlowId]>>,
    public part3: ResolvesKey,
    public part4: boolean,
  ) {}

  add(this: Pinned<CallStatementSubjects>, root: u32, given: u32): void {
    "use inline";
    if ((root & 3) === 1 && this.first[root >>> 2] !== this.second) {
      this.first[root >>> 2] = this.second;
      this.third.push([root >>> 2, this.second]);
    }
  }

  bailsOnComputedKey(this: Pinned<CallStatementSubjects>, resolves: ResolvesKey): boolean {
    "use inline";
    const other = this.part3;
    this.part3 = resolvesKeyCmp(resolves, other) < 0 ? other : resolves;
    return false;
  }

  addUnion(this: Pinned<CallStatementSubjects>): void {
    this.part4 = true;
  }
}

/** Collects `FlowRuns.assignments` for one node. */
class AssignmentSubjects implements Value {
  constructor(
    public node: u32,
    readonly assignments: Pinned<Vec<[u32, u32, u32]>>,
    /** The node concerns the root whatever the reference's first property is. */
    public ignoresProperty: boolean,
    public resolvesKey: boolean,
    public resolvesKeyForNames: boolean,
  ) {}

  add(this: Pinned<AssignmentSubjects>, root: u32, first: u32): void {
    "use inline";
    if (root !== 0) {
      const first2 = this.ignoresProperty ? 0 : first === 0 ? TEST_SUBJECTS_UNWRITTEN_KEY : first;
      this.assignments.push([root, first2, this.node]);
    }
  }

  bailsOnComputedKey(this: Pinned<AssignmentSubjects>, resolves: ResolvesKey): boolean {
    "use inline";
    this.resolvesKey = true;
    this.resolvesKeyForNames ||= resolves === ResolvesKey.Always;
    return false;
  }
}

class MutationSubjects implements Value {
  constructor(
    public node: u32,
    readonly mutations: Pinned<Vec<[u32, u32]>>,
    public concernsAnything: boolean,
  ) {}

  add(this: Pinned<MutationSubjects>, root: u32, given: u32): void {
    "use inline";
    if (root === 0) {
      this.concernsAnything = true;
      return;
    }
    this.mutations.push([root, this.node]);
  }

  bailsOnComputedKey(this: Pinned<MutationSubjects>, given: ResolvesKey): boolean {
    "use inline";
    this.concernsAnything = true;
    return true;
  }
}

const TEST_SUBJECTS_NO_PROPERTY: u32 = 0xffffffff;

const TEST_SUBJECTS_UNWRITTEN_KEY: u32 = 0xffffffff - 1;

const TEST_SUBJECTS_KNOWN: u32 = 1;

/**
 * There are more subjects than `chains` can hold, a key whose name can only be resolved by a
 * query, or a union (`addUnion`).
 */
const TEST_SUBJECTS_ANYTHING: u32 = 2;

/** See `firstUnsettledCall`. */
const NEVER_RETURNS: u32 = 0xffffffff - 1;

/** Key bit for `getAdjustedTypeWithFacts`. No constant in `facts` uses it. */
const ADJUSTED: u32 = (1 << 31) >>> 0;

/**
 * Sentinel in `FlowMemo.typesWithFacts`. The answer can't be cached, so later calls compute it
 * without trying to cache it.
 */
const NOT_CACHEABLE: u32 = 0xffffffff;

/** The error `checkNonNullTypeWithReporter` reports. */
export const enum NonNullErrorKind {
  /** 18046, 2571 */
  IsUnknown,
  /** `TypeFactsIsUndefined`, `TypeFactsIsNull` */
  IsPossibly,
}
export type NonNullError =
  | { readonly kind: NonNullErrorKind.IsUnknown }
  | { readonly kind: NonNullErrorKind.IsPossibly; readonly undefined_: boolean; readonly null_: boolean };

const TYPEOF_EQ_STRING: u32 = 1 << 0;

const TYPEOF_EQ_NUMBER: u32 = 1 << 1;

const TYPEOF_EQ_BIGINT: u32 = 1 << 2;

const TYPEOF_EQ_BOOLEAN: u32 = 1 << 3;

const TYPEOF_EQ_SYMBOL: u32 = 1 << 4;

const TYPEOF_EQ_OBJECT: u32 = 1 << 5;

const TYPEOF_EQ_FUNCTION: u32 = 1 << 6;

const TYPEOF_EQ_HOST_OBJECT: u32 = 1 << 7;

const TYPEOF_NE_STRING: u32 = 1 << 8;

const TYPEOF_NE_NUMBER: u32 = 1 << 9;

const TYPEOF_NE_BIGINT: u32 = 1 << 10;

const TYPEOF_NE_BOOLEAN: u32 = 1 << 11;

const TYPEOF_NE_SYMBOL: u32 = 1 << 12;

const TYPEOF_NE_OBJECT: u32 = 1 << 13;

const TYPEOF_NE_FUNCTION: u32 = 1 << 14;

const TYPEOF_NE_HOST_OBJECT: u32 = 1 << 15;

const EQ_UNDEFINED: u32 = 1 << 16;

const EQ_NULL: u32 = 1 << 17;

const EQ_UNDEFINED_OR_NULL: u32 = 1 << 18;

const NE_UNDEFINED: u32 = 1 << 19;

const NE_NULL: u32 = 1 << 20;

const NE_UNDEFINED_OR_NULL: u32 = 1 << 21;

const TRUTHY: u32 = 1 << 22;

const FALSY: u32 = 1 << 23;

const IS_UNDEFINED: u32 = 1 << 24;

const IS_NULL: u32 = 1 << 25;

const ALL: u32 = (1 << 27) - 1;

/** All eight of `TYPEOF_NE_*`. */
const TYPEOF_NE: u32 = 255 << 8;

const NON_NULLISH: u32 = NE_UNDEFINED | NE_NULL | NE_UNDEFINED_OR_NULL;

/**
 * The extra facts that every type except `undefined`, `null` and `void` has without
 * strictNullChecks. `StringFacts` is `StringStrictFacts` plus these.
 */
const LOOSE: u32 = EQ_UNDEFINED | EQ_NULL | EQ_UNDEFINED_OR_NULL | FALSY;

/**
 * `BaseStringStrictFacts` and similar. For symbols, objects and functions: `SymbolStrictFacts`
 * and similar, without `Truthy`.
 */
const OF_STRING: u32 = TYPEOF_EQ_STRING | (TYPEOF_NE & ~TYPEOF_NE_STRING) | NON_NULLISH;

const OF_NUMBER: u32 = TYPEOF_EQ_NUMBER | (TYPEOF_NE & ~TYPEOF_NE_NUMBER) | NON_NULLISH;

const OF_BIGINT: u32 = TYPEOF_EQ_BIGINT | (TYPEOF_NE & ~TYPEOF_NE_BIGINT) | NON_NULLISH;

const OF_BOOLEAN: u32 = TYPEOF_EQ_BOOLEAN | (TYPEOF_NE & ~TYPEOF_NE_BOOLEAN) | NON_NULLISH;

const OF_SYMBOL: u32 = TYPEOF_EQ_SYMBOL | (TYPEOF_NE & ~TYPEOF_NE_SYMBOL) | NON_NULLISH;

const OF_OBJECT: u32 = TYPEOF_EQ_OBJECT | TYPEOF_EQ_HOST_OBJECT | (TYPEOF_NE & ~(TYPEOF_NE_OBJECT | TYPEOF_NE_HOST_OBJECT)) | NON_NULLISH;

const OF_FUNCTION: u32 =
  TYPEOF_EQ_FUNCTION | TYPEOF_EQ_HOST_OBJECT | (TYPEOF_NE & ~(TYPEOF_NE_FUNCTION | TYPEOF_NE_HOST_OBJECT)) | NON_NULLISH;

/** `VoidFacts`, `UndefinedFacts`, `NullFacts` */
const OF_VOID: u32 = TYPEOF_NE | EQ_UNDEFINED | EQ_UNDEFINED_OR_NULL | NE_NULL | FALSY;

const OF_UNDEFINED: u32 = OF_VOID | IS_UNDEFINED;

const OF_NULL: u32 = TYPEOF_EQ_OBJECT | (TYPEOF_NE & ~TYPEOF_NE_OBJECT) | EQ_NULL | EQ_UNDEFINED_OR_NULL | NE_UNDEFINED | FALSY | IS_NULL;

/** `UnknownFacts`, which is `EmptyObjectFacts` too */
const OF_UNKNOWN: u32 = ALL & ~(IS_UNDEFINED | IS_NULL);

const OF_EMPTY_OBJECT_STRICT: u32 = OF_UNKNOWN & ~(EQ_UNDEFINED | EQ_NULL | EQ_UNDEFINED_OR_NULL);

/** `AllTypeofNE` */
const ALL_TYPEOF_NE: u32 = (TYPEOF_NE & ~TYPEOF_NE_HOST_OBJECT) | NE_UNDEFINED;

/**
 * `OrFactsMask`: the facts an intersection has if any of its members has them. It has the
 * other facts only if all members have them.
 */
const OR_MASK: u32 = TYPEOF_EQ_FUNCTION | TYPEOF_NE_OBJECT;

/** `typeofNEFacts` */
function typeofNeFacts(name: SemaAtom): u32 {
  switch (name) {
    case KNOWN_string:
      return TYPEOF_NE_STRING;
    case KNOWN_number:
      return TYPEOF_NE_NUMBER;
    case KNOWN_bigint:
      return TYPEOF_NE_BIGINT;
    case KNOWN_boolean:
      return TYPEOF_NE_BOOLEAN;
    case KNOWN_symbol:
      return TYPEOF_NE_SYMBOL;
    case KNOWN_undefined:
      return NE_UNDEFINED;
    case KNOWN_object:
      return TYPEOF_NE_OBJECT;
    case KNOWN_function:
      return TYPEOF_NE_FUNCTION;
  }
  return TYPEOF_NE_HOST_OBJECT;
}

/**
 * `getNotEqualFactsFromTypeofSwitch`. Returns the facts that hold when none of the clauses outside
 * `from..to` was entered.
 */
function notEqualFactsFromTypeofSwitch(witnesses: Lasting<SemaAtom[]>, from: usize, to: usize): u32 {
  let sum: u32 = 0;
  for (let item = 0; item < witnesses.length; item++) {
    const atomAtom = witnesses[item];
    if (!(!(item >= from && item < to) && atomIsSome(atomAtom))) continue;
    sum = (sum | typeofNeFacts(atomAtom)) >>> 0;
  }
  return sum;
}

/** `getBranchLabelAntecedents` */
function branchLabelAntecedents(bound: Pinned<BoundInInArena>, flow: FlowId, reduced: Lasting<[FlowId, FlowId][]>): Lasting<FlowId[]> {
  const [start, len]: [u32, u32] = branchLabelEdges(bound, flow, reduced);
  return bound.edges(start, len);
}

/** `branchLabelAntecedents` as a range of `Bound.flowEdges`: its start and length. */
function branchLabelEdges(bound: Pinned<BoundInInArena>, flow: FlowId, reduced: Lasting<[FlowId, FlowId][]>): [u32, u32] {
  "use inline";
  let reduced2: [u32, u32] | null = null;
  for (let i = reduced.length - 1; i >= 0; i--) {
    const item = reduced[i];
    if (item[0] === flow) {
      reduced2 = item;
      break;
    }
  }
  const x = bound.flow[reduced2 !== null ? reduced2[1] : flow];
  if (x.kind === FlowKind.Label) return [x.start, x.len];
  return [0, 0];
}

function isShared(bound: Pinned<BoundInInArena>, flow: FlowId): boolean {
  "use inline";
  const at = Math.trunc(flow / 64);
  const word = at < bound.flowShared.length ? bound.flowShared[at] : null;
  return word !== null && ((word >> u64(flow % 64)) & 1n) !== 0n;
}

function edgesOf(bound: Pinned<BoundInInArena>, start: u32, len: u32): Lasting<FlowId[]> {
  "use inline";
  return subarray(bound.flowEdges, start, (start + len) >>> 0);
}

class Trees implements Value {
  constructor(
    readonly file: FileId,
    readonly hir: Pinned<FileInInArena>,
    readonly bound: Pinned<BoundInInArena>,
  ) {}
}

/** `getBindingElementPropertyName` */
function bindingElementPropertyName(hir: Pinned<FileInInArena>, prop: PatPropId): PropKey {
  const key = hir.patProps[prop].key;
  const kind = hir.pats[hir.patProps[prop].value].kind;
  if (key.kind === PropKeyKind.None && kind.kind === PatKindTag.Ident) {
    const name = kind.value;
    return { kind: PropKeyKind.Name, value: name };
  }
  return key;
}

/** `x.name`, where `x` is what is being narrowed. */
class Access implements Value {
  constructor(
    readonly name: SemaAtom,
    /** `x?.name` */
    readonly optional: boolean,
    /** `x!.name` */
    readonly nonNull: boolean,
  ) {}
}

/** The constant or enum member that `tryGetNameFromEntityNameExpression` takes a name from. */
class KeyConstant implements Value {
  constructor(
    readonly sym: Sym,
    /** `symbol.ValueDeclaration` and its file. */
    readonly file: FileId,
    readonly declaration: Node,
    /** The name of a variable declaration. */
    readonly variable: PatId | null,
    /** `declaration.Type()` */
    readonly annotation: TypeNodeId,
    readonly initializer: ExprId,
    /** The name of an enum member. */
    readonly memberName: SemaAtom,
  ) {}
}

/** `IsFunctionOrSourceFile` */
function isFunctionOrSourceFile(kind: Kind): boolean {
  "use inline";
  return kindIsFunctionLike(kind) || kind === Kind.SourceFile;
}

/** `FindAncestor(node, IsFunctionOrSourceFile)` */
function functionOrSourceFileOf(hir: Pinned<FileInInArena>, node: Node): Node {
  return hir.findAncestor(node, n => isFunctionOrSourceFile(hir.withKind(n)));
}

/** True for the nodes at which `markNodeAssignmentsWorker` returns without visiting the children. */
function isSkippedByMarkNodeAssignments(kind: Kind): boolean {
  "use inline";
  return (
    kindIsTypeNode(kind) ||
    kind === Kind.InterfaceDeclaration ||
    kind === Kind.TypeAliasDeclaration ||
    kind === Kind.JSTypeAliasDeclaration ||
    kind === Kind.EnumDeclaration
  );
}

/** True if `markNodeAssignments` reaches the identifier `node` from one of the functions in `marked`. */
export function isMarked(hir: Pinned<FileInInArena>, marked: Pinned<HashSet<Node, typeof OfSemaNodeNode>>, node: Node): boolean {
  let isMarked: boolean = false as boolean;
  hir.findAncestor(hir.parent(node), (n: Node): boolean => {
    isMarked = marked.has(n);
    return isMarked || isSkippedByMarkNodeAssignments(hir.withKind(n));
  });
  return isMarked;
}

/**
 * `markNodeAssignmentsWorker`'s `referencingFunction != declaringFunction` for `node`, an identifier
 * that assigns to a variable of `declaringFunction`. Returns `null` if the walk of
 * `declaringFunction` doesn't reach `node`.
 */
function isMarkedInNestedFunction(hir: Pinned<FileInInArena>, declaringFunction: Node, node: Node): boolean | null {
  let referencingFunction: Node = NODE_NONE;
  let isMarked: boolean = false;
  hir.findAncestor(hir.parent(node), n => {
    const kind = hir.withKind(n);
    if (isSkippedByMarkNodeAssignments(kind)) return true;
    if (nodeIsNone(referencingFunction) && isFunctionOrSourceFile(kind)) referencingFunction = n;
    isMarked = n === declaringFunction;
    return isMarked;
  });
  return isMarked ? referencingFunction !== declaringFunction : null;
}

/** See `Checker.beginMemoizable`. */
class Memoizable implements Value {
  constructor(
    readonly scope: Scope,
    /** The enclosing values of `Checker.relationTooComplex` and `Checker.reliability`. */
    readonly tooComplex: boolean,
    readonly reliability: u8,
  ) {}
}

export class Checker {
  /** What the invocations of `flowType` that are in progress have pending, one after the other. */
  private readonly pendingFlows: Inline<Pinned<Vec<[Pending, FlowId]>>> = new Vec<[Pending, FlowId]>();
  private readonly spareFlowTypeCaches: Inline<Pinned<Vec<Pinned<HashMap<[FileId, ExprId], TypeId, typeof OfFileIdAndExprId>>>>> = new Vec<
    Pinned<HashMap<[FileId, ExprId], TypeId, typeof OfFileIdAndExprId>>
  >();
  readonly spareTypeSets: Inline<Pinned<Vec<Pinned<HashSet<TypeId, typeof OfTypesTypeId>>>>> = new Vec<
    Pinned<HashSet<TypeId, typeof OfTypesTypeId>>
  >();
  /** `declaredParameters` tells where they start. */
  readonly rowsOfDeclaredParameters: Inline<Pinned<Vec<SigParam>>> = new Vec<SigParam>();
  anyFunctionShape: Pinned<Shape> | null = null;
  readonly recentRegularLiterals: Inline<Pinned<Recent>> = Recent.default();
  /** The last that was made for this checker alone, to be filled anew for the next file */
  private ownRuns: Pinned<FlowRunsIndex> | null = null;
  ownDominators: Pinned<DominatorIndex> | null = null;
  readonly spareAliasDeclarations: Inline<Pinned<Spares<Pinned<HashMap<Decl, Sym, typeof OfBindDecl>>>>> = new Spares<
    Pinned<HashMap<Decl, Sym, typeof OfBindDecl>>
  >();
  readonly idsInUse: Inline<Pinned<RowStack>> = new RowStack();
  /** For what no other checker reads */
  readonly words: Inline<Pinned<RowRoom>> = new RowRoom();
  private readonly sparePaths: Inline<Pinned<Vec<Lasting<Step[]>>>> = new Vec<Lasting<Step[]>>();
  /** What the invocations of `isReachableWorker` that are in progress have passed, one after the other. */
  private readonly sharedOnTheWay: Inline<Pinned<Vec<[FlowId, Memoizable]>>> = new Vec<[FlowId, Memoizable]>();
  private readonly spareOverflows: Inline<SpareOverflows> = new Vec<Lasting<[FlowId, FlowType, u32][]>>();

  constructor(
    readonly files: Files,
    readonly modules: Lasting<ModuleCell[]>,
    public visitedTrees: [FileId, ModuleTrees | null],
    readonly p: Program,
    /** The lowest index given to `markTaintedFrom` since the innermost `beginScope`. */
    public lowestTaint: usize,
    /** Number of circular queries. */
    public cycles: u64,
    public deepestStack: usize,
    /**
     * How many times `errorAtCurrentNode` had nothing to report since `checkFile` began. The
     * computation in progress at that point isn't cached.
     */
    public limits: u64,
    public ranOutOfStack: boolean,
    /** True if the task was discarded where another one would have started over (`startsOverFromLower`). */
    public needsStackOfLastRound: boolean,
    /**
     * The task that this checker runs. Every access to a `Buffered` or `FileLocal` table takes it
     * as an argument because it owns the write buffer.
     */
    public task: Task,
    /**
     * For each class, the position of its innermost entry of `stack`, plus one. 0: the class is empty, and a query
     * of it isn't in progress. `QueryFrame.nextOfClass` leads on to the other entries of the class.
     * It has no fewer classes than `stack` has entries (`growClassesInProgress`): a chain of functions whose
     * results are inferred is a stack as deep as the chain is long, and every question goes through a class.
     */
    readonly inProgress: Inline<Pinned<Vec<u32>>>,
    /** The class of a query is what is left of its hash behind a shift by this much. */
    public inProgressShift: u32,
    /**
     * For each class of calls, the position of its innermost entry of `resolvedMeanwhile`, plus one. As `inProgress`
     * and `QueryFrame.nextOfClass`.
     */
    readonly resolvedMeanwhileOfClass: Inline<Lasting<u32[]>, 256>,
    /** See `unionProperty`. */
    public unionMembers: Pinned<UnionMembers>,
    /** See check/sibling_intersections.rs. `Some` while `reducedMembers` filters a union. */
    public siblingIntersections: Pinned<SiblingIntersections> | null,
    readonly unionCalls: Inline<Pinned<UnionCalls>>,
    /**
     * A 256-bit filter of the property names of `Object`, `Function`, `CallableFunction` and
     * `NewableFunction`. A name whose bit is clear isn't one of them. All zero means it isn't built yet.
     */
    readonly inheritedNames: Inline<Lasting<u64[]>, 4>,
    /**
     * The names themselves, to check a name whose bit is set. `null` if it isn't built yet, or if the members
     * of one of the four types aren't stored, so that looking up a name in that type resolves them again.
     */
    public inheritedNameSet: Pinned<HashSet<SemaAtom, typeof OfU32>> | null,
    /**
     * The spans of `task.file` that `checkSourceFile` never visits. The passes that iterate over
     * all nodes of a kind do visit them.
     */
    readonly neverChecked: Inline<Pinned<Vec<[u32, u32]>>>,
    /** `neverChecked` as it was when the check of the last file ended. Kept in a compile build. */
    readonly neverCheckedInLastFile: Inline<Pinned<Vec<[u32, u32]>>>,
    /** `numberName` of each index, or `NONE` if it hasn't been requested. */
    readonly namesOfSmallNumbers: Inline<Pinned<Vec<SemaAtom>>>,
    /** The numbers asked for last among the others, by their bits, each with its name. */
    readonly namesOfOtherNumbers: Lasting<[u64, SemaAtom][]>,
    /** `membersAndExportsLinks`, keyed by container and side. */
    public lateBoundMembers: Pinned<LateBoundSides>,
    /**
     * `symbolNodeLinks.Get(decl).resolvedSymbol != nil`: the declarations that `lateBindMember`
     * has bound, for the containers in `lateBinding`.
     */
    public lateBoundDeclarations: Pinned<HashSet<[FileId, Decl], typeof OfU32AndBindDecl>>,
    /** `hasThisType` of an interface. */
    readonly thisTypes: Pinned<HashMap<Sym, boolean, typeof OfSym>>,
    /** See `isThislessForThisMapper`. */
    public thislessMembers: Pinned<ThislessMembers>,
    readonly recentSymbolTypes: Inline<Pinned<RecentSymbolTypes>>,
    /** See `skipAncestorsWithoutFlowConstraint`. */
    public flowTypeSkips: Pinned<HashMap<[FileId, Node], FlowTypeSkip, typeof OfFileIdAndSemaNodeNode>>,
    /**
     * `links.resolvedType` of instantiated symbols, by target and mapper. Only contains the ones that differ from what
     * the target's type gives. See `linkOfInstantiatedSymbol`.
     */
    public instantiatedSymbolLinks: Pinned<HashMap<Sym, Pinned<Vec<[MapperId, TypeId]>>, typeof OfSym>>,
    /**
     * The sides for which `resolveDeclaredMembers` or `resolveAnonymousTypeMembers` assigned
     * `earlySymbols` at the request of a computed name that was being bound for `lateBindingBySymbol`.
     * No outer call assigns the members again, so no type of the container gets the late-bound members.
     */
    public permanentlyEarlyBound: Pinned<HashSet<[Sym, boolean], typeof OfSymAndBoolean>>,
    /** `c.flowTypeCache`, for the loop back edge being traversed. */
    public flowTypeCache: Pinned<HashMap<[FileId, ExprId], TypeId, typeof OfFileIdAndExprId>>,
    /**
     * `NodeCheckFlagsTypeChecked` on the name of a property access, meaning its 2339 has been
     * created. `true` if it was also discarded.
     */
    readonly nonExistentProperties: Pinned<HashMap<[FileId, ExprId], boolean, typeof OfFileIdAndExprId>>,
    readonly serializedTypes: Pinned<
      HashMap<
        [Enclosing, ExprId | null, TypeId, u32],
        Pinned<SerializedTypeEntry>,
        typeof OfEnclosingAndMaybeU32AndU32AndU32,
        Records<SerializedTypeEntry>
      >
    >,
    /** The `module` and `exports` symbols whose entry was left there. */
    public unpoppedResolutions: Pinned<HashSet<Sym, typeof OfSym>>,
    /**
     * The binding elements that got their type from `reportCircularityError` while
     * `links.resolvedType` of their parameter's symbol, which `isResolvedOnRequest`, was still
     * nil. A default in the pattern reads them while that symbol is being resolved.
     */
    public circularBeforeParameterSymbol: Pinned<HashSet<[FileId, PatId], typeof OfFileIdAndPatId>>,
    /**
     * Results of rechecks with nothing pushed, which are the same for any caller. Keyed by
     * expression, and by member of an object literal or JSX attribute.
     */
    public recheckedExprs: Pinned<HashMap<[FileId, ExprId], TypeId, typeof OfFileIdAndExprId>>,
    public recheckedMembers: Pinned<HashMap<[FileId, PropId], TypeId, typeof OfFileIdAndPropId>>,
    /**
     * The types that `typeOfMappedProp` found in `Program.mappedPropTypes`, keyed by what
     * decides which entry it reads: the mapped type in the property's source, the property's mapper
     * and its name. It isn't a `Recent` because the properties of a union of a hundred `Omit<..>`
     * are read in turn, over and over, and there are more of them than a `Recent` has slots.
     */
    public knownMappedPropTypes: Pinned<HashMap<[TypeId, MapperId, SemaAtom], TypeId, typeof OfTypesTypeIdAndMapperIdAndAtomAtom>>,
    /**
     * Only in a task that commits. The comparisons that succeed because a nested comparison was `TernaryMaybe`, for
     * two deeply nested types or at 100 levels. Another task may get a different result, and in `Program.relations`
     * the first result would win for every task. See `knownRelation`. It lives as long as the task, like
     * everything the task has derived from it.
     */
    public relationsOfThisTask: Pinned<HashMap<Key, u8, typeof OfRelateKey, Buf>>,
    /** What the comparison that answers a question of `aot::Queries` has settled: see `Relater.isForQuery`. Empty otherwise. */
    public relationsOfQuery: Pinned<HashMap<Key, u8, typeof OfRelateKey, Buf>>,
    readonly spareRelationsOfQuery: Inline<Pinned<Vec<Pinned<HashMap<Key, u8, typeof OfRelateKey, Buf>>>>>,
    public questionInProgress: Question | null,
    /**
     * The same for base constraints that were cut short, or that follow from one that was. Where
     * the cut happens depends on how deep the computation was when it reached the type. See
     * `knownConstraint`.
     */
    public constraintsOfThisTask: Pinned<HashMap<TypeId, [TypeId | null, boolean], typeof OfTypesTypeId>>,
    /**
     * The results withheld from `Program.instantiations` because `instantiate` returned the error
     * type at a limit, each with the serial number of the mapper's activation and a flag that's
     * true if `limits` changed. While the mapper is active, no path to the limit is taken twice
     * (`activeTypeMappersCaches`). The next caller hits the limit itself. An entry stored while no mapper was active has
     * the number 0 and serves every caller until the end of the file.
     */
    public instantiationsUpToALimit: Pinned<HashMap<[TypeId, MapperId], [u32, TypeId, u64 | null], typeof OfTypesTypeIdAndMapperId>>,
    /**
     * The members of the references whose index infos were instantiated up to the limit, where they can't be stored.
     * `ObjectFlagsMembersResolved` is set at any limit, so the next request reports nothing.
     */
    public membersUpToALimit: Pinned<HashMap<TypeId, Built, typeof OfTypesTypeId>>,
    /**
     * The same for `mappedConstraint`: tsgo assigns `constraintType` at any depth, and each level of `Partial<Partial<..>>`
     * requests that of the next one twice. If `limits` changed, the number is that of the outermost activation, and
     * otherwise 0.
     */
    public mappedConstraintsUpToALimit: Pinned<
      HashMap<[FileId, TypeNodeId, MapperId], [u32, TypeId, u64], typeof OfFileIdAndTypeNodeIdAndMapperId>
    >,
    /** The same for the results of `checkTypeRelatedTo` and of `variancesOf` during which `cuts` changed. */
    public relationsCutShort: Pinned<HashMap<Key, [u64, boolean], typeof OfRelateKey>>,
    /** `enumRelation`, keyed by the source and target symbols. */
    public enumRelation: Pinned<HashMap<[Sym, Sym], boolean, typeof OfSymAndSym>>,
    /** `enumLiteralTypes` and `enumNaNLiteralTypes`, keyed by the enum symbol and the value. */
    public enumLiteralTypes: Pinned<HashMap<[Sym, EnumValue], TypeId, typeof OfSymAndTypesEnumValue>>,
    /** The arguments of `Checker.writeConstraint` for which the answer is the error type, for no other reason than such a refusal. */
    public writeConstraintsRefusedForSize: Pinned<HashSet<[TypeId, TypeId, u16], typeof OfU32AndU32AndU16>>,
    public variancesCutShort: Pinned<HashMap<Sym, [u64, Bytes], typeof OfSym>>,
    /** The variances of cycles that this task has taken from another one. */
    public variancesTakenOfCycles: Pinned<HashMap<Sym, Bytes, typeof OfSym>>,
    /** The index of each symbol in `Task.orderDependentVariances`. */
    readonly orderDependent: Pinned<HashMap<Sym, u32, typeof OfSym>>,
    /** `resolvedConstraintOfDistributive`. `null` is `noConstraintType`. */
    public condDistributiveMemo: Pinned<HashMap<TypeId, TypeId | null, typeof OfTypesTypeId>>,
    public interfaceDeclarations: Pinned<HashMap<Sym, Pinned<Rc<InterfaceDeclarations, Gc<Ref<InterfaceDeclarations>>>>, typeof OfSym>>,
    /** What `checkInheritedPropertiesAreIdentical` has answered for an interface. */
    readonly identicalInheritedProperties: Pinned<HashMap<Sym, boolean, typeof OfSym>>,
    readonly localProperties: Pinned<HashMap<TypeId, Pinned<Rc<Pinned<LocalProperties>, Pinned<LocalProperties>>>, typeof OfTypesTypeId>>,
    public modifiersOfTypeParameters: Pinned<HashMap<[Sym, TypeId], Flags, typeof OfSymAndTypesTypeId>>,
    readonly symbolsWithIdenticalTypeParameters: Pinned<HashSet<Sym, typeof OfSym>>,
    /** For `checkNamespaceMergeOrder`: whether a class or a function is among the declarations of a symbol. */
    public hasClassOrFunctionDeclaration: Pinned<HashMap<Sym, boolean, typeof OfSym>>,
    public flowContainersOfClasses: Pinned<HashMap<[FileId, ClassId], FlowContainers, typeof OfFileIdAndClassId>>,
    /** For `checkExternalModuleExports`: how many declarations of an exported symbol count as duplicates. */
    public countedExportDeclarations: Pinned<HashMap<Sym, usize, typeof OfSym>>,
    /** `unionOfUnionTypes`, for `UnionReductionSubtype`: the lower id first. */
    public unionsOfUnionTypes: Pinned<HashMap<[TypeId, TypeId], TypeId, typeof OfTypesTypeIdAndTypesTypeId>>,
    /**
     * The unions in which `removeSubtypes` has compared every member with every other and removed none, and whether
     * primitives were compared too.
     */
    public unionsWithoutSubtypes: Pinned<HashMap<TypeId, boolean, typeof OfTypesTypeId>>,
    readonly unrelatedClasses: Pinned<UnrelatedClasses>,
    public grownUnions: Pinned<HashMap<TypeId, Growth, typeof OfTypesTypeId>>,
    readonly unionsLessAMember: Pinned<HashMap<TypeId, Loss, typeof OfTypesTypeId>>,
    /** The rest of a union by the union and the member that was removed. */
    readonly unionsWithoutMember: Pinned<HashMap<[TypeId, TypeId], TypeId, typeof OfTypesTypeIdAndTypesTypeId>>,
    /** `isTypeSubsetOfUnion` of unions of `unions::MANY_MEMBERS` or more. */
    readonly subsetsOfUnions: Pinned<HashMap<[TypeId, TypeId], boolean, typeof OfTypesTypeIdAndTypesTypeId>>,
    /** `isEmptyObjectType` of unions of `unions::MANY_MEMBERS` or more, asked while the members of no type were being resolved. */
    readonly unionsWithEmptyMember: Pinned<HashMap<TypeId, boolean, typeof OfTypesTypeId>>,
    /** Whether a union of `unions::MANY_MEMBERS` or more has the global `Object`. */
    public unionsWithGlobalObject: Pinned<HashMap<TypeId, boolean, typeof OfTypesTypeId>>,
    /** Whether two different unions of `unions::MANY_MEMBERS` or more have the same members. */
    public haveSameMembers: Pinned<HashMap<[TypeId, TypeId], boolean, typeof OfTypesTypeIdAndTypesTypeId>>,
    /** `unionOfUnionTypes`, for `UnionReductionLiteral`, where one of the two has `unions::MANY_MEMBERS` or more: the lower id first. */
    public unionsOfLargeUnions: Pinned<HashMap<[TypeId, TypeId], TypeId, typeof OfTypesTypeIdAndTypesTypeId>>,
    /** The same for the signature of a union of function types: the signature that combines one fewer, and the one more. */
    public grownSignatures: Pinned<HashMap<SigId, [SigId, SigId], typeof OfSigId>>,
    /** `spreadIndices` of the array literals and the calls with many elements or arguments. */
    public spreadIndicesOfMany: Pinned<HashMap<[FileId, ExprId], [usize, usize] | null, typeof OfFileIdAndExprId>>,
    /**
     * The first function in each object literal whose signature requests the literal's type.
     * See `checkContainingObjectLiteralCached`.
     */
    public functionsTypedWithLiterals: Pinned<HashMap<[FileId, ExprId], FnId | null, typeof OfFileIdAndExprId>>,
    /**
     * Non-cacheable query results, kept for reuse while the computation that made them
     * non-cacheable is in flight. See `cacheProvisionally`.
     */
    public provisional: Pinned<HashMap<Query, Provisional, typeof OfCheckQuery>>,
    /** Results of early reads of parameters, kept until the outermost query ends. See `rememberEarlyRead`. */
    readonly earlyReads: Pinned<HashMap<Query, EarlyRead, typeof OfCheckQuery>>,
    /** The serial number of that query. */
    public earlyReadsSerial: u64,
    readonly aliasesInTables: Pinned<AliasesInTables>,
    /** `undefinedProperties` */
    public undefinedProperties: Pinned<HashMap<SemaAtom, Pinned<Prop>, typeof OfU32>>,
    /**
     * `cachedTypes[CachedTypeKindSyntheticType]`, keyed by a module's type. True if the cached
     * type has a synthetic `default`.
     */
    public syntheticDefaultImportTypes: Pinned<HashMap<TypeId, boolean, typeof OfTypesTypeId>>,
    /**
     * `symbolReferenceLinks` of the private members marked by an access in a file other than the
     * one that declares them (`markPropertyAsReferenced`).
     */
    public referencedProperties: Pinned<HashSet<Sym, typeof OfSym>>,
    /**
     * By a holder and a union of keys that each name a property of it: the declared types of those properties, each
     * once. An element access that reads under the union narrows each of them by its own flow.
     */
    public typesOfPropertiesUnderKeys: Pinned<HashMap<[TypeId, TypeId], Lasting<TypeId[]>, typeof OfTypesTypeIdAndTypesTypeId>>,
    /**
     * A receiver and a union of keys of which none names a private member: `markPropertyAsReferenced` has nothing
     * to mark for them, wherever the access stands.
     */
    public keysThatNameNoPrivateMember: Pinned<HashSet<[TypeId, TypeId], typeof OfTypesTypeIdAndTypesTypeId>>,
    /**
     * `Resolve` with `isUse` in `trackComputedName` and `trackExistingEntityName`, by the file it
     * starts from: the scope, the name and the meaning. `checkUnused` of that file resolves it
     * again.
     */
    public trackedNames: Pinned<HashMap<FileId, Pinned<Vec<[ScopeId, SemaAtom, SymFlags]>>, typeof OfFileId>>,
    /**
     * `iterationTypesCache`, keyed by the type and `IterationUse.cache_flags`. The flag is true
     * if tsgo has the entry too (`iterableTypes`).
     */
    public iterationTypesCache: Pinned<HashMap<[TypeId, u8], [Iter3, boolean], typeof OfU32AndU8>>,
    /**
     * The aliases in the file being checked that were resolved by the lookup of a name that isn't a
     * reference. `true` if `addDiagnostic` discarded the errors.
     */
    public aliasesLookedUp: Pinned<HashMap<Sym, boolean, typeof OfSym>>,
    /** The files in which this task has found an error since its last commit. See `View.hides`. */
    public filesWithErrors: Pinned<HashSet<FileId, typeof OfFileId>>,
    /** What the task adds to `Program.nodesDeferredByLaterFiles` when it commits. */
    public nodesDeferredInEarlierFiles: Pinned<HashSet<[FileId, ExprId], typeof OfFileIdAndExprId>>,
    /** What the task adds to `Program.errorsMetByEarlierFiles` when it commits. */
    readonly errorsMetInLaterFiles: Pinned<HashMap<[FileId, u32], [u32, boolean], typeof OfFileIdAndU32>>,
    /** What the task adds to `Program.unionsAwaited` when it commits. */
    public unionsAwaited: Pinned<HashMap<TypeId, u32, typeof OfTypesTypeId>>,
    /** The number of unions with a member that can't be awaited that were awaited. */
    public unionsWithLostMembers: u32,
    /** `work` at the last error since the last commit. `filesWithErrors` has the files of the frames in progress then. */
    public workAtLastError: u64,
    /**
     * The aliases that `checkTargetOfAliasSymbol` has reported on since `checkFile` began:
     * `aliasSymbolLinks.aliasTarget != nil`, or `resolveAlias` is in progress.
     */
    public aliasTargetsReported: Pinned<HashSet<Sym, typeof OfSym>>,
    public isDeferredNode: Pinned<HashSet<ExprId, typeof OfExprId>>,
    /** `nodeLinks.flags` for the file being checked. */
    public nodeCheckFlags: Pinned<HashMap<Node, u8, typeof OfSemaNodeNode, Buf>>,
    /** `reportedUnreachableNodes` for the file being checked. */
    readonly reportedUnreachableNodes: Pinned<HashSet<StmtId, typeof OfStmtId>>,
    /**
     * `discriminatedContextualTypes`: the result of `discriminateByObjectMembers` for an object
     * literal and a union, if it's final.
     */
    readonly discriminated: Pinned<HashMap<[FileId, ExprId, TypeId], TypeId, typeof OfFileIdAndExprIdAndTypesTypeId>>,
    /** Caches a `ConditionalRoot` per conditional type node, once the types of its check and extends nodes are final. */
    readonly conditionalRoots: Pinned<
      HashMap<[FileId, TypeNodeId], Pinned<ConditionalRoot>, typeof OfFileIdAndTypeNodeId, Records<ConditionalRoot>>
    >,
    /** See `contextualPropertyOfValue`. */
    readonly contextualProperties: Pinned<HashMap<[TypeId, SemaAtom, TypeId | null], TypeId | null, typeof OfU32AndU32AndMaybeU32>>,
    /** `cachedTypes[CachedTypeKindApparentType]`, keyed by the intersection and a different `this` argument. */
    public apparentTypesWithThisArgument: Pinned<HashMap<[TypeId, TypeId], TypeId, typeof OfTypesTypeIdAndTypesTypeId>>,
    /** What `apparentContextualType` makes of a union of many types, by the union and the outer mapper. */
    public apparentContextualUnions: Pinned<HashMap<[TypeId, MapperId], TypeId, typeof OfTypesTypeIdAndMapperId>>,
    /**
     * The functions whose entry in `Program.contextChecked` this checker wrote or tried to
     * write. See `isContextChecked`.
     */
    public contextCheckedHere: Pinned<HashSet<[FileId, FnId], typeof OfFileIdAndFnId>>,
    /**
     * The parameters of instantiated signatures, by index, whose `links.resolvedType` is assigned.
     * `sigParams` computes the types of all parameters at once. See
     * `noteParameterTypesResolved`.
     */
    public resolvedParameterTypes: Pinned<HashSet<[SigId, u32], typeof OfSigIdAndU32>>,
    /**
     * The `sigParamsWithFirst` lists that are missing a type, each with the number of
     * parameters before the first one without a type.
     */
    public partialSigParams: Pinned<HashMap<SigId, [usize, Lasting<SigParam[]>], typeof OfSigId>>,
    /**
     * Pairs of a type and a union for which `isEmptyIntersection` has looked up every property
     * name of the type in the union, and the results are stored.
     */
    public listedInUnions: Pinned<HashSet<[TypeId, TypeId], typeof OfTypesTypeIdAndTypesTypeId>>,
    /** The results of `declaredParameter` for all parameters of a function, once `isDeclaredParameterSettled`. */
    public declaredParameters: Pinned<HashMap<[FileId, FnId], u32, typeof OfFileIdAndFnId>>,
    /**
     * `cachedTypes[CachedTypeKindRestrictiveInstantiation][t] == t`: the conditional types that
     * `getRestrictiveInstantiation` has returned.
     */
    readonly restrictiveInstantiations: Pinned<HashSet<TypeId, typeof OfTypesTypeId>>,
    /**
     * The type parameters that `getUniqueTypeParameters` renamed and whose constraint hasn't been
     * requested since (`tp.constraint == nil`). They have no constraint declaration, so
     * `getRestrictiveTypeParameter` returns such a type parameter unchanged.
     */
    readonly unresolvedRenamedParams: Pinned<HashSet<TypeId, typeof OfTypesTypeId>>,
    /**
     * `cachedTypes[CachedTypeKindRestrictiveInstantiation]` for the types in which a renamed type
     * parameter was left unchanged. The entry stays when the constraint is requested later.
     */
    public pinnedRestrictiveInstantiations: Pinned<HashMap<TypeId, TypeId, typeof OfTypesTypeId>>,
    /** Functions whose context `prepareEnclosing` has already prepared. */
    public prepared: Pinned<HashSet<[FileId, FnId], typeof OfFileIdAndFnId>>,
    /** The derived parts of signatures. */
    public signatureLinks: Pinned<SignatureLinks>,
    /** The functions that a build leaves out of the executable, which `checkFile` does not check. */
    readonly leftOut: Inline<Pinned<LeftOutOfCheck>>,
    /** `deferredNodes` of the file being checked, an ordered set. */
    readonly deferredNodes: Inline<Pinned<VecDeque<ExprId>>>,
    /** See `isTypeReferenceChecked`: the file, and a bit for each of its type nodes. */
    public checkedTypeReferences: [FileId | null, Pinned<Vec<u64>>],
    /** A file, and which of its expressions `prepareAncestors` has processed. */
    public preparedExprs: [FileId, Pinned<Vec<boolean>>],
    readonly exprsByKind: Inline<Lasting<([u32, Pinned<ExprsByKind>] | null)[]>, 2>,
    /** `symbolsOfAliasDeclarations` of the last file that was asked about. */
    public aliasDeclarations: [FileId, Pinned<HashMap<Decl, Sym, typeof OfBindDecl>>] | null,
    /** Of the large file whose parts several checkers ask about. */
    public sharedIndexes: [FileId, Pinned<SharedIndexes>] | null,
    /** See `provisionalShape`, which returns a reference to one and pushes the next. */
    public provisionalShapes: u32,
    /**
     * The innermost resolution that was in progress at the rejection. The frame at `unwindTo`
     * resolves it and starts over.
     */
    public restartWith: Restart | null,
    /**
     * The `errorNode` of the comparison that began while no query or instantiation was in progress
     * and hasn't ended yet. See `beginComparison`.
     */
    public outermostComparison: [FileId, u32, u32] | null | undefined,
    /**
     * `resolvedSignature` resolves the calls in this range of a file as if they had never been
     * resolved, and doesn't store the results. See `contextFreeTypeOfFreshlyResolvedCall`.
     */
    public callsToResolveAfresh: [FileId, u32, u32] | null,
    /** Where `addDiagnostic` stores a diagnostic it discards. */
    public discarded: Pinned<Reported> | null,
    /** `simplifiedForReading` and `simplifiedForWriting`. */
    readonly simplified: Inline<Lasting<Pinned<TypeNumbers>[]>, 2>,
    readonly deadCode: Inline<Pinned<DeadCodeRanges>>,
    /** `stack.len()` when that traversal began, or `usize::MAX` if no back edge is being traversed. */
    public flowTypeCacheDepth: usize,
    /** `c.flowInvocationCount` */
    public flowInvocationCount: u64,
    /**
     * The height of `inferenceContexts` while `getContextFreeTypeOfExpression` or
     * `reportDiscardedErrorsOf` rechecks an expression. Diagnostics reported then are kept.
     */
    public contextFreeLevel: usize,
    /** How often a type argument was `any` because the contextual type of the call was. */
    public typeArgumentsFromAny: u64,
    /**
     * How many cycles `markCycleFrom` has left unmarked because of `eager`. If it grows during a
     * walk of a loop, tsgo doesn't make that walk. See `Flow.Loop` in `flowType`.
     */
    public unmarkedRejections: u64,
    /**
     * The index and the serial of the outermost barrier in progress that a cycle hasn't been marked for, and the serial of the
     * innermost frame at the last such cycle.
     */
    public interruptedBarrier: [usize, u64, u64] | null,
    /** The last query at which a cycle wasn't marked because of `isInterruptedSince`. */
    public interruptedCycleAt: u64,
    /** The index in `stack` from which a query counts as in progress. */
    public resolutionStart: usize,
    /** Number of times frames were marked non-cacheable for any reason except `markTaintedByPatternFrom`. */
    public taints: u64,
    /** How many of those, and of `cycles`, come from `taintFrom`. */
    public incompleteFlowTaints: u64,
    /**
     * `taints` when the first entry of `contextualBindingPatterns` was pushed, or `u64::MAX` if
     * the innermost frame was non-cacheable then.
     */
    public taintsBeforePatterns: u64,
    /**
     * The height of `stack` at which `getContextualType` finds nothing pushed. There, the contextual
     * types recorded by call resolution (`arg_contexts`) aren't read, and an argument's contextual type
     * comes from the parameters of `links.resolvedSignature`. A query entered above that height is
     * evaluated normally, so its cached result doesn't depend on the caller. `usize::MAX` means nowhere.
     */
    public pullsContextualTypesAt: usize,
    /**
     * The height of `stack` at which `checkExpression` isn't memoized. There, an expression is rechecked, and its
     * cached type is neither read nor replaced. See `getTypeOfExpressionAfterCheck`. `usize::MAX` means nowhere.
     */
    public rechecksAt: usize,
    /** How many instantiations missed every cache. */
    public instantiationsComputed: u64,
    /** How many times `members` skipped the inherited members. Each one also counts in `cycles`. */
    public unresolvedMembersHits: u64,
    /**
     * How many times a request for members got the members in place. That covers `unresolvedMembersHits`,
     * a re-entered query that `hasMembersInPlace`, `hasNoMembersInPlace`, and a provisional result
     * that follows from any of them. Each one also counts in `cycles`, so no other memo stores what follows
     * from it. tsgo doesn't mark anything there. What tsgo assigns once, no matter what's in progress, is
     * stored here as well: `compose` (`resolveObjectTypeMembers`), `resolveTypeArguments`
     * (`getTypeArguments`) and `instantiateIndexInfos` (`resolveAnonymousTypeMembers`). Otherwise n type
     * references that each need a member of the others are resolved n! times.
     */
    public membersInPlaceHits: u64,
    /** `work` at the last of them. */
    public membersInPlaceHitAt: u64,
    /** How many times `instantiate` returned the error type at a limit since `checkFile` began. */
    public instantiationLimitHits: u64,
    /** The sum of the two at the end of each file that `checkFile` has finished. */
    public limitsInEarlierFiles: u64,
    /**
     * How many comparisons were `TernaryMaybe` because both types were deeply nested (`isDeeplyNestedType`).
     * That depends on the comparisons in progress and on the order in which the types were created.
     */
    public comparisonsOfDeeplyNestedTypes: u64,
    /**
     * The type references and tuple types that `normalized` has made from deferred ones in declarations of aliases
     * without type parameters, since the visit of the file began. The number is `scopesBegun` when it last did. See
     * `isAmongDeclaredAliases`.
     */
    public referencesOfDeclaredAliases: Pinned<HashMap<TypeId, u64, typeof OfTypesTypeId>>,
    /** How many times a base constraint was cut short, or an entry of `constraintsOfThisTask` was read. */
    public constraintCuts: u64,
    /**
     * `Relation.size()`, indexed by `relate::Relation`: the entries of `relations` that this task has
     * stored. The entries from files that a single checker would have checked earlier aren't counted.
     */
    readonly relationSizes: Inline<Lasting<i32[]>, 6>,
    /** How many times `refuseCrossProductOfTwoUnions` has left the task as it is. */
    public sizeRefusalsInQueries: u64,
    /** Counts requests for the variances of a symbol that is still being measured. */
    public inProgressVarianceReads: u64,
    /**
     * The comparisons that the outermost measurement assumed to hold, because it was measuring the variances that decide
     * them.
     */
    readonly assumedComparisons: Inline<Pinned<Vec<[TypeId, TypeId]>>>,
    /** The symbols whose variances did more in that measurement than to let a comparison hold. */
    readonly decisiveSymbols: Inline<Pinned<Vec<Sym>>>,
    /** True if that measurement assumed anything else. */
    public hasOtherAssumptions: boolean,
    /**
     * Counts what makes the measurement of one symbol depend on that of another that's still in progress: reads of its
     * variances, and comparisons of its marker types.
     */
    public measurementsCrossed: u64,
    /** The variances that the last commit was discarded for, because no earlier file had decided them. */
    readonly undecidedVariances: Inline<Pinned<Vec<Sym>>>,
    /** How many times variances in `orderDependent` were used. */
    public orderDependentUses: u64,
    /** Mapped types whose members are being resolved. See `hasBaseTypeInProgress`. */
    readonly mappedTypesInProgress: Inline<Pinned<Vec<TypeId>>>,
    /** How many pairs of members `removeSubtypes` has compared. */
    public unionMembersCompared: u64,
    /** `enclosingScopeOfExpr` for the contents of these expressions. */
    public scopesInsideExprs: Pinned<HashMap<[FileId, ExprId], ScopeId, typeof OfFileIdAndExprId>>,
    /** How often the native stack ran low, or a result of `relationsCutShort` or `variancesCutShort` was read. */
    public timesCutShort: u64,
    /**
     * `work` when `cycles` was last incremented, when `limits` was, and when a query was last
     * rejected by `bailedOut`. `QueryFrame.serial` is `work` when the frame was pushed, so the
     * event happened since then if the value is at least the serial number.
     */
    public cycleAt: u64,
    public limitAt: u64,
    public rejectedAt: u64,
    public suggestionsAmongGlobals: Pinned<SuggestionCache>,
    /** `work` at the last of them. */
    public anySignatureReadAt: u64,
    public lastPrepared: [FileId, FnId],
    /** The stack pointer when the checker was created, and how far below that it may go. */
    public stackBase: usize,
    public stackLimit: usize,
    /** The same for what can't start over (`startsOverFromLower`). */
    public stackLimitOfRings: usize,
    /** What `stackLimitOfRings` is raised to for the rest of a file, if a ring in it fits (`raiseStackLimitOfRings`). */
    public mostStackOfRings: usize,
    /** True if `raiseStackLimitOfRings` has been called for this file. */
    public isStackOfRingsKnown: boolean,
    /** See `setHasLittleMemory`. */
    public hasLittleMemory: boolean,
    /**
     * There's no more stack for a ring than for anything else, so the last round restarts where a shorter stack ends. Also true
     * in every round of a process with little memory.
     */
    public lacksStackOfRings: boolean,
    /** See `noteResolutionStart`. The heights rise. */
    readonly resolutionStarts: Inline<Pinned<Vec<ResolutionStart>>>,
    /** The thread has `mostStackOfRings` twice: `beginStackOfQuestion`. */
    public hasStackForQuestions: boolean,
    /** Number of queries made so far. */
    public work: u64,
    /**
     * `getSpreadType(EMPTY_OBJECT, right, readonly)` at rank 0 without a symbol, by `(right, readonly)`. See
     * `canKeepCopiesOfTypesBySpread` and `markOfWhatACopyBySpreadRead`.
     */
    public copiesOfTypesBySpread: Pinned<HashMap<[TypeId, boolean], TypeId, typeof OfTypesTypeIdAndBoolean>>,
    /**
     * Number of `beginScope` calls so far for a result that's permanent once stored. It excludes
     * the calls for a memo that evicts entries, like `FlowMemo.typesWithFacts`, which begins
     * another scope for the same question without computing anything new.
     */
    public scopesBegun: u64,
    /**
     * `enter` takes its slow path when `work` reaches this value. It's the next value of `work`
     * while `trapNextEnterIfNeeded` says so, and `WORK_TRAP_DISARMED` otherwise.
     */
    public workTrap: u64,
    /** `isSideEffectFree` of the binary expressions with a long chain of binary expressions on their left. */
    public sideEffectFree: Pinned<HashMap<[FileId, ExprId], boolean, typeof OfFileIdAndExprId>>,
    /** `isContextSensitive` of the functions in a long chain where each function returns nothing but the next one. */
    readonly contextSensitiveFunctions: Pinned<HashMap<[FileId, FnId], boolean, typeof OfFileIdAndFnId>>,
    /** How many functions it has visited. */
    public contextSensitivityVisits: u64,
    /** The last class that `mayHaveAccessors` was asked about, and the answer. */
    public lastClassWithLateProperty: [FileId, ClassId, boolean] | null,
    /**
     * The ranges of the outermost `declare module "m"` and `declare global` of these files, and of their namespaces and
     * enums that other files declare too, in order.
     */
    readonly augmentationRanges: Pinned<HashMap<FileId, Lasting<TextRange[]>, typeof OfFileId>>,
    /** The last file that `isInAugmentation` was asked about and that has none. */
    public fileWithoutAugmentation: FileId | null,
    /**
     * The last file that `isInAugmentation` was asked about and that has some, the start of the first one, and the end
     * of the last one.
     */
    public reachOfAugmentations: [FileId, u32, u32] | null,
    /**
     * Set when a query was rejected for lack of stack. `enter` rejects every query while `stack` is
     * higher than this. `usize::MAX` if no query was rejected. See `startsOverFromLower`.
     */
    public unwindTo: usize,
    /**
     * The height of `stack` above the innermost query that waits in `retryTooDeepQuery`. What starts over is
     * looked for from here up.
     */
    public lowestToStartOver: usize,
    public failedRestartSearch: Pinned<FailedRestartSearch>,
    /** From the bottom up. They don't overlap. */
    readonly unrestartableRanges: Inline<Pinned<Records<UnrestartableRange>>>,
    /** The queries that the waiting ones in `retryTooDeepQuery` unwound. For tsgo they're in progress. */
    readonly unwound: Inline<Pinned<Records<UnwoundQuery>>>,
    /**
     * The position in `unwound`. A query that gets back to one of them from a full stack is part of a ring that needs more
     * stack than there is.
     */
    public unwoundAt: Pinned<HashMap<Query, usize, typeof OfCheckQuery>>,
    /** The positions in `unwound` that were marked circular last. */
    public unwoundMarked: [usize, usize],
    /** The resolutions that were circular when they were unwound. They are when they start over too. */
    readonly circularWhenUnwound: Pinned<HashSet<Query, typeof OfCheckQuery>>,
    /** The heights of `stack` where `resolveReturnTypeBeforePredicate` resolves a return type. */
    readonly returnsBeforePredicates: Inline<Pinned<Vec<usize>>>,
    /** `workTrap` if it's set for what was unwound alone. Only an `enter` of what may start over is about that. */
    public trapOfUnwound: u64,
    /** Those whose retry failed. They're rejected until the end of `checkFile`, like the `rejectedExpressions`. */
    readonly deeperThanStack: Pinned<HashSet<Query, typeof OfCheckQuery>>,
    /** `work` of the next `enter` while unwinding. That `enter` takes the slow path (`workTrap`). */
    public unwindWork: u64,
    /** The entries most recently found in `Program.members`, indexed by the low bits of the key. */
    readonly recentMembers: Lasting<RecentMembers[]>,
    /**
     * The most recent final results of `sigParams` and `sigTypeParams`, indexed by the low bits
     * of the signature id.
     */
    readonly recentSigParams: Lasting<[SigId, Lasting<SigParam[]>][]>,
    readonly recentSigTypeParams: Lasting<[SigId, Lasting<TypeId[]>][]>,
    /** The most recent results of `typeParam`, indexed by the low bits of the type parameter's number. */
    readonly recentTypeParams: Lasting<[[FileId, TypeParamId], TypeId][]>,
    /**
     * The most recent results of `stepsOfSigMapper` for functions with type parameters, indexed by the low bits of
     * the mapper id.
     */
    readonly recentSteps: Lasting<[[FileId, FnId, MapperId], [MapperId, MapperId] | null][]>,
    readonly checkedLeaves: Inline<Pinned<CheckedLeaves>>,
    /** The tainted frame that `leave` popped last, for `cacheProvisionally`. */
    public leftFrame: QueryFrame | null,
    /** See check/unlisted_intersections.rs. */
    public unlistedIntersections: Pinned<UnlistedIntersections>,
    /** `Some`: the next call of `related` answers a question of `aot::Queries`, which no check of the program asks, with this much `relationCount`. */
    public relationEntriesForQuery: i32 | null,
    /** The last file of a build in which `checkFile` found an early error. */
    public fileWithEarlyError: FileId | null,
    /** The first of those errors in the text: its message, and the offset where it starts. */
    public firstEarlyError: [Pinned<Buf>, u32],
    /** The output `getDeclarationDiagnostics` leaves for `checked`. */
    public declarationFile: Pinned<Buf> | null,
    /**
     * `reparseTopLevelAwait`: the statements of that file that end up in an await context. Sorted.
     * Computed on first use.
     */
    public reparsedForAwait: Pinned<Vec<StmtId>> | null,
    /**
     * The diagnostics `resolveCall` has just reported. `resolvedSignature` takes them, and stores
     * them only together with the entry of `calls`.
     */
    public callResolutionErrors: Pinned<Records<Reported>> | null,
    readonly decoratorsInProgress: Inline<Pinned<Records<DecoratorInProgress>>>,
    readonly decoratorSignaturesInProgress: Inline<Pinned<Vec<[FileId, DecoratorOwner]>>>,
    public flowMemo: FlowMemo,
    public aotAnswers: Pinned<KeptAnswers>,
    /** The derived parts of conditional and mapped types, and the aliases of types. */
    public links: Pinned<TypeLinks>,
    public emitResolverLinks: Pinned<EmitResolverLinks>,
    /** See `shortcuts::task_fact`. */
    readonly taskFacts: Pinned<TypeNumbers>,
    /** `resolvedReducedType` of a union, once the answer for every member is final. */
    readonly reducedUnions: Pinned<TypeNumbers>,
    /** `cachedTypes[CachedTypeKindWidened]` */
    readonly widenedTypes: Pinned<TypeNumbers>,
    /** `resolvedApparentType` of an intersection, where the `this` argument is the intersection itself. */
    readonly apparentTypesOfIntersections: Pinned<TypeNumbers>,
    public activeMappers: Pinned<ActiveMappers>,
    /**
     * The functions whose first check is in progress, see `contextChecked`. They're published to
     * `Program.contextChecked`, for every thread, only together with the results of the first check.
     * A thread that found one without the other would continue without doing its own first check.
     */
    readonly contextChecking: Pinned<ContextChecks>,
    /** The entries most recently read from or written to `Program.instantiations`. */
    readonly recentInstantiations: Inline<Pinned<Recent>>,
    public typeParametersIn: Pinned<TypeParametersIn>,
    /** The entries most recently read from or written to `Program.composed`. */
    readonly recentComposed: Inline<Pinned<Recent>>,
    /**
     * The most recent results of `composeByLevels`, and those of `instantiateByLevels` by type and mapper. They aren't
     * in `recentComposed` and `recentInstantiations`, whose readers would get past the limit of depth with them. Both are
     * empty until a member has a deep mapper.
     */
    readonly composedByLevels: Inline<Pinned<Recent>>,
    readonly instantiatedByLevels: Inline<Pinned<Recent>>,
    /** The references that `typeWithThisArgumentEx` made most recently, keyed by the reference and the argument. */
    readonly recentWithThis: Inline<Pinned<Recent>>,
    /** `isConstTypeVariable`, keyed by the type and 1 + the depth. */
    readonly recentConstTypeVariables: Inline<Pinned<Recent>>,
    /** Keyed by a signature and a `relate::DerivedSig`. */
    readonly recentDerivedSigs: Inline<Pinned<Recent>>,
    /** The most recent results of `union` for two types, the lower id first. */
    readonly recentUnions: Inline<Pinned<Recent>>,
    /** The same for `unionUnreduced`, in the order of the arguments. */
    readonly recentUnreducedUnions: Inline<Pinned<Recent>>,
    readonly stack: Inline<Pinned<Vec<Query>>>,
    readonly nearestResolutions: Inline<Pinned<Vec<[u64, u32]>>>,
    readonly stackIndex: Inline<Pinned<StackIndex>>,
    /** One per entry of `stack`. */
    readonly frames: Inline<Pinned<Vec<QueryFrame>>>,
    /**
     * The patterns whose implied type is being computed as the contextual type of their
     * initializer, and the stack depth when that began.
     */
    readonly contextualBindingPatterns: Inline<Pinned<Vec<[FileId, PatId, usize]>>>,
    /** The interfaces for which `hasThisType` is in progress. */
    readonly thisTypesInProgress: Inline<Pinned<Vec<Sym>>>,
    /**
     * The `getResolvedMembersOrExportsOfSymbol` calls that are binding computed names, with `earlySymbols` in
     * `links[resolutionKind]`. Each entry is the depth of `stack` at that point, the container, and true for
     * the exports. See `isLateBinding`. If `earlySymbols` is nil, only the outermost call has an entry.
     */
    readonly lateBinding: Inline<Pinned<Vec<[usize, Sym, boolean]>>>,
    /**
     * The containers (with true for the exports) for which `getLateBoundSymbol` itself is calling
     * `getMembersOfSymbol` or `getExportsOfSymbol`.
     */
    readonly lateBindingBySymbol: Inline<Pinned<Vec<[Sym, boolean]>>>,
    /**
     * The classes and interfaces whose `declaredMembers` are in place and whose members are being resolved. A request in
     * the meantime resolves the members again, but it doesn't bind their names again.
     */
    readonly declaredNames: Inline<Pinned<Vec<DeclaredNames>>>,
    /** The type whose members are about to be resolved again, for such a request. */
    public resolvingMembersAgain: TypeId | null,
    /** The names `[Symbol.x]` that are being looked up in the type of the global `Symbol`. */
    readonly symbolNamesInProgress: Inline<Pinned<Vec<[FileId, ExprId]>>>,
    /**
     * The `resolveDeclaredMembers` calls that are inside `getMembersOfSymbol`. Each assigns
     * `declaredMembers` once the names are bound. See `getsEarlySymbolsPermanently`.
     */
    readonly declaredMembersInProgress: Inline<Pinned<Vec<Declaring>>>,
    /**
     * `nonExistentProperties`: property accesses whose 2339 message is being printed, with
     * `stack.len()` when printing started.
     */
    readonly reportingNonexistent: Inline<Pinned<Vec<[FileId, ExprId, usize]>>>,
    /** How many queries were in progress at each search for a suggestion, which resolves the aliases in reach of a name. */
    readonly resolvingAliasesInReach: Inline<Pinned<Vec<usize>>>,
    /**
     * The `resolveDeclaredMembers` calls that are inside `getIndexInfosOfSymbol`, with `declaredMembersResolved` set.
     * Each entry is the depth of `stack` at that point (with the `Query.Shape` on top if `resolveObjectTypeMembers`
     * is the caller) and the first member of the declaration whose computed name is some string, number or symbol. The
     * last field is `null` for members that aren't the instance side of a class or interface.
     */
    readonly declaredIndexInfosInProgress: Inline<Pinned<Vec<[usize, FileId, MemberId, Declaring | null]>>>,
    /**
     * The `resolveAnonymousTypeMembers` calls for a class or enum value that are past their first
     * `setStructuredTypeMembers`, so `ObjectFlagsMembersResolved` is set. Each entry is the type's
     * origin, the members assigned so far, and the height of `stack` at that point.
     */
    readonly anonymousMembersInPlace: Inline<Pinned<Vec<[Origin, MembersInPlace, usize]>>>,
    /**
     * The `resolveAnonymousTypeMembers` calls for an instantiated type that are inside
     * `instantiateIndexInfos`, with `ObjectFlagsMembersResolved` set and no members, and the
     * `resolveObjectTypeMembers` calls that are, without that flag.
     */
    readonly indexInfosInInstantiation: Inline<Pinned<Records<IndexInfosInInstantiation>>>,
    /**
     * `t` of each `resolveObjectTypeMembers` call in progress for a reference that is its own `this`, with a flag that's
     * true once a call inside it has assigned the members of `t`.
     */
    readonly referencesInResolution: Inline<Pinned<Vec<[TypeId, boolean]>>>,
    /**
     * The enum declarations that `computeEnumMemberValues` is working on, which have
     * `NodeCheckFlagsEnumValuesComputed`. Each comes with `enumMemberLinks.Get(member).value` of
     * the members reached so far.
     */
    readonly enumValuesInProgress: Inline<Pinned<Vec<[[FileId, EnumId], Pinned<Vec<Evaluated>>]>>>,
    /**
     * The classes and interfaces whose shapes are resolving the members of their base types, by shape key.
     * `resolveObjectTypeMembers` calls `setStructuredTypeMembers` with the declared members before that. The second
     * field is `t` of `resolveObjectTypeMembers`, because only that reference has `ObjectFlagsUnresolvedMembers`.
     */
    readonly inheriting: Inline<Pinned<Vec<[TypeId, TypeId]>>>,
    /** `resolvedBaseTypes` of each class or interface whose base types are being resolved. */
    readonly baseTypesSoFar: Inline<Pinned<Vec<[Sym, Pinned<Vec<TypeId>>]>>>,
    /**
     * The classes and interfaces whose members were resolved while their `getBaseTypes` was in
     * progress. Their `ObjectFlagsMembersResolved` lasts until `getBaseTypes` returns. Each entry
     * is the shape key, the shape, and the index of the entry in `baseTypesSoFar`.
     */
    readonly membersResolvedBeforeBaseTypes: Inline<Pinned<Vec<[TypeId, Resolved, usize]>>>,
    /** The height of `stack` at the innermost `baseTypes` call of `baseTypesInProgress`, or 0. */
    public firstBaseTypesStart: usize,
    /**
     * `t` of each `resolveObjectTypeMembers` call that's inside `getBaseTypes(source)`. When that
     * returns, the call sets `t`'s members and overwrites whatever a request in the meantime has set.
     */
    readonly resolvingAtBaseTypes: Inline<Pinned<Vec<TypeId>>>,
    /**
     * `pushTypeResolution(key, ResolvedBaseConstraint)`. Each entry is the key of a mapped type
     * whose constraint type is being resolved, the height of `stack` at that time, and a flag
     * that's true if a cycle has closed around it (`markCycleFrom`).
     */
    readonly mappedConstraintsInProgress: Inline<Pinned<Vec<[[FileId, TypeNodeId, MapperId], usize, boolean]>>>,
    /**
     * The indices in `stack` of the `MappedProp` frames that were re-entered through what
     * `resolveMappedTypeMembers` resolves before the symbol exists (`typeOfMappedProp`).
     */
    readonly mappedPropsReenteredThroughMembers: Inline<Pinned<Vec<usize>>>,
    /**
     * The calls in the file being checked whose `links.resolvedSignature` was assigned at
     * `maxSerializationLevel`. The errors that `resolveCall` reported in the callee, the type
     * arguments and the arguments were discarded, and nothing checks them again.
     */
    readonly signaturesResolvedWithErrorsDiscarded: Inline<Pinned<Vec<ExprId>>>,
    /**
     * The same for `links.resolvedType` of the expressions in the file being checked that
     * `isCheckedByCheckExpressionCached`.
     */
    readonly expressionsCachedWithErrorsDiscarded: Inline<Pinned<Vec<ExprId>>>,
    /** The start of each error in the file being checked that was discarded at `maxSerializationLevel`. */
    readonly startsOfDiscardedErrors: Inline<Pinned<Vec<u32>>>,
    /** The height of `stack` when each `typeToStringEx` in progress began. */
    readonly printingFloors: Inline<Pinned<Vec<usize>>>,
    /** The height of `stack` when each `getTypePredicateFromBody` in progress began. */
    readonly predicateFloors: Inline<Pinned<Vec<usize>>>,
    /** The calls resolved that way, each with its result, or `null` while it's being resolved. */
    readonly callsResolvedAfresh: Inline<Pinned<Vec<[ExprId, ResolvedCall | null]>>>,
    /**
     * The stack depth at each point where a query was made that TypeScript wouldn't have made
     * there, or not yet. A cycle through such a point may be an artifact of this resolver, so the
     * result is unresolved rather than an error.
     */
    readonly eager: Inline<Pinned<Vec<usize>>>,
    /** The large class that was asked about last, and its members with a private name. */
    public classOfPrivateMembers: [FileId, ClassId],
    public privateMembers: Pinned<HashMap<SemaAtom, MemberId, typeof OfU32>>,
    /** The functions that `adoptedTypeParamsOf` is looking up. */
    readonly adoptingTypeParams: Inline<Pinned<Vec<[FileId, FnId]>>>,
    /** The entries of `eager` that represent the type of a parameter, read before TypeScript requests it. */
    readonly earlyParameters: Inline<Pinned<Vec<usize>>>,
    /** How many parameters of the list being computed reached a limit early, or have a type that isn't assigned yet. */
    public cutParameters: u32,
    /**
     * The entries of `eager` that represent the value assigned on the back edge of a loop in
     * progress. TypeScript requests that value there as well, so a cycle through it is an error.
     */
    readonly loopValues: Inline<Pinned<Vec<usize>>>,
    /** The height of `stack` at each request of `getNonCircularReturnTypeOfSignature` in progress. */
    readonly nonCircularReturns: Inline<Pinned<Vec<usize>>>,
    /** How often `any` was read for one of those return types while it was being resolved. */
    public anyReturnsInResolution: u64,
    /** The comparisons in progress that have requested one of them. */
    readonly comparisonsWaitingForReturns: Inline<Pinned<Vec<Key>>>,
    /** The height of `stack` at each request of `hasArrayOrTypeTypeConstraint` in progress. */
    readonly arrayOrTupleConstraintRequests: Inline<Pinned<Vec<usize>>>,
    /**
     * The `getObjectTypeInstantiation` calls on mapped types that missed the cache on their key
     * and haven't assigned `instantiations[key]` yet.
     */
    readonly mappedInstantiationsInProgress: Inline<Pinned<Vec<MappedInstantiation>>>,
    /**
     * The stale entries on `typeResolutions` above a resolution in progress.
     * `getTypeOfVariableOrParameterOrPropertyWorker` returns the type of `module` or `exports`
     * without `popTypeResolution`, so every resolution around it pops the entry above its own and
     * leaves its own behind. Listed from the bottom. Each entry is the height of `stack` below it
     * and `!result`. Each has its property (`typeResolutionHasProperty`).
     */
    readonly staleResolutions: Inline<Pinned<Vec<[usize, boolean]>>>,
    /**
     * The expressions of JavaScript files for which `checkExpressionCached` has stored a type in a
     * cycle that's in progress, with the serial of their frame. This checker checks them again
     * instead, which gives the same type unless an alias gets another one (`reassign_type_of_alias`).
     */
    public cachedInCycles: Pinned<HashMap<FileId, Pinned<Vec<[u64, CachedInCycle, TypeId]>>, typeof OfFileId>>,
    /**
     * The functions whose return type is being resolved and whose body `getTypePredicateFromBody` has checked where that
     * resolution isn't found.
     */
    public checkedForPredicates: Pinned<HashSet<[FileId, FnId], typeof OfFileIdAndFnId>>,
    /**
     * The aliases in JavaScript files whose type was once provisional. `getTypeOfAlias` assigned that type, so it
     * doesn't resolve them again.
     */
    readonly provisionalAliases: Pinned<HashSet<Sym, typeof OfSym>>,
    readonly contextual: Pinned<PushedContextualTypes>,
    /** Empty maps that `setRecheckedAside` reuses. */
    readonly spareRechecked: Inline<
      Pinned<
        Vec<
          [
            Pinned<HashMap<[FileId, ExprId], TypeId, typeof OfFileIdAndExprId>>,
            Pinned<HashMap<[FileId, PropId], TypeId, typeof OfFileIdAndPropId>>,
          ]
        >
      >
    >,
    /** `inferenceContextInfos` */
    readonly inferenceContexts: Inline<Pinned<Vec<InferenceContextInfo>>>,
    readonly recentWalksOutwards: Inline<Pinned<Recent>>,
    readonly recentContextSensitiveLiterals: Inline<Pinned<Recent>>,
    public contextSensitivityDepth: u32,
    /**
     * `ObjectFlagsUnresolvedMembers`. `resolveObjectTypeMembers` calls `setStructuredTypeMembers` with the members
     * that the class or interface declares before it instantiates the base types. A request for the type reference's
     * members in the meantime finds no inherited members. With `class C<T extends B> extends B<T["p"]>` and `R` =
     * `C<R>`, `R["p"]` is `unknown` there, and the base type of `R` is `B<unknown>` from then on.
     *
     * Here all references share the declared type's members, and the instantiated base type is
     * `compose(first, second)`, where `first` is the mapper of an inherited member and `second` is
     * the mapper of the reference's members. There's one entry per `compose` in progress:
     * `second`, and the height of `frames` when it began.
     */
    readonly unresolvedMembers: Inline<Pinned<Vec<[MapperId, u32]>>>,
    /**
     * Only in a task that commits. The keys of the `instantiateCached` calls in progress that missed the
     * cache, and the types of the `getLiteralTypeFromProperties` calls in progress. Of two calls with the
     * same key, the outer one stores last and its entry wins, so the inner one doesn't write immediately.
     */
    readonly instantiationsInProgress: Inline<Pinned<Vec<[TypeId, MapperId]>>>,
    /** Outermost first. Kept while `leavesDepthLimitUnreported`. */
    readonly instantiationChain: Inline<Pinned<Vec<[TypeId, MapperId]>>>,
    /** `computeRefusedInstantiations` */
    readonly refusedInstantiations: Inline<Pinned<Vec<[TypeId, MapperId]>>>,
    /** `leaveDepthLimitUnreported` */
    public leavesDepthLimitUnreported: boolean,
    /** `withQueries` is in progress. */
    public answersLowering: boolean,
    /**
     * Nobody holds what is found against tsgo's list, TS2563 least of all: a walk of the flow need not go as deep as tsgo's. So while `withQueries` is in
     * progress, and where a build checks a file whole.
     */
    public readsTypesAlone: boolean,
    /** `isRecursiveConditional` */
    public recursiveConditionals: Pinned<HashMap<[FileId, TypeNodeId], boolean, typeof OfFileIdAndTypeNodeId>>,
    /** `computeRefusedInstantiations` */
    public refusedInstantiationsTried: Pinned<HashSet<[TypeId, MapperId], typeof OfTypesTypeIdAndMapperId>>,
    /** `computeRefusedInstantiations` */
    public instantiationsSpentOnRefused: u64,
    readonly cyclesEntered: Inline<Pinned<Vec<Query>>>,
    public recordsCyclesEntered: boolean,
    readonly keysOfPropertiesInProgress: Inline<Pinned<Vec<TypeId>>>,
    readonly freeRelaters: Inline<Pinned<Vec<Pinned<Relater>>>>,
    /** Each equals `Inference::for_params(&[], None)`. They're swapped in for an inference that's taken out. */
    readonly spareInferences: Inline<Pinned<Vec<Pinned<Inference>>>>,
    /** What the next probe of `areVariancesOrderIndependent` reuses. */
    public spareOfProbes: Pinned<Spare> | null,
    readonly variancesInProgress: Inline<Pinned<Vec<Sym>>>,
    readonly unfinishedMeasurements: Inline<Pinned<Vec<UnfinishedMeasurement>>>,
    public lastMeasurementCycle: MeasurementCycle,
    public hasUncommittedMeasurementCycle: boolean,
    readonly variancesAwaitingCommit: Inline<Pinned<Vec<[Sym, Bytes]>>>,
    /** The entries cached since the outermost `variancesWorker` call on the stack began. */
    readonly variancesMeasured: Inline<Pinned<Vec<[Sym, Bytes]>>>,
    /** How many of `variancesMeasured`, from the first, ended before a measurement in progress was crossed. */
    public measuredBeforeCrossing: usize,
    /** `measurementsCrossed` when the outermost `variancesWorker` call on the stack began. */
    public crossedBeforeMeasuring: u64,
    /**
     * The computed names of `task.file` whose expression `GetConstantValue` was the first to
     * check. `checkExpressionCached` has then assigned the `links.resolvedType` that
     * `checkComputedPropertyName` tests before it checks and reports.
     */
    readonly cachedByEmit: Inline<Pinned<Vec<ExprId>>>,
    /** The diagnostics reported for the queries in progress, and with none in progress. See `sink`. */
    readonly reported: Inline<Pinned<Records<Reported>>>,
    /** The intersections being tested for being uninhabited. */
    readonly neverInProgress: Inline<Pinned<Vec<TypeId>>>,
    /** See check/class_members_by_name.rs. */
    public classMembersByName: Pinned<ClassMembersByName>,
    /** The height of `stack` at which `isEmptyIntersection` began, for each one in progress. */
    readonly neverInProgressFrom: Inline<Pinned<Vec<usize>>>,
    /** The height of `stack` at which the worker of each `inferReverseMappedType` in progress began. */
    readonly reverseMappedInferencesFrom: Inline<Pinned<Vec<usize>>>,
    /**
     * The mapped type nodes whose keys' constraints `getTypeFromMappedTypeNode` is resolving, each
     * with the height of `stack` when that began.
     */
    readonly mappedTypeNodesInProgress: Inline<Pinned<Vec<[usize, [FileId, TypeNodeId]]>>>,
    /**
     * The type parameters whose `resolvedDefaultType` is `resolvingDefaultType`, each with the height
     * of `stack` when that began. The flag is true once it has become `circularConstraintType`.
     */
    readonly defaultsInProgress: Inline<Pinned<Vec<[TypeId, usize, boolean]>>>,
    /**
     * The type references for which `getSingleBaseForNonAugmentingSubtype` has set
     * `ObjectFlagsIdenticalBaseTypeCalculated` and hasn't returned, each with the height of `stack` when that began.
     */
    readonly identicalBaseTypesInProgress: Inline<Pinned<Vec<[TypeId, usize]>>>,
    /** The mapped types with an `as` clause for which `isGenericMappedType` is in progress. */
    readonly genericMappedTypesInProgress: Inline<Pinned<Vec<[FileId, TypeNodeId]>>>,
    /** `stackInUse` when the first of them began. */
    public stackBelowGenericMappedTypes: int,
    /** The ones for which it hit the `instantiationCount` limit since `checkFile` began. */
    readonly genericMappedTypesCutShort: Inline<Pinned<Vec<TypeId>>>,
    /** The type references whose members have been requested while their type arguments are being resolved. */
    readonly circularTypeArguments: Inline<Pinned<Vec<TypeId>>>,
    /** The mapped types whose constraint types, which contain an object type, `isGenericMappedType` is testing. */
    readonly mappedTypesWithObjectKeys: Inline<Pinned<Vec<TypeId>>>,
    /**
     * The `stack` of `getResolvedBaseConstraint`: the recursion identities of the nested
     * constraint computations in progress.
     */
    readonly constraintStack: Inline<Pinned<Vec<[u8, u32, u32]>>>,
    /** The instantiation expressions whose error is being printed. */
    readonly instantiationExpressionsInError: Inline<Pinned<Records<InstantiationExpressionInError>>>,
    /**
     * The types whose `Query.Constraint` is in flight and was marked at a rejected `enter`.
     * `pushTypeResolution` marks every entry from the start of the cycle to the top of the stack.
     * The frame's `leave` removes the type and stores the flag.
     */
    readonly constraintsMarkedCircular: Inline<Pinned<Vec<TypeId>>>,
    /**
     * The type parameters whose constraint this task has found to be circular, each with
     * `c.currentNode` at that moment. `null` under `eager`, or in a check after `checkSourceFile`.
     */
    readonly circularConstraintOrigins: Inline<Pinned<Vec<[TypeId, CurrentNode | null]>>>,
    /**
     * The deferred type references for which `resolveTypeArguments` is in
     * `c.instantiateTypes(typeArguments, d.mapper)`, outermost first. A reference can appear many
     * times, because no `Query` is in flight at that point (`popTypeResolution` has already run).
     */
    readonly typeArgumentsInInstantiation: Inline<Pinned<Vec<TypeId>>>,
    /** `getControlFlowContainer` for the children of these expressions and statements. */
    public containersInside: Pinned<HashMap<[FileId, Passed], Container, typeof OfU32AndErrorsPassed>>,
    /** `enclosingFn` for the children of these expressions and statements. */
    public fnsAround: Pinned<HashMap<[FileId, Passed], FnId | null, typeof OfU32AndErrorsPassed>>,
    /** `thisContainerFrom` these nodes, where an arrow function is a container. */
    public thisContainersAround: Pinned<HashMap<[FileId, Node], Node, typeof OfFileIdAndSemaNodeNode>>,
    /**
     * `work` and `from` of each call of `markTaintedByPatternFrom` and `taintFrom`, in order.
     * An event is dropped when a later one has a lower or equal `from`, so `from` increases and
     * the length is bounded by the depth of `stack`. See `lowestTaintSince`.
     */
    readonly taintEvents: Inline<Pinned<Vec<[u64, u32]>>>,
    public queriesSeenToAllowCaching: u64,
    public queryThatForbidsCaching: [usize, u64],
    /**
     * `flowAnalysisDisabled`: the files for which it's set, in the order it was set. There's more than
     * one if a query from a file that's too long reaches another file that's too long. Only
     * `checkBlock` restores it, so after a reference outside any function or module block it stays set
     * for the rest of the file. In tsgo it applies to every reference, including one in another file
     * that a query reaches in the meantime, whose `errorType` then ends up in what the query stores.
     */
    readonly flowAnalysisDisabled: Inline<Pinned<Vec<FileId>>>,
    /** The constants whose initializers `evaluateEntity` is evaluating. */
    public constantsInEvaluation: Pinned<HashSet<[FileId, VarDeclId], typeof OfFileIdAndVarDeclId>>,
    /** What `evaluate` has found for the initializer of a constant, and whether that was for a build. */
    public evaluatedInitializers: Pinned<HashMap<[FileId, VarDeclId, boolean], Evaluated, typeof OfU32AndU32AndBoolean2>>,
    /**
     * How often `evaluate` has met something that it may answer differently another time: a constant or an enum whose
     * evaluation was in progress, an error that it reported, the end of the stack.
     */
    public evaluationsOfTheMoment: u32,
    /** `callsAmongAssignmentsOfSymbol`, by the address of a permanent list of declarations. */
    public callsAmongAssignments: Pinned<HashMap<Sym, Pinned<Vec<[FileId, ExprId]>>, typeof OfSym>>,
    /** The unions whose members are being awaited. */
    readonly awaiting: Inline<Pinned<Vec<TypeId>>>,
    /** `Checked.unusedPrivateMembers` of the file being checked. */
    readonly unusedPrivateMembers: Inline<Pinned<Vec<[Sym, u32]>>>,
    /** `Checked.unusedImports` of the file being checked. */
    readonly unusedImports: Inline<Pinned<Vec<UnusedImport>>>,
    /** The imports of later files that `trackedNames` refers to, since the last commit. */
    public importsReferencedInLaterFiles: Pinned<HashSet<Sym, typeof OfSym>>,
    /** The contexts of the unions being widened. A `*WideningContext` is an index into it. */
    readonly wideningContexts: Inline<Pinned<Records<WideningContext>>>,
    /**
     * The keys of the entries whose request has reported something that a frame in progress may
     * still drop, each with `work` at that time, in that order (`settleIterationRequests`).
     */
    readonly reportedIterationRequests: Inline<Pinned<Vec<[u64, [TypeId, u8]]>>>,
    /**
     * The calls of immediately invoked function expressions whose arguments are being checked to
     * type the parameters.
     */
    readonly iifeResolving: Inline<Pinned<Vec<[FileId, ExprId]>>>,
    /**
     * The loops in progress, for any walk (`flowLoopStack`): the loop, the reference, its declared
     * and its initial type, the antecedent types collected so far, and the depth of `stack` when
     * the pass began.
     */
    readonly flowLoops: Inline<Pinned<Records<FlowLoop>>>,
    /**
     * The types for which a reverse mapped type inference is in progress, each with its push number. See
     * `isAtLeastAsNew`.
     */
    readonly reverseMappedSourceStack: Inline<Pinned<Vec<[TypeId, u32]>>>,
    readonly reverseMappedTargetStack: Inline<Pinned<Vec<[TypeId, u32]>>>,
    /**
     * The class expressions that have two entries in `deferredNodes`, the first for their type
     * parameters. The flag is true once `checkDeferredNodes` has reached the first.
     */
    readonly deferredTypeParameters: Inline<Pinned<Vec<[ExprId, boolean]>>>,
    /** The identifiers that `getResolvedSymbol` couldn't resolve, held until `reportUnresolvedIdentifiers`. */
    readonly unresolvedIdentifiers: Inline<Pinned<Vec<[FileId, ExprId, SemaAtom]>>>,
    /** Entries of `Log.nodeKeys`. See the function of the same name. */
    readonly withheldUntilTheFileEnds: Inline<Pinned<Vec<[u32, u32, u32]>>>,
    /** The ones for which `resolveAlias` is in progress. */
    readonly aliasTargetsInProgress: Inline<Pinned<Vec<Sym>>>,
    /**
     * The file `resolveAliasesInReach` was last called for in this visit, its `unresolvedUntil` and its
     * `firstMarksOfMissing`.
     */
    public aliasesOfProperties: [FileId, u32, Pinned<Vec<[Sym, u32]>>],
    /** The file being checked, and whether it has an `import a = b.c`. */
    public hasImportEquals: [FileId, boolean],
    /**
     * `deferredDiagnosticCallbacks`: the declarations for which `checkWeakMapSetCollision` or
     * `checkReflectCollision` is deferred. The other callbacks are in `reported`
     * (`Reported.deferred`).
     */
    readonly deferredDiagnostics: Inline<Pinned<Vec<Node>>>,
    /** `renamedBindingElementsInTypes` */
    readonly renamedBindingElementsInTypes: Inline<Pinned<Vec<PatPropId>>>,
    /**
     * The expressions in the file being checked whose parent's check returned before reaching
     * them, each with the start of its node: initializers and computed property names
     * (`checkVariableLikeDeclaration`), operands of `yield` (`checkYieldExpression`). Such an
     * expression is checked only if the type of a declaration is computed from it.
     */
    readonly unvisitedExprs: Inline<Pinned<Vec<[u32, ExprId]>>>,
    /**
     * The initializers in the parameters of functions without a body that `getTypeFromBindingElement`
     * has checked. `checkExpressionWithContextualType` doesn't store a type, and with a type parameter in scope nothing
     * else does either.
     */
    readonly checkedWithContextualType: Inline<Pinned<Vec<[FileId, ExprId]>>>,
    /**
     * `getContextualSignature` as `contextuallyCheckFunctionExpressionOrObjectLiteralMethod` got it, before the
     * inference context instantiates it, for the functions for which `contextualParamTypeAtCheck` is requested.
     */
    readonly contextualSignaturesAtCheck: Inline<Pinned<Vec<[[FileId, FnId], SigId]>>>,
    /**
     * The indices in `stack` of the parameters whose type `assignParameterType` is computing. It doesn't
     * push a type resolution, so a cycle through such a parameter's initializer isn't the parameter's cycle.
     */
    readonly assignedParameters: Inline<Pinned<Vec<usize>>>,
    /** Those that have no contextual type. */
    readonly assignedFromDeclarations: Inline<Pinned<Vec<usize>>>,
    /** What the frame with this `serial` had reported before `leave` dropped it. See `logReportedInCycle`. */
    public reportedInCycle: [u64, Pinned<Records<Reported>>],
    /**
     * The patterns of the parameters whose `links.resolvedType` is `unknown` while
     * `assignParameterType` computes the type of the pattern to replace it.
     */
    readonly assignedUnknown: Inline<Pinned<Vec<[FileId, PatId]>>>,
    /**
     * The functions whose first check isn't published because a frame in progress is tainted, with the index and
     * serial of the lowest such frame. tsgo sets `NodeCheckFlagsContextChecked` and assigns the parameter types no
     * matter what's in progress. So until that frame is popped, the function counts as checked, with that signature.
     */
    readonly contextCheckedUnder: Inline<Pinned<Vec<[usize, u64, [FileId, FnId], [SigId | null, boolean], TypeId | null]>>>,
    /**
     * The function whose body is checked before `assignContextualParameterTypes`. See
     * `isCheckedBeforeFailedCall`.
     */
    public functionWithoutParameterTypes: [FileId, FnId] | null,
    /** The functions whose `this` parameter `typeOfThisParameter` or `sigThisParameter` is computing. */
    readonly thisParametersInProgress: Inline<Pinned<Vec<[FileId, FnId]>>>,
    /** The function expressions whose `this` parameter is `any` because nothing says what it is. */
    readonly thisParametersWithoutContext: Pinned<HashSet<[FileId, FnId], typeof OfFileIdAndFnId>>,
    /**
     * `links.resolvedType` of an initializer that `checkExpressionCached` is checking, as assigned
     * by a nested `checkExpressionCached` of the same initializer. Each entry is the index and
     * serial of the outermost visit's frame, and the type. See `checkDeclarationInitializer`.
     */
    readonly initializersResolvedByNestedVisit: Inline<Pinned<Vec<[usize, u64, TypeId]>>>,
    /**
     * Ranges of `stack`: the resolutions of declarations whose initializer
     * `getQuickTypeOfExpression` is evaluating, and those of a `...rest`. See
     * `isFlowLoopVisible`.
     */
    readonly quickInitializers: Inline<Pinned<Vec<[usize, usize]>>>,
    /**
     * `NodeCheckFlagsInCheckIdentifier`: the patterns for which `getNarrowedTypeOfSymbol` is in
     * progress.
     */
    readonly inCheckIdentifier: Inline<Pinned<Vec<[FileId, PatId]>>>,
    /**
     * `resolvedSignature = result`, while `resolveCall` reports the errors of a call that no
     * candidate accepts.
     */
    readonly resolvedMeanwhile: Inline<Pinned<Vec<ResolvedMeanwhile>>>,
    /**
     * `links.resolvedSignature` of a call that's being resolved, assigned by the first resolution
     * nested in the outermost one that returns, if `Program.calls` doesn't accept that result.
     * `getResolvedSignature` returns it instead of the result of each enclosing resolution.
     */
    readonly signaturesResolvedWithin: Pinned<HashMap<[FileId, ExprId], ResolvedCall, typeof OfFileIdAndExprId>>,
    /** The call that was resolved inside itself while `defersCallOfGenericFunction` checked its callee. */
    public signatureResolvedInCallee: [FileId, ExprId] | null,
    /** Those that aren't from a resolution that tsgo doesn't make there. */
    readonly signaturesAssignedWithin: Pinned<HashMap<[FileId, ExprId], ResolvedCall, typeof OfFileIdAndExprId>>,
    /**
     * `signature.resolvedMinArgumentCount` of the signatures whose parameters aren't stored yet, and the `serial` of the
     * outermost frame at that time.
     */
    readonly minArgumentCounts: Pinned<HashMap<SigId, [u64, usize], typeof OfSigId>>,
    /** `sig.resolvedReturnType` of the functions in progress, as a nested resolution has assigned it. */
    readonly returnTypesAssignedWithin: Pinned<HashMap<[FileId, FnId], TypeId, typeof OfFileIdAndFnId>>,
    /** The members of the object literals that nested resolutions of return types have assigned. */
    readonly literalMembersAssignedWithin: Pinned<HashSet<[FileId, PropId], typeof OfFileIdAndPropId>>,
    /** The same for the signatures that aren't the declared signature of a function. */
    readonly signatureReturnTypesAssignedWithin: Pinned<HashMap<SigId, TypeId, typeof OfSigId>>,
    /**
     * The file, start and end of the expressions in which a query was rejected for lack of native
     * stack. See `rejectForLackOfStack`.
     */
    readonly rejectedExpressions: Inline<Pinned<Vec<[FileId, u32, u32]>>>,
    /** The tuple type that `contextualElementAt` looked at last, and its `fixedLength`. */
    public fixedLengthAskedLast: [TypeId, usize] | null,
    readonly fullyMarked: Pinned<FullyMarked>,
    /** Every resolution among these frames is `circular`. See `markCycleFrom`. */
    readonly resolutionsMarkedCircular: Inline<Pinned<RangesInProgress>>,
    /**
     * The position and the serial number of each frame that `hasResult`, in ascending order, and behind them those of
     * frames that are gone.
     */
    readonly framesWithResult: Inline<Pinned<Vec<[u32, u64]>>>,
    /** What becomes an entry of `diagnosticsOfReResolvedCalls` when the outermost resolution returns. */
    readonly errorsOfNestedResolutions: Inline<Pinned<Vec<[FileId, ExprId, Pinned<Records<Reported>>]>>>,
    /**
     * The argument whose generic signature `instantiateTypeWithSingleGenericCallSignature` is
     * instantiating, and the depth of `stack` when it began. `currentNode` is still the argument.
     */
    public instantiatingGenericArgument: [FileId, ExprId, usize] | null,
    /** During declaration emit: the indentation depth of the current line. */
    public declarationIndent: usize | null,
    /** `varianceTypeParameter`: its name. */
    public varianceTypeParameter: SemaAtom,
    /** `autoArrayType` */
    readonly autoArrayType: TypeId,
    /**
     * `c.serializationLevel`: how many `TypeToString` calls are in progress, counting those whose
     * resolutions are made eagerly.
     */
    public serializationLevel: u32,
    /**
     * Whether `addDiagnostic` discards the errors of the first call that resolves the `export =` of `task.file`. `null`
     * before that call.
     */
    public discardsErrorsOfExportEquals: boolean | null,
    public instantiationDepth: u32,
    /** `instantiationCount`: the instantiations computed since the last statement, type node or expression check began. */
    public instantiationCount: u32,
    /** The lowest index in `unresolvedMembers` that had a hit since the innermost `compose` in progress began. */
    public lowestUnresolvedMembersHit: u32,
    /** After `typeArgumentsRelatedTo` returns false, the index of the unrelated pair. */
    public failedTypeArgument: u32,
    /** `conditionalConstraintDepth` */
    public conditionalConstraintDepth: u32,
    /** Nesting depth of the `const ok = test` conditions being inlined. */
    public inlineLevel: u32,
    /** The declared type of the reference that the flow walk in progress narrows. */
    public walkDeclared: TypeId,
    /** How often `resolvedSignature` has returned `anySignature` for a call in `iifeResolving`. */
    public anySignatureReads: u32,
    /** `lastFlowNode`, `lastFlowNodeReachable` */
    public lastFlowNode: [FileId, FlowId, boolean],
    /** `c.currentNode`, as `checkSourceElement` and `checkDeferredNode` set it. See `currentNode`. */
    public currentSourceElement: CurrentNode | null,
    /** `left` of the latest `getTypeOfExpression(left)` of `getContextualTypeForAssignmentExpression`. */
    public requestedAssignmentTarget: [FileId, ExprId] | null,
    /** The type node whose type `precheckTypeNode` is requesting. */
    public lookedAtTypeNode: [FileId, TypeNodeId] | null,
    /** The parameter of one of those, set while `reportOnCircularPat` handles it. */
    public parameterSymbolTakenAsUnresolved: [FileId, ParamId] | null,
    /**
     * `node` of the innermost `getTypeOfExpression` in progress, which is checked under
     * `CheckModeTypeOnly`. See `isCheckedTypeOnly`.
     */
    public typeOnlyNode: [FileId, ExprId] | null,
    /**
     * The call whose arguments `resolveUntypedCall` is checking, if the call was already being
     * resolved and its callee is `any`. See
     * `contextuallyCheckFunctionExpressionOrObjectLiteralMethod`.
     */
    public untypedCallResolvedAgain: [FileId, ExprId] | null,
    /** Where the syntax errors of a file start, sorted. */
    public syntaxErrors: [FileId, Pinned<Vec<u32>>] | null,
    /** `checkMode` of the non-memoized check. See `checkMode`. */
    public modeOfRecheck: CheckMode,
    /** The heights of `stack` where `instantiateTypeWithSingleGenericCallSignature` is requesting the signatures of a type. */
    readonly signatureRequestsForInference: Inline<Pinned<Vec<usize>>>,
    /** The flags that the comparisons in progress have set about the reliability of the variance being computed. */
    public reliability: u8,
    public reverseExpanding: u8,
    /** True if the restrictive instantiation in progress left such a type parameter unchanged. */
    public leftARenamedParamUnchanged: boolean,
    public expected: Requested,
    /**
     * `GetModeForUsageLocation` of `TryGetModuleSpecifierFromDeclaration(enclosingDeclaration)`,
     * while the name of an import or an export is printed.
     */
    public enclosingModuleSpecifierMode: ResolutionMode | null,
    /** The result of `popTypeResolution` for a `Query.Pat`, passed on to the `Query.Symbol` right below it. */
    public poppedForSymbol: boolean | null,
    /** The result of the last `enter`. `leave` and `excessivelyDeep` reset it to `Entered`. */
    public lastEnter: EnterOutcome,
    /**
     * True if the next `withPrinter` isn't a barrier for cycle detection, because it prints when
     * and what tsgo prints.
     */
    public printingClosesCycles: boolean,
    /**
     * True while recreating a message that was dropped along with an uncached result. Its types
     * are printed behind the barrier and don't count as a level. tsgo creates the message once.
     */
    public reprinting: boolean,
    /** True if the last `enter` rejected the query because it's one of TypeScript's own resolutions and is in progress. */
    public foundCycle: boolean,
    /** True if the frame popped by the last `leave` was in a cycle. */
    public leftACycle: boolean,
    /** True if `insertRelation` stores in `relationsOfThisTask`. */
    public storesRelationsPerTask: boolean,
    /** A comparison that answers such a question is in progress, with whatever it evaluates on the way. */
    public isComparingForQuery: boolean,
    public inVarianceComputation: boolean,
    /** True if the next `related` call compares two marker types for `variancesOf`. Consumed on entry. */
    public isMarkerComparison: boolean,
    /**
     * True if the next `related` call is the speculative comparison of `checkTypeRelatedToEx`.
     * See `Relater.storesFailuresLocally`.
     */
    public isTrialComparison: boolean,
    /**
     * Set when a comparison exhausts `Relater.relationCount` (2859). A caller that wants to know clears it before
     * comparing and then puts the old value back, so once it's set outside such a caller it stays set.
     */
    public relationTooComplex: boolean,
    /** `NodeCheckFlagsTypeChecked` of `task.file`: `checkFile` has finished it. */
    public isTypeChecked: boolean,
    /** True while `checkFile` answers the queries that `Emit` makes before the check (`Options.emitsFirst`). */
    public isEmitting: boolean,
    /**
     * True while `checkExpression` runs for `checkExpressionInFlowLoop`, possibly in a file
     * other than the task's. It then records nothing for the end of `checkSourceFile`, which is
     * the file walk's job, and it checks the calls that it visits.
     */
    public isCheckingInFlowLoop: boolean,
    /** True while the declaration transformer runs for a file that was just checked. */
    public isPrintingDeclarations: boolean,
    /** The expressions in progress that `checkExpressionInFlowLoop` checks after their type is computed. */
    readonly flowLoopChecks: Inline<Pinned<Records<FlowLoopCheck>>>,
    /** True if anything in the file being checked is in an ambient context. */
    public hasAmbientContext: boolean,
    /** `saveDeferredDiagnostics` */
    public saveDeferredDiagnostics: boolean,
    /** `withinUnreachableCode` */
    public withinUnreachableCode: boolean,
    /** True if the call that `resolveSignature` is resolving was already being resolved. */
    public isCallReResolved: boolean,
  ) {}

  /** Nothing uses `last` any more. */
  takeRoomsOf(last: Checker): void {
    this.pendingFlows.become(last.pendingFlows);
    this.sharedOnTheWay.become(last.sharedOnTheWay);
    this.spareFlowTypeCaches.become(last.spareFlowTypeCaches);
    this.words.takeRoomOf(last.words);
    this.recentRegularLiterals.slots.takeRoomOf(last.recentRegularLiterals.slots);
    this.flowMemo.typesWithFacts.slots.takeRoomOf(last.flowMemo.typesWithFacts.slots);
    this.reported.takeRoomOf(last.reported);
    this.recentInstantiations.slots.takeRoomOf(last.recentInstantiations.slots);
    this.recentComposed.slots.takeRoomOf(last.recentComposed.slots);
    this.composedByLevels.slots.takeRoomOf(last.composedByLevels.slots);
    this.instantiatedByLevels.slots.takeRoomOf(last.instantiatedByLevels.slots);
    this.recentWithThis.slots.takeRoomOf(last.recentWithThis.slots);
    this.recentConstTypeVariables.slots.takeRoomOf(last.recentConstTypeVariables.slots);
    this.recentDerivedSigs.slots.takeRoomOf(last.recentDerivedSigs.slots);
    this.recentUnions.slots.takeRoomOf(last.recentUnions.slots);
    this.recentUnreducedUnions.slots.takeRoomOf(last.recentUnreducedUnions.slots);
    this.recentWalksOutwards.slots.takeRoomOf(last.recentWalksOutwards.slots);
    this.recentContextSensitiveLiterals.slots.takeRoomOf(last.recentContextSensitiveLiterals.slots);
    this.unionCalls.slots.takeRoomOf(last.unionCalls.slots);
    this.activeMappers.recentMapped.slots.takeRoomOf(last.activeMappers.recentMapped.slots);
    this.activeMappers.mappers.takeRoomOf(last.activeMappers.mappers);
    this.activeMappers.activations.takeRoomOf(last.activeMappers.activations);
    this.unionMembers.facts.takeRoomOf(last.unionMembers.facts);
    this.unionMembers.recent.takeRoomOf(last.unionMembers.recent);
    this.thislessMembers.known.takeRoomOf(last.thislessMembers.known);
    this.typeParametersIn.ranges.takeRoomOf(last.typeParametersIn.ranges);
    this.typeParametersIn.pool.takeRoomOf(last.typeParametersIn.pool);
    this.contextChecking.checks.takeRoomOf(last.contextChecking.checks);
    this.contextChecking.positions.takeRoomOf(last.contextChecking.positions);
    this.contextual.infos.takeRoomOf(last.contextual.infos);
    this.contextual.withTypeVariables.takeRoomOf(last.contextual.withTypeVariables);
    this.deadCode.ranges.takeRoomOf(last.deadCode.ranges);
    this.deadCode.sortedRanges.takeRoomOf(last.deadCode.sortedRanges);
    this.emitResolverLinks = last.emitResolverLinks;
    this.emitResolverLinks.clear();
    this.ownRuns = last.ownRuns;
    this.ownDominators = last.ownDominators;
    this.spareAliasDeclarations.takeRoomOf(last.spareAliasDeclarations);
    this.idsInUse.takeRoomOf(last.idsInUse);
    this.rowsOfDeclaredParameters.takeRoomOf(last.rowsOfDeclaredParameters);
    this.lateBoundMembers.known.takeRoomOf(last.lateBoundMembers.known);
    this.unionCalls.types.takeRoomOf(last.unionCalls.types);
    this.preparedExprs[1].takeRoomOf(last.preparedExprs[1]);
    this.sparePaths.become(last.sparePaths);
    this.spareTypeSets.become(last.spareTypeSets);
    this.spareOverflows.become(last.spareOverflows);
    this.spareInferences.become(last.spareInferences);
    this.flowLoops.become(last.flowLoops);
    this.flowMemo.takeRoomsOf(last.flowMemo);
    this.spareRelationsOfQuery.become(last.spareRelationsOfQuery);
    this.spareRechecked.become(last.spareRechecked);
    this.freeRelaters.become(last.freeRelaters);
    this.neverChecked.takeRoomOf(last.neverChecked);
    this.neverCheckedInLastFile.takeRoomOf(last.neverCheckedInLastFile);
    this.namesOfSmallNumbers.takeRoomOf(last.namesOfSmallNumbers);
    this.lateBoundDeclarations.takeRoomOf(last.lateBoundDeclarations);
    this.permanentlyEarlyBound.takeRoomOf(last.permanentlyEarlyBound);
    this.unpoppedResolutions.takeRoomOf(last.unpoppedResolutions);
    this.circularBeforeParameterSymbol.takeRoomOf(last.circularBeforeParameterSymbol);
    this.writeConstraintsRefusedForSize.takeRoomOf(last.writeConstraintsRefusedForSize);
    this.symbolsWithIdenticalTypeParameters.takeRoomOf(last.symbolsWithIdenticalTypeParameters);
    this.referencedProperties.takeRoomOf(last.referencedProperties);
    this.keysThatNameNoPrivateMember.takeRoomOf(last.keysThatNameNoPrivateMember);
    this.filesWithErrors.takeRoomOf(last.filesWithErrors);
    this.aliasTargetsReported.takeRoomOf(last.aliasTargetsReported);
    this.isDeferredNode.takeRoomOf(last.isDeferredNode);
    this.reportedUnreachableNodes.takeRoomOf(last.reportedUnreachableNodes);
    this.contextCheckedHere.takeRoomOf(last.contextCheckedHere);
    this.resolvedParameterTypes.takeRoomOf(last.resolvedParameterTypes);
    this.listedInUnions.takeRoomOf(last.listedInUnions);
    this.restrictiveInstantiations.takeRoomOf(last.restrictiveInstantiations);
    this.unresolvedRenamedParams.takeRoomOf(last.unresolvedRenamedParams);
    this.prepared.takeRoomOf(last.prepared);
    this.mappedTypesInProgress.takeRoomOf(last.mappedTypesInProgress);
    this.stack.takeRoomOf(last.stack);
    this.nearestResolutions.takeRoomOf(last.nearestResolutions);
    this.frames.takeRoomOf(last.frames);
    this.contextualBindingPatterns.takeRoomOf(last.contextualBindingPatterns);
    this.thisTypesInProgress.takeRoomOf(last.thisTypesInProgress);
    this.lateBinding.takeRoomOf(last.lateBinding);
    this.lateBindingBySymbol.takeRoomOf(last.lateBindingBySymbol);
    this.symbolNamesInProgress.takeRoomOf(last.symbolNamesInProgress);
    this.reportingNonexistent.takeRoomOf(last.reportingNonexistent);
    this.inheriting.takeRoomOf(last.inheriting);
    this.resolvingAtBaseTypes.takeRoomOf(last.resolvingAtBaseTypes);
    this.mappedConstraintsInProgress.takeRoomOf(last.mappedConstraintsInProgress);
    this.mappedPropsReenteredThroughMembers.takeRoomOf(last.mappedPropsReenteredThroughMembers);
    this.signaturesResolvedWithErrorsDiscarded.takeRoomOf(last.signaturesResolvedWithErrorsDiscarded);
    this.expressionsCachedWithErrorsDiscarded.takeRoomOf(last.expressionsCachedWithErrorsDiscarded);
    this.startsOfDiscardedErrors.takeRoomOf(last.startsOfDiscardedErrors);
    this.printingFloors.takeRoomOf(last.printingFloors);
    this.eager.takeRoomOf(last.eager);
    this.earlyParameters.takeRoomOf(last.earlyParameters);
    this.loopValues.takeRoomOf(last.loopValues);
    this.nonCircularReturns.takeRoomOf(last.nonCircularReturns);
    this.comparisonsWaitingForReturns.takeRoomOf(last.comparisonsWaitingForReturns);
    this.arrayOrTupleConstraintRequests.takeRoomOf(last.arrayOrTupleConstraintRequests);
    this.staleResolutions.takeRoomOf(last.staleResolutions);
    this.inferenceContexts.takeRoomOf(last.inferenceContexts);
    this.unresolvedMembers.takeRoomOf(last.unresolvedMembers);
    this.instantiationsInProgress.takeRoomOf(last.instantiationsInProgress);
    this.instantiationChain.takeRoomOf(last.instantiationChain);
    this.refusedInstantiations.takeRoomOf(last.refusedInstantiations);
    this.refusedInstantiationsTried.takeRoomOf(last.refusedInstantiationsTried);
    this.cyclesEntered.takeRoomOf(last.cyclesEntered);
    this.keysOfPropertiesInProgress.takeRoomOf(last.keysOfPropertiesInProgress);
    this.variancesInProgress.takeRoomOf(last.variancesInProgress);
    this.cachedByEmit.takeRoomOf(last.cachedByEmit);
    this.neverInProgress.takeRoomOf(last.neverInProgress);
    this.neverInProgressFrom.takeRoomOf(last.neverInProgressFrom);
    this.reverseMappedInferencesFrom.takeRoomOf(last.reverseMappedInferencesFrom);
    this.defaultsInProgress.takeRoomOf(last.defaultsInProgress);
    this.identicalBaseTypesInProgress.takeRoomOf(last.identicalBaseTypesInProgress);
    this.genericMappedTypesInProgress.takeRoomOf(last.genericMappedTypesInProgress);
    this.genericMappedTypesCutShort.takeRoomOf(last.genericMappedTypesCutShort);
    this.constraintStack.takeRoomOf(last.constraintStack);
    this.constraintsMarkedCircular.takeRoomOf(last.constraintsMarkedCircular);
    this.circularConstraintOrigins.takeRoomOf(last.circularConstraintOrigins);
    this.typeArgumentsInInstantiation.takeRoomOf(last.typeArgumentsInInstantiation);
    this.taintEvents.takeRoomOf(last.taintEvents);
    this.flowAnalysisDisabled.takeRoomOf(last.flowAnalysisDisabled);
    this.constantsInEvaluation.takeRoomOf(last.constantsInEvaluation);
    this.awaiting.takeRoomOf(last.awaiting);
    this.unusedPrivateMembers.takeRoomOf(last.unusedPrivateMembers);
    this.reportedIterationRequests.takeRoomOf(last.reportedIterationRequests);
    this.iifeResolving.takeRoomOf(last.iifeResolving);
    this.reverseMappedSourceStack.takeRoomOf(last.reverseMappedSourceStack);
    this.reverseMappedTargetStack.takeRoomOf(last.reverseMappedTargetStack);
    this.deferredTypeParameters.takeRoomOf(last.deferredTypeParameters);
    this.unresolvedIdentifiers.takeRoomOf(last.unresolvedIdentifiers);
    this.withheldUntilTheFileEnds.takeRoomOf(last.withheldUntilTheFileEnds);
    this.aliasTargetsInProgress.takeRoomOf(last.aliasTargetsInProgress);
    this.deferredDiagnostics.takeRoomOf(last.deferredDiagnostics);
    this.renamedBindingElementsInTypes.takeRoomOf(last.renamedBindingElementsInTypes);
    this.unvisitedExprs.takeRoomOf(last.unvisitedExprs);
    this.checkedWithContextualType.takeRoomOf(last.checkedWithContextualType);
    this.contextualSignaturesAtCheck.takeRoomOf(last.contextualSignaturesAtCheck);
    this.assignedParameters.takeRoomOf(last.assignedParameters);
    this.assignedUnknown.takeRoomOf(last.assignedUnknown);
    this.contextCheckedUnder.takeRoomOf(last.contextCheckedUnder);
    this.thisParametersInProgress.takeRoomOf(last.thisParametersInProgress);
    this.thisParametersWithoutContext.takeRoomOf(last.thisParametersWithoutContext);
    this.initializersResolvedByNestedVisit.takeRoomOf(last.initializersResolvedByNestedVisit);
    this.quickInitializers.takeRoomOf(last.quickInitializers);
    this.inCheckIdentifier.takeRoomOf(last.inCheckIdentifier);
    this.rejectedExpressions.takeRoomOf(last.rejectedExpressions);
    this.framesWithResult.takeRoomOf(last.framesWithResult);
  }

  /**
   * Returns `work`'s result, plus a `Stored` if it may go in a memo table. That requires the
   * result to be final, and that recomputing it wouldn't raise any of the flags that relations,
   * unions and intersections raise for their callers.
   */
  runMemoizable<T_>(work: (a: Checker) => T_): [T_, Stored | null] {
    "use inline";
    const begun = this.beginMemoizable();
    return [work(this), this.endMemoizable(begun)];
  }

  /** `runMemoizable` split in two, for work that isn't a single call. Pairs can nest. */
  beginMemoizable(): Memoizable {
    const scope = beginScope(this);
    const old = this.relationTooComplex;
    this.relationTooComplex = false;
    const oldReliability = this.reliability;
    this.reliability = 0;
    return new Memoizable(scope, old, oldReliability);
  }

  endMemoizable(begun: Memoizable): Stored | null {
    const raisesNoFlag = !this.relationTooComplex && this.reliability === 0;
    this.relationTooComplex ||= begun.tooComplex;
    this.reliability |= begun.reliability;
    const endScope = endScopeByCounters(this, begun.scope);
    const stored = endScope instanceof ThrownTaskOpen ? null : endScope;
    return stored !== null && raisesNoFlag ? stored : null;
  }

  /**
   * True for the types `getDefinitelyFalsyPartOfType` returns unchanged, except `any` and
   * `unknown`. `NaN` isn't one of them.
   */
  isDefinitelyFalsy(ty: TypeId): boolean {
    // `void`, and `undefined` and `null` of any kind.
    const it = data(this, ty).it;
    if (isNullish(this, ty)) return true;
    switch (it.kind) {
      case TypeDataKind.BoolLit:
        return !it.value;
      case TypeDataKind.StringLit:
        return it.value === atomEmpty;
      case TypeDataKind.EnumLit:
        if (it.value.kind === EnumValueKind.String) return it.value.value === atomEmpty;
        if (it.value.kind === EnumValueKind.Number) {
          const bits = it.value.value;
          return floatOf(bits) === 0;
        }
        break;
      case TypeDataKind.NumberLit:
        return floatOf(it.bits) === 0;
      case TypeDataKind.BigIntLit: {
        const text = it.text;
        return atoms(this)
          .bytes(text)
          .every(x => x === ch("0") || x === ch("n"));
      }
    }
    return false;
  }

  /**
   * `hasTypeFacts(ty, TypeFactsFalsy)`. `never` has no facts. Without strictNullChecks every
   * other type has this fact.
   */
  canBeFalsy(ty: TypeId): boolean {
    return this.hasTypeFacts(ty, FALSY);
  }

  /** `hasTypeFacts(ty, TypeFactsTruthy)` */
  canBeTruthy(ty: TypeId): boolean {
    return this.hasTypeFacts(ty, TRUTHY);
  }

  /** `hasTypeFacts(ty, TypeFactsEQUndefinedOrNull)` */
  canBeNullish(ty: TypeId): boolean {
    return this.hasTypeFacts(ty, EQ_UNDEFINED_OR_NULL);
  }

  /** `hasTypeFacts(ty, TypeFactsIsUndefined)` */
  isPossiblyUndefined(ty: TypeId): boolean {
    return this.hasTypeFacts(ty, IS_UNDEFINED);
  }

  /** `hasTypeFacts(ty, TypeFactsEQUndefined)` */
  canEqualUndefined(ty: TypeId): boolean {
    return this.hasTypeFacts(ty, EQ_UNDEFINED);
  }

  /** `getTypeWithFacts(ty, TypeFactsNEUndefined)` */
  typeWithNeUndefined(ty: TypeId): TypeId {
    return this.typeWithFacts(ty, NE_UNDEFINED);
  }

  /**
   * `extractDefinitelyFalsyTypes`. Returns `ty`'s falsy values: `""` for `string`, nothing for
   * an object or a type parameter.
   */
  definitelyFalsyPart(ty: TypeId): TypeId {
    return mapType(this, ty, (c, m) => {
      const it = data(c, m).it;
      switch (it.kind) {
        case TypeDataKind.Intrinsic:
          switch (it.value) {
            case Intrinsic.String:
              return stringLiteral(c, atomEmpty, false);
            case Intrinsic.Number:
              return numberLiteral(c, 0, false);
            case Intrinsic.BigInt: {
              const zero = atoms(c).intern(letters("0"));
              return intern(c, new Held({ kind: TypeDataKind.BigIntLit, text: zero, negative: false, fresh: false }));
            }
            case Intrinsic.Any:
            case Intrinsic.Error:
            case Intrinsic.Auto:
            case Intrinsic.IntrinsicMarker:
            case Intrinsic.NonInferrableAny:
            case Intrinsic.Unknown:
            case Intrinsic.Unresolved:
              return m;
          }
          break;
        case TypeDataKind.UnresolvedName:
          return m;
      }
      if (c.isDefinitelyFalsy(m)) return m;
      return TYPE_ID_NEVER;
    });
  }

  /** `removeDefinitelyFalsyTypes` */
  removeDefinitelyFalsy(ty: TypeId): TypeId {
    return this.typeWithFacts(ty, TRUTHY);
  }

  /** `getTypeFacts`. Returns the facts in `mask` that `ty` has. */
  typeFacts(ty: TypeId, mask: u32): u32 {
    "use inline";
    return (this.typeFactsWorker(ty, mask) & mask) >>> 0;
  }

  /** `hasTypeFacts` */
  hasTypeFacts(ty: TypeId, mask: u32): boolean {
    return this.typeFacts(ty, mask) !== 0;
  }

  /** `getTypeFactsWorker`. Only the facts in `mask` have to be correct. */
  typeFactsWorker(ty: TypeId, mask: u32): u32 {
    // Its constraint is circular.
    if (isStackLow(this)) return OF_UNKNOWN;
    const strict = this.p.files.options.strictNullChecks;
    // A deferred type uses its constraint, and so does an intersection. A template literal type
    // that references no type parameter is its own constraint.
    const ty2 =
      isDeferred(this, ty) || isIntersection(this, ty) || (isInstantiable(this, ty) && hasTypeVariables(this, ty))
        ? (baseConstraintOf(this, ty) ?? TYPE_ID_UNKNOWN)
        : ty;
    const it = data(this, ty2).it;
    let value: SemaAtom;
    let bits: u64;
    arm6: {
      arm5: {
        arm4: {
          arm3: {
            arm2: {
              arm: {
                switch (it.kind) {
                  case TypeDataKind.Intrinsic:
                    switch (it.value) {
                      case Intrinsic.String:
                        break arm;
                      case Intrinsic.Number:
                        break arm3;
                      case Intrinsic.BigInt: {
                        const truthy = TRUTHY;
                        const falsy = !strict ? LOOSE : FALSY;
                        return (OF_BIGINT | truthy | falsy) >>> 0;
                      }
                      case Intrinsic.Void:
                        return OF_VOID;
                      case Intrinsic.Undefined:
                      case Intrinsic.Missing:
                      case Intrinsic.UndefinedWidening:
                        return OF_UNDEFINED;
                      case Intrinsic.Null:
                      case Intrinsic.NullWidening:
                        return OF_NULL;
                      case Intrinsic.Symbol:
                        break arm5;
                      case Intrinsic.Object:
                        break arm6;
                      case Intrinsic.Never:
                      case Intrinsic.SilentNever:
                      case Intrinsic.UnreachableNever:
                      case Intrinsic.ImplicitNever:
                      case Intrinsic.UniqueLiteral:
                        return 0;
                    }
                    break;
                  case TypeDataKind.StringMapping:
                    break arm;
                  case TypeDataKind.StringLit:
                    value = it.value;
                    break arm2;
                  case TypeDataKind.EnumLit:
                    if (it.value.kind === EnumValueKind.String) {
                      value = it.value.value;
                      break arm2;
                    }
                    if (it.value.kind === EnumValueKind.Number) {
                      bits = it.value.value;
                      break arm4;
                    }
                    break;
                  case TypeDataKind.Template: {
                    const truthy = TRUTHY;
                    const falsy = !strict ? LOOSE : 0;
                    return (OF_STRING | truthy | falsy) >>> 0;
                  }
                  case TypeDataKind.Enum:
                    break arm3;
                  case TypeDataKind.NumberLit:
                    bits = it.bits;
                    break arm4;
                  case TypeDataKind.BigIntLit: {
                    const isZero = this.isDefinitelyFalsy(ty2);
                    const truthy = !isZero ? TRUTHY : 0;
                    const falsy = !strict ? LOOSE : isZero ? FALSY : 0;
                    return (OF_BIGINT | truthy | falsy) >>> 0;
                  }
                  case TypeDataKind.BoolLit: {
                    const value = it.value;
                    const truthy = value ? TRUTHY : 0;
                    const falsy = !strict ? LOOSE : !value ? FALSY : 0;
                    return (OF_BOOLEAN | truthy | falsy) >>> 0;
                  }
                  case TypeDataKind.UniqueSymbol:
                    break arm5;
                  case TypeDataKind.EvolvingArray:
                    break arm6;
                  case TypeDataKind.Union: {
                    const parts = it.value;
                    return this.factsOfUnion(ty2, parts, mask);
                  }
                  case TypeDataKind.Intersection: {
                    const parts = it.value;
                    // `getIntersectionTypeFacts`: next to a primitive, object types are tags.
                    const ignoreObjects = maybeTypeOfKind(this, ty2, PRIMITIVE);
                    let ored: u32 = 0;
                    let anded: u32 = ALL;
                    for (const p of parts) {
                      if (!(ignoreObjects && isObjectType(this, p))) {
                        const f = this.typeFactsWorker(p, mask);
                        ored = (ored | f) >>> 0;
                        anded = (anded & f) >>> 0;
                      }
                    }
                    return ((ored & OR_MASK) | (anded & ~OR_MASK)) >>> 0;
                  }
                }
                if (isObjectType(this, ty2)) {
                  const truthy = TRUTHY;
                  const falsy = !strict ? LOOSE : 0;
                  const truthy2 = TRUTHY;
                  const falsy2 = !strict ? LOOSE : 0;
                  const function_ = (OF_FUNCTION | truthy | falsy) >>> 0;
                  const object = (OF_OBJECT | truthy2 | falsy2) >>> 0;
                  const empty = strict ? OF_EMPTY_OBJECT_STRICT : OF_UNKNOWN;
                  // Its members are resolved for any of these facts, even the ones all three sets
                  // share, because resolving them resolves its base types.
                  if ((mask & (empty | function_ | object)) === 0) return 0;
                  if (isAnonymousObjectType(this, ty2) && isEmptyObjectType(this, ty2)) return empty;
                  if (this.isFunctionObjectType(ty2)) return function_;
                  return object;
                }
                return OF_UNKNOWN;
              }
              const truthy = TRUTHY;
              const falsy = !strict ? LOOSE : FALSY;
              return (OF_STRING | truthy | falsy) >>> 0;
            }
            const isEmpty = value === atomEmpty;
            const truthy = !isEmpty ? TRUTHY : 0;
            const falsy = !strict ? LOOSE : isEmpty ? FALSY : 0;
            return (OF_STRING | truthy | falsy) >>> 0;
          }
          const truthy = TRUTHY;
          const falsy = !strict ? LOOSE : FALSY;
          return (OF_NUMBER | truthy | falsy) >>> 0;
        }
        const isZero = floatOf(bits) === 0;
        const truthy = !isZero ? TRUTHY : 0;
        const falsy = !strict ? LOOSE : isZero ? FALSY : 0;
        return (OF_NUMBER | truthy | falsy) >>> 0;
      }
      const truthy = TRUTHY;
      const falsy = !strict ? LOOSE : 0;
      return (OF_SYMBOL | truthy | falsy) >>> 0;
    }
    const truthy = TRUTHY;
    const falsy = !strict ? LOOSE : 0;
    return (OF_OBJECT | truthy | falsy) >>> 0;
  }

  factsOfUnion(union: TypeId, parts: Lasting<TypeId[]>, mask: u32): u32 {
    let facts: u32 = 0;
    let rest = parts;
    const before = this.marksOfFacts();
    if (parts.length >= GROWTH_MIN_MEMBERS) {
      const x = this.flowMemo.factsOfUnions.find([union, mask]);
      if (x !== null) {
        const known = this.flowMemo.factsOfUnions.rows.values.room[x];
        return known;
      }
      const growth = this.grownUnions.lookUp(union);
      if (growth !== undefined) {
        const k = growth.from;
        const known = this.flowMemo.factsOfUnions.lookUp([k, mask]);
        if (known !== undefined) {
          const at = growth.at;
          facts = known;
          rest = subarray(parts, at, at + 1);
        }
      }
    }
    for (const part of rest) {
      const more = this.typeFactsWorker(part, mask);
      facts = (facts | more) >>> 0;
    }
    if (parts.length >= GROWTH_MIN_MEMBERS) {
      const marksOfFacts = this.marksOfFacts();
      const pair = before[0];
      const marksOfFactsPair = marksOfFacts[0];
      if (pair[0] === marksOfFactsPair[0] && pair[1] === marksOfFactsPair[1] && before[1] === marksOfFacts[1])
        this.flowMemo.factsOfUnions.insert([union, mask], facts);
    }
    return facts;
  }

  /** While they stay the same, the facts that were found are final. */
  marksOfFacts(): [[u64, u64], u64] {
    return [nonCacheableMark(this), this.timesCutShort];
  }

  /** `isFunctionObjectType` */
  isFunctionObjectType(ty: TypeId): boolean {
    const members = checkerMembers(this, ty);
    if (members === null) return false;
    if (members.hasSignatures()) return true;
    if (members.resolved.prop(bind) === null) return false;
    const function_ = globalRef(this, KNOWN_Function, []);
    return isSubtype(this, ty, function_);
  }

  /** `getTypeWithFacts` */
  typeWithFacts(ty: TypeId, include: u32): TypeId {
    "use inline";
    return this.cachedTypeWithFacts(ty, include, c => c.membersWithFacts(ty, include));
  }

  membersWithFacts(ty: TypeId, include: u32): TypeId {
    if (check_Parts(this, ty).length < GROWTH_MIN_MEMBERS) return filter(this, ty, (c, m) => c.hasTypeFacts(m, include));
    const before = this.marksOfFacts();
    const kept = this.membersOfGrownUnionWithFacts(ty, include) ?? filter(this, ty, (c, m) => c.hasTypeFacts(m, include));
    const marksOfFacts = this.marksOfFacts();
    const pair = before[0];
    const marksOfFactsPair = marksOfFacts[0];
    if (pair[0] === marksOfFactsPair[0] && pair[1] === marksOfFactsPair[1] && before[1] === marksOfFacts[1])
      this.flowMemo.unionsWithFacts.insert([ty, include], kept);
    return kept;
  }

  membersOfGrownUnionWithFacts(ty: TypeId, include: u32): TypeId | null {
    const growth = growthOf(this, ty);
    if (growth === null) return null;
    const key = growth.from;
    const soFar = this.flowMemo.unionsWithFacts.lookUp([key, include]);
    if (soFar === undefined) return null;
    const keepsAdded = this.hasTypeFacts(growth.added, include);
    return filterGrownUnion(this, ty, growth, soFar, keepsAdded);
  }

  /**
   * FOR SPEED: returns the result of `compute` for `ty`, cached in `FlowMemo.typesWithFacts`
   * under `ty` and `key`. A file's tests for truthiness, `undefined` and `null` involve only a
   * few types, and so do its `x!` and `x?.y` expressions.
   *
   * A result is cached only if computing it didn't change `Traces`. It didn't run a query,
   * create a type, report an error or instantiate anything. So every lookup it made was a hit in
   * a table that never drops entries, and the next computation would do the same. That excludes
   * the first computation for a type whose members it resolves. It also excludes every
   * computation that makes `NonNullable<T>` for a member, because `typeAliasInstantiation`
   * increments `instantiationCount` every time.
   */
  cachedTypeWithFacts(ty: TypeId, key: u32, compute: (a: Checker) => TypeId): TypeId {
    if (!this.canCacheTypeFacts()) return compute(this);
    const known = this.flowMemo.typesWithFacts.get(ty, key);
    if (known !== null) {
      if (known === NOT_CACHEABLE) return compute(this);
      return known;
    }
    const before = counterSnapshot(this);
    const before2 = this.timesCutShort;
    const before3 = this.taints;
    const resolvedBefore = this.work;
    const resolvedBefore2 = checkerTypes(this).firstNewTypeId();
    const runMemoizable: [TypeId, Stored | null] = this.runMemoizable(compute);
    const narrowed = runMemoizable[0];
    const stored: Stored | null = runMemoizable[1];
    // `typesWithFacts` can evict the answer, so this scope isn't counted. See
    // `Checker.scopesBegun`.
    this.scopesBegun = wrapU64(this.scopesBegun - 1n);
    if (stored !== null && counterSnapshot(this).equals(before) && this.timesCutShort === before2 && this.taints === before3) {
      this.flowMemo.typesWithFacts.put(ty, key, narrowed);
    } else if (stored !== null && this.work === resolvedBefore && checkerTypes(this).firstNewTypeId().equals(resolvedBefore2)) {
      // Nothing was resolved, so the next computation would change `Traces` the same way.
      this.flowMemo.typesWithFacts.put(ty, key, NOT_CACHEABLE);
    }
    return narrowed;
  }

  /**
   * True if the checker's current state can't change the result or the side effects of a
   * `cachedTypeWithFacts` computation in a way that `Traces` doesn't show. False in two states:
   * - An instantiation is in progress. While a mapper is active, `instantiate` with that mapper
   *   counts only once per type. Also, `instantiate` and `members` check
   *   `indexInfosInInstantiation` and `unresolvedMembers` before they look in a table.
   * - The checker is idle. Every comparison then starts with `instantiationCount` at 0.
   */
  canCacheTypeFacts(): boolean {
    "use inline";
    const isIdle = this.stack.length === 0 && this.currentSourceElement === null && this.outermostComparison === undefined;
    return !isIdle && this.instantiationDepth === 0 && this.indexInfosInInstantiation.length === 0 && this.unresolvedMembers.length === 0;
  }

  /** `getAdjustedTypeWithFacts` */
  adjustedTypeWithFacts(ty: TypeId, include: u32): TypeId {
    if (isAny(this, ty)) {
      // `any` has every fact. Intersecting with `{}` below turns an error type into
      // `errorType` and `autoType` into `anyType`.
      const isIntersected =
        this.p.files.options.strictNullChecks &&
        (include === NE_UNDEFINED || include === NE_NULL || include === NE_UNDEFINED_OR_NULL || include === TRUTHY);
      if (isIntersected && isErrorType(this, ty)) return TYPE_ID_ERROR;
      if (isIntersected && ty === TYPE_ID_AUTO) return TYPE_ID_ANY;
      return ty;
    }
    return this.cachedTypeWithFacts(ty, (include | ADJUSTED) >>> 0, (c: Checker): TypeId => c.adjustedTypeWithFactsUncached(ty, include));
  }

  adjustedTypeWithFactsUncached(ty: TypeId, include: u32): TypeId {
    const strict = this.p.files.options.strictNullChecks;
    if (!strict) return this.typeWithFacts(ty, include);
    let reduced: TypeId;
    if (ty === TYPE_ID_UNKNOWN) {
      const everything = this.unknownUnionType();
      const rest = this.typeWithFacts(everything, include);
      reduced = this.recombineUnknownType(rest);
    } else {
      reduced = this.typeWithFacts(ty, include);
    }
    switch (include) {
      case NE_UNDEFINED:
        return this.removeNullableByIntersection(reduced, EQ_UNDEFINED, EQ_NULL, IS_NULL, TYPE_ID_NULL);
      case NE_NULL:
        return this.removeNullableByIntersection(reduced, EQ_NULL, EQ_UNDEFINED, IS_UNDEFINED, TYPE_ID_UNDEFINED);
      case NE_UNDEFINED_OR_NULL:
      case TRUTHY:
        return this.withNonNullableMembers(reduced);
      default:
        return reduced;
    }
  }

  withNonNullableMembers(ty: TypeId): TypeId {
    const isLong = check_Parts(this, ty).length >= GROWTH_MIN_MEMBERS;
    const before = this.marksOfFacts();
    const finish = this.grownUnions.find(ty);
    const growth = finish !== null && isLong ? this.grownUnions.rows.values.room[finish] : null;
    let isAsItIs: boolean;
    if (growth !== null) {
      const soFar = this.flowMemo.unionsOfNonNullableMembers;
      isAsItIs = soFar.has(growth.from) && !this.hasTypeFacts(growth.added, EQ_UNDEFINED_OR_NULL);
    } else {
      isAsItIs = false;
    }
    if (!isAsItIs) {
      const mapped = mapType(this, ty, (c, m) => {
        if (c.hasTypeFacts(m, EQ_UNDEFINED_OR_NULL)) return c.globalNonNullableTypeInstantiation(m);
        return m;
      });
      if (mapped !== ty) return mapped;
    }
    if (isLong) {
      const marksOfFacts = this.marksOfFacts();
      const pair = before[0];
      const marksOfFactsPair = marksOfFacts[0];
      if (pair[0] === marksOfFactsPair[0] && pair[1] === marksOfFactsPair[1] && before[1] === marksOfFacts[1])
        this.flowMemo.unionsOfNonNullableMembers.insert(ty);
    }
    return ty;
  }

  /** `unknownUnionType`: `unknown` as `{} | null | undefined`. */
  unknownUnionType(): TypeId {
    if (!this.p.files.options.strictNullChecks) return TYPE_ID_UNKNOWN;
    const known = this.flowMemo.unknownUnionType;
    if (known !== null) return known;
    const union = checkerUnion(this, UNKNOWN_UNION_TYPE_TABLE);
    this.flowMemo.unknownUnionType = union;
    return union;
  }

  /** `recombineUnknownType` */
  recombineUnknownType(ty: TypeId): TypeId {
    "use inline";
    if (ty === this.unknownUnionType()) return TYPE_ID_UNKNOWN;
    return ty;
  }

  /** `getGlobalNonNullableTypeInstantiation` */
  globalNonNullableTypeInstantiation(ty: TypeId): TypeId {
    "use inline";
    const alias = getGlobalTypeAliasSymbol(this, NonNullable, 1, false);
    if (alias !== null) return typeReference(this, alias, [ty]);
    return intersection(this, [ty, TYPE_ID_EMPTY_OBJECT]);
  }

  /**
   * `removeNullableByIntersection`: a member that may still be the excluded type (`target`) is
   * intersected with `{}`, or with `{} | other_ty` if it may be the other nullable type and `ty`
   * doesn't already include that type.
   */
  removeNullableByIntersection(ty: TypeId, target: u32, other: u32, otherIncludes: u32, otherTy: TypeId): TypeId {
    const whole = this.typeFacts(ty, EQ_UNDEFINED | EQ_NULL | IS_UNDEFINED | IS_NULL);
    if ((whole & target) === 0) return ty;
    const emptyAndOther = checkerUnion(this, [TYPE_ID_EMPTY_OBJECT, otherTy]);
    return mapType(this, ty, (c, m) => {
      if (!c.hasTypeFacts(m, target)) return m;
      if ((whole & otherIncludes) === 0 && c.hasTypeFacts(m, other)) return intersection(c, [m, emptyAndOther]);
      return intersection(c, [m, TYPE_ID_EMPTY_OBJECT]);
    });
  }

  /** `narrowTypeByTypeFacts` */
  narrowTypeByTypeFacts(ty: TypeId, implied: TypeId, include: u32): TypeId {
    return mapType(this, ty, (c, m) => {
      if (isStrictSubtype(c, m, implied)) {
        if (c.hasTypeFacts(m, include)) return m;
        return TYPE_ID_NEVER;
      }
      if (isSubtype(c, implied, m)) return implied;
      if (c.hasTypeFacts(m, include)) return intersection(c, [m, implied]);
      return TYPE_ID_NEVER;
    });
  }

  /** Returns what the identifier `e` refers to, as the root of a reference or as a key. */
  rootOfIdentifier(file: FileId, e: ExprId, name: SemaAtom): Root {
    "use inline";
    const symbol = checkerBound(this, file).symbolOfExpr(e);
    if (symbolIdIsNone(symbol)) return { kind: RootKind.Global, value: name };
    return { kind: RootKind.Symbol, value: symbol };
  }

  /**
   * Returns `e` as a walk's reference. `isNarrowableReference` gives a flow node to more than
   * what can be narrowed. The walk for `f()["a"]` or `(o.x = v).y` still evaluates what it
   * passes.
   */
  private recycleReference(reference: Pinned<Reference>): void {
    "use inline";
    if (reference.path.capacity() !== 0) this.sparePaths.push(reference.path.room);
  }

  referenceOf(file: FileId, e: ExprId): Reference {
    const hir = checkerHir(this, file);
    const kind = hir.exprs[e].kind;
    if (kind.kind === ExprKindTag.Ident) {
      const name = kind.value;
      return new Reference(
        file,
        this.rootOfIdentifier(file, e, name),
        /* path */ new Records<Step>(0),
        /* unresolved */ 0,
        /* at */ e,
        NODE_NONE,
        /* hasKey */ true,
        /* unkeyed */ USIZE_MAX,
        /* satisfies */ USIZE_MAX,
        /* assigned */ USIZE_MAX,
        /* accesses */ 0,
      );
    }
    const path = pinned(new Records<Step>(0));
    if (this.sparePaths.length > 0) path.moveTo(this.sparePaths.pop());
    let at: ExprId = e;
    let accesses: usize = 0;
    let isAccess: boolean = true;
    let unresolved: u32 = 0;
    // The number of steps outside the outermost assignment, outside the outermost `satisfies`,
    // and outside the outermost of these and the commas.
    let unassigned: usize = USIZE_MAX;
    let unsatisfied: usize = USIZE_MAX;
    let keyed: usize = USIZE_MAX;
    let root: Root;
    outer: for (;;) {
      let holds: boolean = isAccess;
      if (holds) {
        const kind = fileInCheckedKind(hir, at);
        holds = kind.kind === ExprKindTag.Dot || kind.kind === ExprKindTag.Index;
      }
      isAccess = holds && (at === e || !isParenthesized(hir, at));
      accesses += bitOf(isAccess);
      const kind = fileInCheckedKind(hir, at);
      switch (kind.kind) {
        case ExprKindTag.Ident: {
          const name = kind.value;
          root = this.rootOfIdentifier(file, at, name);
          break outer;
        }
        case ExprKindTag.This:
          root = { kind: RootKind.This };
          break outer;
        case ExprKindTag.Super:
          root = { kind: RootKind.Super };
          break outer;
        case ExprKindTag.ImportMeta:
          root = { kind: RootKind.ImportMeta };
          break outer;
        case ExprKindTag.NewTarget: {
          const name = kind.value;
          root = { kind: RootKind.NewTarget, value: name };
          break outer;
        }
        case ExprKindTag.Dot: {
          const obj = kind.obj;
          path.push(Step.fromName(kind.name));
          at = obj;
          continue;
        }
        case ExprKindTag.Index: {
          const obj = kind.obj;
          const step = pinned(this.stepOfElementAccess(file, kind.index));
          const name = step.name;
          unresolved = (unresolved + bitOf(name.kind === AccessedNameKind.Unresolved)) >>> 0;
          path.push(step);
          at = obj;
          continue;
        }
        case ExprKindTag.NonNull:
          at = kind.value;
          continue;
        case ExprKindTag.Satisfies: {
          const expr = kind.expr;
          // `isMatchingReference` looks through these when they occur in the narrowed
          // reference. `writeFlowCacheKey` handles none of them.
          unsatisfied = Math.min(unsatisfied, path.length);
          keyed = Math.min(keyed, path.length);
          at = expr;
          continue;
        }
        case ExprKindTag.Binary:
          if (kind.op === BinOp.Comma) {
            const right = kind.right;
            keyed = Math.min(keyed, path.length);
            at = right;
            continue;
          }
          break;
        case ExprKindTag.Assign: {
          const target = kind.target;
          unassigned = Math.min(unassigned, path.length);
          keyed = Math.min(keyed, path.length);
          at = target;
          continue;
        }
      }
      root = { kind: RootKind.Other };
      break;
    }
    reverseRecords(path.room, 0, path.length);
    const unkeyed = path.length >= keyed ? path.length - keyed : USIZE_MAX;
    const satisfies = path.length >= unsatisfied ? path.length - unsatisfied : USIZE_MAX;
    const assigned = path.length >= unassigned ? path.length - unassigned : USIZE_MAX;
    const hasKey2 =
      unkeyed === USIZE_MAX &&
      holdsFor(
        root,
        root2 =>
          !(
            root2.kind === RootKind.Super ||
            root2.kind === RootKind.ImportMeta ||
            root2.kind === RootKind.NewTarget ||
            root2.kind === RootKind.Other
          ),
      );
    return new Reference(file, root, path.moved(), unresolved, /* at */ e, NODE_NONE, hasKey2, unkeyed, satisfies, assigned, accesses);
  }

  /** `Step.variable` of `[index]`. */
  variableOfKey(file: FileId, index: ExprId): Root {
    const hir = checkerHir(this, file);
    const kind = hir.exprs[index].kind;
    if (kind.kind === ExprKindTag.Ident) {
      const name = kind.value;
      if (!isParenthesized(hir, index)) return this.rootOfIdentifier(file, index, name);
    }
    return { kind: RootKind.Other };
  }

  /** `[index]` as a step of a reference. */
  stepOfElementAccess(file: FileId, index: ExprId): Step {
    const hir = checkerHir(this, file);
    const kind = fileInCheckedKind(hir, index);
    const isEntityName = (kind.kind === ExprKindTag.Ident || kind.kind === ExprKindTag.Dot) && !isParenthesized(hir, index);
    let name: AccessedName;
    if (!isEntityName) {
      name = accessedNameFrom(this.literalKey(file, index));
    } else {
      const constant = this.keyConstant(file, index);
      if (constant === null) {
        name = { kind: AccessedNameKind.None };
      } else if (constant !== null && this.isNameOfKeyConstantSettled(constant)) {
        // FOR SPEED: a name that can be found without resolving a type is computed
        // immediately.
        name = accessedNameFrom(this.nameOfKeyConstant(file, index, constant));
      } else {
        name = { kind: AccessedNameKind.Unresolved, value: index };
      }
    }
    let variable = this.variableOfKey(file, index);
    // FOR SPEED: check once, here, whether `[k]`'s variable is constant. `isMatchingReference`
    // and `writeFlowCacheKey` check each time they reach it.
    if (name.kind === AccessedNameKind.None && !this.isConstantKey(file, variable)) variable = { kind: RootKind.Other } as Root;
    return new Step(name, variable);
  }

  /** `getAccessedPropertyName` of the access `reference.path[step]`. */
  nameOfStep(reference: Pinned<Reference>, step: usize): SemaAtom | null {
    "use inline";
    const name = reference.path.room[step].name;
    switch (name.kind) {
      case AccessedNameKind.Some:
        return name.value;
      case AccessedNameKind.None:
        return null;
      case AccessedNameKind.Unresolved: {
        const index = name.value;
        return this.resolveNameOfStep(reference, step, index);
      }
    }
  }

  resolveNameOfStep(reference: Pinned<Reference>, step: usize, index: ExprId): SemaAtom | null {
    "use cold";
    const name = this.literalKey(reference.file, index);
    reference.path.room[step].name = accessedNameFrom(name);
    reference.unresolved = Math.max(reference.unresolved - 1, 0);
    return name;
  }

  /**
   * `tryGetElementAccessExpressionName`. Returns the property that `a[index]` accesses, if the
   * syntax determines it or `index` is a constant that represents a single name. Returns `null`
   * for a parenthesized key.
   */
  literalKey(file: FileId, index: ExprId): SemaAtom | null {
    const hir = checkerHir(this, file);
    if (isParenthesized(hir, index)) return null;
    const kind = fileInCheckedKind(hir, index);
    switch (kind.kind) {
      case ExprKindTag.String:
        return kind.value;
      case ExprKindTag.Number: {
        const n = kind.value;
        return numberName(this, hir.numbers[n]);
      }
      case ExprKindTag.Template: {
        const exprs = kind.exprs;
        if (exprs.isEmpty()) return fileInIdAt(hir, fileInTemplateTexts(hir, exprs), 0);
        break;
      }
      case ExprKindTag.Ident:
      case ExprKindTag.Dot:
        return this.nameFromEntityNameExpression(file, index);
    }
    return null;
  }

  /** `tryGetNameFromEntityNameExpression` */
  nameFromEntityNameExpression(file: FileId, node: ExprId): SemaAtom | null {
    "use inline";
    const constant = this.keyConstant(file, node);
    if (constant === null) return null;
    return this.nameOfKeyConstant(file, node, constant);
  }

  /** The part of `tryGetNameFromEntityNameExpression` that doesn't resolve a type. */
  keyConstant(file: FileId, node: ExprId): KeyConstant | null {
    const sym = resolveEntityNameExpression(this, file, node, SYM_FLAGS_VALUE);
    if (sym === null) return null;
    const files = this.files;
    const flags = files.flags(sym);
    if ((flags & (SYM_FLAGS_CONST | SYM_FLAGS_ENUM_MEMBER)) === 0) return null;
    // `ValueDeclaration`: a type of the same name may be declared first.
    let declFile: u32;
    let decl: Decl;
    if ((flags & SYM_FLAGS_MERGED) !== 0) {
      let found: [u32, Decl] | null = null;
      for (const next of listDeref<[FileId, Decl]>(files.declsOf(sym))) {
        const d = next[1];
        if (d.kind === DeclKind.Var || d.kind === DeclKind.EnumMember) {
          found = next;
          break;
        }
      }
      if (found === null) return null;
      declFile = found[0];
      decl = found[1];
    } else {
      const file = sym.file;
      const result = files.symbol(sym).decls.find(item => item.kind === DeclKind.Var || item.kind === DeclKind.EnumMember) ?? null;
      if (result === null) return null;
      declFile = file;
      decl = result;
    }
    const hir = checkerHir(this, declFile);
    if (decl.kind === DeclKind.EnumMember) {
      const m = decl.value;
      const list = hir.enumMembers;
      const initializer = (list !== null ? list.all() : [])[m].init;
      const enumMembers = hir.enumMembers;
      return new KeyConstant(
        sym,
        declFile,
        /* declaration */ hir.node<EnumMemberId>(m, enumMemberIdToNode),
        /* variable */ null,
        /* annotation */ TYPE_NODE_ID_NONE,
        initializer,
        (enumMembers !== null ? enumMembers.all() : [])[m].name,
      );
    }
    if (decl.kind === DeclKind.Var) {
      const pat = decl.value;
      // Not a variable bound by a pattern.
      const x = checkerBound(this, declFile).patParent[pat];
      if (x.kind !== PatParentKind.Var) return null;
      const d = x.value;
      return new KeyConstant(
        sym,
        declFile,
        /* declaration */ hir.node<VarDeclId>(d, varDeclIdToNode),
        /* variable */ pat,
        /* annotation */ hir.varDecls[d].ty,
        hir.varDecls[d].init,
        /* memberName */ ATOM_NONE,
      );
    }
    return null;
  }

  /** Not in tsgo. True if every type `nameOfKeyConstant` requests is already cached. */
  isNameOfKeyConstantSettled(constant: KeyConstant): boolean {
    const { file: declFile, initializer, annotation, variable: pat } = constant;
    const isResolved =
      pat !== null && typeNodeIdIsSome(constant.annotation)
        ? this.p.typeNodeTypes.get(this.task, [declFile, annotation]) !== null
        : pat !== null
          ? this.p.patTypes.get(this.task, [declFile, pat]) !== null
          : true;
    if (!isResolved) return false;
    const holds =
      exprIdIsNone(initializer) ||
      holdsFor(
        checkerHir(this, declFile).exprs[initializer].kind,
        kind => kind.kind === ExprKindTag.String || kind.kind === ExprKindTag.Number,
      );
    return holds || cachedTypeOfExpr(this, declFile, initializer) !== null;
  }

  /** The rest of `tryGetNameFromEntityNameExpression`. */
  nameOfKeyConstant(file: FileId, node: ExprId, constant: KeyConstant): SemaAtom | null {
    const { file: declFile, initializer } = constant;
    // `tryGetTypeFromTypeNode(declaration)`, which doesn't push a resolution for the constant.
    if (typeNodeIdIsSome(constant.annotation)) {
      const ty = typeFromNode(this, declFile, constant.annotation);
      const name = propertyNameOfType(this, ty);
      if (name !== null) return name;
    }
    // A declaration in another file counts as declared.
    if (declFile === file) {
      const usage = checkerHir(this, file).node<ExprId>(node, exprIdToNode);
      if (!isBlockScopedNameDeclaredBeforeUse(this, file, constant.declaration, usage)) return null;
    }
    // An enum member yields its name, not its assigned number.
    if (exprIdIsNone(initializer)) return atomIsSome(constant.memberName) ? constant.memberName : null;
    // `getTypeOfExpression` of the initializer, even if there's an annotation that doesn't
    // resolve. It doesn't push a resolution for the constant, and the type isn't widened. The
    // declaration creates `Symbol()`'s unique symbol type from just the syntax
    // (`getESSymbolLikeTypeForNode`).
    const ty =
      constant.variable !== null && typeNodeIdIsNone(constant.annotation) && isSymbolOrSymbolForCall(this, declFile, initializer)
        ? typeOfSymbol(this, constant.sym)
        : this.getTypeOfExpression(declFile, initializer);
    return propertyNameOfType(this, ty);
  }

  /**
   * `isConstantVariable` for a name that isn't declared in the file: a constant from another
   * script or the library.
   */
  isGlobalConstant(name: SemaAtom): boolean {
    const files = this.files;
    const global = files.global(name, SYM_FLAGS_VALUE);
    return global !== null && (files.flags(global) & SYM_FLAGS_CONST) !== 0;
  }

  /**
   * From `isMatchingReference` and `writeFlowCacheKey`. True if `variable`, a `Step.variable`,
   * is a constant, or a parameter, `catch` binding or local `let` that's never assigned.
   */
  isConstantKey(file: FileId, variable: Root): boolean {
    if (variable.kind === RootKind.Symbol) {
      const symbol = variable.value;
      return this.nameOfValueDeclaration(file, symbol) !== null && this.isConstantName(file, symbol);
    }
    if (variable.kind === RootKind.Global) {
      const name = variable.value;
      return this.isGlobalConstant(name);
    }
    return false;
  }

  /**
   * Returns the key that distinguishes `this[index]` from `this[other]`, for
   * `isAssignedInConstructor`.
   */
  accessKey(file: FileId, index: ExprId): AccessKey | null {
    const name = this.literalKey(file, index);
    if (name !== null) return { kind: AccessKeyKind.Name, value: name };
    const variable = this.variableOfKey(file, index);
    return this.isConstantKey(file, variable) ? { kind: AccessKeyKind.Variable, value: variable } : null;
  }

  /** `getFlowReferenceKey(f) != nonDottedNameCacheKey` */
  hasFlowReferenceKey(reference: Pinned<Reference>): boolean {
    let unkeyed: usize;
    if (reference.unkeyed === USIZE_MAX) {
      unkeyed = 0;
    } else {
      const referenceUnkeyed = reference.unkeyed;
      unkeyed = referenceUnkeyed;
    }
    // `writeFlowCacheKey` handles `[k]` before it moves on to the object.
    const end = reference.path.length;
    for (let step = end - 1; step >= unkeyed; step--) {
      if (this.nameOfStep(reference, step) === null && !this.isConstantKey(reference.file, reference.path.room[step].variable))
        return false;
    }
    return reference.hasKey;
  }

  /**
   * `isMatchingReference` of `e` and the first `len` steps of `reference`. The source is the
   * reference, or `e` if `isSource`.
   */
  matchesPrefix(reference: Pinned<Reference>, len: usize, e: ExprId, isSource: boolean): boolean {
    const file = reference.file;
    const hir = checkerHir(this, file);
    let at: ExprId = e;
    let remaining: usize = len;
    for (;;) {
      // At this point the reference is an assignment, which is only looked through in the
      // target.
      if (!isSource && remaining === reference.assigned) return false;
      // At this point it's an access, not a `satisfies`, which is only looked through in the
      // source.
      const isAccess = remaining !== 0 && !(isSource && remaining === reference.satisfies);
      const kind = fileInCheckedKind(hir, at);
      switch (kind.kind) {
        case ExprKindTag.NonNull:
          at = kind.value;
          continue;
        case ExprKindTag.Assign: {
          const target = kind.target;
          if (!isSource) {
            at = target;
            continue;
          }
          return false;
        }
        case ExprKindTag.Satisfies: {
          const expr = kind.expr;
          if (isSource) {
            at = expr;
            continue;
          }
          break;
        }
        case ExprKindTag.Binary:
          if (kind.op === BinOp.Comma) {
            at = kind.right;
            continue;
          }
          return false;
        case ExprKindTag.Dot: {
          const { obj, name } = kind;
          if (!isAccess || this.nameOfStep(reference, remaining - 1) !== name) return false;
          remaining--;
          at = obj;
          continue;
        }
        case ExprKindTag.Index: {
          const { obj, index } = kind;
          // The source's name is resolved first, whatever the target is. The target's
          // name is resolved only if the source has one.
          const source = isSource ? this.literalKey(file, index) : isAccess ? this.nameOfStep(reference, remaining - 1) : null;
          if (!isAccess) return false;
          const target =
            source === null ? null : source !== null && isSource ? this.nameOfStep(reference, remaining - 1) : this.literalKey(file, index);
          if (target !== null) {
            if (source !== target) return false;
          } else {
            // Check for the same variable first, then whether it's constant.
            const variable = reference.path.room[remaining - 1].variable;
            if (!(
              variable.kind !== RootKind.Other &&
              equalsRoot(variable, this.variableOfKey(file, index)) &&
              this.isConstantKey(file, variable)
            ))
              return false;
          }
          remaining--;
          at = obj;
          continue;
        }
      }
      if (remaining !== 0) {
        if (!isSource) this.nameOfStep(reference, remaining - 1);
        return false;
      }
      if (isSource && reference.satisfies === 0) return false;
      switch (kind.kind) {
        case ExprKindTag.Ident: {
          const name = kind.value;
          return equalsRoot(reference.root, this.rootOfIdentifier(file, at, name));
        }
        case ExprKindTag.This:
          return reference.root.kind === RootKind.This;
        case ExprKindTag.Super:
          return reference.root.kind === RootKind.Super;
        case ExprKindTag.ImportMeta:
          return reference.root.kind === RootKind.ImportMeta;
        case ExprKindTag.NewTarget: {
          const name = kind.value;
          return equalsRoot(reference.root, { kind: RootKind.NewTarget, value: name });
        }
      }
      return false;
    }
  }

  /** `isMatchingReference(reference, e)` */
  matches(reference: Pinned<Reference>, e: ExprId): boolean {
    return this.matchesPrefix(reference, reference.path.length, e, false);
  }

  /**
   * True if an entry of `flowLoops` pushed when `stack` had `depth` frames is on
   * `flowLoopStack` now. `checkExpressionCached` empties `flowLoopStack`, and it computes what a
   * resolution caches, so a resolution entered since the push hides the entry. There are two
   * exceptions: while `checkDeclarationInitializer` gets the type from
   * `getQuickTypeOfExpression`, which checks the callee uncached, and in the resolution of a
   * `...rest`, for which it checks the initializer uncached (`CheckModeRestBindingElement`).
   */
  isFlowLoopVisible(depth: usize): boolean {
    return this.isFlowLoopVisibleBelow(this.stack.length, depth);
  }

  /** The same for what asks from `stack[..below]`. */
  isFlowLoopVisibleBelow(below: usize, depth: usize): boolean {
    const quick = this.quickInitializers.all();
    let left = quick.length;
    for (;;) {
      const height = heightOfNearestResolution(this, below);
      if (height <= depth) return true;
      while (left > 0 && quick[left - 1][0] >= height) left--;
      // They're in the order of their ends.
      if (left === 0 || height > quick[left - 1][1]) return false;
      below = height - 1;
    }
  }

  /** True if `stack[at]` is in one of `quickInitializers`. */
  isInQuickInitializer(at: usize): boolean {
    const quick = this.quickInitializers.all();
    for (let i = partitionPoint(quick, 0, quick.length, it => it[1] <= at); i < quick.length; i++) {
      if (quick[i][0] < quick[i][1]) return quick[i][0] <= at;
    }
    return false;
  }

  /**
   * The resolutions in the last of `quickInitializers` may stay on `stack`, and from now on `taintFrom` taints them like
   * any other.
   */
  popQuickInitializer(): void {
    "use inline";
    if (this.quickInitializers.length === 0) return;
    const [from, to] = this.quickInitializers.pop();
    if (from < to && this.fullyMarked.mayLeaveOutFrom(from)) this.endLeavingOut();
  }

  endLeavingOut(): void {
    "use noinline";
    // The others have nothing above the end of the last one that isn't empty.
    const others = this.quickInitializers.all();
    let left = others.length;
    while (left > 0 && others[left - 1][0] >= others[left - 1][1]) left--;
    this.fullyMarked.endLeavingOutFrom(this.frames.all(), left > 0 ? others[left - 1][1] : 0);
  }

  /**
   * Returns the `quickInitializers` entry for a declaration whose resolutions are right below
   * `stack[to]`.
   */
  resolutionsBelow(to: usize): [usize, usize] {
    // A declaration whose name is a pattern has no symbol and so no resolution. The binding
    // element's resolutions are below the frames of the enclosing patterns.
    let count = 0;
    for (let i = to - 1; i >= 0; i--) {
      const q = this.stack.room[i];
      if (!(q.kind === QueryKind.Pat && !isResolution(this, q))) break;
      count++;
    }
    const to2 = to - count;
    const lastPosition = lastPositionFrom(0, to2, i => !isResolution(this, this.stack.room[i]));
    const from = lastPosition !== null ? lastPosition + 1 : 0;
    return [from, to];
  }

  /**
   * True if `flowLoopStack` isn't empty, so a reference's types are the ones a loop has
   * collected so far.
   */
  isInFlowLoop(): boolean {
    return this.flowLoopPushedAt() !== null;
  }

  /** Returns `stack`'s depth when the pass over the innermost loop of `flowLoopStack` began. */
  flowLoopPushedAt(): usize | null {
    "use inline";
    return this.flowLoops.length > 0 && this.isFlowLoopVisible(this.flowLoops.room[this.flowLoops.length - 1].depth)
      ? this.flowLoops.room[this.flowLoops.length - 1].depth
      : null;
  }

  /**
   * Returns `stack`'s depth when the top of `flowLoopStack` was pushed, if that was after
   * `stack[since]` was entered. Otherwise its depth when `isExhaustiveSwitchStatement` set the
   * innermost `ExhaustiveStateComputing`. That function continues with an empty `flowLoopStack`
   * (`checkExpressionCached`), and a recheck from `stack[since]` stops at that state.
   */
  flowLoopPushedSince(since: usize): usize | null {
    const pushed = this.flowLoops.length > 0 ? this.flowLoops.room[this.flowLoops.length - 1].depth : null;
    const computing =
      this.flowMemo.exhaustiveStatesComputing.length > 0
        ? this.flowMemo.exhaustiveStatesComputing.room[this.flowMemo.exhaustiveStatesComputing.length - 1]
        : null;
    const x = pushed !== null && pushed > since && this.isFlowLoopVisible(pushed) ? pushed : null;
    return x ?? (computing !== null && computing > since ? computing : null);
  }

  /**
   * True if `flowLoopCache` has gained an entry since the frame with serial number `serial` was
   * pushed.
   */
  isFlowLoopCachedSince(serial: u64): boolean {
    return this.flowMemo.flowLoopCachedAt >= serial;
  }

  /** True if `flowLoopPushedSince` may return a depth. */
  isFlowLoopOrExhaustiveStateInProgress(): boolean {
    "use inline";
    return this.flowLoops.length !== 0 || this.flowMemo.exhaustiveStatesComputing.length !== 0;
  }

  /** `containsMatchingReference(reference, e)`: `e` is `x.a` or `x` for `x.a.b`. */
  containsMatchingReference(reference: Pinned<Reference>, e: ExprId): boolean {
    "use inline";
    let len: usize = reference.path.length;
    const shortest = len - reference.accesses;
    while (len > shortest) {
      len--;
      if (this.matchesPrefix(reference, len, e, false)) return true;
    }
    return false;
  }

  /** `isOrContainsMatchingReference(reference, e)` */
  isOrContainsMatchingReference(reference: Pinned<Reference>, e: ExprId): boolean {
    return this.matches(reference, e) || this.containsMatchingReference(reference, e);
  }

  /**
   * `optionalChainContainsReference(source, reference)`, where `source` is `e` without its
   * parentheses. True if `e` is `reference?.a.b`, so if `e` has a value, so does the reference.
   */
  optionalChainContains(reference: Pinned<Reference>, e: ExprId): boolean {
    const hir = checkerHir(this, reference.file);
    let source: ExprId = e;
    // `IsOptionalChain`: the parser gives `x!` `NodeFlagsOptionalChain` when it finds a link
    // without `?.` after it (`tryReparseOptionalChain`).
    let isBeforeLink: boolean = false;
    for (;;) {
      const kind = fileInCheckedKind(hir, source);
      let expression: u32;
      let chain: Chain;
      switch (kind.kind) {
        case ExprKindTag.Dot: {
          const { obj, chain: chain2 } = kind;
          expression = obj;
          chain = chain2;
          break;
        }
        case ExprKindTag.Index: {
          const { obj, chain: chain2 } = kind;
          expression = obj;
          chain = chain2;
          break;
        }
        case ExprKindTag.Call: {
          const c = kind.value;
          expression = hir.calls[c].callee;
          chain = hir.calls[c].chain;
          break;
        }
        case ExprKindTag.NonNull: {
          const x = kind.value;
          if (isBeforeLink) {
            expression = x;
            chain = Chain.Continue;
            break;
          }
          return false;
        }
        default:
          return false;
      }
      if (chain === Chain.No) return false;
      if (this.matchesPrefix(reference, reference.path.length, expression, true)) return true;
      if (isParenthesized(hir, expression)) return false;
      isBeforeLink = (chain as Chain) === Chain.Continue;
      source = expression;
    }
  }

  /** Returns `e` as an access to a discriminant property of the reference, if it is one. */
  discriminantAccess(reference: Pinned<Reference>, e: ExprId, ty: TypeId): Access | null {
    const kind = checkerHir(this, reference.file).exprs[e].kind;
    if (!(kind.kind === ExprKindTag.Ident || kind.kind === ExprKindTag.Dot || kind.kind === ExprKindTag.Index)) return null;
    const declared = this.walkDeclared;
    const isDeclaredUnion = isUnion(this, declared);
    if (!isDeclaredUnion && !isUnion(this, ty)) return null;
    const access = this.candidateDiscriminantAccess(reference, e);
    if (access === null) return null;
    // Using the declared type keeps a property a discriminant after the members that made it
    // one have been narrowed away.
    const isSubset = isDeclaredUnion && (ty === declared || this.isTypeSubsetOfUnion(ty, declared));
    const testedType = isSubset ? declared : ty;
    return this.isDiscriminantProperty(testedType, access.name) ? access : null;
  }

  /**
   * `isTypeSubsetOfUnion` without its enum rule. True if each member of `source` is a member of
   * the union `target`. It runs for every condition that every reference passes, so a search per
   * member makes n tests of a union of n members cost n^4.
   */
  isTypeSubsetOfUnion(source: TypeId, target: TypeId): boolean {
    const isLarge = hasManyMembers(this, target);
    if (isLarge) {
      const known = this.subsetsOfUnions.lookUp([source, target]);
      if (known !== undefined) {
        return known;
      }
    }
    // Both are in `compareTypes` order, so one pass finds a subset's members.
    let rest = check_Parts(this, target);
    const sourceParts = check_Parts(this, source);
    let found: boolean = true;
    for (const sourcePart of sourceParts) {
      let holds: boolean = false;
      for (;;) {
        const left = rest;
        if (left.length === 0) break;
        rest = subarray(left, 1);
        if (left[0] === sourcePart) {
          holds = true;
          break;
        }
      }
      if (!holds) {
        found = false;
        break;
      }
    }
    if (isLarge) this.subsetsOfUnions.insert([source, target], found);
    return found;
  }

  withHaveSameMembers(union: TypeId, other: TypeId): boolean {
    const unionData = data(this, union);
    const otherData = data(this, other);
    if (!(unionData.it.kind === TypeDataKind.Union && otherData.it.kind === TypeDataKind.Union)) return false;
    const members = unionData.it.value;
    const others = otherData.it.value;
    if (members.length !== others.length) return false;
    if (members.length < MANY_MEMBERS) return isSameList<u32>(members, others, (x, y) => x === y);
    return this.haveSameMembers.getOrInsertWith([union, other], () => isSameList<u32>(members, others, (x, y) => x === y));
  }

  /** `isDiscriminantProperty` */
  isDiscriminantProperty(ty: TypeId, name: SemaAtom): boolean {
    const both = PROP_FLAGS_HAS_NON_UNIFORM_TYPE | PROP_FLAGS_HAS_LITERAL_TYPE;
    if (!isUnion(this, ty)) return false;
    const prop = unionProperty(this, ty, name);
    return (
      prop !== null &&
      (prop.flags & both) >>> 0 === both &&
      holdsFor(typeOfProp(this, prop, MAPPER_ID_IDENTITY), ty => !isGeneric(this, ty))
    );
  }

  /**
   * `getCandidateDiscriminantPropertyAccess`: `x.kind`, `x["kind"]` or a name that aliases one.
   * `x.kind!` doesn't count.
   */
  candidateDiscriminantAccess(reference: Pinned<Reference>, e: ExprId): Access | null {
    const hir = checkerHir(this, reference.file);
    if (hir.exprs[e].kind.kind === ExprKindTag.Ident) return this.discriminantAlias(reference, e);
    const root = reference.root;
    if (root.kind === RootKind.Pattern || root.kind === RootKind.Params) return null;
    const kind = fileInCheckedKind(hir, e);
    if (!(kind.kind === ExprKindTag.Dot || kind.kind === ExprKindTag.Index)) return null;
    const { obj: obj2, chain: chain2 } = kind;
    if (!this.matches(reference, obj2)) return null;
    // `getDiscriminantPropertyAccess` calls `getAccessedPropertyName` only for a candidate,
    // because resolving a constant key's name resolves a type.
    const exprKind = fileInCheckedKind(hir, e);
    let name: SemaAtom;
    if (exprKind.kind === ExprKindTag.Dot) {
      name = exprKind.name;
    } else if (exprKind.kind === ExprKindTag.Index) {
      const index = exprKind.index;
      const literalKey = this.literalKey(reference.file, index);
      if (literalKey === null) return null;
      name = literalKey;
    } else {
      return null;
    }
    // `isNonNullAccess`
    const kind2 = hir.exprs[obj2].kind;
    return new Access(name, chain2 !== Chain.No, kind2.kind === ExprKindTag.NonNull && !isParenthesized(hir, obj2));
  }

  /**
   * Returns the name of `symbol.ValueDeclaration`, if that's a variable declaration, parameter
   * or binding element in `file`.
   */
  nameOfValueDeclaration(file: FileId, symbol: SymbolId): PatId | null {
    "use inline";
    return this.nameOfValueDeclarationIn(checkerBound(this, file), file, symbol);
  }

  nameOfValueDeclarationIn(bound: Pinned<BoundInInArena>, file: FileId, symbol: SymbolId): PatId | null {
    const declared = bound.symbol(symbol);
    if ((declared.flags & SYM_FLAGS_MERGED) !== 0) return this.nameOfMergedValueDeclaration(file, symbol);
    const at = declared.valueDeclaration;
    const decl = at < declared.decls.length ? declared.decls[at] : null;
    if (decl !== null && (decl.kind === DeclKind.Var || decl.kind === DeclKind.Param)) return decl.value;
    return null;
  }

  nameOfMergedValueDeclaration(file: FileId, symbol: SymbolId): PatId | null {
    "use cold";
    const files = this.files;
    const valueDeclaration = files.valueDeclaration(files.sym(file, symbol));
    if (valueDeclaration !== null && (valueDeclaration[1].kind === DeclKind.Var || valueDeclaration[1].kind === DeclKind.Param)) {
      const declFile = valueDeclaration[0];
      const pat = getValueOfDecl(valueDeclaration[1]);
      if (declFile === file) return pat;
    }
    return null;
  }

  /**
   * Returns the variable `e` as an alias of one of the reference's properties:
   * `const k = x.kind`, `const { kind: k } = x`, a variable bound by the pattern that is the
   * reference, or a parameter of the function that is the reference.
   */
  discriminantAlias(reference: Pinned<Reference>, e: ExprId): Access | null {
    const file = reference.file;
    const hir = checkerHir(this, file);
    const bound = checkerBound(this, file);
    const symbol = bound.symbolOfExpr(e);
    let pat: PatId;
    if (symbolIdIsSome(symbol)) {
      const nameOfValueDeclaration = this.nameOfValueDeclaration(file, symbol);
      if (nameOfValueDeclaration === null) return null;
      pat = nameOfValueDeclaration;
    } else {
      // `getResolvedSymbol`, for a pattern: one of its variables can be a global or an export
      // of a merged namespace. An alias of a property isn't found this way, see `noteChain`.
      const kind = hir.exprs[e].kind;
      if (kind.kind !== ExprKindTag.Ident) return null;
      const name = kind.value;
      if (reference.root.kind !== RootKind.Pattern) return null;
      const resolved = symbolOfIdentifier(this, file, e, name);
      if (resolved === null) return null;
      const valueDeclaration = this.files.valueDeclaration(resolved);
      if (valueDeclaration === null || valueDeclaration[1].kind !== DeclKind.Var) return null;
      const declFile = valueDeclaration[0];
      const pat2 = getValueOfDecl(valueDeclaration[1]);
      if (declFile !== file) return null;
      pat = pat2;
    }
    const parent = bound.patParent[pat];
    const root = reference.root;
    if (root.kind === RootKind.Pattern) {
      const target = root.value;
      if (parent.kind === PatParentKind.Prop) {
        const { first: parentPat, second: prop } = parent;
        if (parentPat === target && exprIdIsNone(hir.patProps[prop].default_) && !hir.patProps[prop].isRest) {
          const name = this.literalPropertyNameText(file, hir.patProps[prop].key, hir.patProps[prop].keyPos);
          if (name === null) return null;
          return new Access(name, false, false);
        }
      }
      if (parent.kind === PatParentKind.Elem) {
        const { first: parentPat, second: elem } = parent;
        if (parentPat === target && exprIdIsNone(hir.patElems[elem].default_) && !hir.patElems[elem].isRest) {
          const kind = hir.pats[parentPat].kind;
          if (kind.kind !== PatKindTag.Array) return null;
          const elems = kind.value;
          const name = numberName(this, (elem - elems.start) >>> 0);
          return new Access(name, false, false);
        }
      }
      return null;
    }
    const referenceRoot = reference.root;
    if (referenceRoot.kind === RootKind.Params) {
      const func = referenceRoot.value;
      if (parent.kind === PatParentKind.Param) {
        const p = parent.value;
        if (bound.paramFn[p] === func && exprIdIsNone(hir.params[p].default_) && (hir.params[p].flags & FLAGS_REST) === 0) {
          // `getAccessedPropertyName`: its index among the parameters, which include a `this`
          // parameter, although the tuples have no element for it.
          const paramIndex = (((p - hir.fns[func].params.start) >>> 0) + bitOf(paramIdIsSome(hir.fns[func].thisParam))) >>> 0;
          const name = numberName(this, paramIndex);
          return new Access(name, false, false);
        }
      }
      return null;
    }
    if ((bound.symbol(symbol).flags & SYM_FLAGS_CONST) === 0 || !this.isConstantName(file, symbol)) return null;
    const patParent = parent;
    if (patParent.kind === PatParentKind.Var) {
      const d = patParent.value;
      if (typeNodeIdIsNone(hir.varDecls[d].ty) && exprIdIsSome(hir.varDecls[d].init)) {
        const init = hir.varDecls[d].init;
        const kind = fileInCheckedKind(hir, init);
        if (kind.kind === ExprKindTag.Dot || kind.kind === ExprKindTag.Index) return this.candidateDiscriminantAccess(reference, init);
        return null;
      }
    }
    if (patParent.kind === PatParentKind.Prop || patParent.kind === PatParentKind.Elem) {
      const parentPat = patParent.first;
      // `const { kind: k } = x`, `const [k] = x`
      const hasDefault = exprIdIsSome(patParentInitializer(parent, hir));
      const item = bound.patParent[parentPat];
      if (item.kind !== PatParentKind.Var) return null;
      const d = item.value;
      const init = hir.varDecls[d].init;
      const holds =
        hasDefault ||
        typeNodeIdIsSome(hir.varDecls[d].ty) ||
        exprIdIsNone(init) ||
        holdsFor(
          hir.exprs[init].kind,
          kind => !(kind.kind === ExprKindTag.Ident || kind.kind === ExprKindTag.Dot || kind.kind === ExprKindTag.Index),
        );
      if (holds || !this.matches(reference, init)) return null;
      // `getDestructuringPropertyName`
      const kind = hir.pats[parentPat].kind;
      if (parent.kind === PatParentKind.Prop) {
        const prop = parent.second;
        const name = bindingElementPropertyName(hir, prop);
        const literalPropertyNameText = this.literalPropertyNameText(file, name, hir.patProps[prop].keyPos);
        if (literalPropertyNameText === null) return null;
        return new Access(literalPropertyNameText, false, false);
      }
      if (parent.kind === PatParentKind.Elem && kind.kind === PatKindTag.Array) {
        const elem = parent.second;
        const elems = kind.value;
        const name = numberName(this, (elem - elems.start) >>> 0);
        return new Access(name, false, false);
      }
      return null;
    }
    return null;
  }

  /** `getLiteralPropertyNameText` of the name `name` at `pos`. */
  literalPropertyNameText(file: FileId, name: PropKey, pos: u32): SemaAtom | null {
    const text = this.tryGetNameFromPropertyName(file, name, pos);
    if (text === null) return null;
    return !atoms(this).isSymbolName(text) ? text : null;
  }

  /** `tryGetNameFromType` of `getLiteralTypeFromPropertyName` of the name `name` at `pos`. */
  tryGetNameFromPropertyName(file: FileId, name: PropKey, pos: u32): SemaAtom | null {
    if (name.kind === PropKeyKind.Private) return null;
    if (name.kind === PropKeyKind.None) {
      const ty = literalTypeFromPropertyName(this, file, name, NameKind.Identifier, pos);
      if (ty === null) return null;
      return propertyNameOfType(this, ty);
    }
    return memberName(this, file, name);
  }

  /** `isSomeSymbolAssignedWorker` */
  anyBindingAssigned(file: FileId, pat: PatId): boolean {
    const hir = checkerHir(this, file);
    const kind = hir.pats[pat].kind;
    switch (kind.kind) {
      case PatKindTag.Missing:
        return false;
      case PatKindTag.Ident: {
        const symbol = checkerBound(this, file).patSymbol[pat];
        return symbolIdIsSome(symbol) && this.isSymbolAssigned(file, symbol);
      }
      case PatKindTag.Object: {
        const props = kind.value;
        const from = props.start;
        const end = (props.start + props.len) >>> 0;
        return anyFrom(from, end, i => this.anyBindingAssigned(file, hir.patProps[patPropIdFrom(i)].value));
      }
      case PatKindTag.Array: {
        const elems = kind.value;
        const from = elems.start;
        const end = (elems.start + elems.len) >>> 0;
        return anyFrom(from, end, i => this.anyBindingAssigned(file, hir.patElems[patElemIdFrom(i)].pat));
      }
    }
  }

  /**
   * `isConstantReference` for the binding pattern `pat`. True if it belongs to a `const`, or to
   * a parameter or `catch` clause none of whose names is assigned.
   */
  isConstantPattern(file: FileId, pat: PatId): boolean {
    const hir = checkerHir(this, file);
    const bound = checkerBound(this, file);
    const root = rootPattern(bound, pat);
    const item = bound.patParent[root];
    if (item.kind === PatParentKind.Param) return !this.anyBindingAssigned(file, root);
    if (item.kind === PatParentKind.Var) {
      const d = item.value;
      const stmt = bound.varStmt[d];
      if (stmtIdIsSome(stmt) && hir.stmts[stmt].kind.kind === StmtKindTag.Try) return !this.anyBindingAssigned(file, root);
      const kind = hir.varDecls[d].kind;
      if (kind === VarKind.Const || kind === VarKind.Using || kind === VarKind.AwaitUsing) return true;
      return false;
    }
    return false;
  }

  /**
   * `isConstantReference`. True if the reference's value can't have changed since a test of it
   * was stored in a constant.
   */
  isConstantReference(reference: Pinned<Reference>): boolean {
    const file = reference.file;
    const hir = checkerHir(this, file);
    if (reference.path.length !== 0) {
      this.flowMemo.chainsAskedWhereTheyStand = wrapU64(this.flowMemo.chainsAskedWhereTheyStand + 1n);
      if (exprIdIsNone(reference.at)) return false;
      // Only this exact syntax leads to the name. `a!.b`, `(a).b` and `(f(), a).b` aren't
      // recognized.
      let at: ExprId = reference.at;
      for (const item of reference.path.all()) {
        const kind = fileInCheckedKind(hir, at);
        if (!(kind.kind === ExprKindTag.Dot || kind.kind === ExprKindTag.Index)) return false;
        const obj = kind.obj;
        if (isParenthesized(hir, obj)) return false;
        at = obj;
      }
      const kind = hir.exprs[at].kind;
      if (!(kind.kind === ExprKindTag.Ident || kind.kind === ExprKindTag.This)) return false;
    }
    const root = reference.root;
    let isConstantRoot: boolean;
    switch (root.kind) {
      case RootKind.This:
        isConstantRoot = true;
        break;
      case RootKind.Symbol:
        isConstantRoot = this.isConstantName(file, root.value);
        break;
      case RootKind.Global: {
        const name = root.value;
        isConstantRoot = this.isGlobalConstant(name);
        break;
      }
      case RootKind.Pattern:
        isConstantRoot = this.isConstantPattern(file, root.value);
        break;
      case RootKind.Super:
      case RootKind.ImportMeta:
      case RootKind.NewTarget:
      case RootKind.Params:
      case RootKind.Other:
        isConstantRoot = false;
        break;
    }
    const end = reference.path.length;
    if (!isConstantRoot) return false;
    let found: boolean = false;
    for (let item = end - 1; item >= 0; item--) {
      if (this.nameOfStep(reference, item) === null) {
        found = true;
        break;
      }
    }
    if (found) return false;
    // For `a.b.c`, neither `b` in `a` nor `c` in `a.b` can be assigned.
    let at: ExprId = reference.at;
    for (let step = end - 1; step >= 0; step--) {
      const kind = fileInCheckedKind(hir, at);
      if (!(kind.kind === ExprKindTag.Dot || kind.kind === ExprKindTag.Index)) return false;
      const obj = kind.obj;
      const name = this.nameOfStep(reference, step);
      if (name === null) return false;
      const object = typeOfExpr(this, file, obj);
      const object2 = this.nonNullable(object);
      const object3 = apparentType(this, object2);
      if (!this.isReadonlyProperty(object3, name)) return false;
      at = obj;
    }
    return true;
  }

  /**
   * `GetRootDeclaration(symbol.ValueDeclaration)` for a variable or a parameter. `null` for
   * anything else.
   */
  rootDeclaration(file: FileId, symbol: SymbolId): PatParent {
    const bound = checkerBound(this, file);
    const pat = this.nameOfValueDeclarationIn(bound, file, symbol);
    if (pat !== null) return errorsNamesAndExportsRootDeclaration(bound, pat);
    return { kind: PatParentKind.None };
  }

  /** `isParameterOrMutableLocalVariable` */
  isParameterOrMutableLocalVariable(file: FileId, symbol: SymbolId): boolean {
    return this.isParameterOrMutableLocalDeclaration(file, this.rootDeclaration(file, symbol));
  }

  isParameterOrMutableLocalDeclaration(file: FileId, root: PatParent): boolean {
    const hir = checkerHir(this, file);
    const bound = checkerBound(this, file);
    if (root.kind === PatParentKind.Param) return true;
    if (root.kind === PatParentKind.Var) {
      const d = root.value;
      const stmt = bound.varStmt[d];
      // `IsCatchClause(declaration.Parent)`
      return (stmtIdIsSome(stmt) && hir.stmts[stmt].kind.kind === StmtKindTag.Try) || isMutableLocalVariableDeclaration(this, file, d);
    }
    return false;
  }

  /** `isSymbolAssigned` */
  isSymbolAssigned(file: FileId, symbol: SymbolId): boolean {
    return this.lastAssignmentPos(file, symbol) !== 0;
  }

  /**
   * `isConstantReference` for a name. A declaration with an `export` modifier isn't constant,
   * because the name resolves to the export symbol, which isn't followed.
   */
  isConstantName(file: FileId, symbol: SymbolId): boolean {
    const hir = checkerHir(this, file);
    const root = this.rootDeclaration(file, symbol);
    // `isConstantVariable`
    if (root.kind === PatParentKind.Var) {
      const d = root.value;
      if ((hir.varDecls[d].flags & FLAGS_EXPORT) !== 0) return false;
    }
    if (this.isParameterOrMutableLocalDeclaration(file, root)) return !this.isSymbolAssigned(file, symbol);
    if (root.kind === PatParentKind.Var) {
      const d = root.value;
      const kind = hir.varDecls[d].kind;
      if (kind === VarKind.Const || kind === VarKind.Using || kind === VarKind.AwaitUsing) return true;
      return false;
    }
    const all = checkerBound(this, file).symbol(symbol).decls;
    const decl = all.length > 0 ? all[0] : null;
    if (decl !== null && decl.kind === DeclKind.Fn) {
      const f = decl.value;
      if (hir.fns[f].kind === FnKind.Expr) return true;
    }
    return false;
  }

  /** `isReadonlySymbol(getPropertyOfType(object, name))` */
  isReadonlyProperty(object: TypeId, name: SemaAtom): boolean {
    const propertyOfType = getPropertyOfType(this, object, name);
    return propertyOfType !== null && isReadonlySymbol(this, propertyOfType[0]);
  }

  /**
   * `getNarrowedTypeOfSymbol`. Returns the type at `e` of a variable bound by a pattern that
   * destructures a union. Tests of the pattern's other variables determine which member of the
   * union was destructured.
   */
  narrowBinding(file: FileId, e: ExprId, symbol: SymbolId, declared: TypeId): TypeId {
    const hir = checkerHir(this, file);
    const bound = checkerBound(this, file);
    const pat = this.nameOfValueDeclaration(file, symbol);
    if (pat === null) return declared;
    const item = bound.patParent[pat];
    let parent: u32;
    let len: usize;
    switch (item.kind) {
      case PatParentKind.Param:
        return this.narrowDependentParameter(file, e, item.value, declared);
      case PatParentKind.Prop: {
        const { first: parent2, second: prop } = item;
        if (exprIdIsNone(hir.patProps[prop].default_) && !hir.patProps[prop].isRest) {
          const kind = hir.pats[parent2].kind;
          if (kind.kind === PatKindTag.Object) {
            const props = kind.value;
            parent = parent2;
            len = props.len;
          } else {
            return declared;
          }
          break;
        }
        return declared;
      }
      case PatParentKind.Elem: {
        const { first: parent2, second: elem } = item;
        if (exprIdIsNone(hir.patElems[elem].default_) && !hir.patElems[elem].isRest) {
          const kind = hir.pats[parent2].kind;
          if (kind.kind === PatKindTag.Array) {
            const elems = kind.value;
            parent = parent2;
            len = elems.len;
          } else {
            return declared;
          }
          break;
        }
        return declared;
      }
      default:
        return declared;
    }
    if (len < 2) return declared;
    const root = rootPattern(bound, parent);
    const boundItem = bound.patParent[root];
    let isParameter: boolean;
    if (boundItem.kind === PatParentKind.Param) {
      isParameter = true;
    } else {
      if (boundItem.kind !== PatParentKind.Var) return declared;
      const d = boundItem.value;
      const kind = hir.varDecls[d].kind;
      if (!(kind === VarKind.Const || kind === VarKind.Using || kind === VarKind.AwaitUsing)) return declared;
      // `NodeFlagsConstant`
      isParameter = false;
    }
    // `NodeCheckFlagsInCheckIdentifier`
    if (this.inCheckIdentifier.all().some(other => other[0] === file && other[1] === parent)) return declared;
    this.inCheckIdentifier.push([file, parent]);
    const flow = bound.flowOfExpr(e);
    const parentTy = typeForBindingElementParent(this, file, pat, parent);
    const parentTy2 = mapType(this, parentTy, baseConstraintOrType);
    let ty: TypeId;
    if (!isUnion(this, parentTy2) || (isParameter && this.anyBindingAssigned(file, root))) {
      ty = declared;
    } else {
      const node = hir.node<PatId>(parent, patIdToNode);
      const reference = pinned(Reference.synthetic(file, { kind: RootKind.Pattern, value: parent }, new Records<Step>(128), node));
      const walk = pinned(Walk.new(reference, parentTy2, parentTy2, { kind: CrossingKind.Yes }));
      const narrowed = this.getFlowTypeOfReference(walk, flow);
      if (typeIdIsNever(narrowed)) ty = TYPE_ID_NEVER;
      else ty = typeOfBindingElement(this, file, pat, narrowed, true);
    }
    if (this.inCheckIdentifier.length > 0) this.inCheckIdentifier.pop();
    return ty;
  }

  /**
   * `getNarrowedTypeOfSymbol` for the parameter `p` at `e`. If it has no type annotation and the
   * contextual signature of the function has a single rest parameter that is a union of tuples,
   * tests of the other parameters determine which tuple was passed.
   */
  narrowDependentParameter(file: FileId, e: ExprId, p: ParamId, declared: TypeId): TypeId {
    const hir = checkerHir(this, file);
    const bound = checkerBound(this, file);
    const param = hir.params[p];
    if (typeNodeIdIsSome(param.ty) || exprIdIsSome(param.default_) || (param.flags & FLAGS_REST) !== 0) return declared;
    const func = bound.paramFn[p];
    const params = hir.fns[func].params;
    // A `this` parameter is one of the parameters that are counted.
    const count = params.len + bitOf(paramIdIsSome(hir.fns[func].thisParam));
    const flow = bound.flowOfExpr(e);
    // `isContextSensitiveFunctionOrObjectLiteralMethod`: a function with its own type
    // parameters takes nothing from its context.
    if (
      count < 2 ||
      holdsFor(hir.fns[func].kind, kind => !(kind === FnKind.Expr || kind === FnKind.Arrow || kind === FnKind.Method)) ||
      !hir.fns[func].typeParams.isEmpty()
    )
      return declared;
    const sig = contextualSignature(this, file, func);
    if (sig === null) return declared;
    const sigParams = declSigParams(this, sig);
    const all = listDeref<SigParam>(sigParams);
    if (all.length !== 1) return declared;
    const rest = all[0];
    if (!rest.rest) return declared;
    const declaredRest = rest.ty;
    const context = takesContext(this, file, func);
    const level: usize | null = context !== null ? getInferenceContext(this, file, context) : null;
    const typeId: TypeId | null =
      level !== null
        ? withInferenceContext(this, level, (c, context) => {
            const mapper = nonFixingMapper(c, context, declaredRest);
            return instantiate(c, declaredRest, mapper);
          })
        : null;
    const instantiated = typeId ?? declaredRest;
    // `getReducedApparentType`
    const restTy = reducedApparentType(this, instantiated);
    if (!isUnion(this, restTy) || !everyType(this, restTy, (c, m) => isTuple(c, m))) return declared;
    const from = params.start;
    const end = (params.start + params.len) >>> 0;
    if (anyFrom(from, end, i => this.anyBindingAssigned(file, hir.params[paramIdFrom(i)].pat))) return declared;
    const root: Root = { kind: RootKind.Params, value: func };
    const node = hir.node<FnId>(func, fnIdToNode);
    const reference = pinned(Reference.synthetic(file, root, new Records<Step>(128), node));
    const walk = pinned(Walk.new(reference, restTy, restTy, { kind: CrossingKind.Yes }));
    const narrowed = this.getFlowTypeOfReference(walk, flow);
    // This is the result whether or not anything was narrowed, so a parameter declared `x?`
    // doesn't get `undefined` added.
    const index = numberLiteral(this, (p - params.start) >>> 0, false);
    return indexedAccess(this, narrowed, index);
  }

  /**
   * `container != f.flowContainer` at the start of a function. The part that depends on the
   * variable is evaluated once per walk.
   */
  settleCrossing(walk: Pinned<Walk>): boolean {
    walk.crossing = this.settledCrossing(walk.reference.file, walk.crossing);
    const crossing = walk.crossing;
    if (crossing.kind === CrossingKind.Times) {
      const times = crossing.value;
      if (walk.crossed < times) {
        walk.crossed = (walk.crossed + 1) >>> 0;
        return true;
      }
    }
    if (crossing.kind === CrossingKind.Yes) return true;
    return false;
  }

  /** True if every reference to the same thing in the same function crosses as many starts of functions. */
  crossesWhereverItIs(walk: Pinned<Walk>): boolean {
    "use inline";
    const crossing = walk.crossing;
    if (crossing.kind === CrossingKind.PastLastAssignment) {
      const { first: symbol, second: e } = crossing;
      return this.flowContainersUpToDeclaration(walk.reference.file, symbol, e) === 0;
    }
    return true;
  }

  /** Returns `crossing` with the part that depends on the variable evaluated. */
  settledCrossing(file: FileId, crossing: Crossing): Crossing {
    let times: u32;
    switch (crossing.kind) {
      case CrossingKind.No:
      case CrossingKind.Yes:
      case CrossingKind.Times:
        return crossing;
      case CrossingKind.UpToDeclaration: {
        const symbol = crossing.first;
        times = this.flowContainersUpToDeclaration(file, symbol, crossing.second);
        break;
      }
      case CrossingKind.PastLastAssignment: {
        const { first: symbol, second: e } = crossing;
        if (this.isPastLastAssignment(file, symbol, e)) times = this.flowContainersUpToDeclaration(file, symbol, e);
        else times = 0;
        break;
      }
    }
    if (times === 0) return { kind: CrossingKind.No };
    if (times === 0xffffffff) return { kind: CrossingKind.Yes };
    return { kind: CrossingKind.Times, value: times };
  }

  /**
   * Returns `f`'s parent if `f` is `IsFunctionExpressionOrArrowFunction` or
   * `IsObjectLiteralOrClassExpressionMethodOrAccessor`. Only those have a start node with
   * `outer`.
   */
  parentOfFunctionWithOuterFlow(file: FileId, f: FnId): Parent | null {
    const hir = checkerHir(this, file);
    const bound = checkerBound(this, file);
    const kind = hir.fns[f].kind;
    const owner = bound.fns[f].owner;
    switch (kind) {
      case FnKind.Expr:
      case FnKind.Arrow:
        if (owner.kind === FnOwnerKind.Expr) return bound.parentOfExpr(owner.value);
        break;
      case FnKind.Method:
      case FnKind.Getter:
      case FnKind.Setter:
        if (owner.kind === FnOwnerKind.Expr) return bound.parentOfExpr(owner.value);
        if (owner.kind === FnOwnerKind.Member) {
          const m = owner.value;
          const item = bound.memberOwner[m];
          if (item.kind === MemberOwnerKind.Class) {
            const c = item.value;
            const boundItem = bound.classOwner[c];
            if (boundItem.kind === ClassOwnerKind.Expr) return { kind: ParentKind.Expr, value: boundItem.value };
            return null;
          }
          return null;
        }
        break;
    }
    return null;
  }

  /** True if `variable` is declared in the function that has the innermost loop in progress. */
  isInFunctionOfInnermostLoop(file: FileId, variable: VarDeclId): boolean {
    if (this.flowLoops.length === 0) return false;
    const reference = this.flowLoops.room[this.flowLoops.length - 1].reference;
    const bound = checkerBound(this, file);
    const statement = bound.varStmt[variable];
    return (
      reference.file === file &&
      exprIdIsSome(reference.at) &&
      stmtIdIsSome(statement) &&
      enclosingFnOfExpr(this, file, reference.at) === enclosingFn(this, file, bound.parentOfStmt(statement))
    );
  }

  /** `checkIdentifier`'s `declarationContainer`, for a variable or parameter in `file`. */
  declarationContainer(file: FileId, symbol: SymbolId): Container | null {
    const bound = checkerBound(this, file);
    const rootDeclaration = this.rootDeclaration(file, symbol);
    let declaredIn: Parent;
    if (rootDeclaration.kind === PatParentKind.Param) {
      declaredIn = { kind: ParentKind.ParamDefault, value: rootDeclaration.value };
    } else {
      if (rootDeclaration.kind === PatParentKind.Var && stmtIdIsSome(bound.varStmt[rootDeclaration.value])) {
        const d = rootDeclaration.value;
        declaredIn = bound.parentOfStmt(bound.varStmt[d]);
      } else {
        return null;
      }
    }
    return getControlFlowContainer(this, file, declaredIn);
  }

  /**
   * From `checkIdentifier`. Returns how many times `flowContainer` moves to the enclosing
   * container, starting from `e`'s, until it's `declarationContainer`. Returns `u32::MAX` if no
   * walk can leave `declarationContainer` or a container isn't known.
   */
  flowContainersUpToDeclaration(file: FileId, symbol: SymbolId, e: ExprId): u32 {
    const bound = checkerBound(this, file);
    const declarationContainer = this.declarationContainer(file, symbol);
    if (declarationContainer === null) return 0xffffffff;
    if (!(declarationContainer.kind === ContainerKind.Fn && this.parentOfFunctionWithOuterFlow(file, declarationContainer.value) !== null))
      return 0xffffffff;
    let flowContainer = getControlFlowContainer(this, file, bound.parentOfExpr(e));
    let times: u32 = 0;
    while (!containerEq(flowContainer, declarationContainer)) {
      let parent: Parent | null;
      if (flowContainer.kind === ContainerKind.Fn) {
        parent = this.parentOfFunctionWithOuterFlow(file, flowContainer.value);
      } else {
        if (flowContainer.kind === ContainerKind.Other) return 0xffffffff;
        parent = null;
      }
      if (parent === null) break;
      times = (times + 1) >>> 0;
      flowContainer = getControlFlowContainer(this, file, parent);
    }
    return times;
  }

  /** True if no function contains the declaration of `variable`. */
  isOutsideOfFunctions(file: FileId, variable: VarDeclId): boolean {
    const bound = checkerBound(this, file);
    const statement = bound.varStmt[variable];
    return stmtIdIsSome(statement) && enclosingFn(this, file, bound.parentOfStmt(statement)) === null;
  }

  /** The node whose assignments `markNodeAssignments` marks for the variable `symbol`. */
  functionThatDeclares(file: FileId, symbol: SymbolId): Node | null {
    const hir = checkerHir(this, file);
    const pat = this.nameOfValueDeclaration(file, symbol);
    if (pat === null) return null;
    return functionOrSourceFileOf(hir, hir.node<PatId>(pat, patIdToNode));
  }

  /**
   * `initialType` without `assumeInitialized`: `undefined` for `autoType` and `autoArrayType`,
   * else `declared | undefined`.
   */
  startUnassigned(walk: Pinned<Walk>): void {
    const declared = walk.declared;
    if (this.isAutomaticType(declared)) {
      walk.initial = TYPE_ID_UNDEFINED;
      walk.start = Start.Known;
      return;
    }
    if (
      this.p.files.options.strictNullChecks &&
      !isAny(this, declared) &&
      declared !== TYPE_ID_UNKNOWN &&
      !check_Parts(this, declared).includes(TYPE_ID_UNDEFINED)
    ) {
      walk.start = Start.Unassigned;
      return;
    }
    walk.initial = optional(this, declared);
    walk.start = Start.Known;
  }

  /** How many of the nodes around `e` are given to `checkNodeDeferred`. */
  deferralDepth(file: FileId, e: ExprId): usize {
    const hir = checkerHir(this, file);
    let depth: usize = 0;
    hir.findAncestor(hir.parent(hir.node<ExprId>(e, exprIdToNode)), (n: Node): boolean => {
      const withKind = hir.withKind(n);
      let holds: boolean;
      switch (withKind) {
        case Kind.FunctionExpression:
        case Kind.ArrowFunction:
        case Kind.ClassExpression:
          holds = true;
          break;
        case Kind.MethodDeclaration:
        case Kind.GetAccessor:
        case Kind.SetAccessor:
          holds = hir.withKind(hir.parent(n)) === Kind.ObjectLiteralExpression;
          break;
        default:
          holds = false;
      }
      const holds2 = holds;
      depth += bitOf(holds2);
      return false;
    });
    return depth;
  }

  settleStart(walk: Pinned<Walk>): void {
    "use inline";
    const reference = walk.reference;
    if (assumesInitialized(this, reference.file, reference.at, walk.declared)) {
      walk.start = Start.Known;
      return;
    }
    this.startUnassigned(walk);
  }

  /** True if `checkIdentifier` asks `isPastLastAssignment` for the parameter or mutable local variable `symbol` at `e`. */
  isCapturedWithOuterFlow(file: FileId, symbol: SymbolId, e: ExprId): boolean {
    if (!this.isParameterOrMutableLocalVariable(file, symbol)) return false;
    const container = getControlFlowContainer(this, file, checkerBound(this, file).parentOfExpr(e));
    const errorsContainer = this.declarationContainer(file, symbol);
    return (
      errorsContainer !== null &&
      !containerEq(errorsContainer, container) &&
      container.kind === ContainerKind.Fn &&
      this.parentOfFunctionWithOuterFlow(file, container.value) !== null
    );
  }

  /** Returns the reference's type where `walk` ends without reaching an assignment. */
  initialOf(walk: Pinned<Walk>): TypeId {
    if (walk.start === Start.Unsettled) this.settleStart(walk);
    if (walk.start === Start.Unassigned) {
      walk.initial = optional(this, walk.declared);
      walk.start = Start.Known;
    }
    return walk.initial;
  }

  /** True if `initialOf` is the declared type. */
  startsAsDeclared(walk: Pinned<Walk>): boolean {
    if (walk.start === Start.Unsettled) this.settleStart(walk);
    return walk.start === Start.Known && walk.initial === walk.declared;
  }

  /** `narrowTypeByDiscriminant` */
  narrowByDiscriminant(ty: TypeId, access: Access, narrow: (a: Checker, b: TypeId) => TypeId): TypeId {
    const typeOfDiscriminant = this.typeOfDiscriminant(ty, access);
    if (typeOfDiscriminant === null) return ty;
    const [prop, hasNever] = typeOfDiscriminant;
    const narrowed = narrow(this, prop);
    // The property type of every member overlaps the union of all of them, unless it is
    // `never`.
    if (narrowed === prop && !hasNever) return ty;
    return this.membersWithDiscriminant(ty, access.name, narrowed);
  }

  /**
   * Returns the type that the property `access` reads has in `ty`, and whether it's `never` in
   * some member. `null` means the property is ignored.
   */
  typeOfDiscriminant(ty: TypeId, access: Access): [TypeId, boolean] | null {
    const removeNullable =
      this.p.files.options.strictNullChecks && (access.optional || access.nonNull) && maybeTypeOfKind(this, ty, NULLABLE);
    const base = removeNullable ? this.typeWithFacts(ty, NE_UNDEFINED_OR_NULL) : ty;
    const typeId = typeOfPropertyOfType(this, base, access.name);
    if (typeId === null) return null;
    let prop: TypeId = typeId;
    if (prop === TYPE_ID_BLANK) return null;
    let hasNever: boolean = typeIdIsNever(prop);
    if (!hasNever) {
      hasNever = check_Parts(this, base).some(x => {
        const typesTypeId = typeOfPropertyOrIndexSignatureOfType(this, x, access.name);
        return typesTypeId !== null && typeIdIsNever(typesTypeId);
      });
    }
    if (removeNullable && access.optional) prop = optional(this, prop);
    return [prop, hasNever];
  }

  /** Returns the members of `ty` whose property `name` overlaps `narrowed`. */
  membersWithDiscriminant(ty: TypeId, name: SemaAtom, narrowed: TypeId): TypeId {
    return filter(this, ty, (c, m) => {
      const discriminant = typeOfPropertyOrIndexSignatureOfType(c, m, name) ?? TYPE_ID_UNKNOWN;
      return !typeIdIsNever(discriminant) && !typeIdIsNever(narrowed) && areComparable(c, narrowed, discriminant);
    });
  }

  /**
   * True if `narrow` may narrow `reference` by `expr`, the flow node `flow`'s test. If false,
   * `narrow` wouldn't run a query and would return its input type.
   */
  isTestAbout(reference: Pinned<Reference>, flow: FlowId, expr: ExprId): boolean {
    const file = reference.file;
    // Every comparison resolves the name of the reference's outermost key.
    if (reference.unresolved !== 0) return true;
    const memo = this.flowMemo;
    const x = memo.narrowingIndexFile === file;
    const tests: Lasting<TestSubjects[]> = x ? memo.narrowing.tests.all() : !x && memo.testsOf === file ? memo.tests.all() : [];
    if (flow < tests.length) {
      const test = tests[flow];
      if (test.state !== 0) return test.concerns(reference);
    }
    return this.analyzeTest(file, flow, expr).concerns(reference);
  }

  analyzeTest(file: FileId, flow: FlowId, expr: ExprId): TestSubjects {
    "use noinline";
    let about: TestSubjects = new TestSubjects(TEST_SUBJECTS_KNOWN, [
      [0, 0],
      [0, 0],
      [0, 0],
    ]);
    const ref = new Ref<TestSubjects>(about);
    this.noteTestTestSubjects(file, expr, 0, ref);
    about = ref.value;
    const nodes = checkerBound(this, file).flow.length;
    const memo = this.flowMemo;
    // Nearly all walks are in the file being checked.
    if (this.task.file === file && memo.testsOf !== file && memo.narrowingIndexFile !== file) {
      memo.testsOf = file;
      memo.tests.length = 0;
      memo.tests.resize(nodes, TestSubjects.default());
    }
    if (memo.testsOf === file) memo.tests.room[flow] = about;
    return about;
  }

  /**
   * Adds to `about` every expression `narrow` compares a reference with for the test `e`.
   * `level` counts the constants holding a test that have been followed so far.
   */
  noteTest(file: FileId, e: ExprId, level: u32, about: Pinned<TestRoots>): void {
    this.noteTestInTestRoots(this.trees(file), e, level, about);
  }

  /**
   * Adds to `about` every expression `narrow` compares a reference with for the test `e`.
   * `level` counts the constants holding a test that have been followed so far.
   */
  noteTestTestSubjects(file: FileId, e: ExprId, level: u32, about: Ref<TestSubjects>): void {
    this.noteTestInTestSubjects(this.trees(file), e, level, about);
  }

  trees(file: FileId): Trees {
    return new Trees(file, checkerHir(this, file), checkerBound(this, file));
  }

  noteTestIn<U extends { bailsOnComputedKey(resolves: ResolvesKey): boolean; addUnion(): void; add(root: u32, given: u32): void }>(
    trees: Trees,
    e: ExprId,
    level: u32,
    about: U,
  ): void {
    if (isFull(about) || isStackLow(this)) return;
    const { file, hir, bound } = trees;
    this.noteChain(trees, e, true, TEST_SUBJECTS_NO_PROPERTY, about);
    const kind = hir.exprs[e].kind;
    let exprId: ExprId;
    switch (kind.kind) {
      case ExprKindTag.Ident:
        if (level < 5) {
          // `const ok = test; if (ok)`
          const symbol = bound.symbolOfExpr(e);
          if (symbolIdIsSome(symbol) && (bound.symbol(symbol).flags & SYM_FLAGS_CONST) !== 0) {
            const pat = this.nameOfValueDeclarationIn(bound, file, symbol);
            if (pat !== null) {
              const item = bound.patParent[pat];
              if (item.kind === PatParentKind.Var) {
                const d = item.value;
                if (typeNodeIdIsNone(hir.varDecls[d].ty) && exprIdIsSome(hir.varDecls[d].init)) {
                  this.noteTestIn(trees, hir.varDecls[d].init, (level + 1) >>> 0, about);
                  return;
                }
              }
            }
          }
          return;
        }
        return;
      case ExprKindTag.Call: {
        const c = kind.value;
        const call = hir.calls[c];
        // `hasMatchingArgument`: for `x.a`, an argument or a receiver `x` is enough to
        // resolve the effects signature of the call.
        const range = call.args.range();
        const all = hir.ids;
        const [from, to] = range;
        for (let i = from; i < to; i++) {
          const argument = scopeIdFrom(all[i]);
          this.noteChain(trees, argument, true, 0, about);
        }
        const exprKind = fileInCheckedKind(hir, call.callee);
        if (exprKind.kind === ExprKindTag.Dot) {
          this.noteChain(trees, exprKind.obj, false, 0, about);
          return;
        }
        return;
      }
      case ExprKindTag.NonNull:
        exprId = kind.value;
        break;
      case ExprKindTag.Satisfies:
        exprId = kind.expr;
        break;
      case ExprKindTag.Unary:
        if (kind.op === UnOp.Not) {
          this.noteTestIn(trees, kind.operand, level, about);
          return;
        }
        return;
      case ExprKindTag.Assign:
        this.noteTestIn(trees, kind.value, level, about);
        return;
      case ExprKindTag.Binary: {
        const op = kind.op;
        const { left, right } = kind;
        switch (op) {
          case BinOp.EqEq:
          case BinOp.NotEq:
          case BinOp.EqEqEq:
          case BinOp.NotEqEq: {
            const l = Checker.referenceCandidateIn(hir, left);
            const r = Checker.referenceCandidateIn(hir, right);
            const all: Lasting<[u32, u32][]> = [
              [l, r],
              [r, l],
            ];
            for (const [side, other] of all) {
              const kind = fileInCheckedKind(hir, side);
              if (kind.kind === ExprKindTag.Index) {
                if (Checker.isComputedKey(trees, kind.index) && about.bailsOnComputedKey(ResolvesKey.Always)) return;
              }
              const kind2 = hir.exprs[side].kind;
              if (kind2.kind === ExprKindTag.Unary && kind2.op === UnOp.Typeof) {
                this.noteChain(trees, kind2.operand, true, TEST_SUBJECTS_NO_PROPERTY, about);
              } else {
                const kind = hir.exprs[other].kind;
                if (kind.kind === ExprKindTag.True || kind.kind === ExprKindTag.False) {
                  // `test(x) === true`
                  this.noteTestIn(trees, side, level, about);
                } else {
                  // `"a" in x` narrows `x.a`.
                  this.noteChain(trees, side, true, TEST_SUBJECTS_NO_PROPERTY, about);
                }
              }
            }
            return;
          }
          case BinOp.Instanceof:
            this.noteChain(trees, left, false, TEST_SUBJECTS_NO_PROPERTY, about);
            return;
          case BinOp.In:
            this.noteChain(trees, right, false, 0, about);
            return;
          case BinOp.Comma:
            this.noteTestIn(trees, right, level, about);
            return;
          case BinOp.And:
          case BinOp.Or:
            about.addUnion();
            this.noteTestIn(trees, left, level, about);
            this.noteTestIn(trees, right, level, about);
            return;
          default:
            return;
        }
        return;
      }
      default:
        return;
    }
    this.noteTestIn(trees, exprId, level, about);
    return;
  }

  noteTestInTestRoots(trees: Trees, e: ExprId, level: u32, about: Pinned<TestRoots>): void {
    if (isFull(about) || isStackLow(this)) return;
    const { file, hir, bound } = trees;
    this.noteChain(trees, e, true, TEST_SUBJECTS_NO_PROPERTY, about);
    const kind = hir.exprs[e].kind;
    let exprId: ExprId;
    switch (kind.kind) {
      case ExprKindTag.Ident:
        if (level < 5) {
          // `const ok = test; if (ok)`
          const symbol = bound.symbolOfExpr(e);
          if (symbolIdIsSome(symbol) && (bound.symbol(symbol).flags & SYM_FLAGS_CONST) !== 0) {
            const pat = this.nameOfValueDeclarationIn(bound, file, symbol);
            if (pat !== null) {
              const item = bound.patParent[pat];
              if (item.kind === PatParentKind.Var) {
                const d = item.value;
                if (typeNodeIdIsNone(hir.varDecls[d].ty) && exprIdIsSome(hir.varDecls[d].init)) {
                  this.noteTestInTestRoots(trees, hir.varDecls[d].init, (level + 1) >>> 0, about);
                  return;
                }
              }
            }
          }
          return;
        }
        return;
      case ExprKindTag.Call: {
        const c = kind.value;
        const call = hir.calls[c];
        // `hasMatchingArgument`: for `x.a`, an argument or a receiver `x` is enough to
        // resolve the effects signature of the call.
        const range = call.args.range();
        const all = hir.ids;
        const [from, to] = range;
        for (let i = from; i < to; i++) {
          const argument = scopeIdFrom(all[i]);
          this.noteChain(trees, argument, true, 0, about);
        }
        const exprKind = fileInCheckedKind(hir, call.callee);
        if (exprKind.kind === ExprKindTag.Dot) {
          this.noteChain(trees, exprKind.obj, false, 0, about);
          return;
        }
        return;
      }
      case ExprKindTag.NonNull:
        exprId = kind.value;
        break;
      case ExprKindTag.Satisfies:
        exprId = kind.expr;
        break;
      case ExprKindTag.Unary:
        if (kind.op === UnOp.Not) {
          this.noteTestInTestRoots(trees, kind.operand, level, about);
          return;
        }
        return;
      case ExprKindTag.Assign:
        this.noteTestInTestRoots(trees, kind.value, level, about);
        return;
      case ExprKindTag.Binary: {
        const op = kind.op;
        const { left, right } = kind;
        switch (op) {
          case BinOp.EqEq:
          case BinOp.NotEq:
          case BinOp.EqEqEq:
          case BinOp.NotEqEq: {
            const l = Checker.referenceCandidateIn(hir, left);
            const r = Checker.referenceCandidateIn(hir, right);
            const all: Lasting<[u32, u32][]> = [
              [l, r],
              [r, l],
            ];
            for (const [side, other] of all) {
              const kind = fileInCheckedKind(hir, side);
              if (kind.kind === ExprKindTag.Index) {
                if (Checker.isComputedKey(trees, kind.index) && about.bailsOnComputedKey(ResolvesKey.Always)) return;
              }
              const kind2 = hir.exprs[side].kind;
              if (kind2.kind === ExprKindTag.Unary && kind2.op === UnOp.Typeof) {
                this.noteChain(trees, kind2.operand, true, TEST_SUBJECTS_NO_PROPERTY, about);
              } else {
                const kind = hir.exprs[other].kind;
                if (kind.kind === ExprKindTag.True || kind.kind === ExprKindTag.False) {
                  // `test(x) === true`
                  this.noteTestInTestRoots(trees, side, level, about);
                } else {
                  this.noteChain(trees, side, true, TEST_SUBJECTS_NO_PROPERTY, about);
                }
              }
            }
            return;
          }
          case BinOp.Instanceof:
            this.noteChain(trees, left, false, TEST_SUBJECTS_NO_PROPERTY, about);
            return;
          case BinOp.In:
            // `"a" in x` narrows `x.a`.
            this.noteChain(trees, right, false, 0, about);
            return;
          case BinOp.Comma:
            this.noteTestInTestRoots(trees, right, level, about);
            return;
          case BinOp.And:
          case BinOp.Or:
            this.noteTestInTestRoots(trees, left, level, about);
            this.noteTestInTestRoots(trees, right, level, about);
            return;
          default:
            return;
        }
        return;
      }
      default:
        return;
    }
    this.noteTestInTestRoots(trees, exprId, level, about);
    return;
  }

  noteTestInTestSubjects(trees: Trees, e: ExprId, level: u32, about: Ref<TestSubjects>): void {
    if (about.value.isFull() || isStackLow(this)) return;
    const { file, hir, bound } = trees;
    this.noteChainTestSubjects(trees, e, true, TEST_SUBJECTS_NO_PROPERTY, about);
    const kind = hir.exprs[e].kind;
    let exprId: ExprId;
    switch (kind.kind) {
      case ExprKindTag.Ident:
        if (level < 5) {
          // `const ok = test; if (ok)`
          const symbol = bound.symbolOfExpr(e);
          if (symbolIdIsSome(symbol) && (bound.symbol(symbol).flags & SYM_FLAGS_CONST) !== 0) {
            const pat = this.nameOfValueDeclarationIn(bound, file, symbol);
            if (pat !== null) {
              const item = bound.patParent[pat];
              if (item.kind === PatParentKind.Var) {
                const d = item.value;
                if (typeNodeIdIsNone(hir.varDecls[d].ty) && exprIdIsSome(hir.varDecls[d].init)) {
                  this.noteTestInTestSubjects(trees, hir.varDecls[d].init, (level + 1) >>> 0, about);
                  return;
                }
              }
            }
          }
          return;
        }
        return;
      case ExprKindTag.Call: {
        const c = kind.value;
        const call = hir.calls[c];
        // `hasMatchingArgument`: for `x.a`, an argument or a receiver `x` is enough to
        // resolve the effects signature of the call.
        const range = call.args.range();
        const all = hir.ids;
        const [from, to] = range;
        for (let i = from; i < to; i++) {
          const argument = scopeIdFrom(all[i]);
          this.noteChainTestSubjects(trees, argument, true, 0, about);
        }
        const exprKind = fileInCheckedKind(hir, call.callee);
        if (exprKind.kind === ExprKindTag.Dot) {
          this.noteChainTestSubjects(trees, exprKind.obj, false, 0, about);
          return;
        }
        return;
      }
      case ExprKindTag.NonNull:
        exprId = kind.value;
        break;
      case ExprKindTag.Satisfies:
        exprId = kind.expr;
        break;
      case ExprKindTag.Unary:
        if (kind.op === UnOp.Not) {
          this.noteTestInTestSubjects(trees, kind.operand, level, about);
          return;
        }
        return;
      case ExprKindTag.Assign:
        this.noteTestInTestSubjects(trees, kind.value, level, about);
        return;
      case ExprKindTag.Binary: {
        const op = kind.op;
        const { left, right } = kind;
        switch (op) {
          case BinOp.EqEq:
          case BinOp.NotEq:
          case BinOp.EqEqEq:
          case BinOp.NotEqEq: {
            const l = Checker.referenceCandidateIn(hir, left);
            const r = Checker.referenceCandidateIn(hir, right);
            const all: Lasting<[u32, u32][]> = [
              [l, r],
              [r, l],
            ];
            for (const [side, other] of all) {
              const kind = fileInCheckedKind(hir, side);
              if (kind.kind === ExprKindTag.Index) {
                if (Checker.isComputedKey(trees, kind.index) && testSubjectsBailsOnComputedKey(about, ResolvesKey.Always)) return;
              }
              const kind2 = hir.exprs[side].kind;
              if (kind2.kind === ExprKindTag.Unary && kind2.op === UnOp.Typeof) {
                this.noteChainTestSubjects(trees, kind2.operand, true, TEST_SUBJECTS_NO_PROPERTY, about);
              } else {
                const kind = hir.exprs[other].kind;
                if (kind.kind === ExprKindTag.True || kind.kind === ExprKindTag.False) {
                  // `test(x) === true`
                  this.noteTestInTestSubjects(trees, side, level, about);
                } else {
                  this.noteChainTestSubjects(trees, side, true, TEST_SUBJECTS_NO_PROPERTY, about);
                }
              }
            }
            return;
          }
          case BinOp.Instanceof:
            this.noteChainTestSubjects(trees, left, false, TEST_SUBJECTS_NO_PROPERTY, about);
            return;
          case BinOp.In:
            // `"a" in x` narrows `x.a`.
            this.noteChainTestSubjects(trees, right, false, 0, about);
            return;
          case BinOp.Comma:
            this.noteTestInTestSubjects(trees, right, level, about);
            return;
          case BinOp.And:
          case BinOp.Or:
            testSubjectsAddUnion(about);
            this.noteTestInTestSubjects(trees, left, level, about);
            this.noteTestInTestSubjects(trees, right, level, about);
            return;
          default:
            return;
        }
        return;
      }
      default:
        return;
    }
    this.noteTestInTestSubjects(trees, exprId, level, about);
    return;
  }

  /** `noteTest` for `narrowByAsserted`, which doesn't build a union for a `&&`. */
  noteAsserted(trees: Trees, e: ExprId, about: Pinned<CallStatementSubjects>): void {
    if (isStackLow(this)) return;
    const kind = trees.hir.exprs[e].kind;
    if (kind.kind === ExprKindTag.Binary && kind.op === BinOp.And) {
      const { left, right } = kind;
      this.noteAsserted(trees, left, about);
      this.noteAsserted(trees, right, about);
      return;
    }
    this.noteTestIn(trees, e, 0, about);
  }

  /**
   * True if `literalKey` may resolve a type to get the key `index`'s name, which requires an
   * entity name. False if that name is a variable in the file that isn't a constant, is bound by
   * a pattern, or has neither an annotation nor an initializer, like a `for of` constant.
   */
  static isComputedKey(trees: Trees, index: ExprId): boolean {
    const { hir, bound } = trees;
    const kind = fileInCheckedKind(hir, index);
    if (kind.kind === ExprKindTag.Dot) return true;
    if (kind.kind === ExprKindTag.Ident) {
      const symbol = bound.symbolOfExpr(index);
      if (symbolIdIsNone(symbol)) return true;
      const boundSymbol = bound.symbol(symbol);
      if ((boundSymbol.flags & SYM_FLAGS_VARIABLE) === 0) return true;
      if ((boundSymbol.flags & SYM_FLAGS_CONST) === 0) return false;
      const item = boundSymbol.decls.length === 1 ? boundSymbol.decls[0] : null;
      if (boundSymbol.decls.length === 1 && item !== null && item.kind === DeclKind.Var) {
        const pat = item.value;
        const boundItem = bound.patParent[pat];
        if (boundItem.kind === PatParentKind.Var) {
          const d = boundItem.value;
          return typeNodeIdIsSome(hir.varDecls[d].ty) || exprIdIsSome(hir.varDecls[d].init);
        }
        return false;
      }
      return true;
    }
    return false;
  }

  /**
   * Returns the initializer that can make the constant `symbol` a `discriminantAlias`: `x.kind`
   * in `const k = x.kind`, `x` in `const { kind: k } = x`.
   */
  initializerOfDiscriminantAlias(trees: Trees, symbol: SymbolId): ExprId | null {
    const { file, hir, bound } = trees;
    if ((bound.symbol(symbol).flags & SYM_FLAGS_CONST) === 0) return null;
    const pat = this.nameOfValueDeclarationIn(bound, file, symbol);
    if (pat === null) return null;
    const parent = bound.patParent[pat];
    let declaration: PatParent;
    let isElement: boolean;
    if (parent.kind === PatParentKind.Prop || parent.kind === PatParentKind.Elem) {
      const parentPat = parent.first;
      declaration = bound.patParent[parentPat];
      isElement = true;
    } else {
      declaration = parent;
      isElement = false;
    }
    if (declaration.kind !== PatParentKind.Var) return null;
    const d = declaration.value;
    const init = hir.varDecls[d].init;
    let isCandidate = exprIdIsSome(init);
    if (isCandidate) {
      const kind = fileInCheckedKind(hir, init);
      isCandidate = kind.kind === ExprKindTag.Dot || kind.kind === ExprKindTag.Index || (kind.kind === ExprKindTag.Ident && isElement);
    }
    return isCandidate ? init : null;
  }

  /**
   * For `x.a.b`, `this.a[0].c`, `x[k].a` with a constant `k`: the path as in `deepAssignments`. `No` for
   * anything but names, written keys and variables, and for fewer than two steps.
   */
  pathOfPlainChain(trees: Trees, file: FileId, e: ExprId): PlainChain {
    const { hir, bound } = trees;
    let at: ExprId = e;
    const steps = pinned(new Vec<u64>(64));
    let matchesNothing: boolean = false;
    let root: Root;
    outer: for (;;) {
      const kind = fileInCheckedKind(hir, at);
      switch (kind.kind) {
        case ExprKindTag.Dot:
          if (kind.chain === Chain.No) {
            const obj = kind.obj;
            steps.push(keyOfName(kind.name));
            at = obj;
            continue;
          }
          break;
        case ExprKindTag.Index:
          if (kind.chain === Chain.No) {
            const { obj, index } = kind;
            const name = this.writtenKey(hir, index);
            if (name !== null) {
              steps.push(keyOfName(name));
            } else {
              if (Checker.isComputedKey(trees, index)) return { kind: PlainChainKind.No };
              const variable = this.variableOfKey(file, index);
              const key = keyOfVariable(variable);
              if (key !== null && this.isConstantKey(file, variable)) steps.push(key);
              else matchesNothing = true;
            }
            at = obj;
            continue;
          }
          break;
        case ExprKindTag.Ident: {
          const name = kind.value;
          const symbol = bound.symbolOfExpr(at);
          if (symbolIdIsNone(symbol)) root = { kind: RootKind.Global, value: name };
          else root = { kind: RootKind.Symbol, value: symbol };
          break outer;
        }
        case ExprKindTag.This:
          root = { kind: RootKind.This };
          break outer;
      }
      return { kind: PlainChainKind.No };
    }
    if (matchesNothing) return { kind: PlainChainKind.MatchesNothing };
    if (steps.length < 2) return { kind: PlainChainKind.No };
    const path = u64(rootKey(root));
    const all = steps.all();
    let sum = path;
    for (let i = all.length - 1; i >= 0; i--) sum = pathWithStep(sum, all[i]);
    return { kind: PlainChainKind.Path, value: sum };
  }

  writtenKey(hir: Pinned<FileInInArena>, index: ExprId): SemaAtom | null {
    if (isParenthesized(hir, index)) return null;
    const kind = fileInCheckedKind(hir, index);
    switch (kind.kind) {
      case ExprKindTag.String:
        return kind.value;
      case ExprKindTag.Number: {
        const number = kind.value;
        return numberName(this, hir.numbers[number]);
      }
      case ExprKindTag.Template: {
        const exprs = kind.exprs;
        if (exprs.isEmpty()) return fileInIdAt(hir, fileInTemplateTexts(hir, exprs), 0);
        break;
      }
    }
    return null;
  }

  /**
   * Adds to `about` the root of `e`, an expression that a reference is compared with, along with
   * everything `matchesPrefix` and `optionalChainContains` visit on their way in. `isWhole`
   * means `e` is tested as a `discriminantAccess`, which a constant can alias:
   * `const k = x.kind`, `const { kind: k } = x`. `first` is the value to record for the first
   * property if there is none.
   */
  noteChain<U extends { add(root: u32, first2: u32): void; bailsOnComputedKey(resolves: ResolvesKey): boolean }>(
    trees: Trees,
    e: ExprId,
    isWhole: boolean,
    first: u32,
    about: U,
  ): void {
    const { hir, bound } = trees;
    let at: ExprId = e;
    // `at` is the `a` of `a?.b` or of a later link of an optional chain.
    let isLink: boolean = false;
    for (;;) {
      const kind = fileInCheckedKind(hir, at);
      let exprId: ExprId;
      switch (kind.kind) {
        case ExprKindTag.Ident: {
          const name = kind.value;
          const symbol = bound.symbolOfExpr(at);
          if (symbolIdIsNone(symbol)) {
            about.add(rootKey({ kind: RootKind.Global, value: name }), first);
            return;
          }
          about.add(rootKey({ kind: RootKind.Symbol, value: symbol }), first);
          if (isWhole) {
            const init = this.initializerOfDiscriminantAlias(trees, symbol);
            if (init !== null) this.noteChain(trees, init, false, TEST_SUBJECTS_NO_PROPERTY, about);
          }
          return;
        }
        case ExprKindTag.This:
          about.add(rootKey({ kind: RootKind.This }), first);
          return;
        case ExprKindTag.Dot: {
          const { obj, name, chain } = kind;
          isWhole = false;
          first = (name + 1) >>> 0;
          isLink = chain !== Chain.No;
          exprId = obj;
          break;
        }
        case ExprKindTag.Index: {
          const { obj, index, chain } = kind;
          const resolves = isLink ? ResolvesKey.Always : ResolvesKey.ForAccess;
          if (Checker.isComputedKey(trees, index) && about.bailsOnComputedKey(resolves)) return;
          isWhole = false;
          const name = this.writtenKey(hir, index);
          first = name !== null ? (name + 1) >>> 0 : 0;
          isLink = chain !== Chain.No;
          exprId = obj;
          break;
        }
        case ExprKindTag.Call: {
          const c = kind.value;
          if (hir.calls[c].chain !== Chain.No) {
            isWhole = false;
            isLink = true;
            exprId = hir.calls[c].callee;
            break;
          }
          return;
        }
        case ExprKindTag.NonNull: {
          const x = kind.value;
          isWhole = false;
          exprId = x;
          break;
        }
        case ExprKindTag.Satisfies: {
          const expr = kind.expr;
          isWhole = false;
          exprId = expr;
          break;
        }
        case ExprKindTag.Assign:
          exprId = kind.target;
          break;
        case ExprKindTag.Binary:
          if (kind.op === BinOp.Comma) {
            exprId = kind.right;
            break;
          }
          return;
        default:
          return;
      }
      at = exprId;
    }
  }

  /**
   * Adds to `about` the root of `e`, an expression that a reference is compared with, along with
   * everything `matchesPrefix` and `optionalChainContains` visit on their way in. `isWhole`
   * means `e` is tested as a `discriminantAccess`, which a constant can alias:
   * `const k = x.kind`, `const { kind: k } = x`. `first` is the value to record for the first
   * property if there is none.
   */
  noteChainTestSubjects(trees: Trees, e: ExprId, isWhole: boolean, first: u32, about: Ref<TestSubjects>): void {
    const { hir, bound } = trees;
    let at: ExprId = e;
    // `at` is the `a` of `a?.b` or of a later link of an optional chain.
    let isLink: boolean = false;
    for (;;) {
      const kind = fileInCheckedKind(hir, at);
      let exprId: ExprId;
      switch (kind.kind) {
        case ExprKindTag.Ident: {
          const name = kind.value;
          const symbol = bound.symbolOfExpr(at);
          if (symbolIdIsNone(symbol)) {
            about.value = about.value.add(rootKey({ kind: RootKind.Global, value: name }), first);
            return;
          }
          about.value = about.value.add(rootKey({ kind: RootKind.Symbol, value: symbol }), first);
          if (isWhole) {
            const init = this.initializerOfDiscriminantAlias(trees, symbol);
            if (init !== null) this.noteChainTestSubjects(trees, init, false, TEST_SUBJECTS_NO_PROPERTY, about);
          }
          return;
        }
        case ExprKindTag.This:
          about.value = about.value.add(rootKey({ kind: RootKind.This }), first);
          return;
        case ExprKindTag.Dot: {
          const { obj, name, chain } = kind;
          isWhole = false;
          first = (name + 1) >>> 0;
          isLink = chain !== Chain.No;
          exprId = obj;
          break;
        }
        case ExprKindTag.Index: {
          const { obj, index, chain } = kind;
          const resolves = isLink ? ResolvesKey.Always : ResolvesKey.ForAccess;
          if (Checker.isComputedKey(trees, index) && testSubjectsBailsOnComputedKey(about, resolves)) return;
          isWhole = false;
          const name = this.writtenKey(hir, index);
          first = name !== null ? (name + 1) >>> 0 : 0;
          isLink = chain !== Chain.No;
          exprId = obj;
          break;
        }
        case ExprKindTag.Call: {
          const c = kind.value;
          if (hir.calls[c].chain !== Chain.No) {
            isWhole = false;
            isLink = true;
            exprId = hir.calls[c].callee;
            break;
          }
          return;
        }
        case ExprKindTag.NonNull: {
          const x = kind.value;
          isWhole = false;
          exprId = x;
          break;
        }
        case ExprKindTag.Satisfies: {
          const expr = kind.expr;
          isWhole = false;
          exprId = expr;
          break;
        }
        case ExprKindTag.Assign:
          exprId = kind.target;
          break;
        case ExprKindTag.Binary:
          if (kind.op === BinOp.Comma) {
            exprId = kind.right;
            break;
          }
          return;
        default:
          return;
      }
      at = exprId;
    }
  }

  narrow(reference: Pinned<Reference>, ty: TypeId, e: ExprId, sense: boolean): TypeId {
    if (isStackLow(this)) return ty;
    const file = reference.file;
    const hir = checkerHir(this, file);
    // The `a` of `a?.b`, `a ?? b` and `a ??= b` is tested for being non-nullish, not for
    // truthiness.
    const parentOfExpr = checkerBound(this, file).parentOfExpr(e);
    if (parentOfExpr.kind === ParentKind.Expr) {
      const parent = parentOfExpr.value;
      const kind = fileInCheckedKind(hir, parent);
      let isTestedForPresence: boolean;
      matched: {
        switch (kind.kind) {
          case ExprKindTag.Dot:
            if (kind.chain === Chain.Start) {
              isTestedForPresence = kind.obj === e;
              break matched;
            }
            break;
          case ExprKindTag.Index:
            if (kind.chain === Chain.Start) {
              isTestedForPresence = kind.obj === e;
              break matched;
            }
            break;
          case ExprKindTag.Call: {
            const c = kind.value;
            isTestedForPresence = hir.calls[c].chain === Chain.Start && hir.calls[c].callee === e;
            break matched;
          }
          case ExprKindTag.Binary:
            if (kind.op === BinOp.Nullish) {
              isTestedForPresence = kind.left === e;
              break matched;
            }
            break;
          case ExprKindTag.Assign:
            if (kind.op !== 255 && (kind.op as BinOp) === BinOp.Nullish) {
              isTestedForPresence = kind.target === e;
              break matched;
            }
            break;
        }
        isTestedForPresence = false;
      }
      if (isTestedForPresence) return this.narrowByOptionality(reference, ty, e, sense);
    }
    const kind = fileInCheckedKind(hir, e);
    matched: {
      let exprId: ExprId;
      switch (kind.kind) {
        case ExprKindTag.Ident:
        case ExprKindTag.This:
        case ExprKindTag.Dot:
        case ExprKindTag.Index:
          // `const ok = test; if (ok)`
          if (hir.exprs[e].kind.kind === ExprKindTag.Ident && this.inlineLevel < 5 && !this.matches(reference, e)) {
            const bound = checkerBound(this, file);
            const symbol = bound.symbolOfExpr(e);
            if (symbolIdIsSome(symbol) && (bound.symbol(symbol).flags & SYM_FLAGS_CONST) !== 0 && this.isConstantName(file, symbol)) {
              const pat = this.nameOfValueDeclaration(file, symbol);
              if (pat !== null) {
                const item = bound.patParent[pat];
                if (item.kind === PatParentKind.Var) {
                  const d = item.value;
                  if (typeNodeIdIsNone(hir.varDecls[d].ty) && exprIdIsSome(hir.varDecls[d].init) && this.isConstantReference(reference)) {
                    this.inlineLevel = (this.inlineLevel + 1) >>> 0;
                    const result = this.narrow(reference, ty, hir.varDecls[d].init, sense);
                    this.inlineLevel = (this.inlineLevel - 1) >>> 0;
                    return result;
                  }
                }
              }
            }
          }
          return this.narrowByTruthiness(reference, ty, e, false, sense);
        case ExprKindTag.Call:
          return this.narrowByCall(reference, ty, e, sense);
        case ExprKindTag.NonNull:
          exprId = kind.value;
          break;
        case ExprKindTag.Satisfies:
          exprId = kind.expr;
          break;
        case ExprKindTag.Unary:
          if (kind.op === UnOp.Not) return this.narrow(reference, ty, kind.operand, !sense);
          return ty;
        case ExprKindTag.Assign: {
          const op = kind.op !== 255 ? (kind.op as BinOp) : null;
          const target = kind.target;
          const value = kind.value;
          if (op === null || (op !== null && (op === BinOp.Or || op === BinOp.And || op === BinOp.Nullish))) {
            const ty2 = this.narrow(reference, ty, value, sense);
            const inParentheses = isParenthesized(hir, target);
            return this.narrowByTruthiness(reference, ty2, target, inParentheses, sense);
          }
          return ty;
        }
        case ExprKindTag.Binary: {
          const op = kind.op;
          const left = kind.left;
          const right = kind.right;
          switch (op) {
            case BinOp.EqEq:
            case BinOp.NotEq:
            case BinOp.EqEqEq:
            case BinOp.NotEqEq:
              return this.narrowByComparison(reference, ty, op, left, right, sense);
            case BinOp.Instanceof:
              return this.narrowByInstanceof(reference, ty, e, left, right, sense);
            case BinOp.In:
              return this.narrowByIn(reference, ty, left, right, sense);
            case BinOp.Comma:
              return this.narrow(reference, ty, right, sense);
            case BinOp.And:
            case BinOp.Or: {
              if (sense === (op === BinOp.And)) {
                const ty2 = this.narrow(reference, ty, left, sense);
                return this.narrow(reference, ty2, right, sense);
              }
              const a = this.narrow(reference, ty, left, sense);
              const b = this.narrow(reference, ty, right, sense);
              return checkerUnion(this, [a, b]);
            }
            default:
              return ty;
          }
          break matched;
        }
        default:
          return ty;
      }
      return this.narrow(reference, ty, exprId, sense);
    }
  }

  /** `narrowTypeByOptionality` */
  narrowByOptionality(reference: Pinned<Reference>, ty: TypeId, e: ExprId, isPresent: boolean): TypeId {
    const include = isPresent ? NE_UNDEFINED_OR_NULL : EQ_UNDEFINED_OR_NULL;
    if (this.matches(reference, e)) return this.adjustedTypeWithFacts(ty, include);
    // `narrowType` passes the operand as written, and a parenthesized operand isn't an access.
    if (isParenthesized(checkerHir(this, reference.file), e)) return ty;
    const name = this.discriminantAccess(reference, e, ty);
    if (name !== null) return this.narrowByDiscriminant(ty, name, (c, t) => c.typeWithFacts(t, include));
    return ty;
  }

  /**
   * `narrowTypeByTruthiness`. `inParentheses` means it's called for the
   * `ParenthesizedExpression` around `e`, which is neither an optional chain nor an access.
   */
  narrowByTruthiness(reference: Pinned<Reference>, ty: TypeId, e: ExprId, inParentheses: boolean, sense: boolean): TypeId {
    const include = sense ? TRUTHY : FALSY;
    if (this.matches(reference, e)) return this.adjustedTypeWithFacts(ty, include);
    if (inParentheses) return ty;
    let ty2: TypeId = ty;
    if (this.p.files.options.strictNullChecks && sense && this.optionalChainContains(reference, e)) ty2 = this.nonNullable(ty2);
    const name = this.discriminantAccess(reference, e, ty2);
    if (name !== null) return this.narrowByDiscriminant(ty2, name, (c, t) => c.typeWithFacts(t, include));
    return ty2;
  }

  /**
   * `getReferenceCandidate`: the candidate of `x = v`, `x ||= v` and similar is `x`, and that of
   * `a, x` is `x`. `x!` isn't looked through.
   */
  referenceCandidate(file: FileId, e: ExprId): ExprId {
    return Checker.referenceCandidateIn(checkerHir(this, file), e);
  }

  static referenceCandidateIn(hir: Pinned<FileInInArena>, e: ExprId): ExprId {
    for (;;) {
      const kind = hir.exprs[e].kind;
      let exprId: ExprId;
      if (
        kind.kind === ExprKindTag.Assign &&
        (kind.op === 255 ||
          (kind.op !== 255 &&
            ((kind.op as BinOp) === BinOp.Or || (kind.op as BinOp) === BinOp.And || (kind.op as BinOp) === BinOp.Nullish)))
      ) {
        exprId = kind.target;
      } else if (kind.kind === ExprKindTag.Binary && kind.op === BinOp.Comma) {
        exprId = kind.right;
      } else {
        return e;
      }
      e = exprId;
    }
  }

  narrowByComparison(reference: Pinned<Reference>, ty: TypeId, op: BinOp, left: ExprId, right: ExprId, sense: boolean): TypeId {
    const file = reference.file;
    const hir = checkerHir(this, file);
    const l = Checker.referenceCandidateIn(hir, left);
    const r = Checker.referenceCandidateIn(hir, right);
    const kind = hir.exprs[l].kind;
    const kind2 = hir.exprs[r].kind;
    if (
      (kind.kind === ExprKindTag.Unary && kind.op === UnOp.Typeof && kind2.kind === ExprKindTag.String) ||
      (kind.kind === ExprKindTag.String && kind2.kind === ExprKindTag.Unary && kind2.op === UnOp.Typeof)
    ) {
      const operand =
        kind.kind === ExprKindTag.Unary && kind.op === UnOp.Typeof && kind2.kind === ExprKindTag.String
          ? getOperandOfExprKind(kind)
          : kind.kind === ExprKindTag.String && kind2.kind === ExprKindTag.Unary && kind2.op === UnOp.Typeof
            ? getOperandOfExprKind(kind2)
            : unreachable();
      const name =
        kind.kind === ExprKindTag.Unary && kind.op === UnOp.Typeof && kind2.kind === ExprKindTag.String
          ? getValueOfExprKind(kind2)
          : kind.kind === ExprKindTag.String && kind2.kind === ExprKindTag.Unary && kind2.op === UnOp.Typeof
            ? getValueOfExprKind(kind)
            : unreachable();
      return this.narrowByTypeof(reference, ty, operand, op, name, sense);
    }
    if (this.matches(reference, l)) return this.narrowByEquality(file, ty, op, r, sense);
    if (this.matches(reference, r)) return this.narrowByEquality(file, ty, op, l, sense);
    let ty2: TypeId = ty;
    if (this.p.files.options.strictNullChecks) {
      if (this.optionalChainContains(reference, l)) ty2 = this.narrowByOptionalChainContainment(file, ty2, op, r, sense);
      else if (this.optionalChainContains(reference, r)) ty2 = this.narrowByOptionalChainContainment(file, ty2, op, l, sense);
    }
    const access = this.discriminantAccess(reference, l, ty2);
    if (access !== null) return this.narrowByDiscriminantProperty(file, ty2, access, op, r, sense);
    const access2 = this.discriminantAccess(reference, r, ty2);
    if (access2 !== null) return this.narrowByDiscriminantProperty(file, ty2, access2, op, l, sense);
    if (this.isMatchingConstructorReference(reference, l)) return this.narrowByConstructor(file, ty2, op, r, sense);
    if (this.isMatchingConstructorReference(reference, r)) return this.narrowByConstructor(file, ty2, op, l, sense);
    // `narrowTypeByBooleanComparison`: `test(x) === true`, `true === test(x)`
    const all: Lasting<[u32, u32][]> = [
      [l, r],
      [r, l],
    ];
    for (const [test, literal] of all) {
      const kind = hir.exprs[literal].kind;
      if (kind.kind === ExprKindTag.True || kind.kind === ExprKindTag.False) {
        const kind2 = hir.exprs[test].kind;
        if (!(kind2.kind === ExprKindTag.Dot || kind2.kind === ExprKindTag.Index)) {
          const isTrue = hir.exprs[literal].kind.kind === ExprKindTag.True;
          const isEqual = op === BinOp.EqEq || op === BinOp.EqEqEq;
          return this.narrow(reference, ty2, test, (isTrue === isEqual) === sense);
        }
      }
    }
    return ty2;
  }

  /**
   * `narrowTypeByOptionalChainContainment`: `x?.a === v` implies that `x` isn't nullish if `v`
   * isn't `undefined`, and so does `x?.a !== undefined`.
   */
  narrowByOptionalChainContainment(file: FileId, ty: TypeId, op: BinOp, value: ExprId, sense: boolean): TypeId {
    const equalsOperator = op === BinOp.EqEq || op === BinOp.EqEqEq;
    const isLoose = op === BinOp.EqEq || op === BinOp.NotEq;
    const nullable = isLoose ? NULLABLE : UNDEFINED;
    const valueType = this.getTypeOfExpression(file, value);
    const removeNullable =
      equalsOperator === sense
        ? !isSomeTypeOfKind(this, valueType, ANY | UNKNOWN | nullable)
        : isEveryTypeOfKind(this, valueType, nullable);
    if (removeNullable) return this.adjustedTypeWithFacts(ty, NE_UNDEFINED_OR_NULL);
    return ty;
  }

  /** `narrowTypeByDiscriminantProperty` */
  narrowByDiscriminantProperty(file: FileId, ty: TypeId, access: Access, op: BinOp, value: ExprId, sense: boolean): TypeId {
    if (op === BinOp.EqEqEq || op === BinOp.NotEqEq) {
      const keyProperty = this.keyProperty(ty);
      if (keyProperty !== null) {
        const [name, constituents] = keyProperty;
        if (name === access.name) {
          const key = this.getTypeOfExpression(file, value);
          const key2 = regular(this, key);
          // `getConstituentTypeForKeyType`
          const candidate = constituents.lookUp(key2);
          if (candidate !== undefined) {
            if (candidate !== TYPE_ID_UNKNOWN) {
              if (sense === (op === BinOp.EqEqEq)) return candidate;
              const typeId = typeOfProperty(this, candidate, access.name);
              const isUnit = typeId !== null && check_IsUnit(this, typeId);
              if (!isUnit) return ty;
              const x = this.unionsWithoutMember.lookUp([ty, candidate]);
              if (x !== undefined) return x;
              const left = filter(this, ty, (given, m) => m !== candidate);
              this.unionsWithoutMember.insert([ty, candidate], left);
              const all = check_Parts(this, ty);
              const at = positionFrom(0, all.length, i => all[i] === candidate);
              if (at !== null) {
                const loss = new Loss(/* from */ ty, at, access.name, key2);
                this.unionsLessAMember.insert(left, loss);
              }
              return left;
            }
          }
        }
      }
    }
    return this.narrowByDiscriminant(ty, access, (c, t) => c.narrowByEquality(file, t, op, value, sense));
  }

  /**
   * `getKeyPropertyName` and its map (`computeKeyPropertyNameAndMap`). Returns the discriminant
   * property of the union `ty`'s members, and the member each of its values maps to (UNKNOWN for
   * a value shared by several members). Returns `null` unless `ty` has at least ten object
   * types.
   */
  keyProperty(ty: TypeId): [SemaAtom, Pinned<HashMap<TypeId, TypeId, typeof OfTypesTypeId>>] | null {
    if (!isUnion(this, ty) || check_Parts(this, ty).length < 10) return null;
    const keyPropertyTable = this.p.keyProperties;
    const known = keyPropertyTable.lookUp(this.task, ty);
    if (known !== undefined) return known;
    const [found, stored] = this.runMemoizable(c => c.computeKeyPropertyNameAndMap(ty));
    // An incomplete result isn't used. The caller compares with every member of the union
    // instead.
    if (stored === null) return null;
    return keyPropertyTable.insertRef(this.task, ty, found, stored)[1];
  }

  /** `computeKeyPropertyNameAndMap` */
  computeKeyPropertyNameAndMap(ty: TypeId): [SemaAtom, Pinned<HashMap<TypeId, TypeId, typeof OfTypesTypeId>>] | null {
    const parts = check_Parts(this, ty);
    if (parts.length < 10) return null;
    let count = 0;
    for (const part of parts) {
      if (!this.isObjectOrInstantiableNonPrimitive(part)) continue;
      count++;
    }
    if (count < 10) return null;
    const name = this.getKeyPropertyCandidateName(parts);
    if (name === null) return null;
    const finish = this.unionsLessAMember.find(ty);
    if (finish !== null) {
      const loss = this.unionsLessAMember.rows.values.room[finish];
      if (loss.name === name) {
        const refTableAt024 = this.p.keyProperties.lookUp(this.task, loss.from);
        const atom = refTableAt024 !== undefined ? refTableAt024 : undefined;
        if (atom !== undefined && atom !== null) {
          const [itsName, soFar] = atom;
          if (itsName === name && check_Parts(this, loss.from).length === parts.length + 1) {
            const typeId = soFar.get(loss.key);
            const all = check_Parts(this, loss.from);
            const at = loss.at;
            if (typeId === (at < all.length ? all[at] : null)) {
              const iterator = pinned(new Values<TypeId, TypeId, u32>(soFar.iter<u32, u32>()));
              let found: boolean = true;
              for (;;) {
                const next = iterator.next<TypeId, u32>();
                if (next === null) break;
                if (next === TYPE_ID_UNKNOWN) {
                  found = false;
                  break;
                }
              }
              if (found) {
                const constituents = pinned(soFar.clone());
                constituents.delete(loss.key);
                let count = 0;
                for (const part of parts) {
                  if (!(this.isObjectOrInstantiableNonPrimitive(part) || isIntersection(this, part))) continue;
                  count++;
                }
                return count >= 10 && count * 2 >= parts.length ? [name, constituents] : null;
              }
            }
          }
        }
      }
    }
    // `mapTypesByKeyProperty`
    const constituents = pinned(
      new HashMap<TypeId, TypeId, typeof OfTypesTypeId>(
        new Rows<TypeId, TypeId>(Places.new(), new Vec<u32>(), new Vec<u32>()),
        OfTypesTypeId,
      ),
    );
    let count2: usize = 0;
    for (const m of parts) {
      if (!(this.isObjectOrInstantiableNonPrimitive(m) || isIntersection(this, m))) continue;
      const discriminant = typeOfProperty(this, m, name);
      if (discriminant === null) return null;
      // `isLiteralType`
      if (!isEveryTypeUnit(this, discriminant)) return null;
      let isDuplicate: boolean = false;
      for (const d of check_Parts(this, discriminant)) {
        const key = regular(this, d);
        const finish = constituents.find(key);
        if (finish === null) {
          constituents.insert(key, m);
        } else if (!(finish !== null && constituents.rows.values.room[finish] === TYPE_ID_UNKNOWN)) {
          constituents.insert(key, TYPE_ID_UNKNOWN);
          isDuplicate = true;
        }
      }
      if (!isDuplicate) count2++;
    }
    return count2 >= 10 && count2 * 2 >= parts.length ? [name, constituents] : null;
  }

  /** `isObjectOrInstantiableNonPrimitive` */
  isObjectOrInstantiableNonPrimitive(ty: TypeId): boolean {
    return isObjectType(this, ty) || (checkerFlags(this, ty) & INSTANTIABLE_NON_PRIMITIVE) !== 0;
  }

  /**
   * `getKeyPropertyCandidateName`: the first property whose type is a unit type. It resolves the
   * type of every property before that one.
   */
  getKeyPropertyCandidateName(types: Lasting<TypeId[]>): SemaAtom | null {
    for (const t of types) {
      if (!this.isObjectOrInstantiableNonPrimitive(t)) continue;
      const apparent = apparentType(this, t);
      const members = checkerMembers(this, apparent);
      if (members === null) continue;
      for (const prop of members.resolved.shape.props) {
        const memberType = typeOfProp(this, prop, members.mapper);
        if (check_IsUnit(this, memberType)) return prop.name;
      }
    }
    return null;
  }

  /**
   * `isMatchingConstructorReference`. TypeScript 7.0 resolves the key of `a[k]` before it compares `a` with the
   * reference. Resolving a constant key's name resolves a type, so in a loop it reports a cycle (7022) through
   * a key of an unrelated object, which TypeScript 6 accepts. Here the object comes first.
   */
  isMatchingConstructorReference(reference: Pinned<Reference>, e: ExprId): boolean {
    const file = reference.file;
    const kind = fileInCheckedKind(checkerHir(this, file), e);
    if (kind.kind === ExprKindTag.Dot) {
      const obj = kind.obj;
      return kind.name === constructor && this.matches(reference, obj);
    }
    if (kind.kind === ExprKindTag.Index) {
      const { obj, index } = kind;
      return this.matches(reference, obj) && this.literalKey(file, index) === constructor;
    }
    return false;
  }

  /** `narrowTypeByConstructor` */
  narrowByConstructor(file: FileId, ty: TypeId, op: BinOp, identifier: ExprId, sense: boolean): TypeId {
    // Not being equal to the constructor narrows nothing.
    if (ty === TYPE_ID_BLANK || sense !== (op === BinOp.EqEq || op === BinOp.EqEqEq)) return ty;
    const constructor_ = this.getTypeOfExpression(file, identifier);
    // `isFunctionType`, `isConstructorType`
    const isFunction = isObjectType(this, constructor_) && listDeref<SigId>(signatures(this, constructor_, false)).length !== 0;
    if (!isFunction && listDeref<SigId>(signatures(this, constructor_, true)).length === 0) return ty;
    const candidate = typeOfProperty(this, constructor_, atomPrototype);
    if (candidate === null) return ty;
    const object = globalRef(this, KNOWN_Object, []);
    const function_ = globalRef(this, KNOWN_Function, []);
    if (isAny(this, candidate) || candidate === object || candidate === function_) return ty;
    if (hasAnyFlag(this, ty)) return candidate;
    return filter(this, ty, (c, m) => c.isConstructedBy(m, candidate));
  }

  /** `isConstructedBy`: classes are compared nominally, not structurally. */
  isConstructedBy(source: TypeId, target: TypeId): boolean {
    if (this.isDeclaredClassType(source) || this.isDeclaredClassType(target)) {
      const symbolAtLocation = symbolOfType(this, source);
      const targetSymbolOfType = symbolOfType(this, target);
      return symbolAtLocation === null || targetSymbolOfType === null
        ? symbolAtLocation === null && targetSymbolOfType === null
        : equalsSymbolAtLocation(symbolAtLocation, targetSymbolOfType);
    }
    return isSubtype(this, source, target);
  }

  /**
   * `ObjectFlagsClass`: a class's declared type. An instantiation with other type arguments
   * doesn't count, because `C<any>` is a reference to it.
   */
  isDeclaredClassType(ty: TypeId): boolean {
    const tyData = data(this, ty);
    if (tyData.it.kind !== TypeDataKind.Ref) return false;
    const target = tyData.it.target;
    return (this.files.flags(target) & SYM_FLAGS_CLASS) !== 0 && declaredType(this, target) === ty;
  }

  /** `narrowTypeByEquality` */
  narrowByEquality(file: FileId, ty: TypeId, op: BinOp, value: ExprId, sense: boolean): TypeId {
    if (isAny(this, ty)) return ty;
    const sense2 = op === BinOp.NotEq || op === BinOp.NotEqEq ? !sense : sense;
    const loose = op === BinOp.EqEq || op === BinOp.NotEq;
    const operandType = this.getTypeOfExpression(file, value);
    const valueTy = regular(this, operandType);
    if (valueTy === TYPE_ID_BLANK) return ty;
    const known = this.flowMemo.equalTypes.lookUp([ty, operandType, loose, sense2]);
    if (known !== undefined) {
      return known;
    }
    const runMemoizable: [TypeId, Stored | null] = this.runMemoizable(c => c.narrowByEqualType(ty, operandType, valueTy, loose, sense2));
    const narrowed = runMemoizable[0];
    const stored: Stored | null = runMemoizable[1];
    if (stored !== null && !isStackLow(this)) this.flowMemo.equalTypes.insert([ty, operandType, loose, sense2], narrowed);
    return narrowed;
  }

  /**
   * Narrows `ty` given whether it's equal (`sense`) to a value of type `operandType`.
   * `valueTy` is the same type as an annotation would denote it. `loose` means `==` semantics.
   */
  narrowByEqualType(ty: TypeId, operandType: TypeId, valueTy: TypeId, loose: boolean, sense: boolean): TypeId {
    if (typeIdIsNull(valueTy) || typeIdIsUndefined(valueTy)) {
      if (!this.p.files.options.strictNullChecks) return ty;
      const valueTyIsNull = typeIdIsNull(valueTy);
      const include =
        loose && sense
          ? EQ_UNDEFINED_OR_NULL
          : loose && !sense
            ? NE_UNDEFINED_OR_NULL
            : !loose && valueTyIsNull && sense
              ? EQ_NULL
              : !loose && valueTyIsNull && !sense
                ? NE_NULL
                : !loose && !valueTyIsNull && sense
                  ? EQ_UNDEFINED
                  : NE_UNDEFINED;
      return this.adjustedTypeWithFacts(ty, include);
    }
    if (sense) {
      // `unknown` and `{}` narrow to the type they compared equal to.
      if (!loose && (ty === TYPE_ID_UNKNOWN || check_Parts(this, ty).some(x => isEmptyAnonymousObjectType(this, x)))) {
        if (hasPrimitiveFlag(this, valueTy) || valueTy === TYPE_ID_OBJECT || isEmptyAnonymousObjectType(this, valueTy)) return operandType;
        if (isObjectType(this, valueTy)) return TYPE_ID_OBJECT;
      }
      // `isCoercibleUnderDoubleEquals`
      const coerces = loose && (valueTy === TYPE_ID_NUMBER || valueTy === TYPE_ID_STRING || checkerIsBoolean(this, valueTy));
      const filtered = filter(
        this,
        ty,
        (c, m) => areComparable(c, m, valueTy) || (coerces && (m === TYPE_ID_NUMBER || m === TYPE_ID_STRING || isBooleanLike(c, m))),
      );
      // Keeps the freshness of the source literal: a `string` narrowed to `"a"` widens to
      // `string` again where it is stored.
      return this.replacePrimitivesWithLiterals(filtered, operandType);
    }
    if (check_IsUnit(this, valueTy)) {
      const isPlain2 = Checker.isLiteralOutsideEnum(checkerFlags(this, valueTy));
      // FOR SPEED: a union of such literals alone, none of them fresh, holds the value itself or nothing that is equal to it. The type of `x.kind`
      // behind n tests of it no longer holds what they compared it with, and every reference passes all of them.
      const literals = STRING_LITERAL | NUMBER_LITERAL | BIGINT_LITERAL;
      if (isPlain2) {
        const tyData = data(this, ty);
        if (tyData.it.kind === TypeDataKind.Union) {
          const members = tyData.it.value;
          if (
            (checkerTypes(this).memberFlags(ty) & ~literals) === 0 &&
            !checkerTypes(this).hasFreshLiteral(ty) &&
            !containsType(this, members, valueTy)
          )
            return ty;
        }
      }
      return filter(this, ty, (c, m) => {
        if (isPlain2 && Checker.isLiteralOutsideEnum(checkerFlags(c, m))) return withFreshness(c, m, false) !== valueTy;
        return !(c.isUnitLike(m) && areComparable(c, m, valueTy));
      });
    }
    return ty;
  }

  /**
   * FOR SPEED: true for a string, number or bigint literal type that isn't an enum member. No
   * rule of `isSimpleTypeRelatedTo` relates two of them, so they're comparable only if their
   * regular types are the same. `x.kind !== "a"` tests every member of the type of `x.kind`.
   */
  static isLiteralOutsideEnum(flags: u32): boolean {
    "use inline";
    return (flags & (STRING_LITERAL | NUMBER_LITERAL | BIGINT_LITERAL)) !== 0 && (flags & ENUM_LITERAL) === 0;
  }

  /** `isUnitLikeType`: a tagged literal type also qualifies. */
  isUnitLike(ty: TypeId): boolean {
    const ty2 = baseConstraintOf(this, ty) ?? ty;
    const data2 = data(this, ty2);
    if (data2.it.kind === TypeDataKind.Intersection) {
      const parts = data2.it.value;
      return parts.some(x => check_IsUnit(this, x));
    }
    return check_IsUnit(this, ty2);
  }

  /** `extractUnitType` */
  extractUnit(ty: TypeId): TypeId {
    const tyData = data(this, ty);
    if (tyData.it.kind === TypeDataKind.Intersection) {
      const parts = tyData.it.value;
      return parts.find(item => check_IsUnit(this, item)) ?? ty;
    }
    return ty;
  }

  /** `replacePrimitivesWithLiterals`: `string` that compared equal to `"a"` becomes `"a"`. */
  replacePrimitivesWithLiterals(ty: TypeId, literals: TypeId): TypeId {
    const pattern = TEMPLATE_LITERAL | STRING_MAPPING;
    const primitives = STRING | NUMBER | BIGINT | TEMPLATE_LITERAL;
    const replacements = STRING_LITERAL | NUMBER_LITERAL | BIGINT_LITERAL | pattern;
    if (!maybeTypeOfKind(this, ty, primitives) || !maybeTypeOfKind(this, literals, replacements)) return ty;
    const hasWideStrings = maybeTypeOfKind(this, literals, STRING | pattern);
    return mapType(this, ty, (c, m) => {
      if (m === TYPE_ID_STRING) return filter(c, literals, (k, typeId) => isStringLike(k, typeId));
      if (!hasWideStrings && isPatternLiteral(c, m))
        return filter(c, literals, (k, typeId) => isStringLike(k, typeId) && isLiteral(k, typeId));
      if (m === TYPE_ID_NUMBER) {
        return filter(c, literals, (k, typeId) => {
          return isNumberLike(k, typeId) && data(k, typeId).it.kind !== TypeDataKind.Enum;
        });
      }
      if (m === TYPE_ID_BIGINT) return filter(c, literals, (k, typeId) => isBigintLike(k, typeId));
      return m;
    });
  }

  narrowByTypeof(reference: Pinned<Reference>, ty: TypeId, operand: ExprId, op: BinOp, name: SemaAtom, sense: boolean): TypeId {
    const sense2 = op === BinOp.NotEq || op === BinOp.NotEqEq ? !sense : sense;
    const operand2 = this.referenceCandidate(reference.file, operand);
    if (!this.matches(reference, operand2)) {
      let ty2: TypeId = ty;
      if (this.p.files.options.strictNullChecks && this.optionalChainContains(reference, operand2) && sense2 === (name !== KNOWN_undefined))
        ty2 = this.nonNullable(ty2);
      const prop = this.discriminantAccess(reference, operand2, ty2);
      if (prop !== null) return this.narrowByDiscriminant(ty2, prop, (c, t) => c.narrowTypeByTypeofName(t, name, sense2));
      return ty2;
    }
    return this.narrowTypeByTypeofName(ty, name, sense2);
  }

  /** `narrowTypeByLiteralExpression` */
  narrowTypeByTypeofName(ty: TypeId, name: SemaAtom, sense: boolean): TypeId {
    if (ty === TYPE_ID_BLANK) return ty;
    if (!sense) return this.adjustedTypeWithFacts(ty, typeofNeFacts(name));
    switch (name) {
      // `narrowTypeByTypeName`
      case KNOWN_string:
        return this.narrowTypeByTypeFacts(ty, TYPE_ID_STRING, TYPEOF_EQ_STRING);
      case KNOWN_number:
        return this.narrowTypeByTypeFacts(ty, TYPE_ID_NUMBER, TYPEOF_EQ_NUMBER);
      case KNOWN_bigint:
        return this.narrowTypeByTypeFacts(ty, TYPE_ID_BIGINT, TYPEOF_EQ_BIGINT);
      case KNOWN_boolean:
        return this.narrowTypeByTypeFacts(ty, TYPE_ID_BOOLEAN, TYPEOF_EQ_BOOLEAN);
      case KNOWN_symbol:
        return this.narrowTypeByTypeFacts(ty, TYPE_ID_SYMBOL, TYPEOF_EQ_SYMBOL);
      case KNOWN_undefined:
        return this.narrowTypeByTypeFacts(ty, TYPE_ID_UNDEFINED, EQ_UNDEFINED);
    }
    if (name === KNOWN_object) {
      if (hasAnyFlag(this, ty)) return ty;
      const object = this.narrowTypeByTypeFacts(ty, TYPE_ID_OBJECT, TYPEOF_EQ_OBJECT);
      const null_ = this.narrowTypeByTypeFacts(ty, TYPE_ID_NULL, EQ_NULL);
      return checkerUnion(this, [object, null_]);
    }
    if (name === KNOWN_function) {
      if (hasAnyFlag(this, ty)) return ty;
      const function_ = globalRef(this, KNOWN_Function, []);
      return this.narrowTypeByTypeFacts(ty, function_, TYPEOF_EQ_FUNCTION);
    }
    return this.narrowTypeByTypeFacts(ty, TYPE_ID_OBJECT, TYPEOF_EQ_HOST_OBJECT);
  }

  /**
   * `getEffectsSignature` for `e`, which is `left instanceof right`. `rightType` is `right`'s
   * type, which only the first evaluation reads.
   */
  effectsSignatureOfInstanceof(file: FileId, e: ExprId, rightType: TypeId): SigId | null {
    const known = this.p.effectsSignatures.lookUp(this.task, [file, e]);
    if (known !== undefined) return known;
    const begun = this.beginEffectsSignature();
    let requiredResolution: boolean = false;
    const method = symbolHasInstanceMethodOfObjectType(this, rightType);
    let sig: SigId | null;
    if (method !== null) {
      const ref = new Ref<boolean>(requiredResolution);
      const result = this.effectsSignatureOfFunctionType(file, e, method, ref);
      requiredResolution = ref.value;
      sig = result;
    } else {
      sig = null;
    }
    this.assignEffectsSignature(file, e, sig, begun, requiredResolution);
    return sig;
  }

  narrowByInstanceof(reference: Pinned<Reference>, ty: TypeId, e: ExprId, left: ExprId, right: ExprId, sense: boolean): TypeId {
    const file = reference.file;
    const left2 = this.referenceCandidate(file, left);
    if (!this.matches(reference, left2)) {
      if (sense && this.p.files.options.strictNullChecks && this.optionalChainContains(reference, left2)) return this.nonNullable(ty);
      return ty;
    }
    const constructor_ = this.getTypeOfExpression(file, right);
    // Nothing says what an undeclared class makes.
    if (sense && constructor_ === TYPE_ID_ANY && lacksBunTypes(this)) return TYPE_ID_ANY;
    const object = globalRef(this, KNOWN_Object, []);
    if (!this.isTypeDerivedFrom(constructor_, object)) return ty;
    // A `[Symbol.hasInstance]` that is a type guard takes precedence.
    const sig = this.effectsSignatureOfInstanceof(file, e, constructor_);
    if (sig !== null) {
      const predicate = sigPredicate(this, sig);
      if (predicate !== null && predicate.param !== null && predicate.param === 0 && predicate.ty !== null && !predicate.asserts) {
        const guarded = predicate.ty;
        return this.narrowedTo(ty, guarded, sense, CheckDerived.Yes);
      }
    }
    const function_ = globalRef(this, KNOWN_Function, []);
    if (!this.isTypeDerivedFrom(constructor_, function_)) return ty;
    const instance = mapType(this, constructor_, (c, m) => c.instanceType(file, m));
    // `any` isn't narrowed to `Object` or `Function`. The false branch narrows only if the
    // instance type is a non-empty object type.
    if (
      (isAny(this, ty) && (instance === object || instance === function_)) ||
      (!sense && !(isObjectType(this, instance) && !isEmptyAnonymousObjectType(this, instance)))
    )
      return ty;
    return this.narrowedTo(ty, instance, sense, CheckDerived.Yes);
  }

  /** `getInstanceType` */
  instanceType(file: FileId, constructor_: TypeId): TypeId {
    const instance = instanceTypeOfConstructorFunction(this, file, constructor_);
    if (instance !== null) return instance;
    const prototype = typeOfPropertyOfType(this, constructor_, atomPrototype);
    if (prototype !== null && !isAny(this, prototype)) return prototype;
    const iterator = pinned(listIntoIter<SigId>(signatures(this, constructor_, true)));
    const returns = pinned(new Vec<u32>());
    for (let s: SigId | null = iterator.iteratorNext(); s !== null; s = iterator.iteratorNext()) {
      const s2 = erasedSig(this, s);
      returns.push(sigReturn(this, s2));
    }
    // Nothing is known about the type it constructs.
    if (returns.length === 0) return TYPE_ID_EMPTY_OBJECT;
    return checkerUnion(this, returns.all());
  }

  /** `isTypeDerivedFrom`: uses the declared `extends` relations, not the structure. */
  isTypeDerivedFrom(source: TypeId, target: TypeId): boolean {
    const sourceData = data(this, source);
    if (sourceData.it.kind === TypeDataKind.Union) {
      const parts = sourceData.it.value;
      return parts.every(x => this.isTypeDerivedFrom(x, target));
    }
    const targetData = data(this, target);
    if (targetData.it.kind === TypeDataKind.Union) {
      const parts = targetData.it.value;
      return parts.some(x => this.isTypeDerivedFrom(source, x));
    }
    const data2 = data(this, source);
    if (data2.it.kind === TypeDataKind.Intersection) {
      const parts = data2.it.value;
      return parts.some(x => this.isTypeDerivedFrom(x, target));
    }
    if (isInstantiableNonPrimitive(this, source)) {
      const constraint = baseConstraint(this, source);
      return constraint !== source && this.isTypeDerivedFrom(constraint, target);
    }
    const isObject = isObjectType(this, source) || source === TYPE_ID_OBJECT;
    if (isEmptyAnonymousObjectType(this, target)) return isObject;
    if (isReferenceToGlobal(this, target, KNOWN_Object, 0)) return isObject && !isEmptyAnonymousObjectType(this, source);
    if (isReferenceToGlobal(this, target, KNOWN_Function, 0)) return isObjectType(this, source) && this.isFunctionObjectType(source);
    const it = data(this, target).it;
    let base: Sym;
    switch (it.kind) {
      case TypeDataKind.Ref:
        base = it.target;
        break;
      case TypeDataKind.Tuple:
        return this.hasTupleBase(source, target);
      case TypeDataKind.Synth: {
        const shape = it.value;
        if (shape.constructedBy !== null) return source === target;
        return false;
      }
      default:
        return false;
    }
    if (hasBase(this, source, base)) return true;
    if (isReferenceToGlobal(this, target, KNOWN_Array, 1)) {
      const readonly = readonlyArrayOf(this, TYPE_ID_ANY);
      return this.isTypeDerivedFrom(source, readonly);
    }
    return false;
  }

  /**
   * `hasBaseType(ty, getTargetType(tuple))`. The tuple types with the same element flags, labels
   * and `readonly` share a target (`getTupleTargetType`). The base type of a tuple target is an
   * array type, which has no tuple type as a base type.
   */
  hasTupleBase(ty: TypeId, tuple: TypeId): boolean {
    const tyData = data(this, ty);
    const tupleData = data(this, tuple);
    if (tyData.it.kind === TypeDataKind.Ref) {
      return listDeref<TypeId>(baseTypes(this, tyData.it.target)).some(x => this.hasTupleBase(x, tuple));
    }
    if (tyData.it.kind === TypeDataKind.Tuple && tupleData.it.kind === TypeDataKind.Tuple) {
      const flags = tyData.it.flags;
      const readonly = tyData.it.readonly;
      const checkFlags = tupleData.it.flags;
      const checkReadonly = tupleData.it.readonly;
      return isSameList<Wide>(flags, checkFlags, (x, y) => x.equals(y)) && readonly === checkReadonly;
    }
    if (tyData.it.kind === TypeDataKind.Intersection) {
      const parts = tyData.it.value;
      return parts.some(x => this.hasTupleBase(x, tuple));
    }
    return false;
  }

  /** `getNarrowedType`. Narrows `ty`, knowing that the value is (or isn't) a `candidate`. */
  narrowedTo(ty: TypeId, candidate: TypeId, sense: boolean, checkDerived: CheckDerived): TypeId {
    if (!isUnion(this, ty)) return this.narrowedPlainTypeTo(ty, candidate, sense, checkDerived);
    const key = checkDerived === CheckDerived.Yes;
    const known = this.flowMemo.narrowedTypes.lookUp([ty, candidate, sense, key]);
    if (known !== undefined) {
      return known;
    }
    const runMemoizable: [TypeId, Stored | null] = this.runMemoizable(c => c.narrowedToUncached(ty, candidate, sense, checkDerived));
    const narrowed = runMemoizable[0];
    const stored: Stored | null = runMemoizable[1];
    if (stored !== null) this.flowMemo.narrowedTypes.insert([ty, candidate, sense, key], narrowed);
    return narrowed;
  }

  narrowedPlainTypeTo(ty: TypeId, candidate: TypeId, sense: boolean, checkDerived: CheckDerived): TypeId {
    if (ty === candidate || ty === TYPE_ID_UNKNOWN || ty === TYPE_ID_BLANK || isAny(this, ty) || !this.canCacheTypeFacts())
      return this.narrowedToUncached(ty, candidate, sense, checkDerived);
    const key = checkDerived === CheckDerived.Yes;
    const known = this.flowMemo.narrowedTypes.lookUp([ty, candidate, sense, key]);
    if (known !== undefined) {
      return known;
    }
    const before = counterSnapshot(this);
    const before2 = this.timesCutShort;
    const before3 = this.taints;
    const runMemoizable: [TypeId, Stored | null] = this.runMemoizable(c => c.narrowedToUncached(ty, candidate, sense, checkDerived));
    const narrowed = runMemoizable[0];
    const stored: Stored | null = runMemoizable[1];
    this.scopesBegun = wrapU64(this.scopesBegun - 1n);
    if (stored !== null && counterSnapshot(this).equals(before) && this.timesCutShort === before2 && this.taints === before3)
      this.flowMemo.narrowedTypes.insert([ty, candidate, sense, key], narrowed);
    return narrowed;
  }

  /** `getNarrowedTypeWorker` */
  narrowedToUncached(ty: TypeId, candidate: TypeId, sense: boolean, checkDerived: CheckDerived): TypeId {
    if (ty === TYPE_ID_BLANK) return ty;
    const checkDerived2 = checkDerived === CheckDerived.Yes;
    if (!sense) {
      if (ty === candidate) return TYPE_ID_NEVER;
      if (checkDerived2) return filter(this, ty, (c, m) => !c.isTypeDerivedFrom(m, candidate));
      const ty2 = ty === TYPE_ID_UNKNOWN ? this.unknownUnionType() : ty;
      const trueBranchType = this.narrowedTo(ty2, candidate, true, CheckDerived.No);
      const rest = filter(this, ty2, (c, m) => !(m === trueBranchType || check_Parts(c, trueBranchType).includes(m)));
      return this.recombineUnknownType(rest);
    }
    if (isAny(this, ty) || ty === TYPE_ID_UNKNOWN || ty === candidate) return candidate;
    const maybeInstantiable = maybeTypeOfKind(this, ty, INSTANTIABLE);
    const narrowed = mapType(this, candidate, (c, n) => {
      // A union with a key property is reduced to the constituent that has the key of `n`.
      const matching = matchingUnionConstituentForType(c, ty, n) ?? ty;
      // Of two related types, pick the more specific one. If each is related to the other,
      // pick the candidate for a type guard and the original type for `instanceof`, since a
      // prototype carries no type arguments.
      const directlyRelated = mapType(c, matching, (c2, t) => {
        if (checkDerived2) {
          if (c2.isTypeDerivedFrom(t, n)) return t;
          if (c2.isTypeDerivedFrom(n, t)) return n;
          return TYPE_ID_NEVER;
        }
        if (areDifferentLiterals(c2, t, n)) return TYPE_ID_NEVER;
        if (isStrictSubtype(c2, t, n)) return t;
        if (isStrictSubtype(c2, n, t)) return n;
        if (isSubtype(c2, t, n)) return t;
        if (isSubtype(c2, n, t)) return n;
        return TYPE_ID_NEVER;
      });
      if (!typeIdIsNever(directlyRelated) || !maybeInstantiable) return directlyRelated;
      // Otherwise, the generic members that may turn out to be a candidate once instantiated.
      return mapType(c, ty, (c2, t) => {
        if (maybeTypeOfKind(c2, t, INSTANTIABLE)) {
          const constraint = baseConstraintOf(c2, t);
          let related: boolean;
          if (constraint === null) {
            related = true;
          } else if (constraint !== null && checkDerived2) {
            related = c2.isTypeDerivedFrom(n, constraint);
          } else {
            if (constraint === null) unreachable();
            related = isSubtype(c2, n, constraint);
          }
          if (related) return intersection(c2, [t, n]);
        }
        return TYPE_ID_NEVER;
      });
    });
    if (!typeIdIsNever(narrowed)) return narrowed;
    if (isSubtype(this, candidate, ty)) return candidate;
    if (isAssignable(this, ty, candidate)) return ty;
    if (isAssignable(this, candidate, ty)) return candidate;
    return intersection(this, [ty, candidate]);
  }

  /** `narrowTypeByBinaryExpression` for `left in right`. */
  narrowByIn(reference: Pinned<Reference>, ty: TypeId, left: ExprId, right: ExprId, sense: boolean): TypeId {
    const file = reference.file;
    const hir = checkerHir(this, file);
    const right2 = this.referenceCandidate(file, right);
    // `narrowTypeByPrivateIdentifierInInExpression`: `#x in v` tests whether `v` is an instance
    // of the class that declares `#x`.
    const kind = hir.exprs[left].kind;
    if (kind.kind === ExprKindTag.PrivateIdentifier) {
      const name = kind.value;
      if (!isParenthesized(hir, left)) {
        const class_ = arenaFewMapGet(checkerBound(this, file).privateClass, left, u32Cmp);
        if (class_ === null) return ty;
        if (!this.matches(reference, right2)) return ty;
        // `lookupSymbolForPrivateIdentifierDeclaration`: searches the instance members of the
        // class before its statics.
        const self = hir.classes[class_].members;
        const from = self.start;
        const end = (self.start + self.len) >>> 0;
        const isStatic = !anyFrom(from, end, i => {
          const m = memberIdFrom(i);
          return (
            equalsPropKey(hir.members[m].key, { kind: PropKeyKind.Private, value: name }) && (hir.members[m].flags & FLAGS_STATIC) === 0
          );
        });
        const sym = classSym(this, file, class_);
        const target = isStatic ? typeOfSymbol(this, sym) : declaredType(this, sym);
        return this.narrowedTo(ty, target, sense, CheckDerived.Yes);
      }
    }
    // `"a" in x` narrows `x.a` by presence if its type includes the missing type
    // (`containsMissingType`).
    if (
      reference.accesses !== 0 &&
      containsMissingType(this, ty) &&
      this.matchesPrefix(reference, reference.path.length - 1, right2, false)
    ) {
      const key = this.getTypeOfExpression(file, left);
      const key2 = propertyNameOfType(this, key);
      if (key2 !== null && this.nameOfStep(reference, reference.path.length - 1) === key2)
        return this.typeWithFacts(ty, sense ? NE_UNDEFINED : EQ_UNDEFINED);
    }
    if (!this.matches(reference, right2)) return ty;
    const key = this.getTypeOfExpression(file, left);
    const name = propertyNameOfType(this, key);
    if (name === null) return ty;
    if (isAny(this, ty)) {
      // `any` declares no properties, so the result is the intersection with
      // `Record<K, unknown>` below, which is `errorType` for an error type and `anyType` for
      // `autoType`.
      const isIntersected = sense && getGlobalTypeAliasSymbol(this, KNOWN_Record, 2, true) !== null;
      if (isIntersected && isErrorType(this, ty)) return TYPE_ID_ERROR;
      if (isIntersected && ty === TYPE_ID_AUTO) return TYPE_ID_ANY;
      return ty;
    }
    const all = check_Parts(this, ty);
    if (all.some(x => this.isTypePresencePossible(x, name, true)))
      return filter(this, ty, (c, m) => c.isTypePresencePossible(m, name, sense));
    // No member declares the property. In the true branch, all we know is that it's present.
    if (sense) {
      const record = getGlobalTypeAliasSymbol(this, KNOWN_Record, 2, true);
      if (record !== null) {
        const key2 = regular(this, key);
        const record2 = typeReference(this, record, [key2, TYPE_ID_UNKNOWN]);
        return intersection(this, [ty, record2]);
      }
    }
    return ty;
  }

  /** `isTypePresencePossible` */
  isTypePresencePossible(ty: TypeId, name: SemaAtom, assumeTrue: boolean): boolean {
    const propertyOfType = getPropertyOfType(this, ty, name);
    if (propertyOfType !== null) {
      const prop = propertyOfType[0];
      const partial = PROP_FLAGS_READ_PARTIAL | PROP_FLAGS_WRITE_PARTIAL;
      return (prop.flags & (PROP_FLAGS_OPTIONAL | partial)) !== 0 || assumeTrue;
    }
    // `getApplicableIndexInfoForName`
    const members = membersForIndexInfos(this, ty);
    const isIndexed = members !== null && applicableIndexInfoForName(this, members, name) !== null;
    return isIndexed || !assumeTrue;
  }

  /** `narrowTypeByCallExpression` */
  narrowByCall(reference: Pinned<Reference>, ty: TypeId, call: ExprId, sense: boolean): TypeId {
    const narrowed = this.narrowByTypeGuard(reference, ty, call, sense);
    if (narrowed !== null) return narrowed;
    // `x.hasOwnProperty("a")` narrows `x.a` like `"a" in x`.
    const file = reference.file;
    const hir = checkerHir(this, file);
    if (reference.accesses !== 0 && containsMissingType(this, ty)) {
      const kind = hir.exprs[call].kind;
      if (kind.kind === ExprKindTag.Call) {
        const c = kind.value;
        const exprKind = fileInCheckedKind(hir, hir.calls[c].callee);
        if (exprKind.kind === ExprKindTag.Dot) {
          const { obj, name } = exprKind;
          if (!isParenthesized(hir, hir.calls[c].callee)) {
            const obj2 = this.referenceCandidate(file, obj);
            if (
              this.matchesPrefix(reference, reference.path.length - 1, obj2, false) &&
              isText(atoms(this).bytes(name), "hasOwnProperty") &&
              hir.calls[c].args.len === 1
            ) {
              const last = this.nameOfStep(reference, reference.path.length - 1);
              if (last !== null) {
                const kind = hir.exprs[fileInIdAt(hir, hir.calls[c].args, 0)].kind;
                if (kind.kind === ExprKindTag.String) {
                  const text = kind.value;
                  if (!isParenthesized(hir, fileInIdAt(hir, hir.calls[c].args, 0)) && text === last)
                    return this.typeWithFacts(ty, sense ? NE_UNDEFINED : EQ_UNDEFINED);
                }
              }
            }
          }
        }
      }
    }
    return ty;
  }

  /**
   * Narrows the reference by `call` if the callee is a type guard that applies to it. Returns
   * `null` otherwise.
   */
  narrowByTypeGuard(reference: Pinned<Reference>, ty: TypeId, call: ExprId, sense: boolean): TypeId | null {
    const file = reference.file;
    const hir = checkerHir(this, file);
    const kind = hir.exprs[call].kind;
    if (kind.kind !== ExprKindTag.Call) return null;
    const c = kind.value;
    const data = hir.calls[c];
    // `x?.isFoo(y)` may be falsy because `x` is nullish.
    if (!this.hasMatchingArgument(reference, c) || (!sense && data.chain !== Chain.No)) return null;
    const exprKind = fileInCheckedKind(hir, data.callee);
    let sig: SigId;
    if (exprKind.kind === ExprKindTag.Dot && this.matches(reference, exprKind.obj)) {
      const name = exprKind.name;
      // `checkPropertyAccessExpression` of a member of the reference being narrowed: the type
      // of the object is already available here, and querying it would re-enter.
      // `links.effectsSignature`: only the first evaluation takes the type of this walk.
      const known = this.p.effectsSignatures.lookUp(this.task, [file, call]);
      if (known !== undefined) {
        if (known === null) return null;
        sig = known;
      } else {
        const begun = this.beginEffectsSignature();
        let requiredResolution: boolean = false;
        const receiver = this.nonNullable(this.typeOfNarrowedReceiver(reference, ty, exprKind.obj));
        const declared = typeOfProperty(this, receiver, name);
        let sig2: SigId | null;
        if (declared !== null && !isAny(this, declared)) {
          const propertyOfType = getPropertyOfType(this, receiver, name);
          const prop = propertyOfType !== null ? propertyOfType[0] : null;
          const right = fileInNamePos(hir, data.callee);
          const right2 = hir.exprs[data.callee].end;
          const target = targetKind(this, file, data.callee);
          let callee: TypeId = this.getFlowTypeOfAccessExpression(file, data.callee, prop, declared, [file, right, right2], target);
          // `getOptionalExpressionType`
          if (data.chain === Chain.Start) callee = this.nonNullable(callee);
          const callee2 = checkNonNullType(this, file, data.callee, callee);
          const ref = new Ref<boolean>(requiredResolution);
          const result = this.effectsSignatureOfFunctionType(file, call, callee2, ref);
          requiredResolution = ref.value;
          sig2 = result;
        } else {
          sig2 = null;
        }
        this.assignEffectsSignature(file, call, sig2, begun, requiredResolution);
        if (sig2 === null) return null;
        sig = sig2;
      }
    } else {
      const effectsSignature = this.effectsSignature(file, call);
      if (effectsSignature === null) return null;
      sig = effectsSignature;
    }
    const predicate = sigPredicate(this, sig);
    if (predicate === null) return null;
    if (predicate.asserts) return null;
    return this.applyPredicate(reference, ty, sig, predicate, c, sense);
  }

  /**
   * `checkExpression(receiver)`, where `receiver` is the reference that's being narrowed and `ty` is the type narrowed so
   * far. An array without a type annotation is checked again: in a loop its type may not be known yet, which is an error.
   */
  typeOfNarrowedReceiver(reference: Pinned<Reference>, ty: TypeId, receiver: ExprId): TypeId {
    const file = reference.file;
    const hir = checkerHir(this, file);
    for (let kind = hir.exprs[receiver].kind; kind.kind === ExprKindTag.NonNull; kind = hir.exprs[receiver].kind) receiver = kind.value;
    const root = reference.root;
    if (root.kind !== RootKind.Symbol) return ty;
    if (reference.path.length !== 0 || hir.exprs[receiver].kind.kind !== ExprKindTag.Ident) return ty;
    const sym = this.files.sym(file, root.value);
    const declared = typeOfSymbol(this, sym);
    if (!this.isAutomaticType(declared)) return ty;
    return this.narrowReference(file, receiver, sym, declared);
  }

  /** `hasMatchingArgument` */
  hasMatchingArgument(reference: Pinned<Reference>, c: CallId): boolean {
    const hir = checkerHir(this, reference.file);
    const range = hir.calls[c].args.range();
    const all = hir.ids;
    const [from, to] = range;
    for (let i = from; i < to; i++) {
      const argument = exprIdFrom(all[i]);
      if (
        this.isOrContainsMatchingReference(reference, argument) ||
        (!isParenthesized(hir, argument) && this.optionalChainContains(reference, argument))
      )
        return true;
    }
    const callee = hir.calls[c].callee;
    const kind = fileInCheckedKind(hir, callee);
    if (kind.kind === ExprKindTag.Dot) {
      const obj = kind.obj;
      if (!isParenthesized(hir, callee) && this.isOrContainsMatchingReference(reference, obj)) return true;
    }
    return false;
  }

  /** `getTypePredicateArgument` */
  getTypePredicateArgument(file: FileId, predicate: Predicate, c: CallId): ExprId | null {
    const hir = checkerHir(this, file);
    const i = predicate.param;
    if (i !== null) {
      const range = hir.calls[c].args.range();
      const ids = hir.ids;
      const [rangeFrom, to] = range;
      const from2 = rangeFrom + i;
      return from2 < to ? exprIdFrom(ids[from2]) : null;
    }
    const kind = hir.exprs[hir.calls[c].callee].kind;
    if (kind.kind === ExprKindTag.Dot || kind.kind === ExprKindTag.Index) return kind.obj;
    return null;
  }

  /** `sig` is the signature that has `predicate`. */
  applyPredicate(reference: Pinned<Reference>, ty: TypeId, sig: SigId, predicate: Predicate, c: CallId, sense: boolean): TypeId {
    const subject = this.getTypePredicateArgument(reference.file, predicate, c);
    if (subject === null) return ty;
    const target = predicate.ty;
    if (target !== null && this.isPredicateOfUndeclaredClass(sig, predicate, reference.file, c)) {
      // TypeScript takes `value is any` to be true of every value: it leaves the type as it is where the answer is yes,
      // and `never` where it is no. This one tells that the value is an object of a class nobody declares, or nothing.
      if (!sense) return ty;
      if (this.matches(reference, subject)) return TYPE_ID_ANY;
      const isTakenAsWritten = predicate.param !== null && isParenthesized(checkerHir(this, reference.file), subject);
      if (this.p.files.options.strictNullChecks && !isTakenAsWritten && this.optionalChainContains(reference, subject))
        return this.adjustedTypeWithFacts(ty, NE_UNDEFINED_OR_NULL);
      return ty;
    }
    if (target !== null) {
      // `narrowTypeByTypePredicate`
      // `any` isn't narrowed to exactly `Object` or `Function`.
      if (isAny(this, ty) && (isReferenceToGlobal(this, target, KNOWN_Object, 0) || isReferenceToGlobal(this, target, KNOWN_Function, 0)))
        return ty;
      if (this.matches(reference, subject)) {
        const narrowed = this.narrowedTo(ty, target, sense, CheckDerived.No);
        if (sense && narrowed === ty && this.holdsUndeclaredClassWhere(target, ty)) return target;
        return narrowed;
      }
      // The receiver is taken without its parentheses, but an argument is taken as
      // written, and a parenthesized argument is neither an optional chain nor an access.
      if (predicate.param !== null && isParenthesized(checkerHir(this, reference.file), subject)) return ty;
      // A short-circuited chain yields `undefined`. This one completed if its result is
      // of a type that excludes `undefined`, or isn't of a type that consists only of
      // `undefined` and `null`.
      let ty2: TypeId = ty;
      if (
        this.p.files.options.strictNullChecks &&
        this.optionalChainContains(reference, subject) &&
        (sense ? !this.hasTypeFacts(target, EQ_UNDEFINED) : this.isEveryTypeNullable(target))
      )
        ty2 = this.adjustedTypeWithFacts(ty2, NE_UNDEFINED_OR_NULL);
      const name = this.discriminantAccess(reference, subject, ty2);
      if (name !== null) return this.narrowByDiscriminant(ty2, name, (c, t) => c.narrowedTo(t, target, sense, CheckDerived.No));
      // `getTypeAtFlowCall`: `asserts x`. `asserts this` narrows nothing.
      return ty2;
    }
    if (target === null && predicate.param !== null) return this.narrowByAsserted(reference, ty, subject);
    return ty;
  }

  /**
   * `Options.declarationsOfLastResort` has `any` for a class of the run time, so `value is Buffer` says
   * `value is any`, and is written so in that file. A program that writes `any` itself means what TypeScript makes of it.
   */
  isPredicateOfUndeclaredClass(sig: SigId, predicate: Predicate, fileOfCall: FileId, c: CallId): boolean {
    if (!lacksBunTypes(this)) return false;
    const decl = sigDecl(this, sig);
    if (decl === null) return false;
    const [file, func] = decl;
    const hir = checkerHir(this, file);
    const ret = hir.fns[func].ret;
    const saysAny = !predicate.asserts && predicate.ty === TYPE_ID_ANY;
    // `x => x instanceof Buffer`: only `checkIfExpressionRefinesAnyParameter` finds `x is any`, for such a class.
    if (typeNodeIdIsNone(ret)) return saysAny;
    const kind = hir.types[ret].kind;
    if (kind.kind !== TypeNodeKindTag.Predicate) return false;
    const ty = kind.ty;
    if (typeNodeIdIsNone(ty)) return false;
    const kind2 = hir.types[ty].kind;
    const isKeyword = kind2.kind === TypeNodeKindTag.Keyword && kind2.value === Keyword.Any;
    if (isKeyword && !this.files.isOfLastResort(file)) return false;
    const written = typeFromNode(this, file, ty);
    if (isAny(this, written)) return true;
    // `isA<Buffer>(x, Buffer)` of `isA<T>(x, kind: new () => T): x is T`. A call that writes `<any>` means what TypeScript makes of it.
    if (predicate.asserts || !isTypeParam(this, written)) return false;
    const fileOfCallHir = checkerHir(this, fileOfCall);
    const typeArguments = fileInListAt(fileOfCallHir, fileOfCallHir.calls[c].typeArgs);
    if (saysAny) {
      const range = typeArguments.range();
      const all = fileOfCallHir.ids;
      const [from, to] = range;
      return !anyFrom(from, to, i => {
        const node = typeNodeIdFrom(all[i]);
        const kind = fileOfCallHir.types[node].kind;
        return kind.kind === TypeNodeKindTag.Keyword && kind.value === Keyword.Any;
      });
    }
    // `isA(x, Buffer)`: nothing is inferred from `any`, so T is `unknown`.
    let holds: boolean = predicate.ty === TYPE_ID_UNKNOWN && typeArguments.isEmpty();
    if (holds) {
      const range = fileOfCallHir.calls[c].args.range();
      const all = fileOfCallHir.ids;
      const [from, to] = range;
      holds = anyFrom(from, to, i => {
        const argument = exprIdFrom(all[i]);
        return this.getTypeOfExpression(fileOfCall, argument) === TYPE_ID_ANY;
      });
    }
    return holds;
  }

  /**
   * `holder is Holder & { held: Buffer }` says `Holder & { held: any }` where nobody declares the class, and `narrowedTo` keeps `Holder`:
   * each is assignable to the other. The candidate has every member of `ty`, so taking it refuses nothing that `ty` allows.
   */
  holdsUndeclaredClassWhere(candidate: TypeId, ty: TypeId): boolean {
    if (!lacksBunTypes(this) || candidate === ty || !isAssignable(this, candidate, ty)) return false;
    const all = propertiesOfType(this, candidate);
    let found: boolean = false;
    for (const item of all) {
      const name = item.name;
      if (typeOfPropertyOfType(this, candidate, name) === TYPE_ID_ANY) {
        const typeId = typeOfPropertyOfType(this, ty, name);
        if (typeId !== null && typeId !== TYPE_ID_ANY) {
          found = true;
          break;
        }
      }
    }
    return found;
  }

  /**
   * `narrowTypeByAssertion`: `e` is the asserted expression. Code after `assert(false)` is
   * unreachable.
   */
  narrowByAsserted(reference: Pinned<Reference>, ty: TypeId, e: ExprId): TypeId {
    if (isStackLow(this)) return ty;
    const kind = checkerHir(this, reference.file).exprs[e].kind;
    switch (kind.kind) {
      case ExprKindTag.False:
        return TYPE_ID_UNREACHABLE_NEVER;
      case ExprKindTag.Binary:
        if (kind.op === BinOp.And) {
          const { left, right } = kind;
          const ty2 = this.narrowByAsserted(reference, ty, left);
          return this.narrowByAsserted(reference, ty2, right);
        }
        if (kind.op === BinOp.Or) {
          const { left, right } = kind;
          const a = this.narrowByAsserted(reference, ty, left);
          const b = this.narrowByAsserted(reference, ty, right);
          return checkerUnion(this, [a, b]);
        }
        break;
    }
    return this.narrow(reference, ty, e, true);
  }

  /**
   * True if `call`, whose effects signature is `sig`, is like `assert(false)`: no code after it
   * is reachable, and `narrowTypeByAssertion` gives every reference a `never` type.
   */
  assertsFalseExpression(file: FileId, call: ExprId, sig: SigId): boolean {
    const hir = checkerHir(this, file);
    const predicate = sigPredicate(this, sig);
    if (predicate !== null && predicate.param !== null && predicate.ty === null && predicate.asserts) {
      const i = predicate.param;
      const kind = hir.exprs[call].kind;
      if (kind.kind === ExprKindTag.Call) {
        const c = kind.value;
        const range = hir.calls[c].args.range();
        const ids = hir.ids;
        const [rangeFrom, to] = range;
        const from2 = rangeFrom + i;
        if (from2 < to) {
          const asserted = exprIdFrom(ids[from2]);
          return this.isFalseExpression(file, asserted);
        }
      }
    }
    return false;
  }

  /** `isFalseExpression` */
  isFalseExpression(file: FileId, e: ExprId): boolean {
    if (isStackLow(this)) return false;
    const kind = checkerHir(this, file).exprs[e].kind;
    switch (kind.kind) {
      case ExprKindTag.False:
        return true;
      case ExprKindTag.Binary:
        if (kind.op === BinOp.And) {
          const { left, right } = kind;
          return this.isFalseExpression(file, left) || this.isFalseExpression(file, right);
        }
        if (kind.op === BinOp.Or) {
          const { left, right } = kind;
          return this.isFalseExpression(file, left) && this.isFalseExpression(file, right);
        }
        break;
    }
    return false;
  }

  /** `everyType(ty, IsNullableType)` */
  isEveryTypeNullable(ty: TypeId): boolean {
    return !typeIdIsNever(ty) && check_Parts(this, ty).every(x => this.hasTypeFacts(x, IS_UNDEFINED | IS_NULL));
  }

  /** `getTypeAtSwitchClause` */
  narrowBySwitch(reference: Pinned<Reference>, ty: TypeId, stmt: StmtId, from: u32): TypeId {
    const file = reference.file;
    const hir = checkerHir(this, file);
    const kind = hir.stmts[stmt].kind;
    if (kind.kind !== StmtKindTag.Switch) return ty;
    const { expr: subject, cases } = kind;
    const [from2, to]: [usize, usize] = enteredClauses(hir, cases, from);
    if (this.matches(reference, subject)) return this.narrowBySwitchValues(file, ty, stmt, from2, to);
    const strict = this.p.files.options.strictNullChecks;
    const kind2 = hir.exprs[subject].kind;
    if (kind2.kind === ExprKindTag.Unary && kind2.op === UnOp.Typeof) {
      const operand = kind2.operand;
      if (this.matches(reference, operand)) return this.narrowBySwitchTypeof(file, ty, cases, from2, to);
      // `typeof x?.a` is `"undefined"` if the chain short-circuits. A parenthesized chain
      // isn't a chain.
      if (strict && !isParenthesized(hir, operand) && this.optionalChainContains(reference, operand)) {
        return this.narrowBySwitchOptionalChainContainment(file, ty, stmt, from2, to, (c, t) => {
          const it = data(c, t).it;
          const isUndefined2 =
            it.kind === TypeDataKind.StringLit && it.value === KNOWN_undefined
              ? true
              : it.kind === TypeDataKind.EnumLit && it.value.kind === EnumValueKind.String && it.value.value === KNOWN_undefined
                ? true
                : false;
          return !typeIdIsNever(t) && !isUndefined2;
        });
      }
      return ty;
    }
    if (hir.exprs[subject].kind.kind === ExprKindTag.True) return this.narrowBySwitchOnTrue(reference, ty, cases, from2, to);
    let ty2: TypeId = ty;
    if (strict && this.optionalChainContains(reference, subject))
      ty2 = this.narrowBySwitchOptionalChainContainment(
        file,
        ty2,
        stmt,
        from2,
        to,
        (given, t) => !typeIdIsUndefined(t) && !typeIdIsNever(t),
      );
    const access = this.discriminantAccess(reference, subject, ty2);
    if (access !== null) return this.narrowBySwitchOnDiscriminantProperty(file, ty2, access, stmt, from2, to);
    return ty2;
  }

  /** `narrowTypeBySwitchOnTrue`: `switch (true) { case test: }` */
  narrowBySwitchOnTrue(reference: Pinned<Reference>, ty: TypeId, cases: Span<CaseId>, from: usize, to: usize): TypeId {
    const hir = checkerHir(this, reference.file);
    // None of the preceding case tests matched.
    let result: TypeId = ty;
    for (let i = 0; i < from; i++) {
      const test = hir.cases[cases.at(i)].test;
      if (exprIdIsSome(test)) result = this.narrow(reference, result, test, false);
    }
    // If `default` is among the clauses, none of the following tests matched either. The
    // clauses grouped with it narrow nothing: control can arrive by other paths.
    let holds: boolean = from === to;
    if (!holds) {
      const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([from, to]);
      const refFrom = ref.value[0];
      const end = ref.value[1];
      holds = anyFrom(refFrom, end, i => exprIdIsNone(hir.cases[cases.at(i)].test));
    }
    if (holds) {
      const end = cases.len;
      for (let i = to; i < end; i++) {
        const test = hir.cases[cases.at(i)].test;
        if (exprIdIsSome(test)) result = this.narrow(reference, result, test, false);
      }
      return result;
    }
    const entered = pinned(roomy<u32>(to - from));
    for (let i = from; i < to; i++) entered.push(this.narrow(reference, result, hir.cases[cases.at(i)].test, true));
    return checkerUnion(this, entered.all());
  }

  /**
   * `narrowTypeBySwitchOptionalChainContainment`: the optional chain in the `switch` expression
   * completed if the type of every clause in `from..to` passes `check`. The type of `default` is
   * `never`.
   */
  narrowBySwitchOptionalChainContainment(
    file: FileId,
    ty: TypeId,
    stmt: StmtId,
    from: usize,
    to: usize,
    check_: (a: Checker, b: TypeId) => boolean,
  ): TypeId {
    if (from === to) return ty;
    const switchTypes = this.getSwitchClauseTypes(file, stmt);
    const all = switchTypes.it.value;
    if (!allFrom(from, to, i => check_(this, all[i]))) return ty;
    return this.typeWithFacts(ty, NE_UNDEFINED_OR_NULL);
  }

  /** `narrowTypeBySwitchOnDiscriminantProperty` */
  narrowBySwitchOnDiscriminantProperty(file: FileId, ty: TypeId, access: Access, stmt: StmtId, from: usize, to: usize): TypeId {
    if (from < to) {
      const keyProperty = this.keyProperty(ty);
      if (keyProperty !== null) {
        const [name, constituents] = keyProperty;
        if (name === access.name) {
          const switchTypes = this.getSwitchClauseTypes(file, stmt);
          const candidates = pinned(roomy<u32>(to - from));
          // `default` maps to no member, and neither does a value shared by several members, so
          // fall back to the general path.
          const all = switchTypes.it.value;
          for (let i = from; i < to; i++) {
            const key = all[i];
            const candidate = constituents.lookUp(key);
            if (candidate !== undefined) {
              if (candidate !== TYPE_ID_UNKNOWN) {
                candidates.push(candidate);
                continue;
              }
            }
            break;
          }
          if (candidates.length === to - from) return checkerUnion(this, candidates.all());
        }
      }
    }
    return this.narrowByDiscriminant(ty, access, (c, t) => c.narrowBySwitchValues(file, t, stmt, from, to));
  }

  /** `narrowTypeBySwitchOnDiscriminant` */
  narrowBySwitchValues(file: FileId, ty: TypeId, stmt: StmtId, from: usize, to: usize): TypeId {
    if (!this.canCacheTypeFacts()) return this.narrowBySwitchValuesUncached(file, ty, stmt, from, to);
    const key = from >>> 0;
    const key2 = to >>> 0;
    const known = this.flowMemo.switchValues.lookUp([file, stmt, key, key2, ty]);
    if (known !== undefined) {
      return known;
    }
    const before = counterSnapshot(this);
    const before2 = this.timesCutShort;
    const before3 = this.taints;
    const runMemoizable: [TypeId, Stored | null] = this.runMemoizable(c => c.narrowBySwitchValuesUncached(file, ty, stmt, from, to));
    const narrowed = runMemoizable[0];
    const stored: Stored | null = runMemoizable[1];
    this.scopesBegun = wrapU64(this.scopesBegun - 1n);
    if (stored !== null && counterSnapshot(this).equals(before) && this.timesCutShort === before2 && this.taints === before3)
      this.flowMemo.switchValues.insert([file, stmt, key, key2, ty], narrowed);
    return narrowed;
  }

  narrowBySwitchValuesUncached(file: FileId, ty: TypeId, stmt: StmtId, from: usize, to: usize): TypeId {
    const switchTypes = this.getSwitchClauseTypes(file, stmt);
    if (switchTypes.it.value.length === 0) return ty;
    const clauseTypes = subarray(switchTypes.it.value, from, to);
    const hasDefault = from === to || clauseTypes.includes(TYPE_ID_NEVER);
    if (ty === TYPE_ID_UNKNOWN && !hasDefault) {
      // An object type among the cases only shows that the value is an object, not which one.
      const ground = pinned(roomy<u32>(clauseTypes.length));
      for (const t of clauseTypes) {
        if (hasPrimitiveFlag(this, t) || t === TYPE_ID_OBJECT) ground.push(t);
        else if (isObjectType(this, t)) ground.push(TYPE_ID_OBJECT);
        else return ty;
      }
      return checkerUnion(this, ground.all());
    }
    const discriminant = checkerUnion(this, clauseTypes);
    let caseType: TypeId;
    if (typeIdIsNever(discriminant)) {
      caseType = TYPE_ID_NEVER;
    } else {
      const filtered = filter(this, ty, (c, m) => areComparable(c, discriminant, m));
      caseType = this.replacePrimitivesWithLiterals(filtered, discriminant);
    }
    if (!hasDefault) return caseType;
    // A unit type is removed if a case may have that value: `"a"` for `case E.a`, if `E.a` has
    // that value.
    const defaultType = filter(this, ty, (c, m) => {
      if (!c.isUnitLike(m)) return true;
      let unit: TypeId;
      if (typeIdIsUndefined(m)) {
        unit = TYPE_ID_UNDEFINED;
      } else {
        const unit2 = c.extractUnit(m);
        unit = regular(c, unit2);
      }
      const unit2 = unit;
      return !(
        (check_IsUnit(c, unit2) && switchTypes.it.value.includes(unit2)) ||
        switchTypes.it.value.some(x => check_IsUnit(c, x) && areComparable(c, x, unit2))
      );
    });
    if (typeIdIsNever(caseType)) return defaultType;
    return checkerUnion(this, [caseType, defaultType]);
  }

  /**
   * `getSwitchClauseTypes`: `getTypeOfSwitchClause` of every clause, which is `never` for
   * `default`.
   */
  getSwitchClauseTypes(file: FileId, stmt: StmtId): Pinned<Rc<Lasting<TypeId[]>, Lasting<TypeId[]>>> {
    const links = this.flowMemo.switchStatementLinks.get([file, stmt]);
    const switchTypes = links !== null ? links.switchTypes : null;
    if (switchTypes !== null) return Rc.another(switchTypes.it);
    const hir = checkerHir(this, file);
    const kind = hir.stmts[stmt].kind;
    if (kind.kind !== StmtKindTag.Switch) return Rc.default2<TypeId>();
    const cases = kind.cases;
    const types = pinned(roomy<u32>(cases.len));
    const from = cases.start;
    const end = (cases.start + cases.len) >>> 0;
    for (let i = from; i < end; i++) {
      const clause = caseIdFrom(i);
      const test = hir.cases[clause].test;
      let typeId: TypeId;
      if (exprIdIsNone(test)) {
        typeId = TYPE_ID_NEVER;
      } else {
        const ty = this.getTypeOfExpression(file, test);
        typeId = regular(this, ty);
      }
      types.push(typeId);
    }
    const types2 = Rc.of<Lasting<TypeId[]>, Lasting<TypeId[]>>(types.all());
    // `UNRESOLVED` means a query was rejected, which never happens in tsgo.
    if (!types2.it.value.includes(TYPE_ID_BLANK)) {
      const links: Entry<
        [FileId, StmtId],
        Pinned<SwitchStatementLinks>,
        VacantEntry<[FileId, StmtId], Pinned<SwitchStatementLinks>, Records<SwitchStatementLinks>>,
        Records<SwitchStatementLinks>
      > = this.flowMemo.switchStatementLinks.entry([file, stmt]);
      const next = Rc.another(types2.it);
      const switchStatementLinks =
        links.kind === EntryKind.Occupied
          ? links.value.rows.values.room[links.value.at]
          : links.value.insert(SwitchStatementLinks.default());
      switchStatementLinks.switchTypes = next;
    }
    return types2;
  }

  /**
   * `getSwitchClauseTypeOfWitnesses`. Returns the `typeof` name each clause tests for, with
   * `Atom.NONE` for `default`, for `""` and for a name an earlier clause already has. Returns
   * `null` if some clause's expression isn't a string literal, or is a parenthesized one.
   */
  switchTypeofWitnesses(file: FileId, cases: Span<CaseId>): Pinned<Vec<SemaAtom>> | null {
    const hir = checkerHir(this, file);
    const witnesses = pinned(vecOf(filled<u32>(cases.len, ATOM_NONE)));
    const from = cases.start;
    const end = (cases.start + cases.len) >>> 0;
    const count = end - from;
    for (let i = 0; i < count; i++) {
      const c = caseIdFrom(from + i);
      const test = hir.cases[c].test;
      if (exprIdIsNone(test)) continue;
      const kind = hir.exprs[test].kind;
      if (kind.kind !== ExprKindTag.String) return null;
      const name = kind.value;
      if (isParenthesized(hir, test)) return null;
      if (name !== atomEmpty && !witnesses.all().includes(name)) witnesses.room[i] = name;
    }
    return witnesses;
  }

  /** `narrowTypeBySwitchOnTypeOf` */
  narrowBySwitchTypeof(file: FileId, ty: TypeId, cases: Span<CaseId>, from: usize, to: usize): TypeId {
    const witnesses = this.switchTypeofWitnesses(file, cases);
    if (witnesses === null) return ty;
    const hir = checkerHir(this, file);
    let holds = from === to;
    if (!holds) {
      const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([from, to]);
      const refFrom = ref.value[0];
      const end = ref.value[1];
      holds = anyFrom(refFrom, end, i => exprIdIsNone(hir.cases[cases.at(i)].test));
    }
    if (holds) {
      // Keep whatever no other clause matches.
      const notEqual = notEqualFactsFromTypeofSwitch(witnesses.all(), from, to);
      return filter(this, ty, (c, m) => c.typeFacts(m, notEqual) === notEqual);
    }
    const entered = pinned(roomy<u32>(to - from));
    for (let i = from; i < to; i++) {
      const name = witnesses.room[i];
      entered.push(atomIsSome(name) ? this.narrowTypeByTypeofName(ty, name, true) : TYPE_ID_NEVER);
    }
    return checkerUnion(this, entered.all());
  }

  /**
   * `isGenericTypeWithUnionConstraint`: a generic type, including a template literal type, whose
   * constraint is a union, `undefined` or `null`.
   */
  isGenericWithUnionConstraint(ty: TypeId): boolean {
    const tyData = data(this, ty);
    if (tyData.it.kind === TypeDataKind.Intersection) {
      const parts = tyData.it.value;
      return parts.some(x => this.isGenericWithUnionConstraint(x));
    }
    if (!isInstantiable(this, ty)) return false;
    const constraint = baseConstraint(this, ty);
    return isUnion(this, constraint) || typeIdIsUndefined(constraint) || typeIdIsNull(constraint);
  }

  /** `isGenericTypeWithoutNullableConstraint` */
  isGenericWithoutNullableConstraint(ty: TypeId): boolean {
    const tyData = data(this, ty);
    if (tyData.it.kind === TypeDataKind.Intersection) {
      const parts = tyData.it.value;
      return parts.some(x => this.isGenericWithoutNullableConstraint(x));
    }
    if (!isInstantiable(this, ty)) return false;
    const constraint = baseConstraint(this, ty);
    return !maybeTypeOfKind(this, constraint, NULLABLE);
  }

  /**
   * `isConstraintPosition`. True if `e` is in a position where its type's constraint is what
   * matters: `e.x`, `e[x]`, `e()`, `new e()`. In `(e).x`, `e`'s parent is the parenthesized
   * expression.
   */
  isConstraintPosition(file: FileId, e: ExprId, ty: TypeId): boolean {
    const hir = checkerHir(this, file);
    const parentOfExpr = checkerBound(this, file).parentOfExpr(e);
    if (parentOfExpr.kind !== ParentKind.Expr) return false;
    const parent = parentOfExpr.value;
    if (isParenthesized(hir, e)) return false;
    const kind = fileInCheckedKind(hir, parent);
    let c: CallId;
    switch (kind.kind) {
      case ExprKindTag.Dot:
        return kind.obj === e;
      case ExprKindTag.Call:
        c = kind.value;
        break;
      case ExprKindTag.New:
        c = kind.value;
        break;
      case ExprKindTag.Index: {
        const obj = kind.obj;
        const index = kind.index;
        if (obj === e) {
          // `t[k]` with `t` of type `T` and `k` of type `K` must have type `T[K]`.
          if (!check_Parts(this, ty).some(x => this.isGenericWithoutNullableConstraint(x))) return true;
          const index2 = this.getTypeOfExpression(file, index);
          return !isGenericIndexType(this, index2);
        }
        return false;
      }
      default:
        return false;
    }
    return hir.calls[c].callee === e;
  }

  /** `getNarrowableTypeForReference` */
  getNarrowableTypeForReference(file: FileId, e: ExprId, declared: TypeId, checkMode: CheckMode): TypeId {
    const declaredData = data(this, declared);
    let declared2: TypeId;
    if (declaredData.it.kind === TypeDataKind.Substitution && declaredData.it.constraint === TYPE_ID_UNKNOWN) {
      const base = declaredData.it.base;
      this.flowMemo.narrowableTypesNotAsGiven = wrapU64(this.flowMemo.narrowableTypesNotAsGiven + 1n);
      declared2 = base;
    } else {
      declared2 = declared;
    }
    const holds =
      (checkMode & CHECK_MODE_INFERENTIAL) === CHECK_MODE_INFERENTIAL ||
      !hasTypeVariables(this, declared2) ||
      !check_Parts(this, declared2).some(x => this.isGenericWithUnionConstraint(x));
    if (holds) return declared2;
    const last = this.frames.length - 1;
    if (this.frames.length > 0) this.frames.room[last] = this.frames.room[last].withMaySubstituteConstraints(true);
    this.flowMemo.narrowableTypesNotAsGiven = wrapU64(this.flowMemo.narrowableTypesNotAsGiven + 1n);
    if (!this.isConstraintPosition(file, e, declared2)) {
      // `hasContextualTypeWithNoGenericTypes`
      const contextFlags =
        (checkMode & CHECK_MODE_REST_BINDING_ELEMENT) === CHECK_MODE_REST_BINDING_ELEMENT ? CONTEXT_FLAGS_SKIP_BINDING_PATTERNS : 0;
      const expected = contextualType(this, file, e, contextFlags);
      if (!(expected !== null && !isGeneric(this, expected))) return declared2;
    }
    return mapType(this, declared2, (c, m) => baseConstraintOrType(c, m));
  }

  /**
   * The end of `checkIdentifier`, from `getNarrowableTypeForReference` on. Reports 7034, 7005
   * and 2454. `sym` is the symbol `e` resolves to.
   */
  narrowReference(file: FileId, e: ExprId, sym: Sym, declared: TypeId): TypeId {
    if (declared === TYPE_ID_BLANK) return declared;
    const declared2 = this.getNarrowableTypeForReference(file, e, declared, checkMode(this));
    const crossing = this.crossingOfIdentifier(file, e, sym, declared2);
    // FOR SPEED: `assumeInitialized` is evaluated when the walk needs it.
    const ty = this.flowTypeOf(file, e, declared2, Start.Unsettled, crossing);
    const hir = checkerHir(this, file);
    if (this.isAutomaticType(declared2) && !this.isEvolvingArrayOperationTarget(file, e)) {
      // These types only occur under `noImplicitAny`. `checkWithStatement` doesn't check the
      // body.
      if (this.isAutomaticType(ty) && !fileInIsInWith(hir, hir.exprs[e].pos) && moduleOptions(this, file).noImplicitAny) {
        const args: Arg = { kind: ArgKind.Sym, value: sym };
        const args2: Arg = { kind: ArgKind.Type, value: ty };
        const name = spanOfSymbol(this, sym);
        if (name !== null) errorAt(this, name, 7034, [args, args2]);
        errorAt(this, spanOfToken(this, file, hir.exprs[e].pos), 7005, [args, args2]);
      }
      return this.convertAutoToAny(ty);
    }
    if (
      ty !== declared2 &&
      containsUndefined(this, ty) &&
      !containsUndefined(this, declared2) &&
      !assumesInitialized(this, file, e, declared2)
    ) {
      errorAt(this, spanOfToken(this, file, hir.exprs[e].pos), 2454, [{ kind: ArgKind.Sym, value: sym }]);
      // "Return the declared type to reduce follow-on errors"
      return declared2;
    }
    return ty;
  }

  /** `getFlowTypeOfReference(e, declared)` */
  flowTypeOfReference(file: FileId, e: ExprId, declared: TypeId): TypeId {
    if (declared === TYPE_ID_BLANK || typeIdIsNever(declared)) return declared;
    return this.flowTypeOf(file, e, declared, Start.Known, { kind: CrossingKind.No });
  }

  /**
   * `getFlowTypeOfAccessExpression`, except for a property whose type is `autoType`. `prop` is
   * `null` for an access resolved through an index signature. `errorNode` is the name or the
   * index. `target` is `e`'s `targetKind`.
   */
  getFlowTypeOfAccessExpression(
    file: FileId,
    e: ExprId,
    prop: Pinned<Prop> | null,
    propType: TypeId,
    errorNode: [FileId, u32, u32],
    target: TargetKind,
  ): TypeId {
    if (target.definite) {
      const isOptional = prop !== null && (prop.flags & PROP_FLAGS_OPTIONAL) !== 0;
      return removeMissingType(this, propType, isOptional);
    }
    if (prop !== null && !this.isVariablePropertyOrAccessor(prop) && !((prop.flags & PROP_FLAGS_METHOD) !== 0 && isUnion(this, propType)))
      return propType;
    if (propType === TYPE_ID_BLANK) return propType;
    const propType2 = this.getNarrowableTypeForReference(file, e, propType, checkMode(this));
    const uninitialized = prop !== null && this.assumesUninitialized(file, e, prop) ? prop : null;
    const start = uninitialized !== null ? Start.Unassigned : Start.Known;
    const flowType = this.flowTypeOf(file, e, propType2, start, { kind: CrossingKind.No });
    if (uninitialized !== null && !containsUndefined(this, propType2) && containsUndefined(this, flowType)) {
      const name = pinned(propToString(this, uninitialized));
      errorAt(this, errorNode, 2565, [{ kind: ArgKind.Bytes, value: name.bytes() }]);
      // "Return the declared type to reduce follow-on errors"
      return propType2;
    }
    if (target.written) return baseOfLiteral(this, flowType);
    return flowType;
  }

  /** `prop.Flags&(SymbolFlagsVariable|SymbolFlagsProperty|SymbolFlagsAccessor) != 0` */
  isVariablePropertyOrAccessor(prop: Pinned<Prop>): boolean {
    const source = prop.source;
    let symbol: Sym | null;
    if (source.kind === PropSourceKind.Symbol) {
      symbol = source.value;
    } else if (source.kind === PropSourceKind.Copy && source.third) {
      const parts = source.second;
      // The symbol itself (`getSpreadSymbol`), or one with its flags (`createSymbolWithType`).
      // So `{ ...namespace }` has the alias that `export { a as b }` declares, which is none
      // of the three. A recreated symbol is a property, even if the original isn't.
      if (parts.length === 1) {
        const only = parts[0];
        const source = only.source;
        if (source.kind === PropSourceKind.Symbol) symbol = source.value;
        else symbol = null;
      } else {
        symbol = null;
      }
    } else {
      symbol = null;
    }
    if (symbol !== null) {
      const flags = this.files.flags(symbol);
      return (flags & (SYM_FLAGS_VARIABLE | SYM_FLAGS_PROPERTY | SYM_FLAGS_ACCESSOR)) !== 0;
    }
    return (prop.flags & PROP_FLAGS_METHOD) === 0;
  }

  /** `getFlowTypeOfAccessExpression`'s `assumeUninitialized`, for the access `e` to `prop`. */
  assumesUninitialized(file: FileId, e: ExprId, prop: Pinned<Prop>): boolean {
    const options = moduleOptions(this, file);
    if (!reportsNullChecks(this, file)) return false;
    const hir = checkerHir(this, file);
    const bound = checkerBound(this, file);
    // Every property access reaches this point. `prop.ValueDeclaration` matters for `this.x`
    // and for a property declared by an assignment.
    const byAssignment = SYM_FLAGS_ASSIGNMENT | SYM_FLAGS_FUNCTION_SCOPED_VARIABLE;
    const kind = fileInCheckedKind(hir, e);
    const holds =
      kind.kind === ExprKindTag.Dot && hir.exprs[kind.obj].kind.kind === ExprKindTag.This
        ? true
        : kind.kind === ExprKindTag.Index && hir.exprs[kind.obj].kind.kind === ExprKindTag.This
          ? true
          : false;
    if (!holds) {
      const declaration = valueDeclaration(prop);
      if (!(
        declaration !== null &&
        declaration.kind === PropSourceKind.Symbol &&
        (this.files.flags(declaration.value) & byAssignment) !== 0
      ))
        return false;
    }
    // `prop.ValueDeclaration`, if it is an assignment.
    let declFile: u32;
    const declarationOfProp = valueDeclarationOfProp(this, prop);
    if (declarationOfProp !== null && declarationOfProp[1].kind === DeclKind.Member) {
      const declFile = declarationOfProp[0];
      const m = getValueOfDecl(declarationOfProp[1]);
      const kind = fileInCheckedKind(hir, e);
      if (!(kind.kind === ExprKindTag.Dot || kind.kind === ExprKindTag.Index)) return false;
      const obj = kind.obj;
      const x = checkerBound(this, declFile).memberOwner[m];
      if (x.kind !== MemberOwnerKind.Class) return false;
      const class_ = x.value;
      const member = checkerHir(this, declFile).members[m];
      // `IsAccessExpression`: `typeof this.x` in a type is a qualified name.
      // `isPropertyWithoutInitializer`
      const holds =
        options.strictPropertyInitialization &&
        declFile === file &&
        !bound.isInTypeQuery(e) &&
        hir.exprs[obj].kind.kind === ExprKindTag.This;
      if (!(
        holds &&
        !isParenthesized(hir, obj) &&
        member.kind === MemberKind.Property &&
        exprIdIsNone(member.init) &&
        (member.flags & (FLAGS_ABSTRACT | FLAGS_DEFINITE | FLAGS_STATIC | FLAGS_AMBIENT)) === 0 &&
        (hir.classes[class_].flags & FLAGS_AMBIENT) === 0
      ))
        return false;
      const controlFlowContainer = getControlFlowContainer(this, file, bound.parentOfExpr(e));
      if (controlFlowContainer.kind === ContainerKind.Fn) {
        const f = controlFlowContainer.value;
        if (hir.fns[f].kind === FnKind.Constructor) {
          const owner = bound.fns[f].owner;
          if (
            owner.kind === FnOwnerKind.Member &&
            equalsMemberOwner(bound.memberOwner[owner.value], { kind: MemberOwnerKind.Class, value: class_ })
          ) {
            return true;
          }
        }
      }
      return false;
    }
    if (!(
      declarationOfProp !== null &&
      (declarationOfProp[1].kind === DeclKind.Expando ||
        declarationOfProp[1].kind === DeclKind.ThisProperty ||
        declarationOfProp[1].kind === DeclKind.ExportsProperty)
    )) {
      return false;
    }
    const declarationOfPropDeclFile = declarationOfProp[0];
    const assignment = getValueOfDecl(declarationOfProp[1]);
    // `exports.name = value` declares a variable. An alias declaration isn't a value
    // declaration; `Object.defineProperty(exports, "name", descriptor)` is one.
    declFile = declarationOfPropDeclFile;
    // The left side of `f[key] = value` isn't a property access.
    const holds2 =
      declFile === file &&
      holdsFor(
        hir.exprs[assignment].kind,
        kind => kind.kind === ExprKindTag.Assign && fileInCheckedKind(hir, kind.target).kind === ExprKindTag.Dot,
      );
    return (
      holds2 &&
      containerEq(
        getControlFlowContainer(this, file, bound.parentOfExpr(e)),
        getControlFlowContainer(this, file, bound.parentOfExpr(assignment)),
      )
    );
  }

  /**
   * `checkDeclarationInitializer(declaration, CheckModeRestBindingElement,
   * nil)`, before it pads the type. `e` is the initializer of a variable or parameter declared
   * by a binding pattern without a type annotation, and the type is for the pattern's `...rest`.
   * Under that mode `checkExpressionCachedEx` doesn't assign `links.resolvedType` or touch
   * `flowLoopStack`.
   */
  checkDeclarationInitializerForRest(file: FileId, e: ExprId): TypeId {
    "use inline";
    if (this.provisional.rows.keys.length !== 0) this.forgetProvisionalTypesWithin(file, e);
    const quick = quickTypeOfExpr(this, file, e);
    if (quick !== null) return quick;
    return checkExpressionCachedEx(this, file, e, CHECK_MODE_REST_BINDING_ELEMENT);
  }

  /**
   * True if `e` is the `x` in `x!`. `(x)!` doesn't count, because only the direct syntactic
   * parent does.
   */
  isOperandOfNonNull(file: FileId, e: ExprId): boolean {
    "use inline";
    const hir = checkerHir(this, file);
    const parentOfExpr = checkerBound(this, file).parentOfExpr(e);
    return (
      parentOfExpr.kind === ParentKind.Expr && hir.exprs[parentOfExpr.value].kind.kind === ExprKindTag.NonNull && !isParenthesized(hir, e)
    );
  }

  /** `parameterInitializerContainsUndefined` */
  parameterInitializerContainsUndefined(file: FileId, p: ParamId, pat: PatId): boolean {
    // `NodeCheckFlagsInitializerIsUndefinedComputed`
    const cached = this.p.initializerIsUndefined.get(this.task, [file, p]);
    if (cached !== null) return cached;
    const q: Query = { kind: QueryKind.InitializerIsUndefined, first: file, second: p };
    const raw = provisional(this, q);
    if (raw !== null) return raw !== 0n;
    if (!enter(this, q)) return true;
    // `checkDeclarationInitializer`. The initializer may be the expression being checked, which
    // `typeOfDeclarationInitializer` would enter again before it requests the quick type.
    const initializer = checkerHir(this, file).params[p].default_;
    const default_ = quickTypeOfExpr(this, file, initializer) ?? typeOfExpr(this, file, initializer);
    // `any` doesn't have the fact. An `UNRESOLVED` type might.
    const contains = default_ === TYPE_ID_BLANK || this.hasTypeFacts(default_, IS_UNDEFINED);
    const left = leave(this, q);
    if (this.leftACycle) {
      const stored = cycleResult(this);
      this.p.circularInitializers.insert(this.task, [file, pat], true, stored);
      reportCircularityErrorOfPat(this, q, file, pat);
      return true;
    }
    if (!(left instanceof ThrownTaskOpen)) {
      this.p.initializerIsUndefined.insert(this.task, [file, p], contains, left);
    } else {
      cacheProvisionally(this, q, u64(bitOf(contains)));
    }
    return contains;
  }

  /** `FindAncestor(e, IsFunctionOrModuleBlock)` */
  functionOrModuleBlockOf(file: FileId, e: ExprId): Node {
    return this.functionOrModuleBlockOfNode(file, checkerHir(this, file).node<ExprId>(e, exprIdToNode));
  }

  /** `FindAncestor(node, IsFunctionOrModuleBlock)` */
  functionOrModuleBlockOfNode(file: FileId, node: Node): Node {
    const hir = checkerHir(this, file);
    return hir.findAncestor(node, n => {
      const withKind = hir.withKind(n);
      if (withKind === Kind.SourceFile || withKind === Kind.ModuleBlock) return true;
      if (withKind === Kind.Block) return kindIsFunctionLike(hir.withKind(hir.parent(n)));
      return false;
    });
  }

  /** `reportFlowControlError(f.reference)`. `checkFlowTooDeep` reports 2563 from the tables. */
  reportFlowControlError(reference: Pinned<Reference>): void {
    const file = reference.file;
    const e = exprIdSome(reference.at);
    if (e !== null) {
      this.p.flowsTooDeep.insert(this.task, [file, e], true, newStored());
      return;
    }
    const block = this.functionOrModuleBlockOfNode(file, reference.node);
    this.p.blocksTooLargeForFlowAnalysis.insert(this.task, [file, block], true, newStored());
  }

  /**
   * `checkExpression` stores no type. So if `e` depends on a cycle, checking it again leads around that cycle again, from the
   * calls in it.
   */
  forgetProvisionalTypesWithin(file: FileId, e: ExprId): void {
    "use cold";
    const hir = checkerHir(this, file);
    const pending = pinned(vecOf<u32>([hir.node<ExprId>(e, exprIdToNode)]));
    for (;;) {
      const at: Node | null = pending.length > 0 ? pending.pop() : null;
      if (at === null) break;
      const data = hir.data(at);
      if (data.kind === NodeDataKind.Expr) {
        const inner = data.value;
        this.provisional.delete({ kind: QueryKind.Expr, first: file, second: inner });
        // `resolvedSignature` and `resolvedReturnType` are stored.
        switch (hir.exprs[inner].kind.kind) {
          case ExprKindTag.Call:
          case ExprKindTag.New:
          case ExprKindTag.TaggedTemplate:
          case ExprKindTag.Fn:
          case ExprKindTag.Class:
            continue;
          default: {
          }
        }
      }
      hir.forEachChild(at, (child: Node): boolean => {
        pending.push(child);
        return false;
      });
    }
  }

  indexNarrowingSubjects(file: FileId): void {
    "use noinline";
    const memo = this.flowMemo;
    memo.narrowingIndexFile = null;
    memo.testsOf = null;
    const lengths = pinned(memo.unsettledCallBefore.taken());
    const lastCallStatement = pinned(memo.idleCallStatementsInFront.taken());
    const before = memo.spareNarrowing ?? memo.narrowing;
    memo.spareNarrowing = null;
    memo.narrowing = NarrowingIndex.default();
    const indexes = indexesOfParts(this, file);
    let narrowing: Pinned<NarrowingIndex>;
    if (indexes !== null) {
      const sharedNarrowingIndex = this.sharedNarrowingIndex(file, indexes.flow);
      narrowing = ownedAgain(sharedNarrowingIndex, sharedNarrowingIndex.others);
    } else {
      narrowing = this.createNarrowingIndex(file, unshared(before, before.others) ?? pinned(NarrowingIndex.default()), [
        lengths,
        lastCallStatement,
      ]);
    }
    const bound = checkerBound(this, file);
    const nodes = bound.flow.length;
    const words = Math.trunc(bound.symbols.len() / 64) + 1;
    const memo2 = this.flowMemo;
    memo2.narrowingIndexFile = file;
    memo2.unsettledCallBefore.become(lengths);
    memo2.idleCallStatementsInFront.become(lastCallStatement);
    fillWithZeros(memo2.unsettledCallBefore, nodes);
    fillWithZeros(memo2.unsettledCallOnFirstPath, nodes);
    fillWithZeros(memo2.idleCallStatementsInFront, narrowing.callStatementsBySymbol.length + 1);
    memo2.stoppingCalls.length = 0;
    memo2.stoppingCalls.resize(Math.trunc(nodes / 64) + 1, 0n);
    const mentionedInCalls = pinned(refilled(memo2.inCallStatements, words, 0n));
    const all = narrowing.callStatementsBySymbol.all();
    for (const [symbol] of all) mentionedInCalls.room[Math.trunc(symbol / 64)] |= wrapU64(1n << u64(symbol % 64));
    memo2.inCallStatements.become(mentionedInCalls);
    memo2.narrowing = narrowing;
  }

  sharedNarrowingIndex(file: FileId, indexes: Pinned<FlowIndexes>): Pinned<NarrowingIndex> {
    makeOnce(indexes.narrowingAt, 0, () => {
      const room = pinned(new Vec<u32>());
      const room2 = pinned(new Vec<u32>());
      const nothing = pinned(NarrowingIndex.default());
      return pinned(this.createNarrowingIndex(file, nothing, [room, room2]));
    });
    return indexes.narrowingAt[0]!;
  }

  /** `room` and the lists: whose memory is used again. */
  createNarrowingIndex(file: FileId, room: Pinned<NarrowingIndex>, given: [Pinned<Vec<u32>>, Pinned<Vec<u32>>]): NarrowingIndex {
    const [lengths, lastCallStatement] = given;
    const trees = this.trees(file);
    const { hir, bound } = trees;
    const symbols = bound.symbols.len();
    const nodes = bound.flow.length;
    const tests = pinned(refilled(room.tests, nodes, TestSubjects.default()));
    const firstNodes = pinned(refilled(room.firstNarrowingNode, symbols, 0xffffffff));
    const ofProperties = room.firstNarrowingNodeOfProperty;
    const firstNodesOfProperties = pinned(refilled(ofProperties, symbols, 0xffffffff));
    const firstTests = pinned(refilled(room.firstTestNode, symbols, 0xffffffff));
    lastCallStatement.length = 0;
    lastCallStatement.resize(symbols, 0xffffffff);
    const declarationNode = pinned(refilled(room.declarationNode, symbols, 0xffffffff));
    const callStatementsBySymbol = pinned(emptied(room.callStatementsBySymbol));
    lengths.length = 0;
    lengths.resize(nodes, 0);
    const highest = pinned(refilled(room.maxAntecedent, nodes, 0));
    const lowest = pinned(refilled(room.minAntecedent, nodes, 0));
    const computedKeyNodes = pinned(emptied(room.computedKeyNodes));
    const finallyBlocks = pinned(emptied(room.finallyBlocks));
    const finallyBlockEnds = pinned(emptied(room.finallyBlockEnds));
    const unionNodes = pinned(emptied(room.unionNodes));
    const notedSwitches = pinned(HashMap.default2<StmtId, [ResolvesKey, boolean], typeof OfStmtId>(OfStmtId));
    let longest: u32 = 0;
    const all = bound.flow;
    for (let i = 0; i < all.length; i++) {
      const node = all[i];
      const about = pinned(
        new FirstNarrowingNodes(
          firstNodes.all(),
          i >>> 0,
          ResolvesKey.Never,
          /* part3 */ false,
          /* part4 */ firstNodesOfProperties.all(),
          /* part5 */ TestSubjects.default(),
          /* part6 */ firstTests.all(),
          /* part7 */ node.kind === FlowKind.Assign && node.target.kind === FlowTargetKind.Expr,
        ),
      );
      let resolvesInCall = ResolvesKey.Never;
      let buildsUnion: boolean = false;
      const before = flowAntecedents(node, bound.flowEdges);
      // A function start and a declaration (except a `for in`'s) don't add a
      // `getTypeAtFlowNode` invocation, because its loop just continues to the antecedent.
      let invocations: u32;
      matched: {
        switch (node.kind) {
          case FlowKind.Start:
          case FlowKind.StartInvoked:
            invocations = 0;
            break matched;
          case FlowKind.Assign: {
            const target = node.target;
            switch (target.kind) {
              case FlowTargetKind.Pat:
                invocations = 0;
                break matched;
              case FlowTargetKind.Var: {
                const d = target.value;
                const stmt = bound.varStmt[d];
                let isOfForIn = stmtIdIsSome(stmt);
                if (isOfForIn) {
                  const parentOfStmt = bound.parentOfStmt(stmt);
                  isOfForIn = parentOfStmt.kind === ParentKind.Stmt && hir.stmts[parentOfStmt.value].kind.kind === StmtKindTag.ForIn;
                }
                invocations = bitOf(isOfForIn);
                break matched;
              }
              case FlowTargetKind.Expr:
                // Only `x += 1` and `x++` ask for the type at the antecedent.
                invocations = bitOf(bound.getAssignmentTargetKind(hir, target.value) === AssignmentKind.Compound);
                break matched;
            }
            break;
          }
        }
        invocations = 1;
      }
      const high = i >>> 0;
      const low = i >>> 0;
      let high2: u32 = high;
      let low2: u32 = low;
      let length: u32 = 1;
      const isStart = node.kind === FlowKind.Start || node.kind === FlowKind.StartInvoked;
      for (const before2 of before) {
        if (flowIdIsNone(before2)) continue;
        if (before2 === i) {
          length = (length + invocations) >>> 0;
          continue;
        }
        high2 = Math.max(Math.max(high2, before2), highest.room[before2]);
        if (!isStart && before2 < i) low2 = Math.min(low2, lowest.room[before2]);
        // 0 for the back edge of a loop, which has a higher number.
        length = Math.max(length, (lengths.room[before2] + invocations) >>> 0);
      }
      highest.room[i] = high2;
      lowest.room[i] = low2;
      lengths.room[i] = length;
      longest = Math.max(longest, length);
      switch (node.kind) {
        case FlowKind.Cond: {
          const expr = node.expr;
          about.part5 = about.part5.withState(TEST_SUBJECTS_KNOWN);
          this.noteTestIn(trees, expr, 0, about);
          tests.room[i] = about.part5;
          break;
        }
        case FlowKind.Switch: {
          const { stmt, from } = node;
          const kind = hir.stmts[stmt].kind;
          if (kind.kind === StmtKindTag.Switch) {
            const { expr, cases } = kind;
            // Every node of a `switch` has the same subjects, and `firstNodes` only keeps
            // the lowest node number.
            const finish = notedSwitches.find(stmt);
            if (finish !== null) {
              const resolves = notedSwitches.rows.values.room[finish][0];
              const hasUnion = notedSwitches.rows.values.room[finish][1];
              about.third = resolves;
              about.part3 = hasUnion;
            } else {
              // `switch (x)`, `switch (x.kind)`, `switch (typeof x)`, and `switch (true) { case test: }`
              this.noteTestIn(trees, expr, 0, about);
              const kind = hir.exprs[expr].kind;
              if (kind.kind === ExprKindTag.Unary) this.noteTestIn(trees, kind.operand, 0, about);
              const fromStart = cases.start;
              const end = (cases.start + cases.len) >>> 0;
              for (let i2 = fromStart; i2 < end; i2++) {
                const case_ = caseIdFrom(i2);
                if (exprIdIsSome(hir.cases[case_].test)) this.noteTestIn(trees, hir.cases[case_].test, 0, about);
              }
              notedSwitches.insert(stmt, [about.third, about.part3]);
            }
            // `narrowTypeBySwitchOnTrue` returns the union of its clauses' results.
            buildsUnion = hir.exprs[expr].kind.kind === ExprKindTag.True;
            if (buildsUnion) {
              const [from2, to]: [usize, usize] = enteredClauses(hir, cases, from);
              buildsUnion = about.part3 || to - from2 > 1;
            }
          }
          break;
        }
        case FlowKind.Assign: {
          const target = node.target;
          switch (target.kind) {
            case FlowTargetKind.Expr:
              this.noteChain(trees, target.value, false, TEST_SUBJECTS_NO_PROPERTY, about);
              break;
            case FlowTargetKind.Var: {
              const d = target.value;
              const at = hir.varDecls[d].pat;
              const boundAt = bound.patSymbol[at];
              if (boundAt < declarationNode.length) declarationNode.room[boundAt] = i >>> 0;
              const stmt = bound.varStmt[d];
              if (stmtIdIsSome(stmt)) {
                const parentOfStmt = bound.parentOfStmt(stmt);
                if (parentOfStmt.kind === ParentKind.Stmt) {
                  const owner = parentOfStmt.value;
                  const kind = hir.stmts[owner].kind;
                  if (kind.kind === StmtKindTag.ForIn) {
                    const { left, expr } = kind;
                    if (left === stmt) this.noteChain(trees, expr, false, TEST_SUBJECTS_NO_PROPERTY, about);
                  }
                }
              }
              break;
            }
            case FlowTargetKind.Pat: {
              const p = target.value;
              const at = bound.patSymbol[p];
              if (at < declarationNode.length) declarationNode.room[at] = i >>> 0;
              break;
            }
          }
          break;
        }
        case FlowKind.Call: {
          const call = node.call;
          // For `asserts x` the argument is a condition. `asserts x is T` narrows an argument
          // and `asserts this` the receiver.
          const kind = hir.exprs[call].kind;
          if (kind.kind === ExprKindTag.Call) {
            const c = kind.value;
            const about = pinned(
              new CallStatementSubjects(
                lastCallStatement.all(),
                i >>> 0,
                callStatementsBySymbol,
                /* part3 */ ResolvesKey.Never,
                /* part4 */ false,
              ),
            );
            this.noteTestIn(trees, call, 0, about);
            const range = hir.calls[c].args.range();
            const ids = hir.ids;
            const [from, to] = range;
            for (let i2 = from; i2 < to; i2++) {
              const argument = exprIdFrom(ids[i2]);
              this.noteAsserted(trees, argument, about);
            }
            resolvesInCall = about.part3;
            buildsUnion = about.part4;
          }
          break;
        }
        case FlowKind.Reduce: {
          const before = node.before;
          finallyBlocks.push([node.label, i >>> 0]);
          finallyBlockEnds.push(before);
          break;
        }
      }
      const other = about.third;
      const resolves = resolvesKeyCmp(resolvesInCall, other) < 0 ? other : resolvesInCall;
      if (resolves !== ResolvesKey.Never) computedKeyNodes.push([i >>> 0, resolves]);
      if (buildsUnion) unionNodes.push(i >>> 0);
    }
    sortByU32(callStatementsBySymbol.all(), ([symbol]) => {
      return symbol;
    });
    sortPart(finallyBlockEnds.room, 0, finallyBlockEnds.length, (x, y) => orderOf(x, y));
    finallyBlockEnds.dedup((x, y) => x === y);
    return new NarrowingIndex(
      /* firstNarrowingNode */ firstNodes.moved(),
      /* firstNarrowingNodeOfProperty */ firstNodesOfProperties.moved(),
      /* firstTestNode */ firstTests.moved(),
      callStatementsBySymbol.moved(),
      /* maxAntecedent */ highest.moved(),
      /* minAntecedent */ lowest.moved(),
      /* someWalkMayGoTooDeep */ longest >= MAX_FLOW_DEPTH,
      computedKeyNodes.moved(),
      unionNodes.moved(),
      finallyBlocks.moved(),
      finallyBlockEnds.moved(),
      declarationNode.moved(),
      tests.moved(),
    );
  }

  /**
   * Not in tsgo. Returns the first node at which a walk back from `flow` evaluates something,
   * given that its reference is never narrowed or assigned and starts with its declared type.
   * Such a walk takes the first reachable antecedent at a join. The node is either a call
   * statement with no entry in `effectsSignatures`, where the walk evaluates
   * `getEffectsSignature` and so resolves types, or a node past which this function doesn't
   * follow the walk. Returns 0 if there's no such node, `NEVER_RETURNS` if there's none and the
   * walk ends at a call that never returns, and `u32::MAX` if it isn't known.
   */
  firstUnsettledCall(file: FileId, flow: FlowId): u32 {
    const bound = checkerBound(this, file);
    const passed = pinned(new Vec<u32>(64));
    let at: FlowId = flow;
    let found: u32;
    outer: for (;;) {
      const known = ~this.flowMemo.unsettledCallOnFirstPath.room[at] >>> 0;
      if (this.flowMemo.isUpToDate(file, known)) {
        found = known;
        break;
      }
      passed.push(at);
      const item = bound.flow[at];
      let flowId: FlowId;
      matched: {
        let start: u32;
        let len: u32;
        switch (item.kind) {
          case FlowKind.Unreachable:
            found = 0;
            break outer;
          case FlowKind.Call: {
            const { before, call } = item;
            if (!this.flowMemo.isSettledCall(file, at)) {
              found = at;
              break outer;
            }
            // `getTypeAtFlowCall`
            if (!this.flowMemo.isIdleCall(file, at)) {
              const sig = this.effectsSignature(file, call);
              if (sig !== null) {
                if (this.flowMemo.buildsUnion(at) || this.assertsFalseExpression(file, call, sig)) {
                  this.flowMemo.stoppingCalls.room[Math.trunc(at / 64)] |= wrapU64(1n << u64(at % 64));
                  found = at;
                  break outer;
                }
                const p = sigPredicate(this, sig);
                if (!(p !== null && p.asserts) && typeIdIsNever(sigReturn(this, sig))) {
                  found = NEVER_RETURNS;
                  break outer;
                }
              }
            }
            flowId = before;
            break matched;
          }
          case FlowKind.Switch:
            if (this.flowMemo.buildsUnion(at)) {
              found = at;
              break outer;
            }
            flowId = item.before;
            break matched;
          case FlowKind.Start:
            flowId = item.outer;
            break matched;
          case FlowKind.StartInvoked:
            flowId = item.outer;
            break matched;
          case FlowKind.ArrayMutation:
            flowId = item.before;
            break matched;
          case FlowKind.Cond:
            flowId = item.before;
            break matched;
          case FlowKind.Assign:
            flowId = item.before;
            break matched;
          case FlowKind.Reduce:
            found = at;
            break outer;
          case FlowKind.Loop: {
            if (this.flowMemo.isInFinallyBlock(at)) {
              found = at;
              break outer;
            }
            const { start: start2, len: len2 } = item;
            start = start2;
            len = len2;
            break;
          }
          case FlowKind.Label: {
            const { start: start2, len: len2 } = item;
            start = start2;
            len = len2;
            break;
          }
        }
        if (isStackLow(this)) return 0xffffffff;
        const isLoop = bound.flow[at].kind === FlowKind.Loop;
        let antecedents = bound.edges(start, len);
        let found2: u32 = NEVER_RETURNS;
        let hasBypass: boolean = false;
        while (found2 === NEVER_RETURNS) {
          const left = antecedents;
          if (left.length > 0) antecedents = subarray(left, 1);
          if (left.length === 0) break;
          const edge = left[0];
          if (!isLoop && !hasBypass && flowEntersNoClause(bound.flow[edge])) {
            hasBypass = true;
            continue;
          }
          found2 = this.firstUnsettledCall(file, edge);
          // The back edges are followed only if the entry is unreachable.
          if (isLoop) break;
        }
        if (found2 === 0xffffffff) return found2;
        if (found2 === NEVER_RETURNS && (isLoop || hasBypass)) {
          found = at;
          break;
        }
        found = found2;
        break;
      }
      at = flowId;
      if (flowIdIsNone(at)) {
        found = 0;
        break;
      }
    }
    for (const at of passed.all()) this.flowMemo.unsettledCallOnFirstPath.room[at] = ~found >>> 0;
    return found;
  }

  /**
   * Not in tsgo. `firstUnsettledCall` for a walk that takes every antecedent of a join, which
   * a walk does if it doesn't start with the declared type. Returns the highest-numbered such
   * call statement. An antecedent has a lower number than its node, except on a loop's back
   * edge. Returns `NEVER_RETURNS` if there's none and every path ends at a call that never
   * returns.
   */
  highestUnsettledCall(file: FileId, flow: FlowId): u32 {
    const bound = checkerBound(this, file);
    const passed = pinned(new Vec<u32>(64));
    // The index in `passed` of the last loop label with a back edge.
    let lastLoop: usize | null = null;
    let at: FlowId = flow;
    let x: u32;
    outer: for (;;) {
      const known = ~this.flowMemo.unsettledCallBefore.room[at] >>> 0;
      if (this.flowMemo.isUpToDate(file, known)) {
        x = known;
        break;
      }
      passed.push(at);
      const item = bound.flow[at];
      let flowId: FlowId;
      switch (item.kind) {
        case FlowKind.Unreachable:
          x = 0;
          break outer;
        case FlowKind.Call: {
          if (!this.flowMemo.isSettledCall(file, at)) {
            x = at;
            break outer;
          }
          const { before, call } = item;
          // `getTypeAtFlowCall`
          if (!this.flowMemo.isIdleCall(file, at)) {
            const sig = this.effectsSignature(file, call);
            if (sig !== null) {
              if (this.flowMemo.buildsUnion(at) || this.assertsFalseExpression(file, call, sig)) {
                this.flowMemo.stoppingCalls.room[Math.trunc(at / 64)] |= wrapU64(1n << u64(at % 64));
                x = at;
                break outer;
              }
              const p = sigPredicate(this, sig);
              if (!(p !== null && p.asserts) && typeIdIsNever(sigReturn(this, sig))) {
                x = NEVER_RETURNS;
                break outer;
              }
            }
          }
          flowId = before;
          break;
        }
        case FlowKind.Switch:
          if (this.flowMemo.buildsUnion(at)) {
            x = at;
            break outer;
          }
          flowId = item.before;
          break;
        case FlowKind.Start:
          flowId = item.outer;
          break;
        case FlowKind.StartInvoked:
          flowId = item.outer;
          break;
        case FlowKind.ArrayMutation:
          flowId = item.before;
          break;
        case FlowKind.Cond:
          flowId = item.before;
          break;
        case FlowKind.Assign:
          flowId = item.before;
          break;
        case FlowKind.Reduce: {
          const { before, instead } = item;
          // The walk passes the `finally` block, whose label then has only `instead`'s
          // antecedents.
          if (isStackLow(this)) return 0xffffffff;
          const inBlock = this.highestUnsettledCall(file, before);
          const highestUnsettledCall2 = this.highestUnsettledCall(file, instead);
          if (inBlock === 0xffffffff || highestUnsettledCall2 === 0xffffffff) return 0xffffffff;
          if (inBlock === 0 && highestUnsettledCall2 === NEVER_RETURNS) {
            x = NEVER_RETURNS;
            break outer;
          }
          x = inBlock;
          break outer;
        }
        case FlowKind.Loop: {
          if (this.flowMemo.isInFinallyBlock(at)) {
            x = at;
            break outer;
          }
          // If the type at the entry is the declared type, no back edge is followed.
          const edges = bound.edges(item.start, item.len);
          if (edges.length === 0) {
            x = 0;
            break outer;
          }
          if (edges.length === 1) {
            const entry = edges[0];
            flowId = entry;
          } else {
            const entry = edges[0];
            lastLoop = passed.length - 1;
            flowId = entry;
          }
          break;
        }
        case FlowKind.Label: {
          const { start, len } = item;
          if (isStackLow(this)) return 0xffffffff;
          let highest: u32 = 0;
          let isReached: boolean = false;
          let bypass: FlowId | null = null;
          for (const edge of bound.edges(start, len)) {
            if (bypass === null && flowEntersNoClause(bound.flow[edge])) {
              bypass = edge;
              continue;
            }
            const found = this.highestUnsettledCall(file, edge);
            if (found === 0xffffffff) return 0xffffffff;
            if (found !== NEVER_RETURNS) {
              isReached = true;
              highest = Math.max(highest, found);
            }
          }
          const found = bypass !== null ? this.highestUnsettledCall(file, bypass) : null;
          if (found !== null && found === 0xffffffff) return 0xffffffff;
          if ((found === null || (found !== null && found === NEVER_RETURNS)) && isReached) {
            x = highest;
            break outer;
          }
          if (found === null || (found !== null && found === NEVER_RETURNS)) {
            x = NEVER_RETURNS;
            break outer;
          }
          if (found !== null && isReached) {
            x = Math.max(highest, found);
            break outer;
          }
          // The walk checks whether the `switch` is exhaustive.
          x = at;
          break outer;
        }
      }
      at = flowId;
      if (flowIdIsNone(at)) {
        x = 0;
        break;
      }
    }
    let found: u32 = x;
    // A loop whose entry is unreachable has neverType, not `unreachableNeverType`.
    if (found === NEVER_RETURNS) {
      if (lastLoop !== null) {
        for (const at of passed.drainFrom(lastLoop + 1)) this.flowMemo.unsettledCallBefore.room[at] = ~found >>> 0;
        found = passed.room[lastLoop];
      }
    }
    for (const at of passed.all()) this.flowMemo.unsettledCallBefore.room[at] = ~found >>> 0;
    return found;
  }

  /**
   * True if a walk has already found every call statement that mentions `s`, numbered up to
   * `highest`, to be idle. No call is resolved here, because that may re-enter the computation
   * in progress, and tsgo resolves it when a walk reaches it.
   */
  areCallStatementsIdle(file: FileId, s: SymbolId, highest: u32): boolean {
    "use noinline";
    const memo = this.flowMemo;
    const from = partitionPoint(
      memo.narrowing.callStatementsBySymbol.room,
      0,
      memo.narrowing.callStatementsBySymbol.length,
      about => about[0] < s,
    );
    // They are in ascending order, so the first that isn't idle decides.
    let next: usize = from + memo.idleCallStatementsInFront.room[from];
    let firstBusy: FlowId | null;
    for (;;) {
      if (next < memo.narrowing.callStatementsBySymbol.length) {
        const symbol = memo.narrowing.callStatementsBySymbol.room[next][0];
        const flow = memo.narrowing.callStatementsBySymbol.room[next][1];
        if (symbol === s) {
          if (!memo.isIdleCall(file, flow)) {
            firstBusy = flow;
            break;
          }
          next++;
          continue;
        }
      }
      firstBusy = null;
      break;
    }
    memo.idleCallStatementsInFront.room[from] = (next - from) >>> 0;
    if (firstBusy !== null) return firstBusy > highest;
    memo.inCallStatements.room[Math.trunc(s / 64)] &= wrapU64(~wrapU64(1n << u64(s % 64)));
    return true;
  }

  /**
   * Not in tsgo. True if the walk for `reference` (the expression `e`), which passes no node
   * above `highest`, may pass one of `computedKeyNodes` that resolves a key's name for it.
   */
  mayResolveKey(reference: Pinned<Reference>, e: ExprId, highest: u32): boolean {
    "use noinline";
    const bound = checkerBound(this, reference.file);
    const memo = this.flowMemo;
    const isAccess = reference.path.length !== 0;
    let lowest: u32 = memo.narrowing.minAntecedent.room[bound.flowOfExpr(e)];
    // Only the walk for an access expression ends at the start of its function.
    if (!isAccess || bound.isInTypeQuery(e)) {
      for (;;) {
        const item = bound.flow[lowest];
        if (!(item.kind === FlowKind.Start || item.kind === FlowKind.StartInvoked)) break;
        const outer = item.outer;
        if (outer >= lowest) break;
        lowest = memo.narrowing.minAntecedent.room[outer];
      }
    }
    const keys = memo.narrowing.computedKeyNodes;
    const from = partitionPoint(keys.room, 0, keys.length, node => node[0] < lowest);
    let found: boolean = false;
    for (let i = from; i < keys.length; i++) {
      const key = keys.room[i];
      if (key[0] > highest) break;
      if (isAccess || key[1] === ResolvesKey.Always) {
        found = true;
        break;
      }
    }
    return found;
  }

  hasStepThatMatchesNothing(reference: Pinned<Reference>): boolean {
    const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, reference.path.length]);
    const from = ref.value[0];
    const end = ref.value[1];
    return anyFrom(
      from,
      end,
      i => this.nameOfStep(reference, i) === null && !this.isConstantKey(reference.file, reference.path.room[i].variable),
    );
  }

  /**
   * Not in tsgo. True if `getFlowTypeOfReference` can only return `declared` for `reference`
   * (the expression `e`) and resolves nothing along the way. See `indexNarrowingSubjects`,
   * `mayResolveKey` and `highestUnsettledCall`.
   */
  isNeverNarrowed(reference: Pinned<Reference>, e: ExprId, declared: TypeId, start: Start): boolean {
    const file = reference.file;
    if (this.readsTypesAlone && start === Start.Known && !this.isAutomaticType(declared) && this.hasStepThatMatchesNothing(reference))
      return true;
    const root = reference.root;
    if (
      !(root.kind === RootKind.Symbol || root.kind === RootKind.Other) ||
      reference.unresolved !== 0 ||
      this.task.file !== file ||
      this.isAutomaticType(declared) ||
      isUnresolvedName(this, declared)
    )
      return false;
    if (this.flowMemo.narrowingIndexFile !== file) this.indexNarrowingSubjects(file);
    const hir = checkerHir(this, file);
    const bound = checkerBound(this, file);
    const memo = this.flowMemo;
    const flow = bound.flowOfExpr(e);
    if (!this.readsTypesAlone && memo.narrowing.someWalkMayGoTooDeep) return false;
    // Nothing matches `f()["a"]` or `a[i]`, and an assignment to `a` leaves `a[i]` as declared.
    const holds =
      reference.root.kind === RootKind.Other ||
      holdsFor(
        reference.path.length > 0 &&
          holdsFor(
            reference.path.room[reference.path.length - 1],
            step => step.name.kind === AccessedNameKind.None && step.variable.kind === RootKind.Other,
          ),
        it => it,
      );
    if (holds) {
      if (!(
        start === Start.Known &&
        memo.narrowing.firstNarrowingNode.length !== 0 &&
        !this.mayResolveKey(reference, e, memo.narrowing.maxAntecedent.room[flow])
      ))
        return false;
      const firstUnsettledCall = this.firstUnsettledCall(file, flow);
      return firstUnsettledCall === 0 || firstUnsettledCall === NEVER_RETURNS;
    }
    const referenceRoot = reference.root;
    if (referenceRoot.kind !== RootKind.Symbol) return false;
    const s = referenceRoot.value;
    const symbol = bound.symbol(s);
    // `getTypeAtFlowAssignment` returns any declared type but a union as it is, and `x += 1` the base of a type
    // that is the declared one.
    const primitives = NUMBER | STRING | BIGINT;
    const isAssignedPrimitive =
      reference.path.length === 0 && (symbol.flags & SYM_FLAGS_ASSIGNED) !== 0 && (checkerFlags(this, declared) & primitives) !== 0;
    const x = reference.path.length === 0;
    const firstNodes =
      x && isAssignedPrimitive
        ? memo.narrowing.firstTestNode
        : x
          ? memo.narrowing.firstNarrowingNode
          : memo.narrowing.firstNarrowingNodeOfProperty;
    if (s >= firstNodes.length) return false;
    const firstAbout = firstNodes.room[s];
    // True for a `let`, `const` or `using` with an initializer, in a statement list, that `e`
    // comes after. Then every backward path from `e` reaches the declaration. (Not in a `case`,
    // nor `if (a) const b = 1`, which is an error but parses.)
    const item = symbol.decls.length === 1 ? symbol.decls[0] : null;
    let isDominatedByDeclaration: boolean;
    if (symbol.decls.length === 1 && item !== null && item.kind === DeclKind.Var) {
      const rootDeclaration = this.rootDeclaration(file, s);
      if (rootDeclaration.kind === PatParentKind.Var) {
        const d = rootDeclaration.value;
        const stmt = bound.varStmt[d];
        isDominatedByDeclaration =
          hir.varDecls[d].kind !== VarKind.Var && exprIdIsSome(hir.varDecls[d].init) && e > hir.varDecls[d].init && stmtIdIsSome(stmt);
        if (isDominatedByDeclaration) {
          const parentOfStmt = bound.parentOfStmt(stmt);
          if (parentOfStmt.kind === ParentKind.Stmt) {
            const owner = parentOfStmt.value;
            const kind = hir.stmts[owner].kind;
            if (kind.kind === StmtKindTag.Block || kind.kind === StmtKindTag.With) isDominatedByDeclaration = true;
            else isDominatedByDeclaration = false;
          } else if (
            parentOfStmt.kind === ParentKind.FnBody ||
            parentOfStmt.kind === ParentKind.File ||
            parentOfStmt.kind === ParentKind.Module
          ) {
            isDominatedByDeclaration = true;
          } else {
            isDominatedByDeclaration = false;
          }
        }
      } else {
        isDominatedByDeclaration = false;
      }
    } else {
      isDominatedByDeclaration = false;
    }
    // No node with a higher number is on a relevant backward path from here. A walk that ends
    // at the declaration follows the back edge of a loop only if the loop is inside the scope
    // that contains the declaration.
    let highest: u32 = memo.narrowing.maxAntecedent.room[flow];
    if (isDominatedByDeclaration) {
      const at = memo.narrowing.declarationNode.room[s];
      if (at < memo.narrowing.maxAntecedent.length) {
        const declarationMax = memo.narrowing.maxAntecedent.room[at];
        if (highest <= Math.max(declarationMax, flow)) highest = flow;
      }
    }
    if (firstAbout <= highest || (memo.narrowing.computedKeyNodes.length !== 0 && this.mayResolveKey(reference, e, highest))) return false;
    // A redeclaration of the name on the backward path leaves `a.b` at its declared type.
    let isPlain2: boolean;
    if (reference.path.length !== 0) {
      isPlain2 = start === Start.Known;
    } else if ((symbol.flags & SYM_FLAGS_ASSIGNED) !== 0) {
      isPlain2 = isAssignedPrimitive && isDominatedByDeclaration;
    } else {
      let holds = memo.narrowing.declarationNode.room[s] === 0xffffffff;
      if (holds) {
        const item = symbol.decls.length === 1 ? symbol.decls[0] : null;
        holds = symbol.decls.length === 1 && item !== null && item.kind === DeclKind.Var;
      }
      if (holds) {
        // `declare const x: T`: no node declares it. Every path ends at a start, with
        // `initialType`.
        isPlain2 = start === Start.Known || (start === Start.Unsettled && assumesInitialized(this, file, e, declared));
      } else if (isUnion(this, declared)) {
        isPlain2 = false;
      } else if (
        symbol.decls.length === 1 &&
        (symbol.decls[0].kind === DeclKind.ImportDefault ||
          symbol.decls[0].kind === DeclKind.ImportNamespace ||
          symbol.decls[0].kind === DeclKind.ImportSpec ||
          symbol.decls[0].kind === DeclKind.ImportEquals)
      ) {
        // `isAlias`: assumed to be initialized at the start of the file.
        isPlain2 = true;
      } else {
        const item = symbol.decls.length === 1 ? symbol.decls[0] : null;
        if (symbol.decls.length === 1 && item !== null && item.kind === DeclKind.Param) {
          const pat = item.value;
          const boundItem = bound.patParent[pat];
          if (boundItem.kind === PatParentKind.Param && exprIdIsNone(hir.params[boundItem.value].default_)) isPlain2 = true;
          else isPlain2 = false;
        } else {
          isPlain2 = isDominatedByDeclaration;
        }
      }
    }
    if (
      !isPlain2 ||
      ((this.flowMemo.inCallStatements.room[Math.trunc(s / 64)] & wrapU64(1n << u64(s % 64))) !== 0n &&
        !this.areCallStatementsIdle(file, s, highest))
    )
      return false;
    // `initialType` includes `undefined`. The walk ends at the declaration, so it passes no
    // call before that.
    if (isDominatedByDeclaration && reference.path.length === 0 && this.p.files.options.strictNullChecks) {
      const unsettled = this.highestUnsettledCall(file, flow);
      const declaration = this.flowMemo.narrowing.declarationNode.room[s];
      // Behind a loop, `unreachableNeverType` at the declaration is `neverType`. A declaration
      // in unreachable code has no node.
      return (
        unsettled === 0 ||
        unsettled === NEVER_RETURNS ||
        (unsettled < declaration && (declaration === 0xffffffff || this.isReachable(file, declaration)))
      );
    }
    const firstUnsettledCall = this.firstUnsettledCall(file, flow);
    if (firstUnsettledCall === 0 || firstUnsettledCall === NEVER_RETURNS) return true;
    // See `NarrowingSubjects::addUnion`.
    return false;
  }

  /**
   * The `checkIdentifier` loop that moves `flowContainer` out of the functions that close over
   * the variable `e` refers to.
   */
  crossingOfIdentifier(file: FileId, e: ExprId, sym: Sym, declared: TypeId): Crossing {
    const bound = checkerBound(this, file);
    const s = bound.symbolOfExpr(e);
    if (symbolIdIsNone(s)) {
      // `isConstantVariable(localOrExportSymbol)`: nothing in the file binds the name, so
      // `declarationContainer` is none of the containers of `e`.
      const flags = this.files.flags(sym);
      const isConstantVariable = (flags & SYM_FLAGS_VARIABLE) !== 0 && (flags & SYM_FLAGS_CONST) !== 0;
      if (isConstantVariable && declared !== this.autoArrayType) return { kind: CrossingKind.Yes };
      // `isParameterOrMutableLocalVariable(symbol) && isPastLastAssignment(symbol, e)`: the
      // assignments are those of the file that declares it, and their position is compared
      // with that of `e` in this file.
      const valueDeclaration = this.files.valueDeclaration(sym);
      if (valueDeclaration !== null && valueDeclaration[1].kind === DeclKind.Var) {
        const declFile = valueDeclaration[0];
        const pat = getValueOfDecl(valueDeclaration[1]);
        const symbol = checkerBound(this, declFile).patSymbol[pat];
        if (symbolIdIsSome(symbol) && this.isParameterOrMutableLocalVariable(declFile, symbol)) {
          const last = this.lastAssignmentPosOfGlobal(declFile, symbol, pat);
          const pos = endOfTokenBefore(this, file, checkerHir(this, file).exprs[e].pos);
          if (last === 0 || last < pos) return { kind: CrossingKind.Yes };
        }
      }
      return { kind: CrossingKind.No };
    }
    const flags = bound.symbol(s).flags;
    if ((flags & SYM_FLAGS_CONST) !== 0 && declared !== this.autoArrayType) {
      return { kind: CrossingKind.UpToDeclaration, first: s, second: e };
    }
    if ((flags & SYM_FLAGS_VARIABLE) === 0) return { kind: CrossingKind.No };
    // FOR SPEED: evaluated when a walk reaches the start of a function.
    return { kind: CrossingKind.PastLastAssignment, first: s, second: e };
  }

  /**
   * `lastAssignmentPos` of a `let` in a `declare global { }` in `declaring`.
   * `markNodeAssignments` resolves each assigned name, so it also finds the file's assignments
   * that the binder left without a symbol.
   */
  lastAssignmentPosOfGlobal(declaring: FileId, symbol: SymbolId, pat: PatId): u32 {
    const hir = checkerHir(this, declaring);
    const bound = checkerBound(this, declaring);
    const name = bound.symbol(symbol).name;
    const declaringFunction = functionOrSourceFileOf(hir, hir.node<PatId>(pat, patIdToNode));
    let last: u32 = this.lastAssignmentPos(declaring, symbol);
    const all = bound.freeIdents;
    for (const [target] of all) {
      const kind = hir.exprs[target].kind;
      if (kind.kind === ExprKindTag.Ident && kind.value === name && bound.getAssignmentTargetKind(hir, target) !== AssignmentKind.None) {
        const referencingFunction = functionOrSourceFileOf(hir, hir.node<ExprId>(target, exprIdToNode));
        last = Math.max(
          last,
          referencingFunction === declaringFunction ? this.extendAssignmentPosition(declaring, target, hir.pats[pat].pos) : 0xffffffff,
        );
      }
    }
    return last;
  }

  /**
   * `start` describes `initialType`, and `Known` means `declared`. `nameCrossing` describes
   * `flowContainer`, if `e` is a name.
   */
  flowTypeOf(file: FileId, e: ExprId, declared: TypeId, start: Start, nameCrossing: Crossing): TypeId {
    if (this.flowAnalysisDisabled.length !== 0 && this.flowAnalysisDisabled.all().includes(file)) return TYPE_ID_ERROR;
    if (this.flowMemo.tooDeepSince.rows.keys.length !== 0) {
      const body = enclosingFnOfExpr(this, file, e);
      const first = this.flowMemo.tooDeepSince.get([file, body]);
      if (first !== null && first <= checkerHir(this, file).exprs[e].pos) {
        this.disableFlowAnalysis(file);
        return TYPE_ID_ERROR;
      }
    }
    const bound = checkerBound(this, file);
    const flow = bound.flowOfExpr(e);
    // `getTypeAtFlowNode`: an unreachable flow node has `convertAutoToAny(declaredType)`.
    if (flow === UNREACHABLE) return this.convertAutoToAny(declared);
    const reference = pinned(this.referenceOf(file, e));
    if (this.isNeverNarrowed(reference, e, declared, start)) {
      this.recycleReference(reference);
      return declared;
    }
    const isAutomatic = this.isAutomaticType(declared);
    let crossing: Crossing;
    if (reference.path.length !== 0) {
      // `getTypeAtFlowNode` stops at the start of a function for a property or element access
      // expression. `a.b` in `typeof a.b` is a qualified name, and continues.
      if (bound.isInTypeQuery(e)) {
        reference.accesses = 0;
        crossing = { kind: CrossingKind.Yes };
      } else {
        crossing = { kind: CrossingKind.No };
      }
    } else {
      crossing = nameCrossing;
    }
    let initial: TypeId = declared;
    // `removeOptionalityFromDeclaredType`: `(x: T | undefined = d)` starts without `undefined`.
    if (this.p.files.options.strictNullChecks && reference.path.length === 0) {
      const root = reference.root;
      if (root.kind === RootKind.Symbol) {
        const s = root.value;
        if ((bound.symbol(s).flags & SYM_FLAGS_PARAMETER) !== 0) {
          const pat = this.nameOfValueDeclaration(file, s);
          if (pat !== null) {
            const item = bound.patParent[pat];
            if (item.kind === PatParentKind.Param) {
              const p = item.value;
              if (
                exprIdIsSome(checkerHir(this, file).params[p].default_) &&
                this.hasTypeFacts(declared, IS_UNDEFINED) &&
                !this.parameterInitializerContainsUndefined(file, p, pat)
              )
                initial = this.typeWithFacts(declared, NE_UNDEFINED);
            }
          }
        }
      }
    }
    const walk = pinned(Walk.new(reference, declared, initial, crossing));
    // `isAutomaticTypeInNonNull`
    if (start === Start.Unassigned || (isAutomatic && this.isOperandOfNonNull(file, e))) this.startUnassigned(walk);
    else walk.start = start as Start;
    const ty = this.getFlowTypeOfReference(walk, flow);
    this.recycleReference(reference);
    // `checkIdentifier`, `isAutomaticTypeInNonNull`
    if (isAutomatic && this.isOperandOfNonNull(file, e)) return this.nonNullable(ty);
    return ty;
  }

  /** `c.flowAnalysisDisabled = true`, for the references in `file`. */
  disableFlowAnalysis(file: FileId): void {
    "use inline";
    if (!this.flowAnalysisDisabled.all().includes(file)) this.flowAnalysisDisabled.push(file);
  }

  /** `getFlowTypeOfReferenceEx`, once the `FlowState` is set up. */
  getFlowTypeOfReference(walk: Pinned<Walk>, flow: FlowId): TypeId {
    const { file, at: e } = walk.reference;
    const declared = walk.declared;
    if (this.flowAnalysisDisabled.length !== 0 && this.flowAnalysisDisabled.all().includes(file)) return TYPE_ID_ERROR;
    this.flowInvocationCount = wrapU64(this.flowInvocationCount + 1n);
    const outer = this.walkDeclared;
    this.walkDeclared = declared;
    const isName = walk.reference.path.length === 0 && walk.reference.hasKey;
    const begun = isName && this.isAutomaticType(declared) ? this.beginMemoizable() : null;
    const isKept = this.readsTypesAlone && this.flowMemo.farWalk !== 0xffffffff && walk.reference.isPlainChain();
    if (begun !== null || isKept) walk.marks = this.marksOfWalk();
    let evolved = this.flowType(walk, flow);
    if (walk.tooDeep && walk.mayBeTooDeep) {
      if (!this.readsTypesAlone) this.flowMemo.farShortCutsGetTooDeepIn = file;
      walk.startOver(true);
      evolved = this.flowType(walk, flow);
    }
    if (evolved.incomplete && !walk.tooDeep && walk.steps < MAX_STEPS) evolved = this.retryIncompleteFlowType(walk, flow, evolved);
    walk.sharedFlows.end(this.spareOverflows);
    if (begun !== null) this.endMemoizable(begun);
    this.walkDeclared = outer;
    // The walk that completes a loop continues with the entries its back edges left in
    // `sharedFlows`. The next walk finds the loop in `flowLoopCache` and may compute a
    // different type. Results derived from this walk's type stay in `flowTypeCache`.
    const depth = this.flowTypeCacheDepth;
    if ((evolved.incomplete as boolean) && depth !== USIZE_MAX && this.isFlowLoopVisible(depth)) taintFrom(this, depth);
    const evolved2 = evolved.ty;
    // errorType, and `reportFlowControlError`
    if (walk.tooDeep) {
      this.disableFlowAnalysis(file);
      this.reportFlowControlError(walk.reference);
      if (this.readsTypesAlone && exprIdIsSome(e)) {
        const body = enclosingFnOfExpr(this, file, e);
        const at = checkerHir(this, file).exprs[e].pos;
        const x = this.flowMemo.tooDeepSince.findOrInsert([file, body], at);
        this.flowMemo.tooDeepSince.rows.values.room[x] = Math.min(at, this.flowMemo.tooDeepSince.rows.values.room[x]);
      }
      return TYPE_ID_ERROR;
    }
    if (walk.steps >= MAX_STEPS) return declared;
    // An operation that adds elements to an evolving array sees `autoArrayType`, whatever its
    // element type is at that point.
    const data2 = data(this, evolved2);
    let result: TypeId;
    if (data2.it.kind === TypeDataKind.EvolvingArray && exprIdIsSome(e) && this.isEvolvingArrayOperationTarget(file, e)) {
      result = this.autoArrayType;
    } else {
      const elements = walk.unmade;
      const evolved = elements !== null ? this.evolvingArrayWith(elements) : evolved2;
      result = this.finalizeEvolvingArray(evolved);
    }
    // `x!` where `x` has been narrowed to only the types that `!` removes.
    if (
      result === TYPE_ID_UNREACHABLE_NEVER ||
      (exprIdIsSome(e) &&
        !typeIdIsNever(result) &&
        this.isOperandOfNonNull(file, e) &&
        typeIdIsNever(this.typeWithFacts(result, NE_UNDEFINED_OR_NULL)))
    )
      return declared;
    return result;
  }

  /**
   * `getFlowTypeOfDestructuring` for a binding pattern element that isn't a rest element.
   * `const { a } = o.p`: `a` has the narrowed type of `o.p.a` at that point. A rest element
   * above it contributes its name or index like any other element
   * (`getDestructuringPropertyName`).
   */
  narrowDestructured(file: FileId, pat: PatId, declared: TypeId): TypeId {
    const hir = checkerHir(this, file);
    const bound = checkerBound(this, file);
    // Innermost first.
    const names = pinned(new Vec<u32>(64));
    let at: PatId = pat;
    let init: ExprId;
    outer: for (;;) {
      const item = bound.patParent[at];
      let name: SemaAtom | null;
      switch (item.kind) {
        case PatParentKind.Prop: {
          const { first: parent, second: p } = item;
          at = parent;
          name = this.literalPropertyNameText(file, hir.patProps[p].key, hir.patProps[p].keyPos);
          break;
        }
        case PatParentKind.Elem: {
          const { first: parent, second: e } = item;
          const kind = hir.pats[parent].kind;
          if (kind.kind !== PatKindTag.Array) return declared;
          const elems = kind.value;
          at = parent;
          name = numberName(this, (e - elems.start) >>> 0);
          break;
        }
        case PatParentKind.Var: {
          const d = item.value;
          init = hir.varDecls[d].init;
          break outer;
        }
        default:
          return declared;
      }
      if (name === null) return declared;
      names.push(name);
    }
    const init2 = init;
    return withFlowLoopsVisible(this, c => c.narrowPathOf(file, init2, names.all(), declared));
  }

  /**
   * `getFlowTypeOfDestructuring` for `e`, an element of an array literal or a property value of
   * an object literal that is an assignment target, including its default. `({ a } = o.p)`: `a`
   * is assigned the narrowed type of `o.p.a` at that point.
   */
  narrowDestructuredAssignment(file: FileId, e: ExprId, indexInList: usize | null, declared: TypeId): TypeId {
    const hir = checkerHir(this, file);
    const bound = checkerBound(this, file);
    // Innermost first.
    const names = pinned(new Vec<u32>(64));
    let at: ExprId = e;
    // `getParentElementAccess`. It uses a literal's direct syntactic parent, so a parenthesized
    // literal has no parent it recognizes.
    let init: ExprId;
    for (;;) {
      if (names.length !== 0 && isParenthesized(hir, at)) return declared;
      const parentOfExpr = bound.parentOfExpr(at);
      let name: SemaAtom | null;
      if (parentOfExpr.kind === ParentKind.Prop && hir.props[parentOfExpr.value].kind !== PropKind.Spread) {
        const p = parentOfExpr.value;
        at = bound.propOwner[p];
        name = this.literalPropertyNameText(file, hir.props[p].key, hir.props[p].pos);
      } else if (parentOfExpr.kind === ParentKind.Expr) {
        const x = parentOfExpr.value;
        const kind = hir.exprs[x].kind;
        if (kind.kind === ExprKindTag.Array) {
          const items = kind.value;
          const known = indexInList;
          indexInList = null;
          let index: usize | null;
          if (known !== null) {
            index = known;
          } else {
            const range = items.range();
            const all = hir.ids;
            const [from, to] = range;
            index = positionFrom(from, to, i => exprIdFrom(all[i]) === at);
          }
          if (index === null) return declared;
          at = x;
          name = numberName(this, index);
        } else {
          if (kind.kind === ExprKindTag.Assign && kind.op === 255) {
            const { target, value } = kind;
            if (names.length !== 0 && target === at) {
              // The outermost literal: the right-hand side of its assignment, which may be
              // the default of an element.
              init = value;
              break;
            }
          }
          return declared;
        }
      } else {
        return declared;
      }
      if (name === null) return declared;
      const name2 = name;
      names.push(name2);
    }
    return this.narrowPathOf(file, init, names.all(), declared);
  }

  /**
   * `getSyntheticElementAccess`, then `getFlowTypeOfReference` of the result. Returns the
   * narrowed type of `init.a.b`, declared as `declared`, at `init`'s position. `names` is `b`,
   * `a`: innermost first.
   */
  narrowPathOf(file: FileId, init: ExprId, names: Lasting<SemaAtom[]>, declared: TypeId): TypeId {
    // A parenthesized expression has no flow node, and neither does a call or a comma
    // expression.
    if (exprIdIsNone(init) || isParenthesized(checkerHir(this, file), init) || declared === TYPE_ID_BLANK) return declared;
    const flow = checkerBound(this, file).flowOfExpr(init);
    if (flow === UNREACHABLE) return declared;
    const reference = pinned(this.referenceOf(file, init));
    for (let i = names.length - 1; i >= 0; i--) reference.path.push(Step.fromName(names[i]));
    reference.accesses += names.length;
    // It doesn't occur in the source. Its parent is in the declaration or the assignment that
    // `init` is in.
    const next = checkerHir(this, file).node<ExprId>(init, exprIdToNode);
    reference.at = EXPR_ID_NONE;
    reference.node = next;
    const walk = pinned(Walk.new(reference, declared, declared, { kind: CrossingKind.No }));
    return this.getFlowTypeOfReference(walk, flow);
  }

  /**
   * `walk` found the incomplete type `found` at `flow`. If no loop is in progress, the walk reached some node on two paths,
   * and the second one got the type that `sharedFlows` recorded for the node while the walk followed a loop's back edge.
   * That loop is in `flowLoopCache` now, so the next walk doesn't follow its back edges and may get another type.
   */
  retryIncompleteFlowType(walk: Pinned<Walk>, flow: FlowId, found: FlowType): FlowType {
    "use cold";
    const file = walk.reference.file;
    if (!this.answersLowering && (this.task.file === null || this.task.file === file)) return found;
    const innermost = this.flowLoops.length > 0 ? this.flowLoops.room[this.flowLoops.length - 1].depth : null;
    if (innermost !== null && this.isFlowLoopVisible(innermost)) return found;
    const isCheckedFirst =
      this.task.commits() &&
      !this.task.getWasDiscarded() &&
      this.task.file !== null &&
      this.task.file !== file &&
      isCheckedNoLaterThan(this, file, this.task.file);
    if (!this.answersLowering && !isCheckedFirst) return found;
    walk.startOver(walk.isExact);
    const again = this.flowType(walk, flow);
    if (this.answersLowering || this.task.isTrustedAboutEveryCycle() || walk.tooDeep) return again;
    // The check of `file` gets the type of the next walk, unless it requests this reference's type before it gets to the loop.
    const elements = walk.unmade;
    if ((elements !== null ? this.evolvingArrayWith(elements) : again.ty) !== found.ty) this.task.discardUnlessFirst(() => false);
    return again;
  }

  /**
   * True if `this.name` or `this[k]`, declared as `declared`, has been assigned by the end of
   * the constructor `func`.
   */
  isAssignedInConstructor(file: FileId, func: FnId, key: AccessKey, declared: TypeId): boolean {
    const exit = checkerBound(this, file).fns[func].exit;
    if (flowIdIsNone(exit)) return false;
    if (exit === UNREACHABLE) return true;
    const initial = optional(this, declared);
    const path = pinned(new Records<Step>(128));
    const step: Pinned<Step> =
      key.kind === AccessKeyKind.Name ? Step.fromName(key.value) : new Step({ kind: AccessedNameKind.None }, key.value);
    path.push(step);
    const constructor_ = checkerHir(this, file).node<FnId>(func, fnIdToNode);
    const reference = pinned(Reference.synthetic(file, { kind: RootKind.This }, path, constructor_));
    const walk = pinned(Walk.new(reference, declared, initial, { kind: CrossingKind.No }));
    const ty = this.getFlowTypeOfReference(walk, exit);
    return !containsUndefined(this, ty);
  }

  /**
   * `getFlowTypeInConstructor`, and one iteration of `getFlowTypeInStaticBlocks`'s loop. Returns
   * the type assigned to the untyped property `name` by the end of the constructor or static
   * block `func`, or `null` if that isn't a usable type. `initial` is the type
   * `getFlowTypeOfProperty` starts from: the property's type in the base class, else
   * `undefined`. `valueDeclaration` is `symbol.ValueDeclaration`.
   */
  flowTypeInConstructorFrom(file: FileId, func: FnId, name: SemaAtom, initial: TypeId, valueDeclaration: UntypedProperty): TypeId | null {
    const exit = checkerBound(this, file).fns[func].exit;
    if (flowIdIsNone(exit)) return null;
    const path = pinned(new Records<Step>(128));
    path.push(Step.fromName(name));
    const parent = checkerHir(this, file).node<FnId>(func, fnIdToNode);
    const reference = pinned(Reference.synthetic(file, { kind: RootKind.This }, path, parent));
    const walk = pinned(Walk.new(reference, TYPE_ID_AUTO, initial, { kind: CrossingKind.No }));
    const ty = this.getFlowTypeOfReference(walk, exit);
    if (moduleOptions(this, file).noImplicitAny && this.isAutomaticType(ty)) {
      const at = spanOfUntypedProperty(this, file, valueDeclaration);
      // `symbolToString`
      const symbolText =
        valueDeclaration.kind === UntypedPropertyKind.Member ? pinned(sourceText(this, file, at[1], at[2])) : pinned(atomText(this, name));
      errorAt(this, at, 7008, [
        { kind: ArgKind.Bytes, value: symbolText.bytes() },
        { kind: ArgKind.Type, value: ty },
      ]);
    }
    if (this.isEveryTypeNullable(ty)) return null;
    return this.convertAutoToAny(ty);
  }

  /**
   * `getFlowTypeOfProperty`. Returns the flow type of `e`, an access to a property whose
   * declared type is `autoType` in the constructor enclosing `e`. `initial` is the property's
   * type in the base class, else `undefined`.
   */
  flowTypeOfProperty(file: FileId, e: ExprId, initial: TypeId): TypeId {
    const flow = checkerBound(this, file).flowOfExpr(e);
    // `getFlowNodeOfNode(reference) == nil`: `declaredType`. `exprFlow` has the unreachable
    // node for that too.
    if (flow === UNREACHABLE && !this.flowAnalysisDisabled.all().includes(file) && !isNarrowableReference(checkerHir(this, file), e))
      return TYPE_ID_AUTO;
    const reference = pinned(this.referenceOf(file, e));
    const walk = pinned(Walk.new(reference, TYPE_ID_AUTO, initial, { kind: CrossingKind.No }));
    return this.getFlowTypeOfReference(walk, flow);
  }

  /** `t == c.autoType || t == c.autoArrayType` */
  isAutomaticType(ty: TypeId): boolean {
    "use inline";
    return ty === TYPE_ID_AUTO || ty === this.autoArrayType;
  }

  /** `convertAutoToAny` */
  convertAutoToAny(ty: TypeId): TypeId {
    "use inline";
    if (ty === TYPE_ID_AUTO) return TYPE_ID_ANY;
    if (ty === this.autoArrayType) return arrayOf(this, TYPE_ID_ANY);
    return ty;
  }

  /**
   * `markNodeAssignmentsWorker`: a symbol named by `export { x }` may be assigned at any time,
   * as far as this file can tell.
   */
  isMarkedByExportSpecifier(file: FileId, symbol: SymbolId): boolean {
    const hir = checkerHir(this, file);
    const bound = checkerBound(this, file);
    const files = this.files;
    const name = bound.symbol(symbol).name;
    const all = hir.exports;
    let found: boolean = false;
    for (let item = 0; item < all.length; item++) {
      const export_ = all[item];
      let holds: boolean = !export_.hasModuleSpecifier && !export_.typeOnly;
      if (holds) {
        const from = export_.items.start;
        const end = (export_.items.start + export_.items.len) >>> 0;
        holds = anyFrom(from, end, i => {
          const s = exportSpecIdFrom(i);
          return hir.exportSpecs[s].local === name && !hir.exportSpecs[s].typeOnly;
        });
      }
      if (holds && files.resolveName(file, bound.exportScope[item], name, SYM_FLAGS_VALUE)?.equals(files.sym(file, symbol)) === true) {
        found = true;
        break;
      }
    }
    return found;
  }

  /**
   * `lastAssignmentPos` of a parameter or mutable local variable, as `markNodeAssignments` leaves
   * it when it walks the function that declares the variable. 0 means the walk finds no
   * assignment. `u32::MAX` is `math.MaxInt32`.
   *
   * tsc also walks a function below a node that no walk enters, such as the function in
   * `class C extends mix(function () {})`, if it gets there before it has walked an enclosing
   * function. That depends on the order of the checks, and isn't done here.
   */
  lastAssignmentPos(file: FileId, symbol: SymbolId): u32 {
    const known = this.flowMemo.lastAssignmentPositions;
    const known2 = known.lookUp([file, symbol]);
    if (known2 !== undefined) {
      return known2;
    }
    const position = this.findLastAssignmentPos(file, symbol);
    known.insert([file, symbol], position);
    return position;
  }

  /** Computes `lastAssignmentPos`. */
  findLastAssignmentPos(file: FileId, symbol: SymbolId): u32 {
    const hir = checkerHir(this, file);
    const bound = checkerBound(this, file);
    const pat = this.nameOfValueDeclaration(file, symbol);
    if (pat === null) return 0;
    if (this.isMarkedByExportSpecifier(file, symbol)) return 0xffffffff;
    const declaringFunction = functionOrSourceFileOf(hir, hir.node<PatId>(pat, patIdToNode));
    let last: ExprId = EXPR_ID_NONE;
    const all = bound.assignmentsTo(symbol);
    for (const [, assignment] of all) {
      const node = hir.node<ExprId>(assignment, exprIdToNode);
      const isMarked = isMarkedInNestedFunction(hir, declaringFunction, node);
      if (isMarked !== null) {
        if (isMarked !== null && isMarked) return 0xffffffff;
        last = assignment;
      }
    }
    const exprId = exprIdSome(last);
    return exprId !== null ? this.extendAssignmentPosition(file, exprId, hir.pats[pat].pos) : 0;
  }

  /** `isSymbolAssignedDefinitely`. `+=` and `++` modify a value. They don't initialize one. */
  isSymbolAssignedDefinitely(file: FileId, symbol: SymbolId): boolean {
    const hir = checkerHir(this, file);
    const bound = checkerBound(this, file);
    const pat = this.nameOfValueDeclaration(file, symbol);
    if (pat === null) return false;
    const declaringFunction = functionOrSourceFileOf(hir, hir.node<PatId>(pat, patIdToNode));
    return bound.assignmentsTo(symbol).some(([, assignment]) => {
      const node = hir.node<ExprId>(assignment, exprIdToNode);
      return (
        bound.getAssignmentTargetKind(hir, assignment) === AssignmentKind.Definite &&
        isMarkedInNestedFunction(hir, declaringFunction, node) !== null
      );
    });
  }

  /** `isParameterOrMutableLocalVariable(symbol) && isPastLastAssignment(symbol, e)` */
  isPastLastAssignment(file: FileId, symbol: SymbolId, e: ExprId): boolean {
    if (!this.isParameterOrMutableLocalVariable(file, symbol)) return false;
    const last = this.lastAssignmentPos(file, symbol);
    const hir = checkerHir(this, file);
    const pos = fileInIsInCopiedFactory(hir, last) ? hir.exprs[e].pos : fileInPositionOfEvaluation(hir, hir.exprs[e].pos);
    return last === 0 || last < endOfTokenBefore(this, file, pos);
  }

  /**
   * `extendAssignmentPosition`. Only a statement moves the position, and the first statement
   * around the function that declares the variable ends the climb.
   */
  extendAssignmentPosition(file: FileId, node: ExprId, declaration: u32): u32 {
    const hir = checkerHir(this, file);
    // `node.Pos()`: 0 for the first token of the file.
    let pos: u32 = endOfTokenBefore(this, file, hir.exprs[node].pos);
    let at: Node = hir.parent(hir.node<ExprId>(node, exprIdToNode));
    while (nodeIsSome(at)) {
      const data = hir.data(at);
      if (data.kind === NodeDataKind.Stmt) {
        const stmt = data.value;
        if (hir.stmts[stmt].start <= declaration) return pos;
        switch (hir.withKind(at)) {
          case Kind.VariableStatement:
          case Kind.ExpressionStatement:
          case Kind.IfStatement:
          case Kind.DoStatement:
          case Kind.WhileStatement:
          case Kind.ForStatement:
          case Kind.ForInStatement:
          case Kind.ForOfStatement:
          case Kind.WithStatement:
          case Kind.SwitchStatement:
          case Kind.TryStatement:
          case Kind.ClassDeclaration:
            pos = hir.stmts[stmt].loc.end;
            break;
        }
      }
      at = hir.parent(at);
    }
    return pos;
  }

  evolvingArray(element: TypeId): TypeId {
    "use inline";
    return intern(this, new Held({ kind: TypeDataKind.EvolvingArray, value: element }));
  }

  /** `finalizeEvolvingArrayType`, `createFinalArrayType` */
  finalizeEvolvingArray(ty: TypeId): TypeId {
    "use inline";
    const tyData = data(this, ty);
    if (tyData.it.kind === TypeDataKind.EvolvingArray) {
      const element = tyData.it.value;
      return this.finalArrayType(ty, element);
    }
    return ty;
  }

  /** `createFinalArrayType` for the evolving array type `ty`, whose element type is `element`. */
  finalArrayType(ty: TypeId, element: TypeId): TypeId {
    "use noinline";
    if (typeIdIsNever(element)) return this.autoArrayType;
    if (!isUnion(this, element)) return arrayOf(this, element);
    const known = this.flowMemo.finalArrayTypes.lookUp(ty);
    if (known !== undefined) {
      return known;
    }
    const scope = beginScope(this);
    const parts = check_Parts(this, element);
    const element2 = unionReduced(this, parts);
    const result = arrayOf(this, element2);
    if (!(endScopeByCounters(this, scope) instanceof ThrownTaskOpen)) this.flowMemo.finalArrayTypes.insert(ty, result);
    return result;
  }

  /**
   * Returns the type at a join of control flow paths. Evolving arrays stay evolving if all the
   * types are evolving arrays. A type that isn't part of the reference's initial type was
   * introduced by `instanceof`, `in` or a type guard, and is removed again where it joins a type
   * it's a subtype of.
   */
  unionOrEvolving(types: Lasting<TypeId[]>, walk: Pinned<Walk>): TypeId {
    if (types.length < 2) return this.unionOrEvolvingWith(types, FlowJoin.Literal);
    const initial = this.initialOf(walk);
    const areSubsets = types.every(
      x => x === initial || typeIdIsNever(x) || (isUnion(this, initial) && this.isTypeSubsetOfUnion(x, initial)),
    );
    if (areSubsets) return this.unionOrEvolvingWith(types, FlowJoin.Literal);
    return this.unionOrEvolvingWith(types, FlowJoin.Subtype);
  }

  /** `getUnionOrEvolvingArrayType` */
  unionOrEvolvingWith(types: Lasting<TypeId[]>, join: FlowJoin): TypeId {
    if (types.length === 1) {
      const ty = types[0];
      const tyData = data(this, ty);
      if (!(tyData.it.kind === TypeDataKind.Union || tyData.it.kind === TypeDataKind.EvolvingArray)) return ty;
    }
    if (
      !types.some(x => {
        return data(this, x).it.kind === TypeDataKind.EvolvingArray;
      })
    ) {
      const union = join === FlowJoin.Literal ? checkerUnion(this, types) : unionReduced(this, types);
      const union2 = this.recombineUnknownType(union);
      // The union of all the members of the declared type is the declared type. A fresh
      // `true` or `false` that an assignment left isn't a member of it.
      if (union2 !== this.walkDeclared && this.withHaveSameMembers(union2, this.walkDeclared)) return this.walkDeclared;
      return union2;
    }
    const elements = pinned(roomy<u32>(types.length));
    for (const t of types) {
      const it = data(this, t).it;
      if (it.kind === TypeDataKind.EvolvingArray) {
        const element = it.value;
        elements.push(element);
      } else if (!typeIdIsNever(t)) {
        // Not `isEvolvingArrayTypeList`: the union of the finalized types.
        const types2 = mappedList<TypeId, u32>(types, item => this.finalizeEvolvingArray(item));
        return this.unionOrEvolvingWith(types2.all(), join);
      }
    }
    const element = checkerUnion(this, elements.all());
    return this.evolvingArray(element);
  }

  /** `isEvolvingArrayOperationTarget`: `x` in `x.length`, `x.push(v)`, `x.unshift(v)`, `x[n] = v`. */
  isEvolvingArrayOperationTarget(file: FileId, e: ExprId): boolean {
    const hir = checkerHir(this, file);
    const bound = checkerBound(this, file);
    // `getReferenceRoot`: `(x = [], x).push(v)`
    let root: ExprId = e;
    let parent: ExprId;
    for (;;) {
      const parentOfExpr = bound.parentOfExpr(root);
      if (parentOfExpr.kind !== ParentKind.Expr) return false;
      const parentOfExprParent = parentOfExpr.value;
      const kind = hir.exprs[parentOfExprParent].kind;
      if (kind.kind === ExprKindTag.Assign && kind.op === 255 && kind.target === root) {
        root = parentOfExprParent;
      } else if (kind.kind === ExprKindTag.Binary && kind.op === BinOp.Comma && kind.right === root) {
        root = parentOfExprParent;
      } else {
        parent = parentOfExprParent;
        break;
      }
    }
    // Only the direct syntactic parent of `x.push` and `x[n]` counts. `(x.push)(v)` and
    // `(x[n]) = v` don't qualify.
    const kind = fileInCheckedKind(hir, parent);
    if (kind.kind === ExprKindTag.Dot) {
      const { obj, name } = kind;
      if (obj === root) {
        // A call that contains it, even as an argument.
        if (name === length) return true;
        if (!((name === push || name === unshift) && !isParenthesized(hir, parent))) return false;
        const parentOfExpr = bound.parentOfExpr(parent);
        return parentOfExpr.kind === ParentKind.Expr && hir.exprs[parentOfExpr.value].kind.kind === ExprKindTag.Call;
      }
    }
    if (kind.kind === ExprKindTag.Index) {
      const { obj, index } = kind;
      if (obj === root) {
        const parentOfExpr = bound.parentOfExpr(parent);
        if (parentOfExpr.kind !== ParentKind.Expr) return false;
        const assign = parentOfExpr.value;
        let parenthesized = isParenthesized(hir, parent);
        if (!parenthesized) {
          const kind = hir.exprs[assign].kind;
          parenthesized = !(kind.kind === ExprKindTag.Assign && kind.op === 255 && kind.target === parent);
        }
        if (parenthesized || isDefiniteAssignmentTarget(this, file, assign)) return false;
        // `isTypeAssignableToKind(.., NumberLike)`
        const index2 = this.getTypeOfExpression(file, index);
        return isAssignable(this, index2, TYPE_ID_NUMBER);
      }
    }
    return false;
  }

  /**
   * Returns what `getContextFreeTypeOfExpression` returns for the call `e` if nothing has
   * resolved the call, or the calls inside it, before. (`e`'s contextual type also applies to a
   * call in its arguments if a type parameter carries it there.) A tool that asks before it
   * checks the file gets that answer. Here the file is checked first, so the stored signatures
   * were inferred with the call's contextual type. None of this computation is cached.
   */
  contextFreeTypeOfFreshlyResolvedCall(file: FileId, e: ExprId): TypeId {
    const reported = this.reported.length;
    const level = this.inferenceContexts.length + 1;
    const outer = this.contextFreeLevel;
    this.contextFreeLevel = level;
    const range = checkerHir(this, file).exprs[e].pos;
    const range2 = endOfExpr(this, file, e);
    const outerRange = this.callsToResolveAfresh;
    this.callsToResolveAfresh = [file, range, range2];
    const outerResolved = pinned(this.callsResolvedAfresh.taken());
    const typeId: [TypeId, Stored | null] = this.runMemoizable(c => {
      const mode = CHECK_MODE_SKIP_CONTEXT_SENSITIVE;
      return checkExpressionWithContextualType(c, file, e, TYPE_ID_ANY, null, mode);
    });
    const ty = typeId[0];
    this.callsToResolveAfresh = outerRange;
    this.callsResolvedAfresh.become(outerResolved);
    this.contextFreeLevel = outer;
    this.reported.truncate(reported);
    return ty;
  }

  /**
   * `getContextFreeTypeOfExpression`. tsgo caches the first result, even one that depends on a
   * loop's incomplete type (`FlowMemo.contextFreeTypesInLoops`).
   */
  contextFreeTypeOfExpression(file: FileId, e: ExprId): TypeId {
    const cachedType = this.p.contextFreeExprTypes.get(this.task, [file, e]);
    if (cachedType !== null) return cachedType;
    const inLoops = this.flowMemo.contextFreeTypesInLoops;
    if (inLoops.rows.keys.length !== 0) {
      const cachedType = inLoops.lookUp([file, e]);
      if (cachedType !== undefined) {
        this.flowMemo.readsOfTypesInLoops = wrapU64(this.flowMemo.readsOfTypesInLoops + 1n);
        return cachedType;
      }
    }
    const depth = this.flowTypeCacheDepth;
    const isInBackEdge = depth !== USIZE_MAX && this.isFlowLoopVisible(depth);
    const level = this.inferenceContexts.length + 1;
    const outer = this.contextFreeLevel;
    this.contextFreeLevel = level;
    const typeId: [TypeId, Stored | null] = this.runMemoizable(c => {
      const mode = CHECK_MODE_SKIP_CONTEXT_SENSITIVE;
      return checkExpressionWithContextualType(c, file, e, TYPE_ID_ANY, null, mode);
    });
    const [ty, stored] = typeId;
    checkExpressionInFlowLoop(this, file, e);
    this.contextFreeLevel = outer;
    if (stored !== null && !isStackLow(this)) {
      this.p.contextFreeExprTypes.rewrite(this.task, [file, e], ty, stored);
    } else if (isInBackEdge && ty !== TYPE_ID_BLANK) {
      this.flowMemo.contextFreeTypesInLoops.insert([file, e], ty);
    }
    return ty;
  }

  /**
   * `addEvolvingArrayElementType`. Returns the evolving array `ty` after `value` is added to it.
   * `unmade` is to be added to `ty` before, and to the result afterwards. It stays `null` unless
   * `delaysUnion`.
   */
  addEvolvingElement(file: FileId, ty: TypeId, value: ExprId, unmade: Ref<ElementsSoFar | null>, delaysUnion: boolean): TypeId {
    if (data(this, ty).it.kind !== TypeDataKind.EvolvingArray) return ty;
    const hir = checkerHir(this, file);
    const kind = hir.exprs[value].kind;
    let added: TypeId;
    if (kind.kind === ExprKindTag.Spread) {
      const inner = kind.value;
      const spread = this.contextFreeTypeOfExpression(file, inner);
      added = iteratedTypeOfSpread(this, spread);
    } else {
      added = this.contextFreeTypeOfExpression(file, value);
    }
    const added2 = baseOfLiteral(this, added);
    const added3 = regularTypeOfObjectLiteral(this, added2);
    const parts = check_Parts(this, added3);
    const canWait = delaysUnion && this.isUnionOfItsMembersAlone(added3);
    const soFar = unmade.value;
    unmade.value = null as ElementsSoFar | null;
    if (soFar !== null) {
      const at = soFar.list;
      const list = this.flowMemo.evolvingElements.room[at];
      const isLast = soFar.count === list.added.length;
      if (isLast) {
        let holds = canWait;
        if (!holds) {
          const found = parts.every(item => list.members.has(item));
          holds = found;
        }
        if (holds) {
          const members = list.members;
          for (const part of parts) {
            if (!members.insert(part)) continue;
            list.added.push(part);
          }
          const count = list.added.length;
          unmade.value = new ElementsSoFar(soFar.list, count);
          return ty;
        }
      }
      ty = this.evolvingArrayWith(soFar);
    }
    const tyData = data(this, ty);
    if (tyData.it.kind !== TypeDataKind.EvolvingArray) return ty;
    const element = tyData.it.value;
    const members = check_Parts(this, element);
    if (parts.every(x => members.includes(x))) return ty;
    if (canWait && this.isUnionOfItsMembersAlone(element)) {
      const set = pinned(HashSet.default2<TypeId, typeof OfTypesTypeId>(OfTypesTypeId));
      for (const value of members) set.insert(value);
      const added = pinned(new Vec<u32>());
      for (const part of parts) {
        if (!set.insert(part)) continue;
        added.push(part);
      }
      const lists = this.flowMemo.evolvingElements;
      unmade.value = new ElementsSoFar(lists.length, added.length);
      lists.push(new EvolvingElements(/* base */ ty, added.moved(), /* members */ set.moved(), /* made */ new Vec<[u32, u32]>()));
      return ty;
    }
    const element2 = checkerUnion(this, [element, added3]);
    return this.evolvingArray(element2);
  }

  /**
   * True if a union with `ty` has `ty`'s members whatever else it has, and nothing but its
   * members depends on `ty`. Then it makes no difference whether `ty` is added to a union by
   * itself or together with others.
   */
  isUnionOfItsMembersAlone(ty: TypeId): boolean {
    const kinds = OBJECT | STRING | NUMBER | BIGINT | ES_SYMBOL;
    return check_Parts(this, ty).every(x => (checkerFlags(this, x) & kinds) !== 0) && !hasNamedUnions(this, ty);
  }

  /** Returns the evolving array type whose element type has `elements`. */
  evolvingArrayWith(elements: ElementsSoFar): TypeId {
    const list = this.flowMemo.evolvingElements.room[elements.list];
    const after = partitionPoint(list.made.room, 0, list.made.length, made => made[0] <= elements.count);
    let count: u32;
    let ty: u32;
    if (after >= 1) {
      const last = after - 1;
      const item = list.made.room[last];
      count = item[0];
      ty = item[1];
    } else {
      count = 0;
      ty = list.base;
    }
    const tyData = data(this, ty);
    if (tyData.it.kind !== TypeDataKind.EvolvingArray) return ty;
    const element = tyData.it.value;
    if (count === elements.count) return ty;
    const types = pinned(vecOf<u32>([element]));
    types.add(subarray(list.added.room, count, elements.count));
    const element2 = checkerUnion(this, types.all());
    const ty2 = this.evolvingArray(element2);
    const at = elements.list;
    this.flowMemo.evolvingElements.room[at].made.insert(after, [elements.count, ty2]);
    return ty2;
  }

  /**
   * FOR SPEED. `flowType`, for a node that may be the last one of a `finally` block. Three nodes
   * follow that one: the block is left in the normal way, by an exception, or in the middle. It
   * isn't shared, so in tsgo each of them walks through the block, and through the three ends of
   * each block nested in its `try` block: 3 to the power of n walks for n blocks. What a walk
   * finds there only depends on the labels that stand for others at the time, so it's kept for
   * each set of those that it can reach.
   */
  flowTypeAfterFinallyBlock(walk: Pinned<Walk>, flow: FlowId): FlowType {
    const memo = this.flowMemo;
    if (memo.narrowingIndexFile === walk.reference.file) {
      done2: {
        if (memo.narrowing.finallyBlockEnds.length > 0 && memo.narrowing.finallyBlockEnds.length > 0) {
          const first = memo.narrowing.finallyBlockEnds.room[0];
          const last = memo.narrowing.finallyBlockEnds.room[memo.narrowing.finallyBlockEnds.length - 1];
          if (first <= flow && flow <= last) break done2;
        }
        return this.flowType(walk, flow);
      }
    }
    return this.flowTypeAfterListedFinallyBlock(walk, flow);
  }

  flowTypeAfterListedFinallyBlock(walk: Pinned<Walk>, flow: FlowId): FlowType {
    "use noinline";
    const file = walk.reference.file;
    if (walk.tooDeep || this.task.file !== file) return this.flowType(walk, flow);
    if (this.flowMemo.narrowingIndexFile !== file) this.indexNarrowingSubjects(file);
    const memo = this.flowMemo;
    if (searchBy(memo.narrowing.finallyBlockEnds.all(), x => orderOf(x, flow)) instanceof ThrownUsize) return this.flowType(walk, flow);
    const highest = memo.narrowing.maxAntecedent.room[flow];
    let reduced = ReducedLabels.default();
    if (walk.highestReduced <= highest) {
      reduced = walk.reducedLabels;
    } else if (walk.reducedOutOfOrder === 0) {
      const all = walk.reduced.all();
      for (let i = all.length - 1; i >= 0; i--) {
        const [label, instead] = all[i];
        if (label > highest) break;
        reduced = reduced.with(ReducedLabels.of(label, instead));
      }
    } else {
      const iterator = pinned(walk.insteadOf.iter<u32, u32>());
      for (let next = iterator.next(); next !== null; next = iterator.next()) {
        const [label, instead] = next;
        if (label <= highest) reduced = reduced.with(ReducedLabels.of(label, instead));
      }
    }
    const key = reduced;
    // An invocation in tsgo may get less deep the second time, because it finds more in
    // `sharedFlows`. An exact walk only relies on the first time once tsgo would take too long.
    if (!walk.isExact || walk.steps >= LONG_EXACT_WALK) {
      const x = walk.afterFinallyBlocks.find([flow, key]);
      if (x !== null) {
        const known = walk.afterFinallyBlocks.rows.values.room[x][0];
        const invocations = walk.afterFinallyBlocks.rows.values.room[x][1];
        walk.mayBeTooDeep = true;
        walk.deepest = Math.max(walk.deepest, (walk.depth + invocations) >>> 0);
        walk.reached = Math.max(walk.reached, (walk.depth + invocations) >>> 0);
        if ((walk.depth + invocations) >>> 0 > MAX_FLOW_DEPTH) {
          walk.tooDeep = true;
          return FlowType.new(TYPE_ID_ERROR, false);
        }
        return known;
      }
    }
    const root = rootKey(walk.reference.root);
    const keptKey: [FileId, u32, u64, [FlowId, ReducedLabels]] | null =
      this.readsTypesAlone &&
      walk.marks !== null &&
      !walk.isExact &&
      root !== 0 &&
      walk.backEdges === 0 &&
      walk.firstLabelReduced > walk.furthest()
        ? [file, root, walk.reference.pathKey(), [flow, key]]
        : null;
    if (keptKey !== null) {
      const state = fxBuildHasherBuildHasher();
      fileIdHash(keptKey[0], state);
      state.writeU32(keptKey[1]);
      state.writeU64(keptKey[2]);
      const reducedLabels = keptKey[3];
      flowIdHash(reducedLabels[0], state);
      reducedLabels[1].hash2(state);
      const x = this.flowMemo.afterFinallyBlocks.rows.places.find(state.finish(), i => {
        const key = this.flowMemo.afterFinallyBlocks.rows.keys.room[i];
        const reducedLabels = key[3];
        const keptKeyReducedLabels = keptKey[3];
        return (
          key[0] === keptKey[0] &&
          key[1] === keptKey[1] &&
          key[2] === keptKey[2] &&
          reducedLabels[0] === keptKeyReducedLabels[0] &&
          reducedLabels[1].equals(keptKeyReducedLabels[1])
        );
      });
      if (x !== null) {
        const known = this.flowMemo.afterFinallyBlocks.rows.values.room[x];
        if (known.declared === walk.declared) {
          const at = known.reference;
          if (
            (at >= this.flowMemo.referencesOfKeptWalks.length || this.flowMemo.referencesOfKeptWalks.room[at].eq(walk.reference)) &&
            this.initialOf(walk) === known.initial
          ) {
            walk.mayBeTooDeep = true;
            walk.hasLeftFinallyBlock = true;
            walk.furthestLeftUnpushed = Math.max(walk.furthestLeftUnpushed, known.furthest);
            walk.deepest = Math.max(walk.deepest, (walk.depth + known.invocations) >>> 0);
            walk.reached = Math.max(walk.reached, (walk.depth + known.invocations) >>> 0);
            if ((walk.depth + known.invocations) >>> 0 > MAX_FLOW_DEPTH) {
              walk.tooDeep = true;
              return FlowType.new(TYPE_ID_ERROR, false);
            }
            return known.found;
          }
        }
      }
    }
    const deepestBefore = walk.deepest;
    walk.deepest = 0;
    const found = this.flowType(walk, flow);
    const invocations = Math.max(walk.deepest - walk.depth, 0);
    walk.deepest = Math.max(walk.deepest, deepestBefore);
    if (!walk.tooDeep && walk.steps < MAX_STEPS && !found.incomplete && walk.unmade === null) {
      if (
        keptKey !== null &&
        !walk.isUnshareable &&
        walk.backEdges === 0 &&
        walk.firstLabelReduced > walk.furthest() &&
        this.isFinalSoFar(walk)
      ) {
        const initial = this.initialOf(walk);
        const x = walk.reference.path.length === 0;
        const known = new KnownAfterFinallyBlock(
          walk.declared,
          initial,
          x ? 0xffffffff : this.flowMemo.keepReferenceOfWalk(walk.reference),
          found,
          invocations,
          walk.furthest(),
        );
        this.flowMemo.afterFinallyBlocks.insert(keptKey, known);
      }
      walk.afterFinallyBlocks.insert([flow, key], [found, invocations]);
    }
    return found;
  }

  furthestFrom(file: FileId, flow: FlowId): u32 {
    "use inline";
    if (this.flowMemo.narrowingIndexFile === file) return this.flowMemo.narrowing.maxAntecedent.room[flow];
    return 0xffffffff;
  }

  /** `getTypeAtFlowBranchLabel` */
  private typeAtBranchLabel(walk: Pinned<Walk>, bound: Pinned<BoundInInArena>, firstEdge: u32, antecedents: Lasting<FlowId[]>): FlowType {
    const file = walk.reference.file;
    let incomplete: boolean = false;
    const types = pinned(new Vec<u32>(64));
    // Each of n `if (x === <a number of its own>) break;` comes with a type of its own.
    const typesListed = pinned(HashSet.default2<TypeId, typeof OfTypesTypeId>(OfTypesTypeId));
    // The path that bypasses a `switch` when no case matched. It doesn't exist if
    // the `switch` is exhaustive. That's only computed when it would change the
    // result, because the computation can re-enter here.
    let bypass: [FlowId, StmtId] | null = null;
    let settled: boolean = false;
    let next: usize = 0;
    for (;;) {
      const at = next;
      if (at >= antecedents.length) break;
      const edge = antecedents[at];
      next++;
      if (bypass === null) {
        const item = bound.flow[edge];
        if (item.kind === FlowKind.Switch && item.from === 0xffffffff) {
          bypass = [edge, item.stmt];
          continue;
        }
      }
      const reachedSoFar = walk.reached;
      walk.reached = 0;
      const t = this.flowTypeAfterFinallyBlock(walk, edge);
      const reachedFromEdge = walk.reached;
      walk.reached = Math.max(reachedFromEdge, reachedSoFar);
      if (t.ty === walk.declared && this.startsAsDeclared(walk)) {
        types.length = 0;
        types.push(t.ty);
        incomplete = false;
        settled = true;
        break;
      }
      if (!isListed(types.all(), typesListed, t.ty)) types.push(t.ty);
      incomplete ||= t.incomplete;
      if (antecedents.length - next >= MANY_ANTECEDENTS) {
        const at = (((firstEdge + (next >>> 0)) >>> 0) - 1) >>> 0;
        const end = (firstEdge + antecedents.length) >>> 0;
        const inRun = this.countAntecedentsWithTypeOf(walk, at, end);
        // A check pays for the index where a walk is long, as for `skipToDominator`.
        const leaps = this.takesFarShortCuts(walk) && ((this.readsTypesAlone as boolean) || walk.steps > this.stepsBeforeFarSkip(walk));
        let below: usize;
        let deeper: u32;
        if (leaps) {
          const countAntecedentsBelowDominatorWithTypeOf2 = countAntecedentsBelowDominatorWithTypeOf(this, walk, at, end);
          below = countAntecedentsBelowDominatorWithTypeOf2[0];
          deeper = countAntecedentsBelowDominatorWithTypeOf2[1];
        } else {
          below = 0;
          deeper = 0;
        }
        const deepest = (reachedFromEdge + deeper) >>> 0;
        const x = below > inRun;
        let x2: usize;
        if (x && this.readsTypesAlone) {
          x2 = below;
        } else if (x && deepest <= MAX_FLOW_DEPTH) {
          walk.mayBeTooDeep = true;
          walk.deepest = Math.max(walk.deepest, deepest);
          walk.reached = Math.max(walk.reached, deepest);
          x2 = below;
        } else {
          x2 = inRun;
        }
        next += x2;
      }
    }
    if (!settled) {
      if (bypass !== null) {
        const [edge, stmt] = bypass;
        const t = this.flowType(walk, edge);
        if (!typeIdIsNever(t.ty) && !isListed(types.all(), typesListed, t.ty) && !this.isExhaustiveSwitch(file, stmt)) {
          incomplete ||= t.incomplete;
          if (t.ty === walk.declared && this.startsAsDeclared(walk)) {
            types.length = 0;
            incomplete = false;
          }
          types.push(t.ty);
        }
      }
    }
    return FlowType.new(this.unionOrEvolving(types.all(), walk), incomplete);
  }

  /** `getTypeAtFlowNode` */
  flowType(walk: Pinned<Walk>, start: FlowId): FlowType {
    if (walk.tooDeep) return FlowType.new(TYPE_ID_ERROR, false);
    const file = walk.reference.file;
    const hir = checkerHir(this, file);
    const bound = checkerBound(this, file);
    // The invocations waiting for the type at their antecedent, outermost first, each with its
    // `sharedFlow`. They resume afterwards, innermost first.
    const pending = this.pendingFlows;
    const base = pending.length;
    // Number of invocations that have no `sharedFlow` and return their input unchanged: for a
    // condition that doesn't apply to the reference, or for a compound assignment that a later
    // one follows.
    let passed: u32 = 0;
    let flow: FlowId = start;
    // `sharedFlow` of the innermost invocation.
    let sharedFlow: FlowId = FLOW_ID_NONE;
    const { depth, crossed } = walk;
    let incomplete: boolean = false;
    const deepestBefore = walk.deepest;
    walk.deepest = 0;
    // How many of `pending`, and of the node where the loop ends, were followed by a shared node
    // or one with several antecedents.
    let aboveSharedNode: usize = 0;
    let isKnown: boolean = false;
    // What is to be added to `ty`. Only the outermost invocation of a walk leaves it for later:
    // nothing looks up what that one adds to `sharedFlows`. See `skipCompoundAssignments`.
    let unmade: ElementsSoFar | null = null;
    let typeId: TypeId;
    outer: for (;;) {
      walk.steps = (walk.steps + 1) >>> 0;
      if (walk.steps >= MAX_STEPS) {
        typeId = walk.declared;
        break;
      }
      walk.depth = (((((depth + 1) >>> 0) + (pending.length - base)) >>> 0) + passed) >>> 0;
      walk.deepest = Math.max(walk.deepest, walk.depth);
      if (walk.depth > MAX_FLOW_DEPTH) {
        walk.tooDeep = true;
        typeId = TYPE_ID_ERROR;
        break;
      }
      if (walk.steps > walk.nextSkip || walk.hasFarSkipped(flow)) {
        const toSkip = this.tryToSkip(walk, flow);
        if (toSkip !== null) {
          const [arrivedAt, lastShared] = toSkip;
          const old = walk.invocationsPassedBySkip;
          walk.invocationsPassedBySkip = [0, 0];
          const [inARow, inATurn] = old;
          if ((inARow + inATurn) >>> 0 !== 0) {
            passed = (passed + inARow) >>> 0;
            walk.mayBeTooDeep = true;
            const most = (((walk.depth + inARow) >>> 0) + inATurn) >>> 0;
            walk.deepest = Math.max(walk.deepest, most);
            walk.reached = Math.max(walk.reached, most);
            if (most > MAX_FLOW_DEPTH) {
              walk.tooDeep = true;
              typeId = TYPE_ID_ERROR;
              break;
            }
          }
          if (flowIdIsSome(lastShared)) {
            aboveSharedNode = pending.length - base;
            const walkFlowType = walk.sharedFlows.get(lastShared);
            if (walkFlowType !== null) {
              const [known, invocations] = walkFlowType;
              if (!walk.isExact) walk.deepest = Math.max(walk.deepest, (walk.depth + invocations) >>> 0);
              incomplete = known.incomplete;
              sharedFlow = FLOW_ID_NONE;
              typeId = known.ty;
              break;
            }
            sharedFlow = lastShared;
          }
          flow = arrivedAt;
          continue;
        }
      }
      if (isShared(bound, flow)) {
        aboveSharedNode = pending.length - base;
        const walkFlowType = walk.sharedFlows.get(flow);
        if (walkFlowType !== null) {
          const [known, invocations] = walkFlowType;
          if (!walk.isExact) walk.deepest = Math.max(walk.deepest, (walk.depth + invocations) >>> 0);
          incomplete = known.incomplete;
          sharedFlow = FLOW_ID_NONE;
          typeId = known.ty;
          break;
        }
        sharedFlow = flow;
      }
      if (
        walk.marks !== null &&
        (sharedFlow === flow || bound.flow[flow].kind === FlowKind.ArrayMutation || this.flowMemo.isStartOfLongWalk(file, flow))
      ) {
        const known = this.evolvedArrayAt(walk, flow, depth === 0);
        if (known !== null) {
          if (known.passesSharedNode && this.readsTypesAlone && !walk.isExact) {
            const furthest = this.furthestFrom(file, flow);
            walk.furthestLeftUnpushed = Math.max(walk.furthestLeftUnpushed, furthest);
            walk.mayBeTooDeep = true;
          }
          walk.depth = (walk.depth + known.invocations) >>> 0;
          walk.deepest = Math.max(walk.deepest, walk.depth);
          if (walk.depth > MAX_FLOW_DEPTH) {
            walk.tooDeep = true;
            typeId = TYPE_ID_ERROR;
            break;
          }
          if (known.passesSharedNode) aboveSharedNode = pending.length - base + 1;
          isKnown = true;
          const elements = known.unmade;
          if (elements !== null && depth !== 0) {
            typeId = this.evolvingArrayWith(elements);
            break;
          }
          unmade = elements;
          typeId = known.ty;
          break;
        }
      }
      const x = bound.flow[flow];
      switch (x.kind) {
        case FlowKind.Unreachable:
          // "Simply return the non-auto declared type to reduce follow-on errors."
          typeId = this.convertAutoToAny(walk.declared);
          break outer;
        case FlowKind.Start: {
          const outer2 = x.outer;
          // An arrow function has no `this` of its own.
          const isThis = x.arrow && walk.reference.root.kind === RootKind.This && walk.reference.path.length === 0;
          const more = flowIdIsSome(outer2) && !(this.readsTypesAlone && this.crossesWhereverItIs(walk));
          walk.isUnshareable ||= more;
          if (flowIdIsSome(outer2) && (isThis || this.settleCrossing(walk))) {
            flow = outer2;
            continue;
          }
          typeId = this.initialOf(walk);
          break outer;
        }
        case FlowKind.StartInvoked: {
          const { outer: outer2, arrow } = x;
          let continues: boolean = walk.reference.path.length === 0;
          if (continues) {
            const root = walk.reference.root as Root;
            let holds: boolean;
            switch (root.kind) {
              case RootKind.Symbol:
              case RootKind.Global:
                holds = true;
                break;
              case RootKind.This:
                holds = arrow;
                break;
              case RootKind.Super:
              case RootKind.ImportMeta:
              case RootKind.NewTarget:
              case RootKind.Pattern:
              case RootKind.Params:
              case RootKind.Other:
                // Never walked without a path, or walked with `Crossing.Yes`.
                holds = false;
                break;
            }
            continues = holds;
          }
          walk.isUnshareable ||= !continues;
          if (continues || this.settleCrossing(walk)) {
            flow = outer2;
            continue;
          }
          typeId = this.initialOf(walk);
          break outer;
        }
        case FlowKind.Assign: {
          const { before, target } = x;
          const notAsGiven = this.flowMemo.narrowableTypesNotAsGiven;
          const typeAtAssignment = this.typeAtAssignment(walk, hir, bound, flow, target);
          switch (typeAtAssignment.kind) {
            case AtAssignmentKind.Type: {
              const t = typeAtAssignment.value;
              // Any other type went through `getNarrowableTypeForReference`, which looks at where the
              // reference is before it returns another type.
              const isAsGiven = exprIdIsSome(walk.reference.at) && notAsGiven === this.flowMemo.narrowableTypesNotAsGiven;
              const holds = !isAsGiven && t !== TYPE_ID_UNREACHABLE_NEVER && data(this, t).it.kind !== TypeDataKind.EvolvingArray;
              walk.isUnshareable ||= holds;
              typeId = t;
              break outer;
            }
            case AtAssignmentKind.Antecedent: {
              const then = typeAtAssignment.value;
              const isCompound = then.kind === PendingKind.Compound;
              const old = sharedFlow;
              sharedFlow = flowIdDefault();
              pending.push([then, old]);
              if (isCompound && walk.steps > FLOW_LONG_WALK) {
                const skipCompoundAssignments = this.skipCompoundAssignments(walk, flow, depth === 0);
                if (skipCompoundAssignments !== null) {
                  const [arrivedAt, assignments, nodes] = skipCompoundAssignments;
                  if (saturatingAddU32(walk.steps, nodes) < MAX_STEPS) {
                    passed = (passed + assignments) >>> 0;
                    walk.steps = (walk.steps + nodes) >>> 0;
                    flow = arrivedAt;
                    continue;
                  }
                }
              }
              break;
            }
            case AtAssignmentKind.Unaffected:
              break;
          }
          flow = before;
          break;
        }
        case FlowKind.ArrayMutation: {
          const { before, expr } = x;
          // `getTypeAtFlowArrayMutation`: a mutation of a different reference is skipped.
          if (this.isAutomaticType(walk.declared) && this.isMutationOf(walk.reference, expr)) {
            const then: Pending = { kind: PendingKind.Mutation, first: expr, second: flow, third: walk.steps };
            const old = sharedFlow;
            sharedFlow = flowIdDefault();
            pending.push([then, old]);
          }
          flow = before;
          break;
        }
        case FlowKind.Cond: {
          const { before, expr, sense } = x;
          // Every condition is applied to an evolving array.
          if (this.isAutomaticType(walk.declared) || this.isTestAbout(walk.reference, flow, expr)) {
            const then: Pending = { kind: PendingKind.Cond, first: expr, second: sense };
            const old = sharedFlow;
            sharedFlow = flowIdDefault();
            pending.push([then, old]);
          } else if (flowIdIsSome(sharedFlow)) {
            const pending2: Pending = { kind: PendingKind.Nothing };
            const old = sharedFlow;
            sharedFlow = flowIdDefault();
            pending.push([pending2, old]);
          } else {
            passed = (passed + 1) >>> 0;
          }
          flow = before;
          break;
        }
        case FlowKind.Switch: {
          const before = x.before;
          const then: Pending = { kind: PendingKind.Switch, first: x.stmt, second: x.from };
          const old = sharedFlow;
          sharedFlow = flowIdDefault();
          pending.push([then, old]);
          flow = before;
          break;
        }
        case FlowKind.Call: {
          const { before, call } = x;
          if (this.flowMemo.isIdleCall(file, flow)) {
            const [arrivedAt, passed]: [FlowId, u32] = this.beforeIdleCalls(file, flow, before);
            walk.steps = saturatingAddU32(walk.steps, passed);
            flow = arrivedAt;
            continue;
          }
          // `getTypeAtFlowCall`
          const [sig, isCached] = this.effectsSignatureAndIsCached(file, call);
          if (isCached) this.noteSettledCall(file, flow, sig === null);
          else walk.isUnshareable = true;
          if (sig !== null) {
            const predicate = sigPredicate(this, sig);
            if (predicate !== null && predicate.asserts) {
              const then: Pending = { kind: PendingKind.Assert, value: call };
              const old = sharedFlow;
              sharedFlow = flowIdDefault();
              pending.push([then, old]);
            } else if (typeIdIsNever(sigReturn(this, sig))) {
              typeId = TYPE_ID_UNREACHABLE_NEVER;
              break outer;
            }
          }
          flow = before;
          break;
        }
        case FlowKind.Reduce: {
          const { before, label, instead } = x;
          aboveSharedNode = pending.length - base + 1;
          walk.hasLeftFinallyBlock = true;
          const isOutOfOrder = walk.reduced.length > 0 && flowIdCmp(walk.reduced.room[walk.reduced.length - 1][0], label) <= 0;
          walk.reducedOutOfOrder = (walk.reducedOutOfOrder + bitOf(isOutOfOrder)) >>> 0;
          if (label <= walk.furthestLeftUnpushed) {
            walk.tooDeep = true;
            typeId = TYPE_ID_ERROR;
            break outer;
          }
          walk.reduced.push([label, instead]);
          walk.firstLabelReduced = Math.min(walk.firstLabelReduced, label);
          const { reducedLabels: labels, highestReduced: highest } = walk;
          const earlier = walk.insteadOf.insert(label, instead);
          const others = earlier !== null ? labels.without(ReducedLabels.of(label, earlier)) : labels;
          walk.reducedLabels = others.with(ReducedLabels.of(label, instead));
          walk.highestReduced = Math.max(highest, label);
          const t = this.flowTypeAfterFinallyBlock(walk, before);
          if (earlier !== null) {
            walk.insteadOf.insert(label, earlier);
          } else {
            walk.insteadOf.delete(label);
          }
          walk.reducedLabels = labels;
          walk.highestReduced = highest;
          if (walk.reduced.length > 0) walk.reduced.pop();
          walk.reducedOutOfOrder = (walk.reducedOutOfOrder - bitOf(isOutOfOrder)) >>> 0;
          incomplete = t.incomplete;
          typeId = t.ty;
          break outer;
        }
        case FlowKind.Label: {
          // It may stand for another label in another walk.
          aboveSharedNode = pending.length - base;
          const x = walk.insteadOf.rows.keys.length === 0;
          let instead: FlowId;
          if (x) {
            instead = flow;
          } else {
            instead = walk.insteadOf.getOr(flow, flow);
          }
          const [firstEdge, len]: [u32, u32] = branchLabelEdges(bound, instead, []);
          const antecedents = edgesOf(bound, firstEdge, len);
          if (antecedents.length === 1) {
            const only = antecedents[0];
            flow = only;
            continue;
          }
          aboveSharedNode = pending.length - base + 1;
          const joined = this.typeAtBranchLabel(walk, bound, firstEdge, antecedents);
          incomplete = joined.incomplete;
          typeId = joined.ty;
          break outer;
        }
        case FlowKind.Loop: {
          const edges = bound.edges(x.start, x.len);
          if (edges.length === 0) {
            // A loop label without antecedents: it follows `while (true) {}`.
            typeId = this.convertAutoToAny(walk.declared);
            break outer;
          }
          if (edges.length === 1) {
            const only = edges[0];
            flow = only;
            continue;
          }
          // `getTypeAtFlowLoopLabel`: a reference without a key has its declared type at
          // a loop label.
          const hasKey = walk.hasReferenceKey;
          let hasKey2: boolean;
          if (hasKey !== null) {
            hasKey2 = hasKey;
          } else {
            const hasKey = this.hasFlowReferenceKey(walk.reference);
            walk.hasReferenceKey = hasKey;
            hasKey2 = hasKey;
          }
          if (!hasKey2) {
            typeId = walk.declared;
            break outer;
          }
          // The next walk finds the loop in `flowLoopCache` and goes no deeper.
          const deepestAtLabel = walk.deepest;
          aboveSharedNode = pending.length - base + 1;
          const initial = this.initialOf(walk);
          const key = flow;
          const walkKey = walk.declared;
          const key2 = rootKey(walk.reference.root);
          const key3 = walk.reference.pathKey();
          const cached = this.flowMemo.cachedFlowLoopType([file, key, walkKey, initial, key2, key3], walk.reference);
          if (cached !== null) {
            typeId = cached;
            break outer;
          }
          // `flowLoopStack` belongs to the checker. A walk with the same key, started
          // while another walk follows a back edge of this loop, gets the union of the
          // antecedent types found so far, marked incomplete.
          const all = this.flowLoops.all();
          const i = lastPositionFrom(0, all.length, i2 => {
            const l = all[i2];
            return l.flow === flow && l.reference.eq(walk.reference) && l.declared === walk.declared && l.initial === initial;
          });
          if (i !== null) {
            const soFar = this.flowLoops.room[i].soFar;
            const depth = this.flowLoops.room[i].depth;
            if (this.isFlowLoopVisible(depth)) {
              // Nothing computed from an incomplete type is cached.
              taintFrom(this, depth);
              walk.isUnshareable = true;
              incomplete = true;
              typeId = FlowType.new(soFar, true).ty;
              break outer;
            }
          }
          const entry = this.flowType(walk, edges[0]);
          // The result is incomplete only if the first antecedent is.
          incomplete = entry.incomplete;
          const entry2 = entry.ty;
          const types = pinned(new Vec<u32>(64));
          types.push(entry2);
          // tsgo never makes a walk in which a cycle is left unmarked because of `eager`,
          // or in which a query is rejected because of its depth or at a limit tsgo
          // doesn't have. In such a walk the value assigned on a back edge is missing, so
          // none of its results go in `flowLoopCache`, which outlives the enclosing
          // frames.
          const interruptionsBefore = interruptions(this);
          // Once the type is the declared type, only subtypes could be added. Unlike at a
          // branch label, the initial type isn't considered.
          if (entry2 !== walk.declared) {
            // One pass: each back edge sees the types of the antecedents before it.
            walk.backEdges = (walk.backEdges + 1) >>> 0;
            this.pushFlowLoop(flow, walk, initial, entry2);
            let restarted: TypeId | null = null;
            for (let i2 = 1; i2 < edges.length; i2++) {
              const edge = edges[i2];
              const t = this.withEmptyFlowTypeCache(() => this.flowType(walk, edge).ty);
              // "Control flow analysis was restarted and completed by checkExpressionCached."
              const cachedFlowLoopType = this.flowMemo.cachedFlowLoopType([file, key, walkKey, initial, key2, key3], walk.reference);
              let typeId: TypeId | null;
              if (cachedFlowLoopType !== null) {
                const interruptions2 = interruptions(this);
                typeId =
                  interruptionsBefore[0] === interruptions2[0] &&
                  interruptionsBefore[1] === interruptions2[1] &&
                  interruptionsBefore[2] === interruptions2[2]
                    ? cachedFlowLoopType
                    : null;
              } else {
                typeId = null;
              }
              restarted = typeId;
              if (restarted !== null) break;
              if (t === walk.declared) {
                types.push(t);
                break;
              }
              if (!types.all().includes(t)) {
                types.push(t);
                const soFar = this.unionOrEvolvingWith(types.all(), FlowJoin.Literal);
                this.flowLoops.room[this.flowLoops.length - 1].soFar = soFar;
              }
            }
            this.flowLoops.length--;
            walk.backEdges = (walk.backEdges - 1) >>> 0;
            if (restarted !== null) {
              incomplete = false;
              walk.deepest = deepestAtLabel;
              typeId = restarted;
              break outer;
            }
          }
          const result = FlowType.new(this.unionOrEvolving(types.all(), walk), incomplete);
          // A result that depends on a speculative evaluation, a provisional type or a
          // walk that bailed out isn't cached.
          let holds: boolean = !incomplete && !walk.tooDeep && walk.steps < MAX_STEPS;
          if (holds) {
            const interruptions2 = interruptions(this);
            holds =
              interruptionsBefore[0] === interruptions2[0] &&
              interruptionsBefore[1] === interruptions2[1] &&
              interruptionsBefore[2] === interruptions2[2];
          }
          if (holds) {
            this.flowMemo.cacheFlowLoopType([file, key, walkKey, initial, key2, key3], walk.reference, result.ty);
            this.flowMemo.flowLoopCachedAt = this.work;
            walk.deepest = deepestAtLabel;
          } else {
            walk.isUnshareable = true;
          }
          typeId = result.ty;
          break outer;
        }
      }
    }
    let ty: TypeId = typeId;
    // It only rose in the loop.
    walk.reached = Math.max(walk.reached, walk.depth);
    walk.depth = depth;
    walk.crossed = crossed;
    const { deepest, steps } = walk;
    walk.deepest = Math.max(deepest, deepestBefore);
    if (walk.tooDeep) {
      pending.length = base;
      return FlowType.new(TYPE_ID_ERROR, false);
    }
    // True while what has been found goes in `FlowMemo.evolvedArrays`.
    let records: boolean = !incomplete && passed === 0 && !walk.isUnshareable && steps < MAX_STEPS && this.isFinalSoFar(walk);
    const initial = records ? this.initialOf(walk) : TYPE_ID_NEVER;
    const reference = walk.reference;
    // Records `ty` and `unmade` as what the walk finds at `node`, the one of `pending[at]` or,
    // if there's no such element, the one where the loop ended.
    const recordsStart =
      depth === 0 &&
      this.readsTypesAlone &&
      !walk.isExact &&
      steps > FLOW_LONG_WALK &&
      !isShared(bound, start) &&
      !this.isAutomaticType(walk.declared);
    const record = (c: Checker, node: FlowId, at: usize, ty: TypeId, unmade: ElementsSoFar | null, stepsBefore: u32): void => {
      const passesSharedNode = at < aboveSharedNode || (recordsStart && node === start);
      const isAsInTsgo = depth === 0 || !passesSharedNode;
      if (!isAsInTsgo && (walk.isExact || walk.hasLeftFinallyBlock)) return;
      const x = reference.path.length === 0;
      const known = new EvolvedArray(
        walk.declared,
        initial,
        x ? 0xffffffff : c.flowMemo.keepReferenceOfWalk(reference),
        ty,
        unmade,
        /* invocations */ (deepest - ((((depth + 1) >>> 0) + (at >>> 0)) >>> 0)) >>> 0,
        (steps - stepsBefore) >>> 0,
        passesSharedNode,
        /* mayBeTooDeep */ !walk.isExact,
        /* followsFinallyBlock */ walk.hasLeftFinallyBlock,
      );
      const key = rootKey(reference.root);
      const referenceKey = reference.pathKey();
      c.flowMemo.evolvedArrays.insert([file, node, key, referenceKey], known);
    };
    if (flowIdIsSome(sharedFlow)) {
      const at = pending.length - base;
      if (unmade === null && depth !== 0) {
        const invocations = (deepest - ((((depth + 1) >>> 0) + at) >>> 0)) >>> 0;
        const found = new FlowType(ty, incomplete);
        walk.sharedFlows.push(sharedFlow, found, invocations, this.spareOverflows);
        const furthest = this.furthestFrom(file, sharedFlow);
        walk.furthestFromSharedFlows = Math.max(walk.furthestFromSharedFlows, furthest);
      }
      if (records && !isKnown && !walk.isExact) record(this, sharedFlow, at, ty, unmade, steps);
    }
    while (pending.length > base) {
      const [then, sharedFlow] = pending.pop();
      if (!(records && then.kind === PendingKind.Mutation)) {
        const elements = unmade;
        unmade = null;
        if (elements !== null) ty = this.evolvingArrayWith(elements);
      }
      // A condition is applied to the finalized array type. If it narrows nothing, the array
      // stays evolving. `getTypeAtFlowArrayMutation` doesn't finalize it.
      const seen = then.kind === PendingKind.Mutation || then.kind === PendingKind.Nothing ? ty : this.finalizeEvolvingArray(ty);
      let narrowed: TypeId;
      switch (then.kind) {
        case PendingKind.NonNull:
          // Applied to the finalized array type, so the array stops evolving.
          incomplete = false;
          ty = seen;
          narrowed = this.nonNullableTypeIfNeeded(seen);
          break;
        case PendingKind.Nothing:
          // Only `getTypeAtFlowCondition` returns `never` as is.
          narrowed = seen;
          break;
        case PendingKind.Cond: {
          if (typeIdIsNever(ty)) {
            narrowed = seen;
            break;
          }
          const { first: expr, second: sense } = then;
          narrowed = this.narrow(reference, seen, expr, sense);
          break;
        }
        case PendingKind.Switch: {
          const { first: stmt, second: from } = then;
          narrowed = this.narrowBySwitch(reference, seen, stmt, from);
          break;
        }
        case PendingKind.Assert: {
          const call = then.value;
          narrowed = this.narrowByAssertion(reference, seen, call);
          break;
        }
        case PendingKind.Compound:
          narrowed = baseOfLiteral(this, seen);
          break;
        case PendingKind.Mutation: {
          const expr = then.first;
          const delaysUnion = records && depth === 0;
          const ref = new Ref<ElementsSoFar | null>(unmade);
          const result = this.afterArrayMutation(file, ty, expr, ref, delaysUnion);
          unmade = ref.value;
          ty = result;
          narrowed = seen;
          break;
        }
      }
      if (narrowed !== seen) ty = FlowType.new(narrowed, incomplete).ty;
      records = records && this.isFinalSoFar(walk);
      const at = pending.length - base;
      if (then.kind === PendingKind.Mutation && records) {
        const { second: mutation, third: stepsBefore } = then;
        record(this, mutation, at, ty, unmade, stepsBefore);
      } else {
        if (records && flowIdIsSome(sharedFlow) && !walk.isExact) record(this, sharedFlow, at, ty, unmade, steps);
      }
      if (flowIdIsSome(sharedFlow) && unmade === null && depth !== 0) {
        const invocations = (deepest - ((((depth + 1) >>> 0) + at) >>> 0)) >>> 0;
        const found: FlowType = new FlowType(ty, incomplete);
        walk.sharedFlows.push(sharedFlow, found, invocations, this.spareOverflows);
        const furthest = this.furthestFrom(file, sharedFlow);
        walk.furthestFromSharedFlows = Math.max(walk.furthestFromSharedFlows, furthest);
      }
    }
    if (recordsStart && records) {
      record(this, start, 0, ty, unmade, 0);
      this.flowMemo.noteStartOfLongWalk(file, start, bound.flow.length);
    }
    walk.unmade = unmade;
    return new FlowType(ty, incomplete);
  }

  /**
   * `checkNonNullTypeWithReporter`. Returns `ty` without `null` and `undefined`, for a position
   * where neither is allowed. Calls `report` with `ty`'s problem, if it has one.
   */
  checkNonNullTypeWithReporter(ty: TypeId, report: (a: Checker, b: NonNullError) => void): TypeId {
    // Most types have neither fact, and their kind is enough to tell.
    const kinds = UNKNOWN | NULLABLE | INSTANTIABLE_NON_PRIMITIVE | INDEX;
    // `mayBeReduced` is true if `ty` is an intersection or has one as a member.
    if (!mayBeReduced(this, ty) && !isSomeTypeOfKind(this, ty, kinds)) return ty;
    const strict = this.p.files.options.strictNullChecks;
    if (strict && ty === TYPE_ID_UNKNOWN) {
      report(this, { kind: NonNullErrorKind.IsUnknown });
      return TYPE_ID_ERROR;
    }
    const found = this.typeFacts(ty, IS_UNDEFINED | IS_NULL);
    if (found === 0) return ty;
    report(this, { kind: NonNullErrorKind.IsPossibly, undefined_: (found & IS_UNDEFINED) !== 0, null_: (found & IS_NULL) !== 0 });
    const nonNullable = this.nonNullable(ty);
    if (typeIdIsNever(nonNullable) || typeIdIsNull(nonNullable) || typeIdIsUndefined(nonNullable)) return TYPE_ID_ERROR;
    return nonNullable;
  }

  /** `checkNonNullType`, without its diagnostics. */
  nonNullType(ty: TypeId): TypeId {
    "use inline";
    return this.checkNonNullTypeWithReporter(ty, (given, given2) => {});
  }

  /** `getNonNullableTypeIfNeeded` */
  nonNullableTypeIfNeeded(ty: TypeId): TypeId {
    if (this.hasTypeFacts(ty, IS_UNDEFINED | IS_NULL)) return this.nonNullable(ty);
    return ty;
  }

  /** `GetNonNullableType` */
  nonNullable(ty: TypeId): TypeId {
    "use inline";
    if (this.p.files.options.strictNullChecks) return this.adjustedTypeWithFacts(ty, NE_UNDEFINED_OR_NULL);
    return ty;
  }

  /** `getAssignmentReducedType` */
  assignmentReducedType(declared: TypeId, assigned: TypeId): TypeId {
    if (declared === assigned) return declared;
    if (isAny(this, assigned)) return declared;
    if (typeIdIsNever(assigned)) return assigned;
    const assignedData = data(this, assigned);
    const isFreshBoolean = assignedData.it.kind === TypeDataKind.BoolLit && assignedData.it.fresh;
    // A fresh `true` or `false` narrows to fresh types: `var n = s` then widens it.
    const assigned2 = regular(this, assigned);
    const member = this.onlyAssignableMember(declared, assigned2);
    let reduced: TypeId;
    if (member !== null && isAssignable(this, assigned2, member)) {
      reduced = member;
    } else if (member !== null) {
      reduced = TYPE_ID_NEVER;
    } else {
      // FOR SPEED. Two unions with the same members list them in the same order, or in the opposite order.
      let next: usize = 0;
      reduced = filter(this, declared, (c, m) => {
        const parts = check_Parts(c, assigned2);
        let found: usize | null = null;
        for (let distance = 0; found === null && distance < parts.length; distance++) {
          if (next + distance < parts.length && isAssignable(c, parts[next + distance], m)) found = next + distance;
          else if (distance < next && isAssignable(c, parts[next - distance - 1], m)) found = next - distance - 1;
        }
        next = found !== null ? found + 1 : next;
        return found !== null;
      });
    }
    if (!isAssignable(this, assigned2, reduced)) return declared;
    if (isFreshBoolean) return mapType(this, reduced, (c, m) => fresh(c, m));
    return reduced;
  }

  /**
   * FOR SPEED. The only member of the union `declared` that the object type `assigned` may be assignable to: the one
   * that has its string literal as the key property. Such a literal is assignable to no other unit type.
   */
  onlyAssignableMember(declared: TypeId, assigned: TypeId): TypeId | null {
    // `object` has no place in the map of keys.
    if (!isObjectType(this, assigned) || (checkerTypes(this).memberFlags(declared) & NON_PRIMITIVE) !== 0) return null;
    const keyProperty = this.keyProperty(declared);
    if (keyProperty === null) return null;
    const [name, members] = keyProperty;
    const key2 = typeOfProperty(this, assigned, name);
    if (key2 === null) return null;
    const key = regular(this, key2);
    if ((checkerFlags(this, key) & (STRING_LITERAL | ENUM_LITERAL)) !== STRING_LITERAL) return null;
    const finish = members.find(key);
    return finish !== null && members.rows.values.room[finish] !== TYPE_ID_UNKNOWN ? members.rows.values.room[finish] : null;
  }

  /** `getTypeAtFlowAssignment` */
  typeAtAssignment(
    walk: Pinned<Walk>,
    hir: Pinned<FileInInArena>,
    bound: Pinned<BoundInInArena>,
    flow: FlowId,
    target: FlowTarget,
  ): AtAssignment {
    const { reference, declared } = walk;
    const file = reference.file;
    if (target.kind === FlowTargetKind.Expr) {
      const e = target.value;
      const kind = hir.exprs[e].kind;
      if (kind.kind === ExprKindTag.Ident) {
        const name = kind.value;
        if (reference.assigned === USIZE_MAX && reference.unresolved === 0) {
          const symbol = bound.symbolOfExpr(e);
          const root: Root = symbolIdIsNone(symbol) ? { kind: RootKind.Global, value: name } : { kind: RootKind.Symbol, value: symbol };
          if (reference.accesses !== reference.path.length || !equalsRoot(reference.root, root)) {
            return { kind: AtAssignmentKind.Unaffected };
          }
        }
      }
    }
    // The name is compared with a declaration if `containsMatchingReference` gets that far.
    // Both resolve each access's name before they look at a declaration.
    if (reference.unresolved !== 0 && target.kind !== FlowTargetKind.Expr) {
      const len = reference.path.length;
      const from = len - reference.accesses;
      for (let step = len - 1; step >= from; step--) this.nameOfStep(reference, step);
    }
    // `isMatchingReference(f.reference, node)`, or else `containsMatchingReference(f.reference, node)`
    let isMatching: boolean;
    matched: {
      switch (target.kind) {
        case FlowTargetKind.Var: {
          const d = target.value;
          if (
            equalsRoot(reference.root, { kind: RootKind.Symbol, value: bound.patSymbol[hir.varDecls[d].pat] }) &&
            reference.accesses === reference.path.length &&
            reference.assigned === USIZE_MAX
          ) {
            isMatching = reference.path.length === 0;
            break matched;
          }
          break;
        }
        case FlowTargetKind.Pat: {
          const p = target.value;
          if (
            equalsRoot(reference.root, { kind: RootKind.Symbol, value: bound.patSymbol[p] }) &&
            reference.accesses === reference.path.length &&
            reference.assigned === USIZE_MAX
          ) {
            isMatching = reference.path.length === 0;
            break matched;
          }
          break;
        }
        case FlowTargetKind.Expr:
          if (this.matches(reference, target.value)) {
            isMatching = true;
            break matched;
          }
          if (this.containsMatchingReference(reference, target.value)) {
            isMatching = false;
            break matched;
          }
          break;
      }
      if (this.isForInOver(hir, bound, reference, target)) {
        return { kind: AtAssignmentKind.Antecedent, value: { kind: PendingKind.NonNull } };
      }
      return { kind: AtAssignmentKind.Unaffected };
    }
    if (!this.isReachable(file, flow)) return { kind: AtAssignmentKind.Type, value: TYPE_ID_UNREACHABLE_NEVER };
    if (!isMatching) {
      // "A matching dotted name might also be an expando property on a function *expression*"
      if (target.kind === FlowTargetKind.Var) {
        const d = target.value;
        const init = exprIdSome(hir.varDecls[d].init);
        if (init !== null) {
          if (
            hir.isJs ||
            holdsFor(hir.varDecls[d].kind, kind => kind === VarKind.Const || kind === VarKind.Using || kind === VarKind.AwaitUsing)
          ) {
            const kind2 = hir.exprs[init].kind;
            let holds: boolean = false;
            if (kind2.kind === ExprKindTag.Fn) {
              const f = kind2.value;
              const kind = hir.fns[f].kind;
              if (kind === FnKind.Expr || kind === FnKind.Arrow) holds = true;
            }
            if (holds && !isParenthesized(hir, init)) return { kind: AtAssignmentKind.Antecedent, value: { kind: PendingKind.Nothing } };
          }
        }
      }
      return { kind: AtAssignmentKind.Type, value: declared };
    }
    if (target.kind === FlowTargetKind.Expr) {
      if (bound.getAssignmentTargetKind(hir, target.value) === AssignmentKind.Compound) {
        return { kind: AtAssignmentKind.Antecedent, value: { kind: PendingKind.Compound } };
      }
    }
    if (this.isAutomaticType(declared)) {
      // `isEmptyArrayAssignment`
      let value: ExprId;
      switch (target.kind) {
        case FlowTargetKind.Var: {
          const d = target.value;
          value = hir.varDecls[d].init;
          break;
        }
        case FlowTargetKind.Expr: {
          const parentOfExpr = bound.parentOfExpr(target.value);
          if (parentOfExpr.kind === ParentKind.Expr) {
            const parent = parentOfExpr.value;
            const kind = hir.exprs[parent].kind;
            if (kind.kind === ExprKindTag.Assign && !bound.isShorthandPropertyAssignment(hir, parent)) {
              // `{ x = [] }` is a `ShorthandPropertyAssignment`, not a `BinaryExpression`.
              value = kind.value;
            } else {
              value = EXPR_ID_NONE;
            }
          } else {
            value = EXPR_ID_NONE;
          }
          break;
        }
        case FlowTargetKind.Pat:
          value = EXPR_ID_NONE;
          break;
      }
      if (exprIdIsSome(value)) {
        const kind = hir.exprs[value].kind;
        if (kind.kind === ExprKindTag.Array && kind.value.isEmpty() && !isParenthesized(hir, value)) {
          return { kind: AtAssignmentKind.Type, value: this.evolvingArray(TYPE_ID_NEVER) };
        }
      }
      const assigned = this.initialOrAssignedType(walk, target);
      const assigned2 = widenLiteral(this, assigned);
      return { kind: AtAssignmentKind.Type, value: isAssignable(this, assigned2, declared) ? assigned2 : arrayOf(this, TYPE_ID_ANY) };
    }
    const declared2 =
      target.kind === FlowTargetKind.Expr && this.isInCompoundLikeAssignment(file, target.value) ? baseOfLiteral(this, declared) : declared;
    // "we only need to evaluate the assigned type if the declared type is a union type"
    if (!isUnion(this, declared2)) return { kind: AtAssignmentKind.Type, value: declared2 };
    const assigned = this.initialOrAssignedType(walk, target);
    return { kind: AtAssignmentKind.Type, value: this.assignmentReducedType(declared2, assigned) };
  }

  /**
   * `getTypeOfExpression`. `flowTypeCache` is only ported for the traversal of a loop back edge
   * and for `typeOfExprOutsideLoops`, where it holds what the shared expression cache
   * doesn't store (`taintFrom`). Everywhere else the shared cache stores every cacheable
   * result.
   */
  getTypeOfExpression(file: FileId, e: ExprId): TypeId {
    const depth = this.flowTypeCacheDepth;
    // `checkExpressionCached` computes with an empty cache, so a type resolution entered since
    // the traversal began hides this one.
    if (depth === USIZE_MAX || !this.isFlowLoopVisible(depth)) return typeOfDeclarationInitializerEx(this, file, e, CHECK_MODE_TYPE_ONLY);
    const cached = this.flowTypeCache.lookUp([file, e]);
    if (cached !== undefined) {
      // The entry was computed from an incomplete loop type.
      this.flowMemo.readsOfTypesInLoops = wrapU64(this.flowMemo.readsOfTypesInLoops + 1n);
      taintFrom(this, depth);
      return cached;
    }
    const start = this.flowInvocationCount;
    const ty = typeOfDeclarationInitializerEx(this, file, e, CHECK_MODE_TYPE_ONLY);
    if (this.flowInvocationCount !== start && cachedTypeOfExpr(this, file, e) === null) this.flowTypeCache.insert([file, e], ty);
    return ty;
  }

  /** `getInitialOrAssignedType` */
  initialOrAssignedType(walk: Pinned<Walk>, target: FlowTarget): TypeId {
    const file = walk.reference.file;
    let ty: TypeId;
    switch (target.kind) {
      case FlowTargetKind.Var:
        ty = this.getInitialTypeOfVariableDeclaration(file, target.value);
        break;
      case FlowTargetKind.Pat:
        ty = this.getInitialType(file, target.value);
        break;
      case FlowTargetKind.Expr:
        ty = this.getAssignedType(file, target.value, walk.backEdges !== 0);
        break;
    }
    const at = exprIdSome(walk.reference.at);
    if (at !== null) return this.getNarrowableTypeForReference(file, at, ty, 0);
    return ty;
  }

  /**
   * `getTypeOfExpression(node.Right)`. `getTypeOfExpression` rechecks an expression that's
   * already being checked, and terminates at the loop (`recheckInFlowLoop`). Past a type
   * resolution, which hides the loop, `enter` fails, and the cycle is an error (`loopValues`).
   */
  typeOfAssignedValue(file: FileId, value: ExprId, inLoop: boolean): TypeId {
    if (inLoop) {
      this.eager.push(this.stack.length);
      this.loopValues.push(this.stack.length);
    }
    const ty = this.getTypeOfExpression(file, value);
    if (inLoop) {
      if (this.loopValues.length > 0) this.loopValues.pop();
      if (this.eager.length > 0) this.eager.pop();
    }
    return ty;
  }

  /** `getInitialType` of the variable declaration or the binding element whose name is `pat`. */
  getInitialType(file: FileId, pat: PatId): TypeId {
    const x = checkerBound(this, file).patParent[pat];
    switch (x.kind) {
      case PatParentKind.Var:
        return this.getInitialTypeOfVariableDeclaration(file, x.value);
      case PatParentKind.Prop:
      case PatParentKind.Elem:
        return this.getInitialTypeOfBindingElement(file, pat);
      case PatParentKind.Param:
      case PatParentKind.None:
        return TYPE_ID_ERROR;
    }
  }

  /**
   * `getTypeOfInitializer`, which is `getTypeOfExpression` if `checkExpressionCached` hasn't
   * assigned `links.resolvedType`. It doesn't touch `flowLoopStack`, so the requesting
   * resolutions don't hide any loop from the initializer.
   */
  getTypeOfInitializer(file: FileId, init: ExprId): TypeId {
    // A recheck doesn't look at `links.resolvedType` by itself.
    if (isRechecking(this)) {
      const known = cachedTypeOfExpr(this, file, init);
      if (known !== null) return known;
    }
    return withFlowLoopsVisible(this, c => c.getTypeOfExpression(file, init));
  }

  /** `getInitialTypeOfVariableDeclaration` */
  getInitialTypeOfVariableDeclaration(file: FileId, d: VarDeclId): TypeId {
    const init = checkerHir(this, file).varDecls[d].init;
    if (exprIdIsSome(init)) return this.getTypeOfInitializer(file, init);
    const head = checkerBound(this, file).varStmt[d];
    return this.initialTypeOfForHead(file, head) ?? TYPE_ID_ERROR;
  }

  /** `getInitialTypeOfBindingElement` */
  getInitialTypeOfBindingElement(file: FileId, pat: PatId): TypeId {
    const hir = checkerHir(this, file);
    const x = checkerBound(this, file).patParent[pat];
    let ty: u32;
    let default_: u32;
    if (x.kind === PatParentKind.Prop) {
      const { first: pattern, second: prop } = x;
      const parentType = this.getInitialType(file, pattern);
      const name = bindingElementPropertyName(hir, prop);
      const pos = hir.patProps[prop].keyPos;
      ty = this.getTypeOfDestructuredProperty(file, parentType, name, pos);
      default_ = hir.patProps[prop].default_;
    } else if (x.kind === PatParentKind.Elem) {
      const { first: pattern, second: elem } = x;
      const parentType = this.getInitialType(file, pattern);
      const kind = hir.pats[pattern].kind;
      if (kind.kind !== PatKindTag.Array) return TYPE_ID_ERROR;
      const elems = kind.value;
      if (hir.patElems[elem].isRest) {
        ty = this.getTypeOfDestructuredSpreadExpression(parentType);
      } else {
        const index = (elem - elems.start) >>> 0;
        ty = this.getTypeOfDestructuredArrayElement(file, parentType, index);
      }
      default_ = hir.patElems[elem].default_;
    } else {
      return TYPE_ID_ERROR;
    }
    return this.getTypeWithDefault(file, ty, default_, false);
  }

  /**
   * `getAssignedType`. `inLoop` means `node` belongs to an assignment on the back edge of a
   * loop in progress.
   */
  getAssignedType(file: FileId, node: ExprId, inLoop: boolean): TypeId {
    const hir = checkerHir(this, file);
    const bound = checkerBound(this, file);
    const parentOfExpr = bound.parentOfExpr(node);
    switch (parentOfExpr.kind) {
      case ParentKind.Stmt: {
        const head = parentOfExpr.value;
        // `checkRightHandSideOfForOf`, behind the barrier of `typeOfAssignedValue`.
        if (inLoop) {
          this.eager.push(this.stack.length);
          this.loopValues.push(this.stack.length);
        }
        const ty = this.initialTypeOfForHead(file, head);
        if (inLoop) {
          if (this.loopValues.length > 0) this.loopValues.pop();
          if (this.eager.length > 0) this.eager.pop();
        }
        return ty ?? TYPE_ID_ERROR;
      }
      case ParentKind.Expr: {
        const parent = parentOfExpr.value;
        const kind = hir.exprs[parent].kind;
        switch (kind.kind) {
          case ExprKindTag.Assign: {
            const value = kind.value;
            // `{ x = d }` is a `ShorthandPropertyAssignment` with an
            // `ObjectAssignmentInitializer`.
            const parentOfExpr = bound.parentOfExpr(parent);
            if (parentOfExpr.kind === ParentKind.Prop) {
              const prop = parentOfExpr.value;
              if (hir.props[prop].kind === PropKind.Shorthand) {
                const ty = this.getAssignedTypeOfPropertyAssignment(file, prop, inLoop);
                return this.getTypeWithDefault(file, ty, value, inLoop);
              }
            }
            return this.getAssignedTypeOfBinaryExpression(file, parent, inLoop);
          }
          case ExprKindTag.Binary:
            return this.getAssignedTypeOfBinaryExpression(file, parent, inLoop);
          case ExprKindTag.Unary:
            if (kind.op === UnOp.Delete) return TYPE_ID_UNDEFINED;
            break;
          case ExprKindTag.Array: {
            const elements = kind.value;
            // `getAssignedTypeOfArrayLiteralElement`
            const ty = this.getAssignedType(file, parent, inLoop);
            const range = elements.range();
            const all = hir.ids;
            const [from, to] = range;
            const index = positionFrom(from, to, i => exprIdFrom(all[i]) === node);
            if (index !== null) return this.getTypeOfDestructuredArrayElement(file, ty, index);
            return TYPE_ID_ERROR;
          }
          case ExprKindTag.Spread: {
            // `getAssignedTypeOfSpreadExpression`
            const parentOfExpr = bound.parentOfExpr(parent);
            if (parentOfExpr.kind === ParentKind.Expr) {
              const ty = this.getAssignedType(file, parentOfExpr.value, inLoop);
              return this.getTypeOfDestructuredSpreadExpression(ty);
            }
            return TYPE_ID_ERROR;
          }
        }
        return TYPE_ID_ERROR;
      }
      case ParentKind.Prop: {
        const prop = parentOfExpr.value;
        const kind = hir.props[prop].kind;
        if (kind === PropKind.Init || kind === PropKind.Shorthand) return this.getAssignedTypeOfPropertyAssignment(file, prop, inLoop);
        break;
      }
    }
    return TYPE_ID_ERROR;
  }

  /** `getAssignedTypeOfBinaryExpression` */
  getAssignedTypeOfBinaryExpression(file: FileId, node: ExprId, inLoop: boolean): TypeId {
    const hir = checkerHir(this, file);
    const bound = checkerBound(this, file);
    const kind = hir.exprs[node].kind;
    if (!(kind.kind === ExprKindTag.Assign || kind.kind === ExprKindTag.Binary)) return TYPE_ID_ERROR;
    const right = kind.kind === ExprKindTag.Assign ? kind.value : kind.kind === ExprKindTag.Binary ? kind.right : unreachable();
    let isDestructuringDefaultAssignment = !isParenthesized(hir, node);
    if (isDestructuringDefaultAssignment) {
      const parentOfExpr = bound.parentOfExpr(node);
      if (parentOfExpr.kind === ParentKind.Expr) {
        const parent = parentOfExpr.value;
        isDestructuringDefaultAssignment =
          hir.exprs[parent].kind.kind === ExprKindTag.Array && this.isDestructuringAssignmentTarget(file, parent);
      } else if (parentOfExpr.kind === ParentKind.Prop) {
        const prop = parentOfExpr.value;
        isDestructuringDefaultAssignment =
          hir.props[prop].kind === PropKind.Init && this.isDestructuringAssignmentTarget(file, bound.propOwner[prop]);
      } else {
        isDestructuringDefaultAssignment = false;
      }
    }
    if (isDestructuringDefaultAssignment) {
      const ty = this.getAssignedType(file, node, inLoop);
      return this.getTypeWithDefault(file, ty, right, inLoop);
    }
    return this.typeOfAssignedValue(file, right, inLoop);
  }

  /** `getTypeOfDestructuredArrayElement` */
  getTypeOfDestructuredArrayElement(file: FileId, ty: TypeId, index: usize): TypeId {
    if (check_Parts(this, ty).every(x => isTupleLike(this, x))) {
      const elementType = this.getTupleElementType(file, ty, index);
      if (elementType !== null) return elementType;
    }
    const elementType = iteratedTypeOfDestructuringInFlow(this, ty);
    return this.includeUndefinedInIndexSignature(file, elementType);
  }

  /** `getTupleElementType` */
  getTupleElementType(file: FileId, ty: TypeId, index: usize): TypeId | null {
    const name = numberName(this, index);
    const propType = typeOfPropertyOfType(this, ty, name);
    if (propType !== null) return propType;
    if (!everyType(this, ty, (c, t) => isTuple(c, t))) return null;
    const undefinedLikeType = moduleOptions(this, file).noUncheckedIndexedAccess ? TYPE_ID_UNDEFINED : null;
    return this.getTupleElementTypeOutOfStartCount(ty, index, undefinedLikeType);
  }

  /** `getTupleElementTypeOutOfStartCount` */
  getTupleElementTypeOutOfStartCount(ty: TypeId, index: usize, undefinedLikeType: TypeId | null): TypeId {
    return mapType(this, ty, (c, t) => {
      const data2 = data(c, t);
      if (data2.it.kind !== TypeDataKind.Tuple) return t;
      const flags = data2.it.flags;
      // `getRestTypeOfTupleType`
      const elems = typeArguments(c, t);
      const fixed = fixedLength(flags);
      if (fixed === flags.length) return TYPE_ID_UNDEFINED;
      const restType = tupleElementUnion(c, subarray(elems, fixed), subarray(flags, fixed));
      if (undefinedLikeType !== null && index >= totalFixedElementCount(flags)) return checkerUnion(c, [restType, undefinedLikeType]);
      return restType;
    });
  }

  /** `includeUndefinedInIndexSignature` */
  includeUndefinedInIndexSignature(file: FileId, ty: TypeId): TypeId {
    if (moduleOptions(this, file).noUncheckedIndexedAccess) return withMissing(this, ty);
    return ty;
  }

  /** `getTypeOfDestructuredSpreadExpression` */
  getTypeOfDestructuredSpreadExpression(ty: TypeId): TypeId {
    "use inline";
    const elementType = iteratedTypeOfDestructuringInFlow(this, ty);
    return arrayOf(this, elementType);
  }

  /** `getAssignedTypeOfPropertyAssignment` */
  getAssignedTypeOfPropertyAssignment(file: FileId, prop: PropId, inLoop: boolean): TypeId {
    const owner = checkerBound(this, file).propOwner[prop];
    const ty = this.getAssignedType(file, owner, inLoop);
    const propNode = checkerHir(this, file).props[prop];
    return this.getTypeOfDestructuredProperty(file, ty, propNode.key, propNode.pos);
  }

  /** `getTypeOfDestructuredProperty`, for the name `name` at `pos`. */
  getTypeOfDestructuredProperty(file: FileId, ty: TypeId, name: PropKey, pos: u32): TypeId {
    const text = this.tryGetNameFromPropertyName(file, name, pos);
    if (text === null) return TYPE_ID_ERROR;
    const propType = typeOfPropertyOfType(this, ty, text);
    if (propType !== null) return propType;
    const members = membersForIndexInfos(this, ty);
    const indexInfo = members !== null ? applicableIndexInfoForName(this, members, text) : null;
    if (indexInfo !== null) return this.includeUndefinedInIndexSignature(file, indexInfo.value);
    return TYPE_ID_ERROR;
  }

  /** `isDestructuringAssignmentTarget` */
  isDestructuringAssignmentTarget(file: FileId, parent: ExprId): boolean {
    const hir = checkerHir(this, file);
    const bound = checkerBound(this, file);
    if (!!isParenthesized(hir, parent)) return false;
    const parentOfExpr = bound.parentOfExpr(parent);
    if (parentOfExpr.kind === ParentKind.Expr) {
      const above = parentOfExpr.value;
      const kind = hir.exprs[above].kind;
      if (kind.kind === ExprKindTag.Assign && kind.target === parent) return true;
      if (kind.kind === ExprKindTag.Binary && kind.left === parent) return true;
      return false;
    }
    if (parentOfExpr.kind === ParentKind.Stmt) {
      const head = parentOfExpr.value;
      const parentOfStmt = bound.parentOfStmt(head);
      if (parentOfStmt.kind === ParentKind.Stmt) {
        const owner = parentOfStmt.value;
        const kind = hir.stmts[owner].kind;
        if (kind.kind === StmtKindTag.ForOf && kind.left === head) return true;
      }
      return false;
    }
    return false;
  }

  /** `getTypeWithDefault` */
  getTypeWithDefault(file: FileId, ty: TypeId, default_: ExprId, inLoop: boolean): TypeId {
    if (exprIdIsNone(default_)) return ty;
    const ty2 = nonUndefinedType(this, ty);
    const default2 = this.typeOfAssignedValue(file, default_, inLoop);
    return checkerUnion(this, [ty2, default2]);
  }

  /**
   * From `getInitialTypeOfVariableDeclaration` and `getAssignedType`. Returns the type assigned
   * to `left`, the head of `for (x in o)` or `for (x of xs)`.
   */
  initialTypeOfForHead(file: FileId, left: StmtId): TypeId | null {
    const hir = checkerHir(this, file);
    const bound = checkerBound(this, file);
    const stmtId = stmtIdSome(left);
    if (stmtId === null) return null;
    const parentOfStmt = bound.parentOfStmt(stmtId);
    if (parentOfStmt.kind !== ParentKind.Stmt) return null;
    const owner = parentOfStmt.value;
    const ownerSome = stmtIdSome(owner);
    if (ownerSome === null) return null;
    const kind = hir.stmts[ownerSome].kind;
    if (kind.kind === StmtKindTag.ForIn) {
      const head = kind.left;
      if (head === left) return TYPE_ID_STRING;
    }
    if (kind.kind === StmtKindTag.ForOf) {
      const { left: head, expr, isAwait } = kind;
      if (head === left) {
        // `checkRightHandSideOfForOf`: the iterated expression is assumed to be non-nullish
        // (`checkNonNullExpression`).
        const iterable = typeOfExpr(this, file, expr);
        checkExpressionInFlowLoop(this, file, expr);
        const iterable2 = this.nonNullableTypeIfNeeded(iterable);
        return iteratedType(this, iterable2, isAwait);
      }
    }
    return null;
  }

  /**
   * True if `target` is the `k` in `for (const k in x)`, where `x` is the reference or an access
   * chain that contains it.
   */
  isForInOver(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, reference: Pinned<Reference>, target: FlowTarget): boolean {
    if (target.kind !== FlowTargetKind.Var) return false;
    const d = target.value;
    const stmt = bound.varStmt[d];
    if (stmtIdIsSome(stmt)) {
      const parentOfStmt = bound.parentOfStmt(stmt);
      if (parentOfStmt.kind === ParentKind.Stmt) {
        const owner = parentOfStmt.value;
        const kind = hir.stmts[owner].kind;
        if (kind.kind === StmtKindTag.ForIn) {
          const { left, expr } = kind;
          if (left === stmt)
            return this.matches(reference, expr) || (!isParenthesized(hir, expr) && this.optionalChainContains(reference, expr));
        }
      }
    }
    return false;
  }

  /**
   * True if `expr`, which is `a.push(x)` or `a[i] = x`, mutates the reference. `(a.push)(x)` and
   * `(a[i]) = x` aren't array mutations (`bindCallExpressionFlow`, `bindBinaryExpressionFlow`).
   */
  isMutationOf(reference: Pinned<Reference>, expr: ExprId): boolean {
    const array = Checker.arrayOfMutation(checkerHir(this, reference.file), expr);
    if (array !== null) return this.matches(reference, array);
    return false;
  }

  static arrayOfMutation(hir: Pinned<FileInInArena>, expr: ExprId): ExprId | null {
    const kind = hir.exprs[expr].kind;
    if (kind.kind === ExprKindTag.Call) {
      const c = kind.value;
      const exprKind = fileInCheckedKind(hir, hir.calls[c].callee);
      if (exprKind.kind === ExprKindTag.Dot) {
        const obj = exprKind.obj;
        if (!isParenthesized(hir, hir.calls[c].callee)) return obj;
      }
      return null;
    }
    if (kind.kind === ExprKindTag.Assign) {
      const target = kind.target;
      const exprKind = fileInCheckedKind(hir, target);
      if (exprKind.kind === ExprKindTag.Index) {
        const obj = exprKind.obj;
        if (!isParenthesized(hir, target)) return obj;
      }
      return null;
    }
    return null;
  }

  /**
   * `getTypeAtFlowArrayMutation`. Returns the array `ty` after the mutation `expr`. See
   * `addEvolvingElement`.
   */
  afterArrayMutation(file: FileId, ty: TypeId, expr: ExprId, unmade: Ref<ElementsSoFar | null>, delaysUnion: boolean): TypeId {
    "use noinline";
    if (data(this, ty).it.kind !== TypeDataKind.EvolvingArray) return ty;
    if (this.task.commits()) {
      const current = this.task.file;
      if (current !== null && current !== file && isCheckedNoLaterThan(this, file, current)) {
        // The check of `file` resolves what is added in its own context before it asks for the array.
        if (this.task.getWasDiscarded()) return ty;
        if (this.task.isTrustedAboutEveryCycle()) this.resolveArrayMutation(file, expr);
        const before = this.typeArgumentsFromAny;
        const ty2 = this.addMutation(file, ty, expr, unmade, delaysUnion);
        if (this.typeArgumentsFromAny !== before) this.task.discardUnlessFirst(() => false);
        return ty2;
      }
    }
    return this.addMutation(file, ty, expr, unmade, delaysUnion);
  }

  /**
   * `getTypeOfDottedName`. Returns `e`'s type as determined by annotations only, without
   * inference.
   */
  explicitType(file: FileId, e: ExprId, diagnostic: Pinned<Reported> | null): TypeId | null {
    const hir = checkerHir(this, file);
    if (fileInIsInWith(hir, hir.exprs[e].pos)) return null;
    const kind = fileInCheckedKind(hir, e);
    switch (kind.kind) {
      case ExprKindTag.Ident: {
        const name = kind.value;
        const sym = symbolOfIdentifier(this, file, e, name);
        if (sym === null) return null;
        return this.explicitTypeOfSymbol(sym, diagnostic);
      }
      case ExprKindTag.This:
        return this.explicitThisType(file, e);
      case ExprKindTag.Super:
        // `checkSuperExpression`
        return typeOfExpr(this, file, e);
      case ExprKindTag.Dot: {
        const { obj, name } = kind;
        const obj2 = this.explicitType(file, obj, diagnostic);
        if (obj2 === null) return null;
        let name2: SemaAtom;
        if (isPrivateNameAt(hir, fileInNamePos(hir, e))) {
          const privateNameInSymbolOfType = this.privateNameInSymbolOfType(obj2, name);
          if (privateNameInSymbolOfType === null) return null;
          name2 = privateNameInSymbolOfType;
        } else {
          name2 = name;
        }
        return this.explicitTypeOfProperty(obj2, name2, diagnostic);
      }
      case ExprKindTag.Index: {
        const { obj, index } = kind;
        if (lacksBunTypes(this) && isStringLiteralLike(hir, index)) {
          // `Buffer["isBuffer"]`: TypeScript follows no brackets here. Nor does it need to: it knows what `Buffer` is.
          const obj2 = this.explicitType(file, obj, diagnostic);
          if (obj2 === null) return null;
          const key = typeOfExpr(this, file, index);
          const name = propertyNameOfType(this, key);
          if (name === null) return null;
          return this.explicitTypeOfProperty(obj2, name, diagnostic);
        }
        break;
      }
    }
    return null;
  }

  /**
   * `GetSymbolNameForPrivateIdentifier(t.symbol, name.Text())`, which isn't the `#name` that's
   * in scope. Returns `null` if `t.symbol` isn't a class that declares a `#name`, so no type has
   * a property of that name.
   */
  privateNameInSymbolOfType(t: TypeId, name: SemaAtom): SemaAtom | null {
    const symbolAtLocation = symbolOfType(this, t);
    if (!(symbolAtLocation !== null && symbolAtLocation.kind === SymbolAtLocationKind.Symbol)) return null;
    const symbol = symbolAtLocation.value;
    const privateText = writtenName(this, name);
    const declarations = this.files.declsOf(symbol);
    const all = listDeref<[FileId, Decl]>(declarations);
    let found: u32 | null = null;
    for (const item of all) {
      const f = ([file, declaration]: [FileId, Decl]): SemaAtom | null => {
        if (declaration.kind !== DeclKind.Class) return null;
        const class_ = declaration.value;
        const hir = checkerHir(this, file);
        const self = hir.classes[class_].members;
        const from = self.start;
        const end = (self.start + self.len) >>> 0;
        let found: u32 | null = null;
        for (let i = from; i < end; i++) {
          const m = memberIdFrom(i);
          const key = hir.members[m].key;
          const atom = key.kind === PropKeyKind.Private && isSame(writtenName(this, key.value), privateText) ? key.value : null;
          if (atom !== null) {
            found = atom;
            break;
          }
        }
        return found;
      };
      const atom = f(item);
      if (atom !== null) {
        found = atom;
        break;
      }
    }
    return found;
  }

  /** `getExplicitTypeOfSymbol(getPropertyOfType(obj, name), diagnostic)` */
  explicitTypeOfProperty(obj: TypeId, name: SemaAtom, diagnostic: Pinned<Reported> | null): TypeId | null {
    const propertyOfType = getPropertyOfType(this, obj, name);
    if (propertyOfType === null) return null;
    const [prop, mapper] = propertyOfType;
    const source = prop.source;
    if (source.kind === PropSourceKind.Symbol) {
      const sym = source.value;
      const listed = this.membersThatNarrowOfAny(sym);
      if (listed !== null) return listed;
    }
    return this.hasExplicitType(prop, diagnostic) ? typeOfProp(this, prop, mapper) : null;
  }

  /**
   * `Options.declarationsOfLastResort` has `any` for a variable. `any & { .. }` is `any` too, and what stands behind
   * the `&` lists the members that never return, that assert or that say what their argument is.
   */
  membersThatNarrowOfAny(sym: Sym): TypeId | null {
    const files = this.files;
    if ((files.flags(sym) & SYM_FLAGS_VARIABLE) === 0) return null;
    const valueDeclaration = files.valueDeclaration(sym);
    if (valueDeclaration === null) return null;
    if (valueDeclaration[1].kind !== DeclKind.Var) return null;
    const file = valueDeclaration[0];
    const pat = getValueOfDecl(valueDeclaration[1]);
    if (!files.isOfLastResort(file)) return null;
    const hir = checkerHir(this, file);
    const annotation = typeAnnotationOfPat(this, file, pat);
    if (typeNodeIdIsNone(annotation)) return null;
    const kind = hir.types[annotation].kind;
    if (kind.kind !== TypeNodeKindTag.Intersection) return null;
    const parts = kind.value;
    return typeFromNode(this, file, fileInIdAt(hir, parts, 1));
  }

  /**
   * `e` is a member of a value of type `any`. A function that `membersThatNarrowOfAny` lists and that says what its
   * argument is, says so wherever it goes: `list.filter(Buffer.isBuffer)`. One that never returns or that asserts does so
   * only where it is called by its declared name, so it stays `any`.
   */
  typePredicateListedForAny(file: FileId, e: ExprId): TypeId | null {
    if (!lacksBunTypes(this)) return null;
    const listed = this.explicitType(file, e, null);
    if (listed === null) return null;
    return this.saysWhatItsArgumentIs(listed) ? listed : null;
  }

  saysWhatItsArgumentIs(function_: TypeId): boolean {
    const all = listDeref<SigId>(signatures(this, function_, false));
    if (all.length !== 1) return false;
    const sig = all[0];
    const predicate = sigPredicate(this, sig);
    return predicate !== null && !predicate.asserts;
  }

  /** `const { isBuffer } = Buffer`: `pat` is an element of a pattern that takes a value of type `any` apart. */
  typePredicateListedForElementOfAny(file: FileId, pat: PatId): TypeId | null {
    if (!lacksBunTypes(this)) return null;
    const x = checkerBound(this, file).patParent[pat];
    if (x.kind !== PatParentKind.Prop) return null;
    const { first: pattern, second: prop } = x;
    const hir = checkerHir(this, file);
    const key = bindingElementPropertyName(hir, prop);
    const isRest = hir.patProps[prop].isRest;
    if (!(key.kind === PropKeyKind.Name && !isRest)) return null;
    const name = key.value;
    const x2 = checkerBound(this, file).patParent[pattern];
    if (x2.kind !== PatParentKind.Var) return null;
    const declaration = x2.value;
    const takenApart = hir.varDecls[declaration].init;
    if (exprIdIsNone(takenApart)) return null;
    const object2 = this.explicitType(file, takenApart, null);
    if (object2 === null) return null;
    const listed = this.explicitTypeOfProperty(object2, name, null);
    if (listed === null) return null;
    return this.saysWhatItsArgumentIs(listed) ? listed : null;
  }

  resolveArrayMutation(file: FileId, expr: ExprId): void {
    "use cold";
    const hir = checkerHir(this, file);
    const kind = hir.exprs[expr].kind;
    if (kind.kind === ExprKindTag.Call && !isInFlight(this, { kind: QueryKind.Call, first: file, second: expr })) {
      resolvedSignature(this, file, expr);
      return;
    }
    if (kind.kind === ExprKindTag.Assign) {
      const value = kind.value;
      if (!isInFlight(this, { kind: QueryKind.Expr, first: file, second: value })) {
        typeOfExpr(this, file, value);
      }
    }
  }

  /** True if `getExplicitTypeOfSymbol` returns `prop`'s type. */
  hasExplicitType(prop: Pinned<Prop>, diagnostic: Pinned<Reported> | null): boolean {
    if ((prop.flags & PROP_FLAGS_ACCESSOR) !== 0) return false;
    const source = prop.source;
    let isAnnotated: boolean;
    switch (source.kind) {
      case PropSourceKind.Symbol: {
        const sym = source.value;
        if (diagnostic !== null && isMemberSymbol(this, sym)) {
          // `Arg.Prop` prints the name of a member.
          isAnnotated = this.explicitTypeOfSymbol(sym, null) !== null;
          break;
        }
        const sourceSym = source.value;
        return this.explicitTypeOfSymbol(sourceSym, diagnostic) !== null;
      }
      case PropSourceKind.Literal: {
        const { first: f, second: p } = source;
        // `SymbolFlagsMethod`. No other member has a type annotation.
        isAnnotated = checkerHir(this, f).props[p].kind === PropKind.Method;
        break;
      }
      case PropSourceKind.Mapped: {
        const mappedType = source.first;
        // No `ValueDeclaration`.
        const origin = syntheticOrigin(this, mappedType, prop);
        return origin !== null && this.hasExplicitType(origin, diagnostic);
      }
      case PropSourceKind.Copy:
        if (source.third) {
          const copied = source.second;
          // It has the first one's `ValueDeclaration` and flags.
          const first = copied.length > 0 ? copied[0] : null;
          return first !== null && this.hasExplicitType(first, diagnostic);
        }
        if (!(source.third as boolean)) return false;
        unreachable();
      case PropSourceKind.Intersected: {
        const parts = source.second;
        // `createUnionOrIntersectionProperty`, `isInstantiation`: instantiations of one
        // property that have the same type are that property.
        const single = parts[0];
        const others = subarray(parts, 1);
        if (others.every(x => equalsPropSource(x.source, single.source))) {
          const ty = typeOfProp(this, single, MAPPER_ID_IDENTITY);
          if (others.every(x => typeOfProp(this, x, MAPPER_ID_IDENTITY) === ty)) return this.hasExplicitType(single, diagnostic);
        }
        // `SymbolFlagsProperty`, even if all are methods.
        const valueDeclaration = valueDeclarationOfProp(this, prop);
        isAnnotated = valueDeclaration !== null && this.isDeclarationWithExplicitTypeAnnotation(valueDeclaration[0], valueDeclaration[1]);
        break;
      }
      case PropSourceKind.Type:
        // No `ValueDeclaration`.
        return false;
      case PropSourceKind.ReverseMapped:
        return false;
    }
    if (!isAnnotated && diagnostic !== null) {
      const valueDeclaration = valueDeclarationOfProp(this, prop);
      if (valueDeclaration !== null) {
        const [f, declaration] = valueDeclaration;
        const at = errorSpanOfDeclaration(this, f, declaration);
        if (at !== null) diagnostic.addRelatedInfo(newDiagnostic(this, at, 2782, [{ kind: ArgKind.Prop, value: prop }]));
      }
    }
    return isAnnotated;
  }

  addMutation(file: FileId, ty: TypeId, expr: ExprId, unmade: Ref<ElementsSoFar | null>, delaysUnion: boolean): TypeId {
    const hir = checkerHir(this, file);
    const kind = hir.exprs[expr].kind;
    if (kind.kind === ExprKindTag.Call) {
      const c = kind.value;
      let ty2: TypeId = ty;
      const range = hir.calls[c].args.range();
      const all = hir.ids;
      const from = range[0];
      const to = range[1];
      for (let i = from; i < to; i++) {
        const arg = exprIdFrom(all[i]);
        ty2 = this.addEvolvingElement(file, ty2, arg, unmade, delaysUnion);
      }
      return ty2;
    }
    if (kind.kind === ExprKindTag.Assign) {
      const { target, value } = kind;
      const exprKind = fileInCheckedKind(hir, target);
      if (exprKind.kind !== ExprKindTag.Index) return ty;
      const index = this.contextFreeTypeOfExpression(file, exprKind.index);
      if (isAssignable(this, index, TYPE_ID_NUMBER)) return this.addEvolvingElement(file, ty, value, unmade, delaysUnion);
      return ty;
    }
    return ty;
  }

  /** `isDeclarationWithExplicitTypeAnnotation` */
  isDeclarationWithExplicitTypeAnnotation(f: FileId, declaration: Decl): boolean {
    const hir = checkerHir(this, f);
    const bound = checkerBound(this, f);
    let pat: PatId;
    let assignment: ExprId;
    arm2: {
      switch (declaration.kind) {
        case DeclKind.Var:
          pat = declaration.value;
          break;
        case DeclKind.Param:
          pat = declaration.value;
          break;
        case DeclKind.ParameterProperty: {
          const p = declaration.value;
          return typeNodeIdIsSome(hir.params[p].ty);
        }
        case DeclKind.Member: {
          const m = declaration.value;
          return hir.members[m].kind === MemberKind.Property && typeNodeIdIsSome(hir.members[m].ty);
        }
        case DeclKind.Expando:
          assignment = declaration.value;
          break arm2;
        case DeclKind.ThisProperty:
          assignment = declaration.value;
          break arm2;
        case DeclKind.ModuleExports:
          assignment = declaration.value;
          break arm2;
        case DeclKind.ExportsProperty:
          assignment = declaration.value;
          break arm2;
        default:
          return false;
      }
      return patParentHasTypeAnnotation(bound.patParent[pat], hir);
    }
    // `isExpandoPropertyFunctionWithReturnTypeAnnotation`
    const kind = hir.exprs[assignment].kind;
    if (kind.kind === ExprKindTag.Assign) {
      const value = kind.value;
      if (!isParenthesized(hir, value)) {
        const kind = hir.exprs[value].kind;
        if (kind.kind === ExprKindTag.Fn && typeNodeIdIsSome(hir.fns[kind.value].ret)) return true;
      }
    }
    return false;
  }

  /** `getExplicitTypeOfSymbol`. `hasExplicitType` handles the properties that have no `Sym`. */
  explicitTypeOfSymbol(sym: Sym, diagnostic: Pinned<Reported> | null): TypeId | null {
    // `for (var a of b) for (var b of a)`
    if (isStackLow(this)) return null;
    // `resolveSymbol`
    const isNonLocalAlias = this.files.isNonLocalAlias(sym);
    let sym2: Sym;
    if (isNonLocalAlias) {
      const target = this.files.resolveAliasIfNeeded(sym);
      if (target !== null) {
        sym2 = target;
      } else {
        // A target that isn't in the symbol tables is a property.
        const alias = resolveAlias(this, sym);
        if (alias.kind !== AliasTargetKind.Property) return null;
        const { first: obj, second: name } = alias;
        return this.explicitTypeOfProperty(obj, name, diagnostic);
      }
    } else {
      sym2 = this.files.canonical(sym);
    }
    const listed = this.membersThatNarrowOfAny(sym2);
    if (listed !== null) return listed;
    const flags = this.files.flags(sym2);
    const declaresItsType = SYM_FLAGS_FUNCTION | SYM_FLAGS_METHOD | SYM_FLAGS_CLASS | SYM_FLAGS_VALUE_MODULE;
    if ((flags & declaresItsType) !== 0) return typeOfSymbol(this, sym2);
    if ((flags & (SYM_FLAGS_VARIABLE | SYM_FLAGS_PROPERTY)) === 0) return null;
    const valueDeclaration = this.files.valueDeclaration(sym2);
    if (valueDeclaration === null) return null;
    const [f, declaration] = valueDeclaration;
    // The result is the variable's type, so an optional parameter may be `undefined`.
    if (this.isDeclarationWithExplicitTypeAnnotation(f, declaration)) return typeOfSymbol(this, sym2);
    // The variable in `for (const f of fs)` has `fs`'s element type, as far as annotations
    // determine the type of `fs`.
    const hir = checkerHir(this, f);
    const bound = checkerBound(this, f);
    if (declaration.kind === DeclKind.Var) {
      const pat = declaration.value;
      const item = bound.patParent[pat];
      if (item.kind === PatParentKind.Var) {
        const d = item.value;
        const stmt = bound.varStmt[d];
        if (stmtIdIsSome(stmt)) {
          const parentOfStmt = bound.parentOfStmt(stmt);
          if (parentOfStmt.kind === ParentKind.Stmt) {
            const owner = parentOfStmt.value;
            const kind = hir.stmts[owner].kind;
            if (kind.kind === StmtKindTag.ForOf) {
              const { left, expr, isAwait } = kind;
              if (left === stmt) {
                const iterable = this.explicitType(f, expr, null);
                if (iterable !== null) {
                  const usage = isAwait ? IterationUse.ForAwaitOfInFlow : IterationUse.ForOfInFlow;
                  const element = iteratedTypeOrElementType(this, usage, iterable, TYPE_ID_UNDEFINED, null);
                  return element ?? TYPE_ID_ANY;
                }
              }
            }
          }
        }
      }
    }
    if (diagnostic !== null) {
      const at = errorSpanOfDeclaration(this, f, declaration);
      if (at !== null) diagnostic.addRelatedInfo(newDiagnostic(this, at, 2782, [{ kind: ArgKind.Sym, value: sym2 }]));
    }
    return null;
  }

  /** `getExplicitThisType`: the declared type of `this`. Nothing is narrowed. */
  explicitThisType(file: FileId, e: ExprId): TypeId | null {
    const func = thisContainer(this, file, e);
    if (func === null) return null;
    let class_: u32;
    let isStatic: boolean;
    if (func instanceof ThrownClassIdAndBool) {
      const classContainer = func.error;
      class_ = classContainer[0];
      isStatic = classContainer[1];
    } else {
      const thisTy = checkerHir(this, file).fns[func].thisTy_2(checkerHir(this, file));
      if (typeNodeIdIsSome(thisTy)) return typeFromNode(this, file, thisTy);
      // `getExplicitTypeOfSymbol(signature.thisParameter)`: a `this` parameter without a
      // type annotation has no explicit type, and the class isn't consulted.
      if (paramIdIsSome(checkerHir(this, file).fns[func].thisParam)) return null;
      // `assignContextualParameterTypes` gives a function without a `this` parameter a
      // copy of its contextual signature's, which has the original's declaration:
      // `this: T`.
      const owner = checkerBound(this, file).fns[func].owner;
      if (owner.kind === FnOwnerKind.Expr) {
        const owner2 = owner.value;
        if (isContextSensitiveFunctionOrMethod(this, file, func, owner2)) {
          const sig = assignedContextualSignature(this, file, func);
          if (sig !== null) {
            const this_ = sigThisType(this, sig);
            if (this_ !== null) return this_;
          }
        }
      }
      const owner2 = checkerBound(this, file).fns[func].owner;
      if (owner2.kind !== FnOwnerKind.Member) return null;
      const m = owner2.value;
      const x = checkerBound(this, file).memberOwner[m];
      if (x.kind !== MemberOwnerKind.Class) return null;
      class_ = x.value;
      isStatic = (checkerHir(this, file).members[m].flags & FLAGS_STATIC) !== 0;
    }
    const sym = classSym(this, file, class_);
    return isStatic ? typeOfSymbol(this, sym) : intern(this, new Held({ kind: TypeDataKind.ThisParam, value: sym }));
  }

  /**
   * The `getResolvedSignature` branch of `getEffectsSignature`. tsgo caches the result
   * unconditionally, including resolutions made during the analysis of a flow loop or inside a
   * cycle, where the resolved signature itself isn't cached. Without this cache every visit of a
   * condition or call node resolves the call again, which is exponential in the number of guard
   * and assertion calls.
   */
  resolvedEffectsSignature(file: FileId, call: ExprId): SigId | null {
    const cached = this.p.resolvedEffectsSignatures.lookUp(this.task, [file, call]);
    if (cached !== undefined) return cached;
    const resolved = resolvedSignature(this, file, call);
    // `UNRESOLVED` means the query hit the depth or stack limit.
    if (resolved.ret !== TYPE_ID_BLANK) {
      const stored = newStored();
      this.p.resolvedEffectsSignatures.rewrite(this.task, [file, call], resolved.sig, stored);
    }
    return resolved.sig;
  }

  /** `getEffectsSignature` for the call of a `Flow.Call` node. */
  effectsSignature(file: FileId, call: ExprId): SigId | null {
    return this.effectsSignatureAndIsCached(file, call)[0];
  }

  /** `effectsSignature`, plus whether the result is cached in `effectsSignatures`. */
  effectsSignatureAndIsCached(file: FileId, call: ExprId): [SigId | null, boolean] {
    const known = this.p.effectsSignatures.lookUp(this.task, [file, call]);
    if (known !== undefined) return [known, true];
    const begun = this.beginEffectsSignature();
    let requiredResolution: boolean = false;
    const sigId: [SigId | null, Stored | null] = this.runMemoizable(c => {
      const ref = new Ref<boolean>(requiredResolution);
      const result = c.effectsSignatureUncached(file, call, ref);
      requiredResolution = ref.value;
      return result;
    });
    const sig: SigId | null = sigId[0];
    const isCached = this.assignEffectsSignature(file, call, sig, begun, requiredResolution);
    return [sig, isCached];
  }

  /**
   * Starts an evaluation of `getEffectsSignature`. Returns the state `assignEffectsSignature`
   * needs: `work`, `cycles`, `limits`, and whether a query of the task had re-entered itself.
   * That last flag is cleared so the evaluation records its own.
   */
  beginEffectsSignature(): [u64, u64, u64, boolean] {
    "use inline";
    const closedACycle = this.task.closedACycle;
    this.task.closedACycle = false;
    return [this.work, this.cycles, this.limits, closedACycle];
  }

  /**
   * `links.effectsSignature = signature` in `getEffectsSignature`. It's assigned even from a
   * loop's incomplete type, and it overwrites what a nested evaluation assigned. Returns false
   * and stores nothing if a query was rejected where tsgo has a result.
   */
  assignEffectsSignature(
    file: FileId,
    node: ExprId,
    sig: SigId | null,
    given: [u64, u64, u64, boolean],
    requiredResolution: boolean,
  ): boolean {
    const [work, cycles, limits, closedACycle] = given;
    const isCircular = this.task.closedACycle;
    this.task.closedACycle ||= closedACycle;
    // Native stack or query depth ran out, a limit was hit that is reported from elsewhere,
    // or the resolution of the call has no result.
    const isCutShort =
      (this.rejectedAt >= work && this.cycles !== cycles) ||
      this.limits !== limits ||
      (requiredResolution && this.p.resolvedEffectsSignatures.lookUp(this.task, [file, node]) === undefined);
    if (isCircular || isCutShort || isStackLow(this)) return false;
    this.p.effectsSignatures.rewrite(this.task, [file, node], sig, newStored());
    return true;
  }

  /** Whether the walk may take `skipToDominator` and leap over antecedents below a dominator. */
  takesFarShortCuts(walk: Pinned<Walk>): boolean {
    "use inline";
    return this.readsTypesAlone || (!walk.isExact && this.flowMemo.farShortCutsGetTooDeepIn !== walk.reference.file);
  }

  /**
   * Waits twice as long after each try in a row that passed few nodes, so that a walk through
   * nodes that can't be skipped doesn't pay for a search at each of them. The steps it takes in
   * between are at most as many as it had to take before.
   */
  tryToSkip(walk: Pinned<Walk>, flow: FlowId): [FlowId, FlowId] | null {
    const steps = walk.steps;
    const hasFarSkipped = walk.hasFarSkipped(flow);
    if (this.takesFarShortCuts(walk) && (hasFarSkipped || steps > Math.max(walk.nextFarSkip, this.stepsBeforeFarSkip(walk)))) {
      const skipped = skipToDominator(this, walk, flow);
      let farSkipped: [u32, u32];
      done2: {
        if (skipped !== null) {
          const arrivedAt = skipped[0];
          if (arrivedAt === walk.farSkipped[0]) {
            farSkipped = [arrivedAt, Math.max(flow, walk.farSkipped[1])];
            break done2;
          }
        }
        if (skipped !== null) {
          const arrivedAt = skipped[0];
          farSkipped = [arrivedAt, flow];
        } else if (skipped === null && hasFarSkipped) {
          farSkipped = [0, 0];
        } else {
          farSkipped = walk.farSkipped;
        }
      }
      walk.farSkipped = farSkipped;
      let stepsBetweenFarSkips: u32;
      if (skipped !== null && skipped[1] >= WORTHWHILE_FAR_SKIP) {
        stepsBetweenFarSkips = 0;
      } else {
        if (skipped !== null && hasFarSkipped) stepsBetweenFarSkips = walk.stepsBetweenFarSkips;
        else stepsBetweenFarSkips = Math.max(saturatingMulU32(walk.stepsBetweenFarSkips, 2), WORTHWHILE_FAR_SKIP);
      }
      walk.stepsBetweenFarSkips = stepsBetweenFarSkips;
      walk.nextFarSkip = saturatingAddU32(steps, walk.stepsBetweenFarSkips);
      if (skipped !== null) {
        const arrivedAt = skipped[0];
        if (!this.readsTypesAlone) walk.invocationsPassedBySkip = countInvocationsPassedBySkip(this, flow, arrivedAt);
        // The stretch may have shared nodes in it, and nobody knows which.
        walk.isUnshareable ||= this.isAutomaticType(walk.declared);
        return [arrivedAt, FLOW_ID_NONE];
      }
    }
    const skipped = this.skipUnrelatedNodes(walk, flow);
    walk.stepsBetweenSkips = (walk.steps - steps) >>> 0 >= WORTHWHILE_SKIP ? 0 : Math.max(saturatingMulU32(walk.stepsBetweenSkips, 2), 1);
    walk.nextSkip = saturatingAddU32(walk.steps, walk.stepsBetweenSkips);
    return skipped;
  }

  /**
   * How many steps a walk takes before it tries `skipToDominator`. Where the index is there, as many as a try costs.
   * Otherwise n names behind n loops take `FAR_WALK` steps each, or n where that is less.
   */
  stepsBeforeFarSkip(walk: Pinned<Walk>): u32 {
    const forTest = this.flowMemo.farWalk;
    if (forTest !== null) return forTest;
    const file = walk.reference.file;
    if (this.flowMemo.dominators.file === file) return WORTHWHILE_FAR_SKIP;
    const nodes = u64(checkerBound(this, file).flow.length);
    if (this.flowMemo.stepsOfLongWalks[0] !== file) this.flowMemo.stepsOfLongWalks = [file, 0n];
    this.flowMemo.stepsOfLongWalks = [
      this.flowMemo.stepsOfLongWalks[0],
      wrapU64(this.flowMemo.stepsOfLongWalks[1] + u64((walk.steps - walk.stepsCounted) >>> 0)),
    ];
    walk.stepsCounted = walk.steps;
    if (this.flowMemo.stepsOfLongWalks[1] > nodes * STEPS_A_NODE_FOR_INDEX) return WORTHWHILE_FAR_SKIP;
    return FAR_WALK;
  }

  /**
   * FOR SPEED. Follows a walk from `flow` through the nodes of its run that leave the reference
   * alone: idle calls, array mutations, and assignments to something else. Returns where it ends
   * up and the last shared node it passed. Only that one can have an entry in `sharedFlows`,
   * because every walk for the reference that enters these nodes leaves them at the same place.
   * Without this, n references after n assignments take n * n steps.
   */
  skipUnrelatedNodes(walk: Pinned<Walk>, flow: FlowId): [FlowId, FlowId] | null {
    "use noinline";
    const reference = walk.reference;
    const file = reference.file;
    const bound = checkerBound(this, file);
    const item = bound.flow[flow];
    const flowId =
      item.kind === FlowKind.Assign || item.kind === FlowKind.Call || item.kind === FlowKind.ArrayMutation ? item.before : null;
    if (flowId === null) return null;
    const root = rootKey(reference.root);
    if (root === 0 || reference.unresolved !== 0 || this.task.file !== file) return null;
    const isAutomatic = this.isAutomaticType(walk.declared);
    if (this.flowMemo.runs.file !== file) this.indexFlowRuns(file);
    const runs = this.flowMemo.runs;
    let lastRelated: u32 = runs.index.nodesAbout(root, reference, flow)[0];
    if (isAutomatic) lastRelated = Math.max(lastRelated, runs.index.lastMutationAbout(root, flow));
    const position = runs.index.position.room[flow];
    const start = runs.index.nodes.room[position].runStart;
    const upToHere = subarray(runs.index.nodes.room, start, position + 1);
    let firstPassed: u32 = (start + (partitionPoint(upToHere, 0, upToHere.length, node => node.flow <= lastRelated) >>> 0)) >>> 0;
    if (firstPassed > position) return null;
    const call = this.findLastBusyCall(file, start, position);
    if (call !== null) {
      firstPassed = Math.max(firstPassed, (call + 1) >>> 0);
      if (firstPassed > position) return null;
    }
    const runs2 = this.flowMemo.runs;
    const first = runs2.index.nodes.room[firstPassed];
    const at = first.nextShared;
    let lastShared: FlowId = FLOW_ID_NONE;
    if (at < runs2.index.nodes.length) {
      const shared = runs2.index.nodes.room[at];
      if (first.nextShared <= position) lastShared = shared.flow;
    }
    walk.steps = saturatingAddU32(walk.steps, (position - firstPassed) >>> 0);
    const firstFlow = first.flow;
    const boundItem = bound.flow[firstFlow];
    const boundItemFlowId =
      boundItem.kind === FlowKind.Assign || boundItem.kind === FlowKind.Call || boundItem.kind === FlowKind.ArrayMutation
        ? boundItem.before
        : null;
    if (boundItemFlowId === null) return null;
    return [boundItemFlowId, lastShared];
  }

  /**
   * FOR SPEED. Follows a walk for a name from `flow`, a compound assignment to it, through the
   * earlier ones in its run and what leaves the name alone in between. Returns where it ends up,
   * how many compound assignments it passed, and how many nodes. Each of them takes the base
   * type of a literal type, as the one at `flow` does afterwards, so only the depth of the walk
   * depends on them. Without this, n references between n assignments `x += 1` take n * n steps.
   *
   * The outermost invocation of a walk passes shared nodes too, which every assignment in a
   * `try` block is: `sharedFlows` has no entry until an invocation returns, and the outermost one
   * returns last, so nothing looks up what it adds.
   */
  skipCompoundAssignments(walk: Pinned<Walk>, flow: FlowId, isOutermost: boolean): [FlowId, u32, u32] | null {
    "use noinline";
    const reference = walk.reference;
    const file = reference.file;
    const root = rootKey(reference.root);
    if (
      root === 0 ||
      reference.path.length !== 0 ||
      reference.unkeyed !== USIZE_MAX ||
      this.task.file !== file ||
      this.isAutomaticType(walk.declared)
    )
      return null;
    if (this.flowMemo.runs.file !== file) this.indexFlowRuns(file);
    const runs = this.flowMemo.runs;
    const result = searchBy(runs.index.assignments.all(), ([x2, x3, x4]) => {
      return orderOf(x2, root) || orderOf(x3, TEST_SUBJECTS_NO_PROPERTY) || orderOf(x4, flow);
    });
    if (!!(result instanceof ThrownUsize)) return null;
    let first: usize = runs.index.firstCompoundAssignment.room[result];
    if (first === result) return null;
    const position = runs.index.position.room[flow];
    if (!isOutermost) {
      const from = first;
      first += partitionPoint(
        runs.index.assignments.room,
        from,
        result,
        it => runs.index.nodes.room[runs.index.position.room[it[2]]].nextShared < position,
      );
      if (first === result) return null;
    }
    const start = runs.index.nodes.room[position].runStart;
    const busyCall = this.findLastBusyCall(file, start, position);
    const runs2 = this.flowMemo.runs;
    if (busyCall !== null) {
      const call = runs2.index.nodes.room[busyCall].flow;
      first += partitionPoint(runs2.index.assignments.room, first, result, it => it[2] < call);
    }
    const firstPassed = runs2.index.assignments.room[first][2];
    const x = checkerBound(this, file).flow[firstPassed];
    if (x.kind === FlowKind.Assign) {
      const before = x.before;
      if (first < result) return [before, (result - first) >>> 0, (position - runs2.index.position.room[firstPassed]) >>> 0];
    }
    return null;
  }

  /**
   * FOR SPEED. Returns what an earlier walk for the same reference found at `flow`. Only the depth
   * of the walk depends on the nodes that this one doesn't visit. Without this, n references
   * between n calls `a.push(x)` take n * n steps, and each step builds a union. So do n
   * references behind n tests of what they refer to.
   *
   * An invocation that isn't the outermost one of its walk may find a shared node in
   * `sharedFlows` and end there, at a lower depth and after fewer steps. See
   * `skipCompoundAssignments` and `Walk.mayBeTooDeep`.
   */
  evolvedArrayAt(walk: Pinned<Walk>, flow: FlowId, isOutermost: boolean): EvolvedArray | null {
    const reference = walk.reference;
    const root = rootKey(reference.root);
    const path = reference.pathKey();
    const key = reference.file;
    const known = this.flowMemo.evolvedArrays.lookUp([key, flow, root, path]);
    if (known === undefined) return null;
    const references = this.flowMemo.referencesOfKeptWalks;
    const at = known.reference;
    if (at < references.length && !references.room[at].eq(reference)) return null;
    const endsAsInTsgo = isOutermost || !known.passesSharedNode;
    const isExact = endsAsInTsgo && !known.mayBeTooDeep;
    const steps = endsAsInTsgo ? known.steps : 0;
    const applies =
      known.declared === walk.declared &&
      (isExact || !walk.isExact) &&
      (endsAsInTsgo || (!known.followsFinallyBlock && !walk.hasLeftFinallyBlock)) &&
      saturatingAddU32(walk.steps, steps) < MAX_STEPS;
    if (!applies || this.initialOf(walk) !== known.initial) return null;
    walk.steps = (walk.steps + steps) >>> 0;
    walk.hasLeftFinallyBlock ||= known.followsFinallyBlock;
    walk.mayBeTooDeep ||= !isExact;
    return known;
  }

  /** True if `walk` has `marks` and what it has found is final. */
  isFinalSoFar(walk: Pinned<Walk>): boolean {
    let holds: boolean = false;
    if (walk.marks !== null) {
      const marksOfWalk = this.marksOfWalk();
      const pair = walk.marks[0];
      const marksOfWalkPair = marksOfWalk[0];
      const walkPair = walk.marks[1];
      const pair2 = marksOfWalk[1];
      const pair3 = walk.marks[2];
      const pair4 = marksOfWalk[2];
      const pair5 = walk.marks[3];
      const pair6 = marksOfWalk[3];
      holds =
        pair[0] === marksOfWalkPair[0] &&
        pair[1] === marksOfWalkPair[1] &&
        walkPair[0] === pair2[0] &&
        walkPair[1] === pair2[1] &&
        walkPair[2] === pair2[2] &&
        pair3[0] === pair4[0] &&
        pair3[1] === pair4[1] &&
        pair5[0] === pair6[0] &&
        pair5[1] === pair6[1];
    }
    return (
      holds &&
      !this.relationTooComplex &&
      this.reliability === 0 &&
      this.inlineLevel === 0 &&
      this.flowMemo.typePredicatesInProgress.rows.keys.length === 0 &&
      this.flowAnalysisDisabled.length === 0
    );
  }

  marksOfWalk(): [[u64, u64], [u64, u64, u64], [u64, u64], [u64, u32]] {
    const memo = this.flowMemo;
    const reads = memo.readsOfTypesInLoops;
    const memoReads = memo.chainsAskedWhereTheyStand;
    const standIns = this.taints;
    const standIns2 = this.anySignatureReads;
    return [nonCacheableMark(this), interruptions(this), [reads, memoReads], [standIns, standIns2]];
  }

  /**
   * FOR SPEED. `at..end` are antecedents of one label, as indices of `Bound.flowEdges`. Returns
   * how many of those after the first are reached from it through nodes that leave the reference
   * alone, so the reference has the same type at them. Each statement of a `try` block is an
   * antecedent of the handler's label. Without this, n references in the handler of n statements
   * take n * n steps.
   */
  countAntecedentsWithTypeOf(walk: Pinned<Walk>, at: u32, end: u32): usize {
    "use noinline";
    const reference = walk.reference;
    const file = reference.file;
    const root = rootKey(reference.root);
    if (root === 0 || reference.unresolved !== 0 || this.task.file !== file || this.isAutomaticType(walk.declared)) return 0;
    if (this.flowMemo.runs.file !== file) this.indexFlowRuns(file);
    const runs = this.flowMemo.runs;
    const end2 = Math.min(runs.index.ascendingEdgesEnd.room[at], end);
    const all = checkerBound(this, file).edges(at, (end2 - at) >>> 0);
    if (!(all.length > 0 && all.length - 1 >= 1)) return 0;
    const edge = all[0];
    const later = subarray(all, 1);
    const nextRelated = runs.index.nodesAbout(root, reference, edge)[1];
    let count: usize = partitionPoint(later, 0, later.length, later => later < nextRelated);
    const position = runs.index.position.room[edge];
    const start = runs.index.nodes.room[position].runStart;
    if (count > 0) {
      // No call between `edge` and the last one counted may be busy.
      const last = this.flowMemo.runs.index.position.room[later[count - 1]];
      const lastBusyCall = this.findLastBusyCall(file, start, last);
      if (!(lastBusyCall === null || lastBusyCall <= position)) {
        let clear: usize = 0;
        let blocked: usize = count;
        while (blocked - clear > 1) {
          const middle = clear + Math.trunc((blocked - clear) / 2);
          const last = this.flowMemo.runs.index.position.room[later[middle - 1]];
          const lastBusyCall = this.findLastBusyCall(file, start, last);
          if (lastBusyCall === null || lastBusyCall <= position) clear = middle;
          else blocked = middle;
        }
        count = clear;
      }
    }
    return count;
  }

  /**
   * Returns the index of the last node in `start..=position` of `FlowRuns.nodes`, which are in
   * one run, that is a call not known to be idle.
   */
  findLastBusyCall(file: FileId, start: u32, position: u32): u32 | null {
    const bound = checkerBound(this, file);
    const memo = this.flowMemo;
    let at: u32 = position;
    let found: u32;
    for (;;) {
      const known = (memo.runs.lastBusyCall.room[at] ^ at) >>> 0;
      if (known !== at) {
        if (known === 0xffffffff) {
          found = known;
          break;
        }
        at = known;
        continue;
      }
      const flow = memo.runs.index.nodes.room[at].flow;
      if (bound.flow[flow].kind === FlowKind.Call && !memo.isIdleCall(file, flow)) {
        found = at;
        break;
      }
      if (at === start) {
        found = 0xffffffff;
        break;
      }
      at = (at - 1) >>> 0;
    }
    let at2: u32 = position;
    while (at2 !== found) {
      const at = at2;
      const old = memo.runs.lastBusyCall.room[at];
      memo.runs.lastBusyCall.room[at] = (found ^ at2) >>> 0;
      const known = (old ^ at2) >>> 0;
      if (known === 0xffffffff || (known === at2 && at2 === start)) break;
      at2 = known === at2 ? (at2 - 1) >>> 0 : known;
    }
    return found !== 0xffffffff ? found : null;
  }

  indexFlowRuns(file: FileId): void {
    "use noinline";
    const indexes = indexesOfParts(this, file);
    let index: Pinned<FlowRunsIndex>;
    if (indexes !== null) {
      const sharedIndexOfRuns = this.sharedIndexOfRuns(file, indexes.flow);
      index = ownedAgain(sharedIndexOfRuns, sharedIndexOfRuns.others);
    } else {
      const own = this.ownRuns ?? pinned(FlowRunsIndex.default());
      this.ownRuns = null;
      this.flowMemo.runs.file = null;
      index = this.createIndexOfRuns(file, own);
      if (index.position.length <= 0x10000) this.ownRuns = index;
    }
    const runs = this.flowMemo.runs;
    runs.file = file;
    runs.index = index;
    runs.lastBusyCall.length = 0;
    runs.lastBusyCall.resize(index.nodes.length, 0);
  }

  sharedIndexOfRuns(file: FileId, indexes: Pinned<FlowIndexes>): Pinned<FlowRunsIndex> {
    const create = (): Pinned<FlowRunsIndex> => this.createIndexOfRuns(file, FlowRunsIndex.default());
    makeOnce(indexes.runsAt, 0, () => create());
    return indexes.runsAt[0]!;
  }

  createIndexOfRuns(file: FileId, index: Pinned<FlowRunsIndex>): Pinned<FlowRunsIndex> {
    const trees = this.trees(file);
    const { hir, bound } = trees;
    index.clear();
    const { position, nodes, assignments, deepAssignments, firstCompoundAssignment, lengths } = index;
    const { computedKeyNodes, computedKeyNodesAboutNames, arrayMutations, ascendingEdgesEnd } = index;
    position.reserve(bound.flow.length);
    position.resize(bound.flow.length, 0xffffffff);
    const mark = this.idsInUse.mark();
    const isContinued = this.idsInUse.filled(bound.flow.length, 0);
    // The run of each node at first, then its index in `nodes`.
    const all = bound.flow;
    for (let i = 0; i < all.length; i++) {
      const node = all[i];
      if (!(node.kind === FlowKind.Assign || node.kind === FlowKind.Call || node.kind === FlowKind.ArrayMutation)) continue;
      const before = node.before;
      // A node that two nodes follow continues in the first one's run.
      let continues: boolean = before < i && position.room[before] !== 0xffffffff;
      if (continues) {
        continues = isContinued[before] === 0;
        isContinued[before] = 1;
      }
      if (!continues) lengths.push(0);
      const run = continues ? position.room[before] : (lengths.length - 1) >>> 0;
      position.room[i] = run;
      lengths.room[run] = (lengths.room[run] + 1) >>> 0;
      const flow = node as Flow;
      if (flow.kind === FlowKind.ArrayMutation) {
        const array = Checker.arrayOfMutation(hir, flow.expr);
        if (array !== null) {
          const about = pinned(new MutationSubjects(i >>> 0, arrayMutations, false));
          this.noteChain(trees, array, false, TEST_SUBJECTS_NO_PROPERTY, about);
          if (about.concernsAnything) about.mutations.push([0, i >>> 0]);
        }
      }
      const flow2 = node as Flow;
      if (flow2.kind !== FlowKind.Assign) continue;
      const target = flow2.target;
      if (target.kind === FlowTargetKind.Expr) {
        const pathOfPlainChain = this.pathOfPlainChain(trees, file, target.value);
        switch (pathOfPlainChain.kind) {
          case PlainChainKind.Path: {
            const path = pathOfPlainChain.value;
            deepAssignments.push([path, i >>> 0]);
            continue;
          }
          case PlainChainKind.MatchesNothing:
            continue;
          case PlainChainKind.No:
            break;
        }
      }
      const about = pinned(
        new AssignmentSubjects(
          /* node */ i >>> 0,
          assignments,
          /* ignoresProperty */ false,
          /* resolvesKey */ false,
          /* resolvesKeyForNames */ false,
        ),
      );
      let declared: PatId;
      switch (target.kind) {
        case FlowTargetKind.Expr:
          this.noteChain(trees, target.value, false, TEST_SUBJECTS_NO_PROPERTY, about);
          declared = PAT_ID_NONE;
          break;
        case FlowTargetKind.Var: {
          const d = target.value;
          declared = hir.varDecls[d].pat;
          break;
        }
        case FlowTargetKind.Pat:
          declared = target.value;
          break;
      }
      if (declared < bound.patSymbol.length) {
        const symbol = bound.patSymbol[declared];
        if (symbolIdIsSome(symbol)) about.add(rootKey({ kind: RootKind.Symbol, value: symbol }), TEST_SUBJECTS_NO_PROPERTY);
      }
      // `for (const k in x?.a)` concerns `x`.
      if (target.kind === FlowTargetKind.Var) {
        const d = target.value;
        const stmt = bound.varStmt[d];
        if (stmtIdIsSome(stmt)) {
          const parentOfStmt = bound.parentOfStmt(stmt);
          if (parentOfStmt.kind === ParentKind.Stmt) {
            const owner = parentOfStmt.value;
            const kind = hir.stmts[owner].kind;
            if (kind.kind === StmtKindTag.ForIn) {
              const { left, expr } = kind;
              if (left === stmt) {
                about.ignoresProperty = true;
                this.noteChain(trees, expr, false, TEST_SUBJECTS_NO_PROPERTY, about);
              }
            }
          }
        }
      }
      if (about.resolvesKey) computedKeyNodes.push(i >>> 0);
      if (about.resolvesKeyForNames) computedKeyNodesAboutNames.push(i >>> 0);
    }
    sortByU64(assignments.all(), ([root, first]) => {
      return numberOfPair(root, first);
    });
    sharedSortUnstable3<u64, u32>(deepAssignments.all());
    sharedSortUnstable3<u32, u32>(arrayMutations.all());
    let end: u32 = 0;
    const starts = this.idsInUse.filled(lengths.length, 0);
    const nextFree = lengths;
    for (let run = 0; run < starts.length; run++) {
      starts[run] = end;
      end = (end + lengths.room[run]) >>> 0;
      nextFree.room[run] = starts[run];
    }
    nodes.reserve(end);
    nodes.resize(end, new RunNode(0, 0, 0xffffffff));
    const positionAll = position.all();
    for (let i = 0; i < positionAll.length; i++) {
      const at = positionAll[i];
      if (at < nextFree.length) {
        const nextFreeAt = nextFree.room[at];
        nodes.room[nextFreeAt] = nodes.room[nextFreeAt].withFlow(i >>> 0);
        const at2 = nextFree.room[at];
        nodes.room[at2] = nodes.room[at2].withRunStart(starts[positionAll[i]]);
        const old = nextFree.room[at];
        nextFree.room[at] = (nextFree.room[at] + 1) >>> 0;
        positionAll[i] = old;
      }
    }
    const nodesEnd = nodes.length;
    for (let at = nodesEnd - 1; at >= 0; at--) {
      let x: u32;
      if (isShared(bound, nodes.room[at].flow)) {
        x = at >>> 0;
      } else {
        const at2 = at + 1;
        done2: {
          if (at2 < nodes.length) {
            const next = nodes.room[at2];
            if (next.runStart === nodes.room[at].runStart) {
              x = next.nextShared;
              break done2;
            }
          }
          x = 0xffffffff;
        }
      }
      nodes.room[at] = nodes.room[at].withNextShared(x);
    }
    const assignmentsEnd = assignments.length;
    firstCompoundAssignment.reserve(assignmentsEnd);
    for (let item = 0; item < assignmentsEnd; item++) firstCompoundAssignment.push(item);
    let followsCompoundAssignment: boolean = false;
    const end2 = assignments.length;
    for (let at = 0; at < end2; at++) {
      const [root, first, node] = assignments.room[at];
      let isCompound = first === TEST_SUBJECTS_NO_PROPERTY;
      if (isCompound) {
        const item = bound.flow[node];
        done: {
          if (item.kind === FlowKind.Assign && item.target.kind === FlowTargetKind.Expr) {
            const e = item.target.value;
            if (hir.exprs[e].kind.kind === ExprKindTag.Ident && bound.getAssignmentTargetKind(hir, e) === AssignmentKind.Compound) {
              isCompound = true;
              break done;
            }
          }
          isCompound = false;
        }
      }
      if (isCompound && followsCompoundAssignment) {
        const earlier = assignments.room[at - 1];
        const from = position.room[earlier[2]];
        const to = position.room[node];
        let holds: boolean = earlier[0] === root && from < to && nodes.room[from].runStart === nodes.room[to].runStart;
        if (holds) {
          const earlierNode = earlier[2];
          holds =
            partitionPoint(assignments.room, 0, assignments.length, ([x, givenX, x2]) => {
              return (orderOf(x, root) || orderOf(givenX, 0) || orderOf(x2, earlierNode)) <= 0;
            }) ===
            partitionPoint(assignments.room, 0, assignments.length, ([x, givenX, x2]) => {
              return (orderOf(x, root) || orderOf(givenX, 0) || orderOf(x2, node)) <= 0;
            });
        }
        if (holds) {
          const earlierNode = earlier[2];
          if (
            partitionPoint(computedKeyNodes.room, 0, computedKeyNodes.length, given => given <= earlierNode) ===
            partitionPoint(computedKeyNodes.room, 0, computedKeyNodes.length, given => given <= node)
          )
            firstCompoundAssignment.room[at] = firstCompoundAssignment.room[at - 1];
        }
      }
      followsCompoundAssignment = isCompound;
    }
    const edges = bound.flowEdges;
    ascendingEdgesEnd.reserve(edges.length);
    ascendingEdgesEnd.resize(edges.length, 0);
    const edgesEnd = edges.length;
    for (let at = edgesEnd - 1; at >= 0; at--) {
      const here = position.room[edges[at]];
      const at2 = at + 1;
      let x: u32;
      done: {
        if (at2 < edges.length) {
          const next = position.room[edges[at2]];
          if (here < next && next !== 0xffffffff && nodes.room[here].runStart === nodes.room[next].runStart) {
            x = ascendingEdgesEnd.room[at + 1];
            break done;
          }
        }
        x = ((at >>> 0) + 1) >>> 0;
      }
      ascendingEdgesEnd.room[at] = x;
    }
    this.idsInUse.release(mark);
    return index;
  }

  /**
   * FOR SPEED. Follows a walk from `before`, the antecedent of the idle call `flow`, through the
   * idle calls that only one node follows. Returns where it ends up and how many calls it
   * passed. Idle calls don't affect any walk. Each reference in n consecutive call statements
   * walks back through the ones before it. To keep that from taking n * n steps, the result is
   * cached at the call where a long run was entered, and the next walk enters right after that
   * call.
   */
  beforeIdleCalls(file: FileId, flow: FlowId, before: FlowId): [FlowId, u32] {
    const bound = checkerBound(this, file);
    const memo = this.flowMemo;
    let at: FlowId = before;
    let passed: u32 = 0;
    for (;;) {
      const item = bound.flow[at];
      if (item.kind !== FlowKind.Call) break;
      const before = item.before;
      if (!memo.isIdleCall(file, at)) break;
      if (bound.isShared(at)) break;
      // An idle call may have appeared since at the node where a cached run ended.
      let lhs: u32;
      let lhs2: u32;
      done: {
        if (at < memo.idleRuns.length) {
          const arrivedAt = memo.idleRuns.room[at][0];
          const more = memo.idleRuns.room[at][1];
          if (more !== 0) {
            lhs = arrivedAt;
            lhs2 = (((passed + 1) >>> 0) + more) >>> 0;
            break done;
          }
        }
        lhs = before;
        lhs2 = (passed + 1) >>> 0;
      }
      at = lhs;
      passed = lhs2;
    }
    if (passed > LONG) {
      if (memo.idleRuns.length === 0) memo.idleRuns.resize(bound.flow.length, [0, 0]);
      memo.idleRuns.room[flow] = [at, passed];
    }
    return [at, passed];
  }

  /**
   * Records that `effectsSignatures` has an entry for the flow node `flow`'s call. `isIdle`
   * means the entry is `null`.
   */
  noteSettledCall(file: FileId, flow: FlowId, isIdle: boolean): void {
    "use noinline";
    // Nearly all walks are in the task's file.
    if (this.task.file !== file) return;
    const words = Math.trunc(checkerBound(this, file).flow.length / 64) + 1;
    const memo = this.flowMemo;
    if (memo.settledCallsOf !== file) {
      memo.settledCallsOf = file;
      memo.settledCalls.length = 0;
      memo.settledCalls.resize(words, [0n, 0n]);
      const statements = memo.idleCallStatementsInFront.length;
      fillWithZeros(memo.idleCallStatementsInFront, statements);
      memo.idleRuns.length = 0;
      memo.runs.file = null;
      memo.dominators.file = null;
    }
    const word = Math.trunc(flow / 64);
    const bit = wrapU64(1n << u64(flow % 64));
    memo.settledCalls.room[word] = [memo.settledCalls.room[word][0] | bit, memo.settledCalls.room[word][1]];
    if (isIdle) memo.settledCalls.room[word] = [memo.settledCalls.room[word][0], memo.settledCalls.room[word][1] | bit];
  }

  /**
   * `requiredResolution` is set if the result is only as cacheable as the call's resolution,
   * which tracks that itself.
   */
  effectsSignatureUncached(file: FileId, call: ExprId, requiredResolution: Ref<boolean>): SigId | null {
    const hir = checkerHir(this, file);
    const kind = hir.exprs[call].kind;
    if (kind.kind !== ExprKindTag.Call) return null;
    const c = kind.value;
    const callee = hir.calls[c].callee;
    // "A call expression parented by an expression statement is a potential assertion. Other
    // call expressions are potential type predicate function calls."
    let funcType: TypeId;
    if (this.isExpressionStatement(file, call)) {
      const explicitType = this.explicitType(file, callee, null);
      if (explicitType === null) return null;
      funcType = explicitType;
    } else {
      if (hir.exprs[callee].kind.kind === ExprKindTag.Super) return null;
      // `checkNonNullType(getOptionalExpressionType(..))`, `checkNonNullExpression`
      const ty = chainReceiver(this, file, callee, hir.calls[c].chain)[0];
      funcType = checkNonNullType(this, file, callee, ty);
    }
    return this.effectsSignatureOfFunctionType(file, call, funcType, requiredResolution);
  }

  /** `node.Parent.Kind == KindExpressionStatement` */
  isExpressionStatement(file: FileId, e: ExprId): boolean {
    const hir = checkerHir(this, file);
    const bound = checkerBound(this, file);
    const parentOfExpr = bound.parentOfExpr(e);
    let statement: StmtId;
    if (parentOfExpr.kind === ParentKind.Stmt) {
      statement = parentOfExpr.value;
    } else {
      if (parentOfExpr.kind === ParentKind.None)
        return hir.withKind(hir.parent(hir.node<ExprId>(e, exprIdToNode))) === Kind.ExpressionStatement;
      statement = STMT_ID_NONE;
    }
    return (
      stmtIdIsSome(statement) &&
      !isParenthesized(hir, e) &&
      hir.stmts[statement].kind.kind === StmtKindTag.Expr &&
      !bound.isHeadOfFor(hir, statement)
    );
  }

  /** The end of `getEffectsSignature`, once it has `funcType`. */
  effectsSignatureOfFunctionType(file: FileId, call: ExprId, funcType: TypeId, requiredResolution: Ref<boolean>): SigId | null {
    const sigs = signatures(this, funcType, false);
    const all = listDeref<SigId>(sigs);
    let sig: SigId;
    done: {
      if (all.length === 1) {
        const only = all[0];
        if (listDeref<TypeId>(sigTypeParams(this, only)).length === 0) {
          sig = only;
          break done;
        }
      }
      if (!listDeref<SigId>(sigs).some(x => this.hasTypePredicateOrNeverReturnType(x))) return null;
      requiredResolution.value = true;
      const resolvedEffectsSignature = this.resolvedEffectsSignature(file, call);
      if (resolvedEffectsSignature === null) return null;
      sig = resolvedEffectsSignature;
    }
    return this.hasTypePredicateOrNeverReturnType(sig) ? sig : null;
  }

  /** `hasTypePredicateOrNeverReturnType` */
  hasTypePredicateOrNeverReturnType(sig: SigId): boolean {
    if (sigPredicate(this, sig) !== null) return true;
    const decl = sigDecl(this, sig);
    if (decl === null) return false;
    const [file, func] = decl;
    // `getReturnTypeFromAnnotation`
    const ret = checkerHir(this, file).fns[func].ret;
    if (!typeNodeIdIsSome(ret)) return false;
    const kind = checkerHir(this, file).types[ret].kind;
    const holds =
      kind.kind === TypeNodeKindTag.Predicate
        ? false
        : kind.kind === TypeNodeKindTag.Keyword
          ? kind.value === Keyword.Never
          : typeIdIsNever(typeFromNode(this, file, ret));
    return holds;
  }

  narrowByAssertion(reference: Pinned<Reference>, ty: TypeId, call: ExprId): TypeId {
    const file = reference.file;
    const sig = this.effectsSignature(file, call);
    if (sig === null) return ty;
    const hir = checkerHir(this, file);
    const kind = hir.exprs[call].kind;
    if (kind.kind !== ExprKindTag.Call) return ty;
    const c = kind.value;
    const predicate = sigPredicate(this, sig);
    if (predicate !== null && predicate.asserts) {
      // A generic assertion has to be resolved to know what it asserts.
      let predicate2: Predicate;
      if (listDeref<TypeId>(sigTypeParams(this, sig)).length === 0) {
        predicate2 = predicate;
      } else {
        const s = this.resolvedEffectsSignature(file, call);
        const p = s !== null ? sigPredicate(this, s) : null;
        if (p !== null) predicate2 = p;
        else return ty;
      }
      return this.applyPredicate(reference, ty, sig, predicate2, c, true);
    }
    return ty;
  }

  /** `isReachableFlowNode` */
  isReachable(file: FileId, flow: FlowId): boolean {
    "use inline";
    const reachable = this.isReachableWorker(file, flow, pinned(new Vec<[u32, u32]>()));
    this.lastFlowNode = [file, flow, reachable];
    return reachable;
  }

  /** `isReachableFlowNodeWorker` */
  isReachableWorker(file: FileId, flow: FlowId, reduced: Pinned<Vec<[FlowId, FlowId]>>): boolean {
    const bound = checkerBound(this, file);
    // TypeScript calls itself at a shared node and stores the result. A function with 30,000
    // statements has that many in a row, so here these invocations wait in a list, outermost
    // first.
    const shared = this.sharedOnTheWay;
    const base = shared.length;
    // The type at a compound assignment asks at each assignment on its way back: each walk starts one node in front of the last one and passes the same nodes again: the cube of their number, all told.
    const x = bound.flowDepth >= IS_REACHABLE_WORKER_LONG_WALK;
    let firstLabel: u32;
    if (x) {
      const all = reduced.all();
      let best: u32 | null = null;
      let top: u32 | null = null;
      for (const [item] of all) {
        if (top === null || orderOf(item, top) < 0) {
          best = item;
          top = item;
        }
      }
      firstLabel = best ?? 0xffffffff;
    } else {
      firstLabel = 0;
    }
    let reachable: boolean;
    outer: for (;;) {
      if (file === this.lastFlowNode[0] && flow === this.lastFlowNode[1]) {
        reachable = this.lastFlowNode[2];
        break;
      }
      if (flow < firstLabel || isShared(bound, flow)) {
        const cachedReachable = this.p.flowNodeReachable.get(this.task, [file, flow]);
        if (cachedReachable !== null) {
          reachable = cachedReachable;
          break;
        }
        shared.push([flow, this.beginMemoizable()]);
      }
      const item = bound.flow[flow];
      switch (item.kind) {
        case FlowKind.Unreachable:
          reachable = false;
          break outer;
        case FlowKind.Start:
        case FlowKind.StartInvoked:
          reachable = true;
          break outer;
        case FlowKind.Assign:
          flow = item.before;
          break;
        case FlowKind.Cond:
          flow = item.before;
          break;
        case FlowKind.ArrayMutation:
          flow = item.before;
          break;
        case FlowKind.Call: {
          const { before, call } = item;
          if (!this.flowMemo.isIdleCall(file, flow)) {
            const [sig, isCached] = this.effectsSignatureAndIsCached(file, call);
            if (isCached) this.noteSettledCall(file, flow, sig === null);
            if (sig !== null) {
              if (this.assertsFalseExpression(file, call, sig) || typeIdIsNever(sigReturn(this, sig))) {
                reachable = false;
                break outer;
              }
            }
          }
          flow = before;
          break;
        }
        case FlowKind.Switch: {
          const { before, stmt } = item;
          if (item.from === FLOW_NO_CLAUSE && this.isExhaustiveSwitch(file, stmt)) {
            reachable = false;
            break outer;
          }
          flow = before;
          break;
        }
        case FlowKind.Reduce: {
          const { before, label, instead } = item;
          if (isStackLow(this)) {
            reachable = true;
            break outer;
          }
          // "Cache is unreliable once we start adjusting labels"
          this.lastFlowNode = [this.lastFlowNode[0], FLOW_ID_NONE, this.lastFlowNode[2]];
          reduced.push([label, instead]);
          const reachable2 = this.isReachableWorker(file, before, reduced);
          if (reduced.length > 0) reduced.pop();
          reachable = reachable2;
          break outer;
        }
        case FlowKind.Label:
          // One native frame per label. With `allowUnreachableCode: true` no earlier
          // statement has filled the cache.
          if (isStackLow(this)) {
            reachable = true;
            break outer;
          }
          reachable = branchLabelAntecedents(bound, flow, reduced.all()).some(x => this.isReachableWorker(file, x, reduced));
          break outer;
        case FlowKind.Loop: {
          const all = bound.edges(item.start, item.len);
          if (all.length > 0) {
            const entry = all[0];
            flow = entry;
          } else {
            reachable = false;
            break outer;
          }
          break;
        }
      }
    }
    while (shared.length > base) {
      const [flow, begun] = shared.pop();
      if (this.endMemoizable(begun) !== null) this.p.flowNodeReachable.rewrite(this.task, [file, flow], reachable);
    }
    return reachable;
  }

  /** `isPostSuperFlowNode` */
  isPostSuper(file: FileId, flow: FlowId, reduced: Pinned<Vec<[FlowId, FlowId]>>): boolean {
    const hir = checkerHir(this, file);
    const bound = checkerBound(this, file);
    // The shared nodes passed so far, which get the result stored. See `isReachableWorker`.
    const shared = pinned(new Vec<u32>(64));
    let isPostSuper: boolean;
    outer: for (;;) {
      if (bound.isShared(flow)) {
        const cachedPostSuper = this.flowMemo.flowNodePostSuper.lookUp([file, flow]);
        if (cachedPostSuper !== undefined) {
          isPostSuper = cachedPostSuper;
          break;
        }
        shared.push(flow);
      }
      const item = bound.flow[flow];
      switch (item.kind) {
        case FlowKind.Unreachable:
          // Unreachable nodes are skipped.
          isPostSuper = true;
          break outer;
        case FlowKind.Start:
        case FlowKind.StartInvoked:
          isPostSuper = false;
          break outer;
        case FlowKind.Assign:
          flow = item.before;
          break;
        case FlowKind.Cond:
          flow = item.before;
          break;
        case FlowKind.ArrayMutation:
          flow = item.before;
          break;
        case FlowKind.Switch:
          flow = item.before;
          break;
        case FlowKind.Call: {
          const { before, call } = item;
          const kind = hir.exprs[call].kind;
          if (kind.kind === ExprKindTag.Call && hir.exprs[hir.calls[kind.value].callee].kind.kind === ExprKindTag.Super) {
            isPostSuper = true;
            break outer;
          }
          flow = before;
          break;
        }
        case FlowKind.Reduce: {
          if (isStackLow(this)) {
            // One native frame per label from here on.
            isPostSuper = true;
            break outer;
          }
          const before = item.before;
          reduced.push([item.label, item.instead]);
          const isPostSuper2 = this.isPostSuper(file, before, reduced);
          if (reduced.length > 0) reduced.pop();
          isPostSuper = isPostSuper2;
          break outer;
        }
        case FlowKind.Label:
          if (isStackLow(this)) {
            isPostSuper = true;
            break outer;
          }
          isPostSuper = branchLabelAntecedents(bound, flow, reduced.all()).every(x => this.isPostSuper(file, x, reduced));
          break outer;
        case FlowKind.Loop: {
          const all = bound.edges(item.start, item.len);
          if (all.length > 0) {
            const entry = all[0];
            flow = entry;
          } else {
            isPostSuper = true;
            break outer;
          }
          break;
        }
      }
    }
    for (const flow of shared.all()) this.flowMemo.flowNodePostSuper.insert([file, flow], isPostSuper);
    return isPostSuper;
  }

  /**
   * `checkExpressionCached`. Returns `e`'s type, computed with an empty `flowLoopStack` and an
   * empty `flowTypeCache`. Only its callers read `links.resolvedType`, each once.
   * `checkExpression` computes the type again.
   */
  typeOfExprOutsideLoops(file: FileId, e: ExprId): TypeId {
    "use inline";
    return this.outsideFlowLoops(c => typeOfExpr(c, file, e));
  }

  /**
   * Runs `compute` with an empty `flowLoopStack` and an empty `flowTypeCache`, as in
   * `checkExpressionCached`.
   */
  outsideFlowLoops<R>(compute: (a: Checker) => R): R {
    if (this.flowLoops.length === 0) return this.withEmptyFlowTypeCache(() => compute(this));
    const loops = pinned(this.flowLoops.taken());
    const result = this.withEmptyFlowTypeCache(() => compute(this));
    this.flowLoops.become(loops);
    return result;
  }

  private withEmptyFlowTypeCache<R>(compute: () => R): R {
    "use inline";
    const { flowTypeCache, flowTypeCacheDepth, spareFlowTypeCaches: spare } = this;
    const empty =
      spare.length > 0 ? spare.pop() : pinned(HashMap.default2<[FileId, ExprId], TypeId, typeof OfFileIdAndExprId>(OfFileIdAndExprId));
    this.flowTypeCache = empty;
    this.flowTypeCacheDepth = this.stack.length;
    const result = compute();
    this.flowTypeCache = flowTypeCache;
    this.flowTypeCacheDepth = flowTypeCacheDepth;
    empty.clear();
    spare.push(empty);
    return result;
  }

  private pushFlowLoop(flow: FlowId, walk: Pinned<Walk>, initial: TypeId, entry: TypeId): void {
    const { reference, declared } = walk;
    const depth = this.stack.length;
    this.flowLoops.pushAgain(
      () => new FlowLoop(flow, reference.clone(), declared, initial, entry, depth),
      loop => {
        loop.reference.copyFrom(reference);
        loop.set(flow, declared, initial, entry, depth);
      },
    );
  }

  /** `isExhaustiveSwitchStatement` */
  isExhaustiveSwitch(file: FileId, stmt: StmtId): boolean {
    const links2 = this.flowMemo.switchStatementLinks.getOrInsertWith([file, stmt], () => SwitchStatementLinks.default());
    const state = links2.exhaustiveState;
    if (state === ExhaustiveState.Unknown) {
      links2.exhaustiveState = ExhaustiveState.Computing;
    } else {
      if (state === ExhaustiveState.Computing) {
        // "Resolve circularity to false"
        links2.exhaustiveState = ExhaustiveState.False;
        return false;
      }
      return (state as ExhaustiveState) === ExhaustiveState.True;
    }
    const depth = this.stack.length;
    this.flowMemo.exhaustiveStatesComputing.push(depth);
    const isExhaustive = this.computeExhaustiveSwitchStatement(file, stmt);
    if (this.flowMemo.exhaustiveStatesComputing.length > 0) this.flowMemo.exhaustiveStatesComputing.pop();
    const links4 = this.flowMemo.switchStatementLinks.getOrInsertWith([file, stmt], () => SwitchStatementLinks.default());
    if (links4.exhaustiveState === ExhaustiveState.Computing)
      links4.exhaustiveState =
        isExhaustive !== null && isExhaustive
          ? ExhaustiveState.True
          : isExhaustive !== null && !isExhaustive
            ? ExhaustiveState.False
            : ExhaustiveState.Unknown;
    return (links4.exhaustiveState as ExhaustiveState) === ExhaustiveState.True;
  }

  /**
   * `computeExhaustiveSwitchStatement`. True if the cases cover every possible value of the
   * `switch` expression. Returns `null` if a query was rejected, which never happens in tsgo.
   */
  computeExhaustiveSwitchStatement(file: FileId, stmt: StmtId): boolean | null {
    const hir = checkerHir(this, file);
    const kind = hir.stmts[stmt].kind;
    if (kind.kind !== StmtKindTag.Switch) return false;
    const { expr, cases } = kind;
    const kind2 = hir.exprs[expr].kind;
    if (kind2.kind === ExprKindTag.Unary && kind2.op === UnOp.Typeof) {
      const operand = kind2.operand;
      if (!isParenthesized(hir, expr)) {
        const witnesses = this.switchTypeofWitnesses(file, cases);
        if (witnesses === null) return false;
        const ty = this.typeOfExprOutsideLoops(file, operand);
        const ty2 = baseConstraintOf(this, ty) ?? ty;
        if (ty2 === TYPE_ID_BLANK) return null;
        const notEqual = notEqualFactsFromTypeofSwitch(witnesses.all(), 0, 0);
        // A type that can be anything is covered by all possible `typeof` results.
        if (hasAnyFlag(this, ty2) || ty2 === TYPE_ID_UNKNOWN) return (ALL_TYPEOF_NE & notEqual) === ALL_TYPEOF_NE;
        // `someType` tests `never` itself, which has no facts: the condition holds vacuously.
        if (typeIdIsNever(ty2)) return notEqual !== 0;
        const parts = check_Parts(this, ty2);
        return !parts.some(x => this.typeFacts(x, notEqual) === notEqual);
      }
    }
    const ty = this.typeOfExprOutsideLoops(file, expr);
    if (ty === TYPE_ID_BLANK) return null;
    const ty2 = baseConstraintOf(this, ty) ?? ty;
    // `isLiteralType`
    if (!isEveryTypeUnit(this, ty2)) return false;
    const switchTypes = this.getSwitchClauseTypes(file, stmt);
    if (switchTypes.it.value.includes(TYPE_ID_BLANK)) return null;
    if (switchTypes.it.value.length === 0 || switchTypes.it.value.some(x => !check_IsUnit(this, x) && !typeIdIsNever(x))) return false;
    // `eachTypeContainedIn`: by type identity, not by comparability.
    if (switchTypes.it.value.length < 16) {
      return everyType(this, ty2, (c, m) => {
        const freshness = withFreshness(c, m, false);
        return switchTypes.it.value.includes(freshness);
      });
    }
    const all = switchTypes.it.value;
    const set = pinned(HashSet.default2<TypeId, typeof OfTypesTypeId>(OfTypesTypeId));
    for (const value of all) set.insert(value);
    return everyType(this, ty2, (c, m) => {
      const typesTypeId = withFreshness(c, m, false);
      return set.has(typesTypeId);
    });
  }

  /**
   * `isInCompoundLikeAssignment`: `x = x + 1` is `x += 1` expanded, and a `0` isn't assumed to
   * keep its literal type.
   */
  isInCompoundLikeAssignment(file: FileId, target: ExprId): boolean {
    const hir = checkerHir(this, file);
    // `IsAssignmentExpression(target, excludeCompoundAssignment)`
    const assignmentTarget = checkerBound(this, file).getAssignmentTarget(hir, target);
    if (!(assignmentTarget !== null && assignmentTarget.kind === AssignmentTargetKind.Assign && assignmentTarget.value === 255))
      return false;
    // `GetAssignmentTarget` passes no binary expression on its way to the one it returns.
    const parent = hir.parent(hir.node<ExprId>(target, exprIdToNode));
    const data = hir.data(hir.findAncestorKind(parent, Kind.BinaryExpression));
    if (data.kind !== NodeDataKind.Expr) return false;
    const assignment = data.value;
    const kind = hir.exprs[assignment].kind;
    if (kind.kind === ExprKindTag.Assign) {
      const value = kind.value;
      const kind2 = hir.exprs[value].kind;
      if (
        kind2.kind === ExprKindTag.Binary &&
        (kind2.op === BinOp.Add ||
          kind2.op === BinOp.Sub ||
          kind2.op === BinOp.Mul ||
          kind2.op === BinOp.Div ||
          kind2.op === BinOp.Rem ||
          kind2.op === BinOp.Pow ||
          kind2.op === BinOp.Shl ||
          kind2.op === BinOp.Shr ||
          kind2.op === BinOp.UShr)
      )
        return true;
    }
    // `isCompoundLikeAssignment`, `isShiftOperatorOrHigher`
    return false;
  }

  /** `getTypePredicateFromBody`: `x => x.kind === "a"` is a type guard without declaring one. */
  inferredPredicate(file: FileId, func: FnId): Predicate | null {
    const written = checkerHir(this, file).fns[func];
    if ((written.flags & (FLAGS_ASYNC | FLAGS_GENERATOR)) !== 0 || written.params.isEmpty()) return null;
    const cachedPredicate = this.p.typePredicatesFromBody.lookUp(this.task, [file, func]);
    if (cachedPredicate !== undefined) return cachedPredicate;
    const returnedExpressionOfTypeGuard = this.returnedExpressionOfTypeGuard(file, func);
    if (returnedExpressionOfTypeGuard === null) return null;
    const [body, before] = returnedExpressionOfTypeGuard;
    // `getTypePredicateOfSignature` tests `sig.resolvedReturnType`. In a file that's checked later, another task may have

    // resolved it.
    const current = this.task.file;
    const get2 = this.p.fnReturnTypes.get(this.task, [file, func]);
    if (get2 !== null) {
      const known = get2[0];
      if (!checkerIsBoolean(this, known) && current !== null && isCheckedNoLaterThan(this, file, current)) return null;
    }
    // `sig.resolvedTypePredicate = c.noTypePredicate // avoid infinite loop`. A condition
    // evaluated below may call this function.
    const inProgress = this.flowMemo.typePredicatesInProgress;
    const x = inProgress.lookUp([file, func]);
    if (x !== undefined) {
      const height = x;
      closeCycleAbove(this, height);
      return null;
    }
    const at = innermostInFlight(this, { kind: QueryKind.Return, first: file, second: func });
    if (at !== null && (at < this.resolutionStart || isBelowStaleResolution(this, at))) this.checkedForPredicates.insert([file, func]);
    this.resolveReturnTypeBeforePredicate(file, func);
    const height = this.stack.length;
    this.flowMemo.typePredicatesInProgress.insert([file, func], height);
    this.predicateFloors.push(height);
    const runMemoizable: [Predicate | null, Stored | null] = this.runMemoizable((c: Checker) =>
      c.checkIfExpressionRefinesAnyParameter(file, func, body, before),
    );
    const predicate: Predicate | null = runMemoizable[0];
    const stored: Stored | null = runMemoizable[1];
    this.predicateFloors.length > 0 ? this.predicateFloors.pop() : null;
    this.flowMemo.typePredicatesInProgress.delete([file, func]);
    if (stored !== null) this.p.typePredicatesFromBody.insert(this.task, [file, func], predicate, stored);
    return predicate;
  }

  resolveReturnTypeBeforePredicate(file: FileId, func: FnId): void {
    if (
      isHalfOfStackOfRingsInUse(this) &&
      takesContext(this, file, func) === null &&
      !isInFlight(this, { kind: QueryKind.Return, first: file, second: func })
    ) {
      if (this.lacksStackOfRings) {
        returnTypeOfFn(this, file, func);
        return;
      }
      this.returnsBeforePredicates.push(this.stack.length);
      returnTypeOfFn(this, file, func);
      this.returnsBeforePredicates.length > 0 ? this.returnsBeforePredicates.pop() : null;
    }
  }

  /**
   * True if every later `inferredPredicate` call for `func` returns the same result without
   * computing anything.
   */
  isInferredPredicateSettled(file: FileId, func: FnId): boolean {
    const written = checkerHir(this, file).fns[func];
    if ((written.flags & (FLAGS_ASYNC | FLAGS_GENERATOR)) !== 0 || written.params.isEmpty()) return true;
    const isStored = this.p.typePredicatesFromBody.lookUp(this.task, [file, func]) !== undefined;
    if (isStored) {
      return !this.flowMemo.typePredicatesInProgress.has([file, func]);
    }
    return this.returnedExpressionOfTypeGuard(file, func) === null;
  }

  /**
   * Runs the syntax checks at the start of `getTypePredicateFromBody`. Returns the only
   * expression that `func` returns and the flow node at that point, which is `NONE` for the
   * start of the function. Returns `null` if the syntax rules out a type predicate.
   */
  returnedExpressionOfTypeGuard(file: FileId, func: FnId): [ExprId, FlowId] | null {
    const hir = checkerHir(this, file);
    const bound = checkerBound(this, file);
    const f = hir.fns[func];
    if ((f.flags & (FLAGS_ASYNC | FLAGS_GENERATOR)) !== 0 || f.params.isEmpty()) return null;
    const kind = f.kind;
    if (!(kind === FnKind.Arrow || kind === FnKind.Expr || kind === FnKind.Decl || kind === FnKind.Method)) return null;
    const info = bound.fns[func];
    const body = f.body;
    let exprId: [ExprId, FlowId];
    switch (body.kind) {
      case FnBodyKind.Expr:
        exprId = [body.value, FLOW_ID_NONE];
        break;
      case FnBodyKind.Block: {
        const range = info.returns.range();
        const all = bound.ids;
        const [from, to] = range;
        let returns = subarray(all, from, to);
        const left = returns;
        if (left.length > 0) returns = subarray(left, 1);
        const only = left.length > 0 ? left[0] : null;
        const left2 = returns;
        if (left2.length > 0) returns = subarray(left2, 1);
        if (!(only !== null && left2.length === 0)) return null;
        const kind = hir.stmts[only].kind;
        if (kind.kind !== StmtKindTag.Return) return null;
        const e = kind.value;
        if (exprIdIsNone(e)) return null;
        // `checkIfExpressionRefinesParameter`: the flow node of the `return` applies to its
        // direct operand. A parenthesized condition is treated as if nothing preceded it.
        const lacksFlowNode = isParenthesized(hir, e) && bound.flowOfExpr(e) === UNREACHABLE;
        exprId = [e, lacksFlowNode ? FLOW_ID_NONE : bound.flowOfStmt(only)];
        break;
      }
      case FnBodyKind.None:
        return null;
    }
    return exprId;
  }

  /**
   * `checkExpressionCached(e)`, where `e` may be the body that `getReturnTypeFromBody` is
   * checking for `contextuallyCheckFunctionExpressionOrObjectLiteralMethod`, which doesn't push
   * a type resolution. `checkExpression` has no re-entrancy guard, so `e` is checked again, and
   * the first in-progress resolution it reaches closes the cycle. From then on
   * `links.resolvedType` has the result, for `getReturnTypeOfSignature` too, while the first
   * check is still in progress.
   */
  checkExpressionCachedAgain(file: FileId, e: ExprId): TypeId {
    const q: Query = { kind: QueryKind.Expr, first: file, second: e };
    const from = Math.min(this.resolutionStart, this.stack.length);
    const first = innermostInFlight(this, q);
    if (!(first !== null && first >= from)) return typeOfExpr(this, file, e);
    const raw = provisional(this, q);
    if (raw !== null) return int(raw & 0xffffffffn);
    const height = this.stack.length;
    const rechecksAt = this.rechecksAt;
    this.rechecksAt = height;
    const ty = checkExpressionEx(this, file, e, 0);
    this.rechecksAt = rechecksAt;
    // Valid until the first check ends. A hit taints what computing it again would.
    const entry = new Provisional(
      /* raw */ u64(ty),
      /* depth */ first >>> 0,
      /* from */ ((first >>> 0) + 1) >>> 0,
      height,
      /* eventBits */ 1,
      this.frames.room[first].serial,
    );
    this.provisional.insert(q, entry);
    return ty;
  }

  /** `checkIfExpressionRefinesAnyParameter`, and `functionHasImplicitReturn` before it. */
  checkIfExpressionRefinesAnyParameter(file: FileId, func: FnId, body: ExprId, before: FlowId): Predicate | null {
    const hir = checkerHir(this, file);
    const bound = checkerBound(this, file);
    const f = hir.fns[func];
    const info = bound.fns[func];
    if (flowIdIsSome(info.end) && info.end !== UNREACHABLE && this.isReachable(file, info.end)) return null;
    const returned = this.checkExpressionCachedAgain(file, body);
    if (!checkerIsBoolean(this, returned)) return null;
    // `fn.Parameters()` includes a `this` parameter. `signature.parameters` and a call's
    // arguments don't, but `parameterIndex` counts it anyway.
    const this_ = paramIdSome(f.thisParam);
    const all: Lasting<u32[]> = this_ !== null ? [this_] : [];
    const from = f.params.start;
    const end = (f.params.start + f.params.len) >>> 0;
    let count = 0;
    const allCount = all.length;
    const count2 = allCount + (end - from);
    for (let i = 0; i < count2; i++) {
      const i2 = count++;
      const p = i < allCount ? all[i] : paramIdFrom(from + (i - allCount));
      const param = hir.params[p];
      const declared = p === f.thisParam ? typeOfThisParameter(this, file, func) : typeOfParam(this, file, p);
      const kind = hir.pats[param.pat].kind;
      if (kind.kind !== PatKindTag.Ident) continue;
      const name = kind.value;
      const symbol = bound.patSymbol[param.pat];
      // `x is true` isn't useful.
      if (checkerIsBoolean(this, declared) || this.isSymbolAssigned(file, symbol) || (param.flags & FLAGS_REST) !== 0) continue;
      // `checkIfExpressionRefinesParameter`
      const root: Root = { kind: RootKind.Symbol, value: symbol };
      const node = hir.node<PatId>(param.pat, patIdToNode);
      const reference = pinned(Reference.synthetic(file, root, new Records<Step>(128), node));
      const outer = this.walkDeclared;
      this.walkDeclared = declared;
      const whenTrue = this.paramTypeAfterTest(reference, declared, declared, before, body, true);
      // It has to be "if and only if": nothing of the narrowed type may fail the test.
      const leftover =
        whenTrue === declared ? whenTrue : reduced(this, this.paramTypeAfterTest(reference, declared, whenTrue, before, body, false));
      this.walkDeclared = outer;
      // Nothing says what an undeclared class makes, so nothing says what is left without it.
      const isOfUndeclaredClass = whenTrue === TYPE_ID_ANY && lacksBunTypes(this);
      // `x is never` is a type guard like any other, unless the empty result depends on an
      // unresolved type.
      if (whenTrue === declared || !(typeIdIsNever(leftover) || isOfUndeclaredClass)) continue;
      return new Predicate(/* param */ i2, name, /* ty */ whenTrue, /* asserts */ false);
    }
    return null;
  }

  /**
   * `getFlowTypeOfReference` for a parameter declared as `declared` whose type is `initial` at
   * the start of its function, after the condition `test`, which is evaluated at `before`
   * (`NONE` means the start of the function) with the outcome `sense`.
   */
  paramTypeAfterTest(
    reference: Pinned<Reference>,
    declared: TypeId,
    initial: TypeId,
    before: FlowId,
    test: ExprId,
    sense: boolean,
  ): TypeId {
    const file = reference.file;
    if (this.flowAnalysisDisabled.all().includes(file)) return TYPE_ID_ERROR;
    this.flowInvocationCount = wrapU64(this.flowInvocationCount + 1n);
    let start: TypeId;
    if (flowIdIsNone(before)) {
      start = initial;
    } else {
      const walk = pinned(Walk.new(reference.clone(), declared, initial, { kind: CrossingKind.No }));
      // The invocation of `getTypeAtFlowNode` for the synthesized condition is in progress.
      walk.depth = 1;
      walk.isExact = true;
      const ty = this.flowType(walk, before).ty;
      if (walk.tooDeep) {
        this.disableFlowAnalysis(reference.file);
        this.reportFlowControlError(reference);
        return TYPE_ID_ERROR;
      }
      if (walk.steps >= MAX_STEPS) start = declared;
      else start = ty;
    }
    // `getTypeAtFlowCondition`, and the end of `getFlowTypeOfReferenceEx`
    if (start === TYPE_ID_UNREACHABLE_NEVER) return declared;
    if (typeIdIsNever(start)) return start;
    return this.narrow(reference, start, test, sense);
  }
}

const LONG: u32 = 32;

const IS_REACHABLE_WORKER_LONG_WALK: u32 = 0x100;

// From src/sema/check/flow.rs:
// Narrowing: the type of a variable or a property at a location, derived from the tests and
// assignments on the control flow paths that reach it.
