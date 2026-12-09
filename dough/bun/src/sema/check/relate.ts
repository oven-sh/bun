"use on demand";
"use among threads";
import { Buf, charIn, chars, indexOfChar, listed, stripPrefix } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesNear, cut, endsWith, isAsciiDigit, isSame, isText, startsWith } from "../../../rust/bytes.ts";
import { Ref, USIZE_MAX, holdsFor, isSomeAnd, orderOf, unreachable } from "../../../rust/core.ts";
import { firstIf, numberIsFinite, orderOfOptions, stripPrefixOfText } from "../../../rust/formatting.ts";
import { isDigit, toDigit } from "../../../rust/integers.ts";
import { ThrownUsize, allFrom, anyFrom, at2, at4, positionFrom, with3, with4 } from "../../../rust/lists.ts";
import { type Aim, type One, ToPlace, defined, oneOf } from "../../../rust/pointers.ts";
import { checkedShrU32 } from "../../../rust/rare.ts";
import { Records } from "../../../rust/records.ts";
import { isCharBoundary, isWhitespaceChar, withoutLeadingThat, withoutTrailingThat } from "../../../rust/texts.ts";
import { Vec, filled, isSameList, mappedList, pinned, roomy, vecCopied, vecOf } from "../../../rust/vec.ts";
import { Wide } from "../../../rust/wide.ts";
import { isUtf8 } from "../../../simd/utf8.ts";
import { bitOf, ch, floatOf, int, latin1, letters, subarray, swap, u64, wrapU64 } from "dough";
import {
  GET_INDEX_TYPE_EX_TABLE,
  MANY_MEMBERS,
  beginTask,
  binarySearchTypes,
  checkerUnion,
  containsType,
  contentOrder,
  filter,
  functionWithTypeParametersClonedForIt,
  hasJsLiteralFlag,
  hasManyMembers,
  hasOnlyUnrelatedClasses,
  intersection as unionsIntersection,
  intersectionWithoutConstraintReduction,
  isEmptyArrayLiteralType,
  isFreshObjectLiteralType,
  isObjectLiteralType,
  mapType,
  maybeTypeOfKind,
  nonCircularReturnTypeOfSignature,
} from "../../ahead.ts";
import { fmtParseF64 } from "../../bun-core/fmt.ts";
import { wtf8ByteSequenceLength } from "../../bun-core/index.ts";
import { containsChar, indexOf } from "../../bun-core/string/immutable.ts";
import { atomAtomsEq, u32Hash, u8Bitand } from "../../common/answers.ts";
import { OF_TEXT_TABLE } from "../../common/tables.ts";
import { ownHash2, ownVisit } from "../../common/traits.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { allocSliceCopy2 } from "../../model/alloc/mimalloc-arena.ts";
import { Rc } from "../../model/alloc/rcs/rc.ts";
import { Held } from "../../model/held.ts";
import { FxHasher, fxBuildHasherBuildHasher } from "../../model/rustc-hash.ts";
import { EntryKind, HashMap, Keys } from "../../model/std/collections/hash/map.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import {
  CallableFunction,
  KNOWN_Array,
  KNOWN_Function,
  KNOWN_Object,
  NewableFunction,
  OfU32,
  ReadonlyArray,
  type SemaAtom,
  atomIsNone,
  prototype,
} from "../atom.ts";
import {
  type Decl,
  DeclKind,
  SYM_FLAGS_CLASS,
  SYM_FLAGS_ENUM,
  SYM_FLAGS_ENUM_MEMBER,
  SYM_FLAGS_INTERFACE,
  SYM_FLAGS_OBJECT_LITERAL,
  SYM_FLAGS_REGULAR_ENUM,
  SYM_FLAGS_TYPE_ALIAS,
  SYM_FLAGS_TYPE_LITERAL,
  SYM_FLAGS_VALUE_MODULE,
  type SymFlags,
} from "../bind/index.ts";
import { checkerOrigin, sameAlias, storedAlias, withoutAliasOfReference } from "./alias.ts";
import { isUnderStrictFunctionTypes } from "./aot/compiled-file.ts";
import { isPropBrought } from "./aot/diagnostic-subject.ts";
import { declaredSig, instantiateSigInContext, singleCallSignature } from "./call.ts";
import { declaredByUnlistedClass, isEmptyUnlistedClass } from "./class-members-by-name.ts";
import { NotShared, VarianceClaimKind, beginProbe, endProbe } from "./commit.ts";
import { discriminateByItems } from "./context.ts";
import {
  type Predicate,
  allTypeParamsOfSymbol,
  constraintOfTypeParam,
  declaredType,
  enumMemberValueOfSymbol,
  enumType,
  getTypeOfParameter,
  identityMapperForNode,
  isInstantiating,
  localTypeParamsOfSymbol,
  minArgs,
  paramTypeAskedAt,
  paramTypeAt,
  sigDecl,
  sigOfFn,
  sigParams,
  sigParamsEarly,
  sigPredicate,
  sigReturn,
  sigThisType,
  sigTypeParams,
  typeFromNode,
  typeParamsOfSymbol,
  typeReference,
} from "./decl.ts";
import { reducedApparentType } from "./errors-access.ts";
import { bestMatchingType, takesThisArgument } from "./errors-assign.ts";
import { reportsSemanticErrors } from "./errors-js.ts";
import {
  type ErrorChain,
  ErrorState,
  chainDepth,
  enumValueText,
  hasAlias,
  isSameChain,
  labeledParameterNameAtPosition,
  propertiesOfType,
  reportError,
  reportErrorResults,
  reportRelationError,
  reportUnknownJsxAttribute,
  reportUnmatchedProperty,
  singleBaseForNonAugmentingSubtype,
  suggestedProperty,
  typePredicateText,
  visibilityToString,
} from "./explain-relation.ts";
import type { Checker } from "./flow.ts";
import {
  CurrentNodeKind,
  type Spare,
  UnfinishedMeasurement,
  arrayElement,
  arrayOf,
  atoms as check_Atoms,
  bailedOut,
  beginComparison,
  beginScope,
  checkerBound,
  checkerFlags,
  checkerHir,
  checkerIsBoolean,
  checkerTypes,
  clonedTypeParam,
  closeCycle,
  closeCycleOfMeasurement,
  cutShortAgain,
  cuts as check_Cuts,
  data as check_Data,
  endComparison,
  endScope,
  endScopeAs,
  endScopeByCounters,
  errorAboutComparisonAtCurrentNode,
  everyType,
  globalRef,
  globalTypeOfArity,
  hasAnyFlag,
  hasTypeVariables,
  intern,
  internKey,
  interruptions,
  isAny,
  isArray,
  isArrayOrTuple,
  isDeferred,
  isErrorType,
  isHalfOfStackInUse,
  isNullish,
  isNumberLike,
  isObjectType,
  isReferenceToGlobal,
  isStackLow,
  isTuple,
  isUnion,
  isUnit,
  markTaintedByPatternFrom,
  nonCacheableMark,
  noteGaveUp,
  optional,
  optionalProperty,
  parts as check_Parts,
  refuseCrossProductOfTwoUnions,
  regular,
  removeMissingType,
  serialOfOutermost,
  setRequested,
  someType,
  stringLiteral,
  synth,
  tuple,
  typeParam,
  withFreshness,
} from "./index.ts";
import {
  PRIORITY_ALWAYS_STRICT,
  PRIORITY_NO_CONSTRAINTS,
  getInferredType,
  infer,
  inferFromTypesComparing,
  isNonInferrable,
  newInference,
  recycleInference,
  restTypeAtPosition,
} from "./infer.ts";
import {
  composeForMember,
  instantiate,
  instantiateProp,
  instantiateSig,
  isAssignablePermissive,
  isAssignableRestrictive,
  isDeclaredAmong,
  mapperFrom,
  normalizedTuple,
  openTypeParam,
} from "./instantiate.ts";
import { Kind, MappedPart, cachePart, cachedPart, derivePart, deriveSettled, isMapperIdle, isTypeNodeSettled } from "./links.ts";
import {
  collectInferParams,
  combineSurrogatePairs,
  conditionalTypeUncached,
  declaredNameTypeOfMapped,
  deriveApparentTypeOfMapped,
  getIndexTypeEx,
  hasGenericElement,
  indexTypeOfType,
  indexedAccess,
  indexedAccessFlagged,
  indexedAccessWithFlags,
  isGeneric,
  isGenericIndexType,
  isGenericMappedType,
  isGenericObjectType,
  isMappedModifiersSourceSettled,
  keyTypeOfProp,
  keyof,
  knownKeysOfTupleType,
  mappedConstraint,
  mappedDecl,
  mappedModifiersSource,
  mapperOfProp,
  prependTypeMapping,
  shouldDeferIndexType,
  simpleTupleLen,
  stringMapping,
  substituteIndexedMapped,
  templateType,
  unionAsObject,
} from "./mapped.ts";
import { typeToStringFullyQualified } from "./print.ts";
import { ThrownTaskOpen } from "./records.ts";
import {
  IgnoreReturnTypes,
  IgnoreThisTypes,
  type Members,
  PartialMatch,
  actualTypeVariable,
  apparentType,
  applicableIndexInfo,
  applicableIndexInfoForName,
  baseConstraint,
  cachedOptionalProperty,
  checkerMembers,
  compareSignaturesIdentical,
  exportsInOrder,
  getPropertyOfType,
  hasBase,
  hasNoMembersInPlace,
  isApplicableIndexType,
  isMemberSymbol,
  isNumericName,
  isStaticPrivateName,
  isThislessForThisMapper,
  isTypeOnlyMember,
  knownConstraint,
  mayBeReduced,
  membersForIndexInfos,
  numberName,
  reduceApparentTypeOfIntersectionInProgress,
  reduced as shapeReduced,
  regularTypeOfObjectLiteral,
  resolveSpreadSymbolsOfRegularLiteral,
  resolvedBaseConstraint,
  resolvedMembers,
  signatures,
  structured,
  structuredMembers,
  substitutionIntersection,
  typeArguments,
  typeOfProp,
  typeOfProperty,
  typeWithThisArgument,
  valueDeclaration,
} from "./shape.ts";
import {
  IS_UNKNOWN_LIKE_UNION,
  MAYBE_KEYS_LINEAR_LIMIT,
  UNKNOWN_LIKE_UNION_COMPUTED,
  hasNoFreshLiteral,
  isEveryTypeOfKind,
  isKind,
  isSomeTypeOfKind,
} from "./shortcuts.ts";
import { cachedReturnType } from "./signature-links.ts";
import { type Arg, ArgKind, type Reported } from "./sink.ts";
import { endOfJsxAttrName, endOfPropName } from "./spans.ts";
import { OrderDependent, type Stored, newStored, storedHeldBack } from "./task.ts";
import { unionProperty } from "./union-property.ts";
import {
  type ExprId,
  ExprKindTag,
  FLAGS_ABSTRACT,
  FLAGS_IN,
  FLAGS_OUT,
  FLAGS_PRIVATE,
  FLAGS_PROTECTED,
  type Flags,
  FnKind,
  type Jsx,
  MappedModifier,
  type ParamId,
  PropKeyKind,
  type Span,
  type TypeNodeId,
  TypeNodeKindTag,
  type TypeParamId,
  UnOp,
  exprIdSome,
  typeNodeIdIsNone,
  typeParamIdFrom,
} from "../hir.ts";
import { LOCAL } from "../local.ts";
import { NodeDataKind, typeParamIdToNode } from "../node.ts";
import type { FileId, Sym } from "../program.ts";
import {
  ACCESS_FLAGS_NO_INDEX_SIGNATURES,
  ACCESS_FLAGS_WRITING,
  ANY,
  type AccessFlags,
  BIGINT,
  BIGINT_LIKE,
  BOOLEAN,
  BOOLEAN_LIKE,
  CONDITIONAL,
  type DeferredTypeArguments,
  ELEM_FLAGS_OPTIONAL,
  ELEM_FLAGS_REQUIRED,
  ELEM_FLAGS_REST,
  ELEM_FLAGS_VARIADIC,
  ENUM,
  ENUM_LIKE,
  ENUM_LITERAL,
  ES_SYMBOL,
  ES_SYMBOL_LIKE,
  type EnumValue,
  EnumValueKind,
  FollowIsBound,
  INDEXED_ACCESS,
  INDEX_FLAGS_NO_INDEX_SIGNATURES,
  INDEX_FLAGS_NO_REDUCIBLE_CHECK,
  INSTANTIABLE,
  Intrinsic,
  type IsOfVisitedFile,
  LABELED_DECLARATION_NONE,
  LITERAL,
  Listed,
  Literalness,
  MAPPER_ID_IDENTITY,
  type MapperId,
  NEVER,
  NON_PRIMITIVE,
  NULL,
  NULLABLE,
  NUMBER,
  NUMBER_LIKE,
  NUMBER_LITERAL,
  OBJECT,
  OBJECT_FLAGS_HAS_MARKER,
  OriginKind,
  type OwnStore,
  PRIMITIVE,
  PROP_FLAGS_DECLARED_IN_LITERAL,
  PROP_FLAGS_JSX_CHILDREN,
  PROP_FLAGS_OF_INHERITANCE,
  PROP_FLAGS_OPTIONAL,
  PROP_FLAGS_PRIVATE,
  PROP_FLAGS_PROTECTED,
  PROP_FLAGS_READONLY,
  PROP_FLAGS_READ_PARTIAL,
  PROP_FLAGS_THISLESS,
  PROP_FLAGS_WIDEN,
  PROP_FLAGS_WITHOUT_OPTIONALITY,
  PROP_FLAGS_WRITE_PARTIAL,
  type Prop,
  PropSourceKind,
  SINGLETON,
  STRING,
  STRING_LIKE,
  STRING_LITERAL,
  STRING_MAPPING,
  SUBSTITUTION,
  Shape,
  type SigData,
  SigDataKind,
  type SigId,
  type SigParam,
  TEMPLATE_LITERAL,
  TF_INTERSECTION,
  TF_UNION,
  TYPE_ID_ANY,
  TYPE_ID_BIGINT,
  TYPE_ID_BLANK,
  TYPE_ID_EMPTY_OBJECT,
  TYPE_ID_EMPTY_TYPE_LITERAL,
  TYPE_ID_ERROR,
  TYPE_ID_MARKER_OTHER,
  TYPE_ID_MARKER_SUB,
  TYPE_ID_MARKER_SUB_FOR_CHECK,
  TYPE_ID_MARKER_SUPER,
  TYPE_ID_MARKER_SUPER_FOR_CHECK,
  TYPE_ID_NEVER,
  TYPE_ID_NUMBER,
  TYPE_ID_OBJECT,
  TYPE_ID_STRING,
  TYPE_ID_SYMBOL,
  TYPE_ID_UNDEFINED,
  TYPE_ID_UNKNOWN,
  TYPE_ID_VOID,
  TYPE_ID_WILDCARD,
  TYPE_PARAMETER,
  TypeArgumentsKind,
  TypeDataKind,
  type TypeId,
  TypeKeyKind,
  UNDEFINED,
  UNION_OR_INTERSECTION,
  UNKNOWN,
  UnionOriginKind,
  VOID,
  elemFlagsLabeledDeclaration,
  elemFlagsWithLabel,
  equalsEnumValue,
  equalsOrigin,
  equalsPropSource,
  followIsBoundToUnimportedFile_TypesTypeIdAndTypesTypeId2,
  getArgsOfTypeData,
  getElemsOfTypeData,
  getValueOfTypeArguments,
  isOfVisitedFile as isOfVisitedFile2,
  literalnessIsOfExpression,
  literalnessIsOfPattern,
  typeArgumentsAsDeferred,
  typeIdIsLocal,
  typeIdIsNever,
  typeIdIsNull,
  typeIdIsUndefined,
  typeIdPlain,
} from "../types.ts";
import { type List, ListKind, type UtilWindow, listDeref, listEq, listIntoIter, windowOfHash, windowOfType } from "../util.ts";
import { copyLeftOutFrom } from "./aot/left-out-bodies.ts";
import { isCircularParameter, requestComparedParameters } from "./symbols.ts";

export const COVARIANT: u8 = 1;

const VARIANCES_WORKER_TABLE: Bytes = listed([COVARIANT]);

export const enum Relation {
  Assignable,
  /** A subtype that is also no less specific. Used for union subtype reduction. */
  StrictSubtype,
  /** The two types may share a value. Used for `===` and type assertions. */
  Comparable,
  Subtype = 4,
  Identity,
}

/** `relation == assignableRelation || relation == comparableRelation` */
function relationIsLenient(self: Relation): boolean {
  "use inline";
  if (self === Relation.Assignable || self === Relation.Comparable) return true;
  return false;
}

function relationIsSubtype(self: Relation): boolean {
  "use inline";
  if (self === Relation.Subtype || self === Relation.StrictSubtype) return true;
  return false;
}

/**
 * `MAYBE` means true, assuming that a comparison in progress succeeds. `UNKNOWN` only occurs
 * during a variance computation.
 */
export type Ternary = u8;

export const TERNARY_FALSE: Ternary = 0;

const TERNARY_UNKNOWN: Ternary = 1;

const TERNARY_MAYBE: Ternary = 3;

export const TERNARY_TRUE: Ternary = 255;

export function ternaryHolds(self: Ternary): boolean {
  return self !== 0;
}

export function ternaryOf(value: boolean): Ternary {
  "use inline";
  if (value) return TERNARY_TRUE;
  return TERNARY_FALSE;
}

export function ternaryBitand(self: Ternary, other: Ternary): Ternary {
  return self & other;
}

export function ternaryBitandAssign(self: Ternary, other: Ternary): Ternary {
  "use inline";
  self &= other;
  return self;
}

export const STATE_NONE: u8 = 0;

/** The source is a constituent of an intersection. */
const STATE_SOURCE: u8 = 1;

/** The target is a constituent of an intersection. */
const STATE_TARGET: u8 = 2;

/** The source is an object literal that has already been checked for excess properties. */
const STATE_REGULAR: u8 = 4;

const REC_SOURCE: u8 = 1;

const REC_TARGET: u8 = 2;

export const REC_BOTH: u8 = 3;

/** In `Relater.expanding`, a side expands from one declared alias to the next only. See `isAmongDeclaredAliases`. */
const REC_AMONG_ALIASES: u8 = 2;

const SUCCEEDED: u8 = 1;

const FAILED: u8 = 2;

const REPORTS_UNMEASURABLE: u8 = 8;

const REPORTS_UNRELIABLE: u8 = 16;

const COMPLEXITY_OVERFLOW: u8 = 32;

/**
 * A comparison shares its first entries right away (`Task.mayWriteImmediately`). Once it has stored this many, the
 * rest wait for the commit. If the comparison then exceeds its budget (2859), the task is discarded, and they are
 * discarded with it. The task that rechecks the file has to exceed the budget too, and an entry that it finds doesn't
 * count toward it.
 */
const ENTRIES_SHARED_RIGHT_AWAY: i32 = 0x400;

const INVARIANT: u8 = 0;

const CONTRAVARIANT: u8 = 2;

const BIVARIANT: u8 = 3;

const INDEPENDENT: u8 = 4;

const VARIANCE_MASK: u8 = 7;

const UNMEASURABLE: u8 = 8;

const UNRELIABLE: u8 = 16;

const ALLOWS_STRUCTURAL_FALLBACK: u8 = UNMEASURABLE | UNRELIABLE;

const BIVARIANT_CALLBACK: u8 = 1;

const STRICT_CALLBACK: u8 = 2;

const IGNORE_RETURN_TYPES: u8 = 4;

const STRICT_ARITY: u8 = 8;

const STRICT_TOP_SIGNATURE: u8 = 16;

const CALLBACK: u8 = BIVARIANT_CALLBACK | STRICT_CALLBACK;

/** `incompatibleErrorReporter` is `reportIncompatibleConstructSignatureReturn`. Set with `reportErrors` only. */
const CONSTRUCT_SIGNATURE: u8 = 32;

/**
 * `getRelationKey`: the source, the target, and flags. The low four bits of the flags are the
 * relation, and the bits above are the intersection state.
 */
export class Key implements Value {
  constructor(
    readonly first: TypeId,
    readonly second: TypeId,
    readonly third: u8,
  ) {}

  equals(key: Key): boolean {
    return this.first === key.first && this.second === key.second && this.third === key.third;
  }

  clone(): Key {
    return this;
  }

  eq(other: Key): boolean {
    return this.equals(other);
  }

  hash(other: Pinned<FxHasher>): void {
    "use inline";
    this.hash2(other);
  }

  hashOne(): u64 {
    "use inline";
    const state = fxBuildHasherBuildHasher();
    this.hash2(state);
    return state.finish();
  }

  hash2(state: Pinned<FxHasher>): void {
    "use inline";
    u32Hash(this.first, state);
    u32Hash(this.second, state);
    state.writeU8(this.third);
  }

  /**
   * True if the hash includes a task-local id. Another task hashes the same two references differently, so the entry
   * is useless to it.
   */
  isHashOfOwnIds(): boolean {
    "use inline";
    return (this.third & GENERIC_KEY) !== 0 && typeIdIsLocal(this.first);
  }

  window(): UtilWindow {
    "use inline";
    if ((this.third & GENERIC_KEY) === 0) return windowOfType(Math.max(this.first, this.second));
    return windowOfHash(this, ownHash2);
  }

  isLocal(): boolean {
    "use inline";
    return typeIdIsLocal(this.first) || typeIdIsLocal(this.second);
  }

  visit(visitor: Pinned<IsOfVisitedFile>): void {
    "use inline";
    const { first: source, second: target, third: flags } = this;
    if ((flags & GENERIC_KEY) === 0) {
      visitor.ty(source);
      visitor.ty(target);
    }
  }

  isBound(own: Pinned<OwnStore>): boolean {
    "use inline";
    if ((this.third & GENERIC_KEY) === 0)
      return FollowIsBound<[TypeId, TypeId]>([this.first, this.second], own, followIsBoundToUnimportedFile_TypesTypeIdAndTypesTypeId2);
    return this.isHashOfOwnIds();
  }
}

/**
 * Flag of a `Key` for two generic type references. The two ids of such a key are the halves of a
 * hash. `LOCAL` in the first half means the hash includes a task-local id.
 */
const GENERIC_KEY: u8 = 128;

/** In place of the relation in a `Key`: the entry is the answer to a question of `aot::Queries` whether the first type is assignable to the second. */
const QUESTION_KEY: u8 = 3;

export class Question implements Value {
  constructor(
    readonly entries: i32,
    readonly literal: [FileId, u32, u32] | null,
  ) {}
}

/** The state of `keyBuilder.writeGenericTypeReferences`. */
class GenericKeyBuilder implements Value {
  constructor(
    readonly hasher: Inline<Pinned<FxHasher>>,
    /** The type parameters written by index so far. The source and the target share the list. */
    readonly typeParams: Inline<Lasting<u32[]>, 8>,
    public typeParamCount: usize,
    /** True if a constrained type parameter was written by id. */
    public constrained: boolean,
    /** True if an id with `LOCAL` was written. */
    public hasOwnId: boolean,
  ) {}

  /** Returns the index of `param` in `typeParams`, appending it if it's new. Returns `null` if the list is full. */
  typeParamIndex(this: Pinned<GenericKeyBuilder>, param: TypeId): usize | null {
    const all = this.typeParams;
    const index = positionFrom(0, this.typeParamCount, i => all[i] === param);
    if (index !== null) return index;
    const at = this.typeParamCount;
    if (at >= 8) return null;
    this.typeParams[at] = param;
    this.typeParamCount++;
    return this.typeParamCount - 1;
  }
}

/**
 * The variables that `structuredTypeRelatedToWorker` shares with its closure `relateVariances`.
 * The last two are read only under `reportErrors`.
 */
class WorkerState implements Value {
  constructor(
    public varianceCheckFailed: boolean,
    public originalErrorChain: Pinned<Rc<ErrorChain, Gc<Ref<ErrorChain>>>> | null,
    public saveErrorState: ErrorState,
  ) {}

  static default(): WorkerState {
    return new WorkerState(false, null, ErrorState.default());
  }
}

/** State of one top-level relation check and all the comparisons nested in it. */
export class Relater implements Value {
  constructor(
    public relation: Relation,
    /** The two types `checkTypeRelatedTo` was called with. `NEVER` in a relater created elsewhere. */
    public topSource: TypeId,
    public topTarget: TypeId,
    /** The comparisons in progress and those that succeeded assuming the ones in progress succeed. */
    readonly maybeKeys: Inline<Pinned<Vec<Key>>>,
    /**
     * `maybeKeysSet`: the keys in `maybeKeys`, from the point where there are many of them until
     * there are none. Otherwise it's empty, because most comparisons are only a few levels deep,
     * and searching the list is cheaper than adding a key here and removing it.
     */
    readonly maybeKeysSet: Inline<Pinned<HashSet<Key, typeof OfRelateKey>>>,
    /** Each type with its push number. See `isAtLeastAsNew`. */
    readonly sourceStack: Inline<Pinned<Vec<[TypeId, u32]>>>,
    readonly targetStack: Inline<Pinned<Vec<[TypeId, u32]>>>,
    /**
     * What the comparisons in progress compare without pushing it on its stack, as members of unions, each with the
     * number that it would have there.
     */
    readonly notPushed: Inline<Pinned<Vec<[TypeId, u32]>>>,
    /** An `OnStack` for each entry in a prefix of each stack, filled in by `isLastDeeplyNested`. */
    readonly sourceIdentities: Inline<Pinned<Vec<OnStack>>>,
    readonly targetIdentities: Inline<Pinned<Vec<OnStack>>>,
    public expanding: u8,
    /** `Checker.scopesBegun` when it was taken. */
    public firstScope: u64,
    public overflow: boolean,
    /** True if a cached `COMPLEXITY_OVERFLOW` entry answered one of the comparisons. */
    public hitCachedOverflow: boolean,
    /**
     * True if `related` has already applied its own rules to `topSource` and `topTarget`: no simple rule
     * relates them, and they aren't an object type and a primitive. Consumed by the first comparison.
     */
    public isFromRelated: boolean,
    /**
     * The key with which `related` missed the cache for `topSource` and `topTarget`, with its
     * `constrained`. Consumed by the first comparison that needs a key.
     */
    public topKey: [Key, boolean] | null,
    public relationCount: i32,
    /** The check answers a question of `aot::Queries` and `relationCount` began at what such a question may cost. */
    public isForQuery: boolean,
    /** `relationCount` once the comparison has stored `ENTRIES_SHARED_RIGHT_AWAY` entries. */
    public waitsForCommitBelow: i32,
    /** `Checker.cycles` at the start of the check. Once it has changed, no result is cacheable. */
    public cycles: u64,
    /**
     * True if failures are recorded in `failed` instead of the relation cache. That's the case in
     * the non-reporting run that precedes a reporting run where tsgo has no such run
     * (`checkTypeRelatedToEx`). It must leave the cache as tsgo's run would find it. If it succeeds, no run
     * follows, and `failuresToStore` go into the cache, where tsgo's only run has put them.
     */
    public storesFailuresLocally: boolean,
    readonly failed: Inline<Pinned<HashSet<Key, typeof OfRelateKey>>>,
    /** Each with its entry, and whether it replaces the entry that is there. */
    readonly failuresToStore: Inline<Pinned<Vec<[Key, u8, Stored, boolean]>>>,
    /**
     * True if `compareTypes` of `compareSignaturesRelated` is `compareTypesAssignable`. Each pair
     * of types is then a separate check, and nothing else in this relater is used.
     */
    public comparesTypesAssignable: boolean,
    /**
     * `errorNode`. An end of `0` means the end of the token at the start. This field and the
     * following ones are read only under `reportErrors`.
     */
    public errorNode: [FileId, u32, u32],
    /** `headMessage` of the first comparison, which consumes it. */
    public headMessage: u32 | null,
    /** `errorChain` */
    public errorChain: Pinned<Rc<ErrorChain, Gc<Ref<ErrorChain>>>> | null,
    /** `relatedInfo` */
    readonly relatedInfo: Inline<Pinned<Records<Reported>>>,
    /**
     * Set for one call of `propertiesRelatedToEx`: members that the source lacks and that the brought declarations
     * alone have added to the target are reported last, so that what the program has done wrong by itself is found.
     */
    public reportsBroughtMembersLast: boolean,
    /** What that call answers: it has passed over such members. */
    public lacksBroughtMembers: boolean,
  ) {}

  /** `getErrorState` */
  getErrorState(this: Pinned<Relater>): ErrorState {
    const errorChain = this.errorChain;
    return new ErrorState(errorChain !== null ? Rc.another(errorChain.it) : null, this.relatedInfo.length);
  }

  /** `restoreErrorState` */
  restoreErrorState(this: Pinned<Relater>, saved: ErrorState): void {
    const chain = saved.chain;
    this.errorChain = chain !== null ? Rc.another(chain.it) : null;
    this.relatedInfo.truncate(saved.related);
  }

  /** Returns `errorChain` without its first `count` lines. */
  chainAfter(this: Pinned<Relater>, count: usize): Pinned<Rc<ErrorChain, Gc<Ref<ErrorChain>>>> | null {
    const errorChain = this.errorChain;
    let rc: Pinned<Rc<ErrorChain, Gc<Ref<ErrorChain>>>> | null = errorChain !== null ? Rc.another(errorChain.it) : null;
    for (let i = 0; i < count; i++) {
      const rc2 = rc !== null ? (rc.it.value.value.next !== null ? Rc.another(rc.it.value.value.next.it) : null) : null;
      rc = rc2;
    }
    return rc;
  }

  /** `getChainMessage` */
  getChainMessage(this: Pinned<Relater>, index: usize): u32 | null {
    "use inline";
    const chainAfter = this.chainAfter(index);
    return chainAfter !== null ? chainAfter.it.value.value.code : null;
  }

  /** `chainArgsMatch`. `null` matches anything. */
  chainArgsMatch(this: Pinned<Relater>, args: Lasting<(Bytes | null)[]>): boolean {
    const first = this.errorChain;
    if (first === null) return false;
    return allFrom(0, args.length, i => {
      const arg = args[i];
      return arg !== null ? i < first.it.value.value.args.length && isSame(first.it.value.value.args[i], arg) : true;
    });
  }

  static new(relation: Relation, cycles: u64, firstScope: u64): Relater {
    "use inline";
    return new Relater(
      relation,
      /* topSource */ TYPE_ID_NEVER,
      /* topTarget */ TYPE_ID_NEVER,
      /* maybeKeys */ new Vec<Key>(),
      /* maybeKeysSet */ HashSet.default2(OfRelateKey),
      /* sourceStack */ new Vec<[u32, u32]>(),
      /* targetStack */ new Vec<[u32, u32]>(),
      /* notPushed */ new Vec<[u32, u32]>(),
      /* sourceIdentities */ new Vec<OnStack>(),
      /* targetIdentities */ new Vec<OnStack>(),
      /* expanding */ 0,
      firstScope,
      /* overflow */ false,
      /* hitCachedOverflow */ false,
      /* isFromRelated */ false,
      /* topKey */ null,
      /* relationCount */ 0x1e8480,
      /* isForQuery */ false,
      /* waitsForCommitBelow */ 0x1e8480 - ENTRIES_SHARED_RIGHT_AWAY,
      cycles,
      /* storesFailuresLocally */ false,
      /* failed */ HashSet.default2(OfRelateKey),
      /* failuresToStore */ new Vec<[Key, u8, u64, boolean]>(),
      /* comparesTypesAssignable */ false,
      /* errorNode */ [0, 0, 0],
      /* headMessage */ null,
      /* errorChain */ null,
      /* relatedInfo */ new Records<Reported>(),
      /* reportsBroughtMembersLast */ false,
      /* lacksBroughtMembers */ false,
    );
  }

  /** `r.relationCount = count`, at the start of a comparison. */
  setRelationCount(this: Pinned<Relater>, count: i32): void {
    "use inline";
    this.relationCount = count;
    this.waitsForCommitBelow = (count - ENTRIES_SHARED_RIGHT_AWAY) | 0;
  }

  hasMaybeKey(this: Pinned<Relater>, key: Key): boolean {
    if (this.maybeKeysSet.all.length === 0) return this.maybeKeys.all().some(other => other.equals(key));
    return this.maybeKeysSet.has(key);
  }

  pushMaybeKey(this: Pinned<Relater>, key: Key): void {
    "use inline";
    this.maybeKeys.push(key);
    if (this.maybeKeysSet.all.length !== 0 || this.maybeKeys.length > MAYBE_KEYS_LINEAR_LIMIT) this.addToMaybeKeysSet(key);
  }

  addToMaybeKeysSet(this: Pinned<Relater>, key: Key): void {
    "use noinline";
    if (this.maybeKeysSet.all.length !== 0) {
      this.maybeKeysSet.insert(key);
      return;
    }
    for (const value of this.maybeKeys.all()) this.maybeKeysSet.insert(value);
  }

  popMaybeKey(this: Pinned<Relater>): Key | null {
    "use inline";
    if (this.maybeKeys.length === 0) return null;
    const key = this.maybeKeys.pop();
    if (this.maybeKeysSet.all.length !== 0) this.maybeKeysSet.removeKey(key);
    return key;
  }

  forgetMaybeKeysFrom(this: Pinned<Relater>, start: usize): void {
    "use inline";
    while (this.maybeKeys.length > start) if (this.popMaybeKey() === null) break;
  }
}

/**
 * The fallback of `getPropertyOfType` for properties that a type doesn't have itself: the global
 * types that every function and every object is an instance of.
 */
class Inherited implements Value {
  constructor(
    readonly globals: Inline<Lasting<u32[]>, 3>,
    readonly count: usize,
    /** The members of the first `requested` entries of `globals`. */
    readonly members: Inline<Lasting<(Members | null)[]>, 3>,
    public requested: usize,
  ) {}
}

/** A member of a union that is the type of an object literal, as `createReducedUnion` asks about it. */
class LiteralMember implements Value {
  constructor(
    readonly members: Members,
    /**
     * The names of the properties that it requires and that `Object` lacks. Whatever has no property of its own under one of
     * them lacks the property (`getUnmatchedProperty`), and then `propertiesRelatedToEx` ends every relation but identity
     * at its first question.
     */
    readonly required: Inline<Pinned<Vec<SemaAtom>>>,
    /** False if every literal of the union has all of them. */
    public mayBeLacked: boolean,
  ) {}
}

/** The members of a union that are types of object literals, and which members each of them has to be held against. */
class LiteralsOfUnion implements Value {
  constructor(
    /**
     * By the place of the member in the union. Empty where the literals are few: each is held against every member then,
     * which affects speed alone.
     */
    readonly literals: Inline<Pinned<Vec<Pinned<LiteralMember> | null>>>,
    /**
     * The places of the members that every literal is held against, ascending: those that are no literals, and the literals
     * that require nothing.
     */
    readonly heldAgainstByAll: Inline<Pinned<Vec<usize>>>,
    /**
     * By name, the places of the literals that are found under it, ascending. A literal is found under one of the names that
     * it requires: the one that the fewest of the literals have.
     */
    readonly byRequiredName: Inline<Pinned<HashMap<SemaAtom, Pinned<Vec<usize>>, typeof OfU32>>>,
  ) {}

  moved(): LiteralsOfUnion {
    return new LiteralsOfUnion(this.literals.moved(), this.heldAgainstByAll.moved(), this.byRequiredName.moved());
  }

  static default(): LiteralsOfUnion {
    "use inline";
    return new LiteralsOfUnion(new Vec<Pinned<LiteralMember> | null>(), new Vec<usize>(), HashMap.default2(OfU32));
  }

  /** True if both members are literals and the first lacks a property that the second requires. */
  lacksRequiredProperty(this: Pinned<LiteralsOfUnion>, source: usize, target: usize): boolean {
    const source2 = source < this.literals.length ? this.literals.room[source] : undefined;
    const target2 = target < this.literals.length ? this.literals.room[target] : undefined;
    if (!(source2 !== undefined && source2 !== null && target2 !== undefined && target2 !== null)) return false;
    return target2.mayBeLacked && !target2.required.all().every(x => source2.members.resolved.prop(x) !== null);
  }

  /**
   * The places of the members that the one at `place` has to be held against: it lacks a property that each other member
   * requires. `null`: all of them.
   */
  heldAgainst(this: Pinned<LiteralsOfUnion>, place: usize): Pinned<PlacesInOrder> | null {
    if (place >= this.literals.length) return null;
    const literal = this.literals.room[place];
    if (literal === null) return null;
    const lists = pinned(new Vec<Lasting<usize[]>>(128));
    lists.push(this.heldAgainstByAll.all());
    for (const prop of literal.members.resolved.shape.props) {
      const f = (name: SemaAtom): Lasting<usize[]> | null => {
        const finish = this.byRequiredName.lookUp(name);
        if (finish === undefined) return null;
        return finish.all();
      };
      const f2 = f(prop.name);
      if (f2 === null) continue;
      lists.push(f2);
    }
    // Going through all the members costs less than stops at most of them. That affects speed alone.
    const all = lists.all();
    let sum: usize = 0;
    for (const item of all) sum += item.length;
    if (2 * sum > this.literals.length) return null;
    return new PlacesInOrder(lists.moved());
  }
}

const LITERALS_OF_UNION_FEW: usize = 8;

/** Goes through ascending lists that share no place, in ascending order. Whoever stops early pays for what was taken. */
export class PlacesInOrder implements Value {
  constructor(readonly lists: Inline<Pinned<Vec<Lasting<usize[]>>>>) {}

  next(this: Pinned<PlacesInOrder>): usize | null {
    const all = this.lists.all();
    let best: One<Lasting<usize[]>> | null = null;
    let top: usize | null = null;
    for (let i = 0; i < all.length; i++) {
      if (all[i].length === 0) continue;
      const key = all[i][0];
      if (top === null || orderOf(key, top) < 0) {
        best = oneOf(all, i);
        top = key;
      }
    }
    if (best === null) return null;
    const firstAll = best[0];
    if (firstAll.length === 0) return null;
    const place = firstAll[0];
    const rest = subarray(firstAll, 1);
    best[0] = rest;
    return place;
  }
}

/**
 * Sentinel `RecursionId`: deciding whether the type has a given identity takes more than an
 * equality test.
 */
const NOT_PLAIN: [u8, u32, u32] = [255, 0, 0];

/** The facts that `isLastDeeplyNested` caches about a type on a stack. */
class OnStack implements Value {
  constructor(
    /** `plainRecursionIdentity` */
    readonly identity: [u8, u32, u32],
    /** `identityBit` of every identity that `hasMatchingRecursionIdentity` can accept for the type, now or later. */
    readonly mayMatch: u64,
  ) {}
}

/** Returns one of 64 bits for `identity`. */
function identityBit(identity: [u8, u32, u32]): u64 {
  "use inline";
  const word: u64 = wrapU64(u64(identity[1]) << 32n) | (u64(identity[2]) ^ wrapU64(u64(identity[0]) << 28n));
  return wrapU64(1n << (wrapU64(word * 0x9e3779b97f4a7c15n) >> 58n));
}

/** Tells `resetMaybeStack` what to do with the keys it pops. */
const enum MaybeKeys {
  /** Don't store an entry for them. */
  Forgotten,
  /** They succeeded. A key that has an entry already keeps it. */
  Succeeded,
  /**
   * They succeeded, and the result replaces the entry that a key may already have. A comparison
   * that elaborates begins at a key whose entry is a failure, which an overflow may have cut
   * off. See also `recursiveTypeRelatedTo`.
   */
  SucceededReplacing,
}

/** The result of `Checker.recursiveRelationKey`. */
class RecursiveRelationKey implements Value {
  constructor(
    readonly key: Key,
    /** See `Checker.relationKey`. */
    readonly constrained: boolean,
    /** True if `related` has already looked up the key in the cache and missed. */
    readonly missed: boolean,
  ) {}
}

/** The result of `Checker.undefinedStrippedTargetIfNeeded`. */
class StrippedTarget implements Value {
  constructor(
    /** The target's constituents, if it's a union. */
    readonly targets: Lasting<TypeId[]>,
    /** The range of constituents that are stripped. */
    readonly skipped: [usize, usize],
    /** How many remain. */
    readonly count: usize,
    /** True if the source's constituents may be a mapping of the remaining ones. */
    readonly corresponds: boolean,
  ) {}
}

/** A union with fewer members is searched for each type on its own. See `Checker.containsType`. */
const MANY_TARGETS: usize = 0x200;

/** One pass over the constituents of a large union, beside those of another. Both are in `CompareTypes` order. */
class LiteralWalk implements Value {
  constructor(
    readonly ahead: Lasting<TypeId[]>,
    readonly onlyLiterals: boolean,
    /** All that is ahead, literals or not, until a type of the other union is not among it. */
    readonly members: Lasting<TypeId[]>,
  ) {}

  withMembers(value: Lasting<TypeId[]>): LiteralWalk {
    "use inline";
    return new LiteralWalk(this.ahead, this.onlyLiterals, value);
  }

  withAhead(value: Lasting<TypeId[]>): LiteralWalk {
    "use inline";
    return new LiteralWalk(value, this.onlyLiterals, this.members);
  }

  static default(): LiteralWalk {
    return new LiteralWalk([], false, []);
  }
}

/** How many types `a` and `b` have in common from the start. */
function commonPrefixLen(a: Lasting<TypeId[]>, b: Lasting<TypeId[]>): usize {
  const count = Math.min(a.length, b.length);
  let at = 0;
  while (at < count && a[at] === b[at]) at++;
  return at;
}

const BLOCK: usize = 32;

/** `Checker.isObjectType` */
export function isObjectKind(data: Pinned<Held>): boolean {
  "use inline";
  switch (data.it.kind) {
    case TypeDataKind.Ref:
    case TypeDataKind.Tuple:
    case TypeDataKind.Anon:
    case TypeDataKind.Fns:
    case TypeDataKind.Synth:
    case TypeDataKind.ReverseMapped:
      return true;
    default:
      return false;
  }
}

function isTypeParamKind(data: Pinned<Held>): boolean {
  "use inline";
  if (data.it.kind === TypeDataKind.TypeParam || data.it.kind === TypeDataKind.ThisParam || data.it.kind === TypeDataKind.Marker)
    return true;
  return false;
}

function isUnionOrIntersectionKind(data: Pinned<Held>): boolean {
  "use inline";
  if (data.it.kind === TypeDataKind.Union || data.it.kind === TypeDataKind.Intersection) return true;
  return false;
}

/** `TypeFlagsInstantiable` */
function isInstantiableKind(data: Pinned<Held>): boolean {
  "use inline";
  switch (data.it.kind) {
    case TypeDataKind.TypeParam:
    case TypeDataKind.ThisParam:
    case TypeDataKind.Marker:
    case TypeDataKind.IndexedAccess:
    case TypeDataKind.Cond:
    case TypeDataKind.Substitution:
    case TypeDataKind.Keyof:
    case TypeDataKind.Template:
    case TypeDataKind.StringMapping:
      return true;
    default:
      return false;
  }
}

/** `TypeFlagsStructuredOrInstantiable` */
function isStructuredOrInstantiableKind(data: Pinned<Held>): boolean {
  return isObjectKind(data) || isUnionOrIntersectionKind(data) || isInstantiableKind(data);
}

/** `Checker.isPrimitive` */
function isPrimitiveKind(data: Pinned<Held>): boolean {
  switch (data.it.kind) {
    case TypeDataKind.Intrinsic: {
      const intrinsic = data.it.value;
      let holds: boolean;
      switch (intrinsic) {
        case Intrinsic.Unresolved:
        case Intrinsic.Any:
        case Intrinsic.Error:
        case Intrinsic.Auto:
        case Intrinsic.IntrinsicMarker:
        case Intrinsic.Wildcard:
        case Intrinsic.NonInferrableAny:
        case Intrinsic.Unknown:
        case Intrinsic.Never:
        case Intrinsic.SilentNever:
        case Intrinsic.UnreachableNever:
        case Intrinsic.ImplicitNever:
        case Intrinsic.UniqueLiteral:
        case Intrinsic.Object:
          holds = true;
          break;
        default:
          holds = false;
      }
      return !holds;
    }
    case TypeDataKind.StringLit:
    case TypeDataKind.NumberLit:
    case TypeDataKind.BigIntLit:
    case TypeDataKind.BoolLit:
    case TypeDataKind.EnumLit:
    case TypeDataKind.Enum:
    case TypeDataKind.UniqueSymbol:
    case TypeDataKind.Template:
    case TypeDataKind.StringMapping:
      return true;
    default:
      return false;
  }
}

/**
 * True for two string literal types, two number literal types, two bigint literal types, or two boolean
 * literal types. An enum member doesn't count. If the two are regular and differ, no rule of
 * `isSimpleTypeRelatedTo` relates them, in either direction and under any relation, because each rule requires
 * a flag that neither has. Nothing else relates them either, because neither is structured or instantiable.
 */
function areLiteralsOfOneKind(source: Pinned<Held>, target: Pinned<Held>): boolean {
  "use inline";
  if (
    (source.it.kind === TypeDataKind.StringLit && target.it.kind === TypeDataKind.StringLit) ||
    (source.it.kind === TypeDataKind.NumberLit && target.it.kind === TypeDataKind.NumberLit) ||
    (source.it.kind === TypeDataKind.BigIntLit && target.it.kind === TypeDataKind.BigIntLit) ||
    (source.it.kind === TypeDataKind.BoolLit && target.it.kind === TypeDataKind.BoolLit)
  )
    return true;
  return false;
}

/** `Checker.isFreshLiteral` */
export function isFreshLiteralKind(data: Pinned<Held>): boolean {
  switch (data.it.kind) {
    case TypeDataKind.StringLit:
      if (data.it.fresh) return true;
      break;
    case TypeDataKind.NumberLit:
      if (data.it.fresh) return true;
      break;
    case TypeDataKind.BigIntLit:
      if (data.it.fresh) return true;
      break;
    case TypeDataKind.BoolLit:
      if (data.it.fresh) return true;
      break;
    case TypeDataKind.EnumLit:
      if (data.it.fresh) return true;
      break;
    case TypeDataKind.Enum:
      if (data.it.fresh) return true;
      break;
  }
  return false;
}

function isGenericTupleKind(data: Pinned<Held>): boolean {
  "use inline";
  const it = data.it;
  if (it.kind === TypeDataKind.Tuple) {
    const flags = it.flags;
    if (flags.some(x => x.and(ELEM_FLAGS_VARIADIC).equals(ELEM_FLAGS_VARIADIC))) return true;
  }
  return false;
}

function isMappedKind(data: Pinned<Held>): boolean {
  "use inline";
  if (data.it.kind === TypeDataKind.Anon && data.it.origin.kind === OriginKind.Mapped) return true;
  return false;
}

/** `Checker.isObjectLiteralType` */
export function isObjectLiteralKind(data: Pinned<Held>): boolean {
  if (data.it.kind === TypeDataKind.Anon && data.it.origin.kind === OriginKind.ObjectLiteral) return true;
  if (data.it.kind === TypeDataKind.Synth) {
    const shape = data.it.value;
    return literalnessIsOfExpression(shape.literal) || literalnessIsOfPattern(shape.literal);
  }
  return false;
}

/** `Checker.isFreshObjectLiteralType` */
export function isFreshObjectLiteralKind(data: Pinned<Held>): boolean {
  "use inline";
  if (data.it.kind === TypeDataKind.Anon && data.it.origin.kind === OriginKind.ObjectLiteral) return data.it.origin.part6;
  if (data.it.kind === TypeDataKind.Synth) {
    const shape = data.it.value;
    return literalnessIsOfExpression(shape.literal) && !shape.isRegular;
  }
  return false;
}

/** `normalized` returns a type of this kind unchanged. */
function isNormalizedKind(data: Pinned<Held>): boolean {
  switch (data.it.kind) {
    case TypeDataKind.Union:
    case TypeDataKind.Intersection:
    case TypeDataKind.IndexedAccess:
    case TypeDataKind.Cond:
    case TypeDataKind.Substitution:
      return false;
    case TypeDataKind.Ref:
      // `t.AsTypeReference().node != nil`
      return typeArgumentsAsDeferred(data.it.args) === null;
    case TypeDataKind.Tuple:
      return typeArgumentsAsDeferred(data.it.elems) === null && !isGenericTupleKind(data);
    default:
      return !isFreshLiteralKind(data);
  }
}

/** See `Checker.derivedSig`. Never 0. */
export const enum DerivedSig {
  Erased = 1,
  Base,
}

export function isAssignable(self: Checker, source: TypeId, target: TypeId): boolean {
  return related(self, source, target, Relation.Assignable);
}

export function isStrictSubtype(self: Checker, source: TypeId, target: TypeId): boolean {
  return related(self, source, target, Relation.StrictSubtype);
}

export function isSubtype(self: Checker, source: TypeId, target: TypeId): boolean {
  return related(self, source, target, Relation.Subtype);
}

export function isComparable(self: Checker, source: TypeId, target: TypeId): boolean {
  return related(self, source, target, Relation.Comparable);
}

export function areComparable(self: Checker, a: TypeId, b: TypeId): boolean {
  "use inline";
  return !areDifferentLiterals(self, a, b) && (isComparable(self, a, b) || isComparable(self, b, a));
}

export function isIdentical(self: Checker, a: TypeId, b: TypeId): boolean {
  return related(self, a, b, Relation.Identity);
}

export function isTypeParam(self: Checker, ty: TypeId): boolean {
  return isKind(self, ty, TYPE_PARAMETER);
}

/**
 * True if the two types are literals of one kind, or enum members, with different values. Then
 * `related` is false for each relation in both directions.
 */
export function areDifferentLiterals(self: Checker, a: TypeId, b: TypeId): boolean {
  const aData = check_Data(self, a);
  const bData = check_Data(self, b);
  if (aData.it.kind === TypeDataKind.EnumLit && bData.it.kind === TypeDataKind.EnumLit) {
    // A member that is `NaN` is the same type as itself.
    return !equalsEnumValue(aData.it.value, bData.it.value) && !isEqualValue(aData.it.value, bData.it.value);
  }
  return areLiteralsOfOneKind(aData, bData) && regularAs(self, a, aData)[0] !== regularAs(self, b, bData)[0];
}

export function isIntersection(self: Checker, ty: TypeId): boolean {
  return isKind(self, ty, TF_INTERSECTION);
}

function isUnionOrIntersection(self: Checker, ty: TypeId): boolean {
  return isKind(self, ty, UNION_OR_INTERSECTION);
}

/** `TypeFlagsInstantiable` */
export function isInstantiable(self: Checker, ty: TypeId): boolean {
  return isKind(self, ty, INSTANTIABLE);
}

/** `TypeFlagsPrimitive`, which `boolean` and an enum have even though they're unions. */
export function hasPrimitiveFlag(self: Checker, ty: TypeId): boolean {
  return hasPrimitiveFlagAs(self, ty, check_Data(self, ty));
}

/** `data` is the `TypeData` of `ty`. */
function hasPrimitiveFlagAs(self: Checker, ty: TypeId, data: Pinned<Held>): boolean {
  "use inline";
  if (data.it.kind === TypeDataKind.Union) return checkerIsBoolean(self, ty) || unionEnumSymbol(self, ty) !== null;
  return isPrimitiveKind(data);
}

/** `TypeId.plain`, with the `TypeData` of the result. `data` is the `TypeData` of `ty`. */
function plainAs(self: Checker, ty: TypeId, data: Pinned<Held>): [TypeId, Pinned<Held>] {
  "use inline";
  const plain = typeIdPlain(ty);
  if (plain === ty) return [ty, data];
  return [plain, check_Data(self, plain)];
}

/**
 * Returns a literal type as an annotation would denote it, with the `TypeData` of the result.
 * `data` is the `TypeData` of `ty`.
 */
function regularAs(self: Checker, ty: TypeId, data: Pinned<Held>): [TypeId, Pinned<Held>] {
  "use inline";
  if (isFreshLiteralKind(data)) {
    const ty2 = withFreshness(self, ty, false);
    return [ty2, check_Data(self, ty2)];
  }
  return [ty, data];
}

/** `normalized`, with the `TypeData` of the result. `data` is the `TypeData` of `ty`. */
function normalizedAs(self: Checker, ty: TypeId, data: Pinned<Held>, writing: boolean): [TypeId, Pinned<Held>] {
  "use inline";
  switch (data.it.kind) {
    case TypeDataKind.Anon:
    case TypeDataKind.Fns:
    case TypeDataKind.Synth:
    case TypeDataKind.TypeParam:
    case TypeDataKind.Intrinsic:
      return [ty, data];
  }
  return normalizedAsOfOtherKind(self, ty, data, writing);
}

function normalizedAsOfOtherKind(self: Checker, ty: TypeId, data: Pinned<Held>, writing: boolean): [TypeId, Pinned<Held>] {
  "use noinline";
  // `ObjectFlagsIdenticalBaseTypeCalculated`, and no equivalent base type.
  if (isNormalizedKind(data)) {
    let holds = data.it.kind !== TypeDataKind.Ref;
    if (!holds) {
      const get2TypeId = self.p.equivalentBaseTypes.lookUp(self.task, ty);
      holds = get2TypeId !== undefined && get2TypeId === null;
    }
    if (holds) return [ty, data];
  }
  if (data.it.kind === TypeDataKind.Union && !mayBeReduced(self, ty)) return [ty, data];
  const again2 = data;
  let normalized: TypeId;
  if (again2.it.kind === TypeDataKind.Union || again2.it.kind === TypeDataKind.Intersection) {
    const simpler = normalizedUnionOrIntersection(self, ty, data, writing);
    if (simpler === ty) return [ty, data];
    normalized = checkerNormalized(self, simpler, writing);
  } else {
    normalized = checkerNormalized(self, ty, writing);
  }
  if (normalized === ty) return [ty, data];
  return [normalized, check_Data(self, normalized)];
}

/** Returns the enum that a member belongs to. An enum maps to itself. */
function enumOf(self: Checker, symbol: Sym): Sym {
  if ((self.files.flags(symbol) & SYM_FLAGS_ENUM_MEMBER) !== 0) return self.files.sym(symbol.file, self.files.symbol(symbol).parent);
  return symbol;
}

/**
 * `t.symbol` of a union that has `TypeFlagsEnumLiteral`: the enum whose declared type it is
 * (`getDeclaredTypeOfEnum`).
 */
function unionEnumSymbol(self: Checker, ty: TypeId): Sym | null {
  const syms = storedAlias(self, ty);
  if (syms === null) return null;
  const alias = syms[0];
  return (self.files.flags(alias) & SYM_FLAGS_ENUM) !== 0 ? alias : null;
}

/** `data` is the `TypeData` of `ty`. */
function isDefinitelyNonNullableAs(self: Checker, ty: TypeId, data: Pinned<Held>): boolean {
  return (hasPrimitiveFlagAs(self, ty, data) && !isNullish(self, ty)) || isObjectKind(data) || ty === TYPE_ID_OBJECT;
}

export function isGenericTupleType(self: Checker, ty: TypeId): boolean {
  const it = check_Data(self, ty).it;
  if (it.kind === TypeDataKind.Tuple) {
    const flags = it.flags;
    if (flags.some(x => x.and(ELEM_FLAGS_VARIADIC).equals(ELEM_FLAGS_VARIADIC))) return true;
  }
  return false;
}

/** `anyFunctionType`: the type of a context sensitive function under `CheckModeSkipContextSensitive`. */
export function anyFunctionType(self: Checker): TypeId {
  let shape = self.anyFunctionShape;
  if (shape === null) {
    shape = self.anyFunctionShape = pinned(Shape.newIn());
    shape.literal = Literalness.Partial;
  }
  return synth(self, shape);
}

function isAnyFunctionType(self: Checker, ty: TypeId): boolean {
  const it = check_Data(self, ty).it;
  if (it.kind === TypeDataKind.Synth) {
    const shape = it.value;
    if (isAnyFunctionShape(shape)) return true;
  }
  return false;
}

function isAnyFunctionShape(shape: Pinned<Shape>): boolean {
  "use inline";
  return shape.literal === Literalness.Partial && shape.symbolDeclaredAt === null && hasNoMembers(shape);
}

function hasNoMembers(shape: Pinned<Shape>): boolean {
  "use inline";
  return shape.props.length === 0 && shape.call.length === 0 && shape.construct.length === 0 && shape.index.length === 0;
}

/** `isAnyFunctionShape` for the shape that `listed` was built from. */
function isAnyFunctionListed(listed: Pinned<Listed>): boolean {
  "use inline";
  return listed.literal === Literalness.Partial && !listed.hasSymbolDeclaredAt && listsNothing(listed);
}

/** `hasNoMembers` for the shape that `listed` was built from. */
function listsNothing(listed: Pinned<Listed>): boolean {
  "use inline";
  return listed.props.length === 0 && listed.call.length === 0 && listed.construct.length === 0 && listed.index.length === 0;
}

/**
 * `t.symbol != nil` for a synthesized object type. Not exact for the type of a signature, see
 * `Shape.hasNoInstantiableSymbol`.
 */
export function shapeHasSymbol(shape: Pinned<Shape>): boolean {
  const holds =
    shape.hasNoInstantiableSymbol ||
    holdsFor(
      shape.literal,
      literal =>
        literal === Literalness.EmptyObject ||
        literal === Literalness.OfUnknown ||
        literal === Literalness.AutoArray ||
        literal === Literalness.OfLiteralKeyof,
    );
  return !(holds || isAnyFunctionShape(shape));
}

/** `isEmptyResolvedType` of the resolved members of `ty`. */
function isEmptyResolvedType(self: Checker, ty: TypeId): boolean {
  return isEmptyResolvedTypeAs(self, ty, check_Data(self, ty));
}

function isEmptyResolvedTypeAs(self: Checker, ty: TypeId, data: Pinned<Held>): boolean {
  if (self.classMembersByName.isOn) {
    const isEmpty = isEmptyUnlistedClass(self, ty);
    if (isEmpty !== null) return isEmpty;
  }
  const it = data.it;
  if (it.kind === TypeDataKind.Synth && isAnyFunctionShape(it.value)) return false;
  const tyMembers = checkerMembers(self, ty);
  return tyMembers !== null && listsNothing(tyMembers.wholeShape());
}

/** `isEmptyObjectType` */
export function isEmptyObjectType(self: Checker, ty: TypeId): boolean {
  const data = check_Data(self, ty);
  const it = data.it;
  if (it.kind === TypeDataKind.Union) {
    const parts = it.value;
    const isLarge = parts.length >= MANY_MEMBERS;
    if (isLarge) {
      const isEmpty = self.unionsWithEmptyMember.lookUp(ty);
      if (isEmpty !== undefined) {
        return isEmpty;
      }
    }
    const isEmpty = !hasOnlyUnrelatedClasses(self, ty) && parts.some(x => isEmptyObjectType(self, x));
    if (isLarge && self.unresolvedMembers.length === 0) self.unionsWithEmptyMember.insert(ty, isEmpty);
    return isEmpty;
  }
  if (it.kind === TypeDataKind.Intersection) {
    const parts = it.value;
    return parts.every(x => isEmptyObjectType(self, x));
  }
  if (ty === TYPE_ID_OBJECT) return true;
  return isObjectKind(data) && !(isMappedKind(data) && isGeneric(self, ty)) && isEmptyResolvedTypeAs(self, ty, data);
}

/**
 * `IsEmptyAnonymousObjectType`. If a type is created without its members, they count only once
 * something else has resolved them (`ObjectFlagsMembersResolved`) or is instantiating them.
 * Until the instantiation is done there are none.
 */
export function isEmptyAnonymousObjectType(self: Checker, ty: TypeId): boolean {
  if (ty === TYPE_ID_EMPTY_OBJECT || ty === TYPE_ID_EMPTY_TYPE_LITERAL) return true;
  // `newAnonymousType` takes the members as an argument. `checkObjectLiteral`, `getSpreadType`,
  // `getRestType` and `getWidenedTypeOfObjectLiteral` call it. `instantiateAnonymousType` doesn't.
  // `getTypeWithSyntheticDefaultImportType` gives its result the symbol of a type literal
  // without members.
  const it = check_Data(self, ty).it;
  let mapper: MapperId | null;
  matched: {
    switch (it.kind) {
      case TypeDataKind.Synth: {
        const shape = it.value;
        const literal = shape.literal;
        if (literal === Literalness.SyntheticDefault || literal === Literalness.SyntheticDefaultLiteral) return true;
        mapper = it.value.mapper;
        break;
      }
      case TypeDataKind.Anon: {
        const origin = it.origin;
        switch (origin.kind) {
          case OriginKind.ObjectLiteral:
          case OriginKind.WidenedLiteral:
            mapper = it.mapper;
            break matched;
          case OriginKind.Mapped:
            // `ObjectFlagsMapped`, without `ObjectFlagsAnonymous`.
            // `len(getMembersOfSymbol(t.symbol)) == 0`: the body of a generic alias.
            return false;
          case OriginKind.TypeLiteral: {
            const { first: file, second: node } = origin;
            const kind = checkerHir(self, file).types[node].kind;
            if (kind.kind === TypeNodeKindTag.Object && kind.value.isEmpty()) return true;
            break;
          }
        }
        mapper = null;
        break matched;
      }
      case TypeDataKind.ReverseMapped:
        mapper = null;
        break;
      default:
        return false;
    }
  }
  if (mapper !== null && !isInstantiating(self, mapper)) return isEmptyResolvedType(self, ty);
  const members = resolvedMembers(self, ty);
  if (members !== null) return listsNothing(members.wholeShape());
  return hasNoMembersInPlace(self, ty);
}

/** `isUnknownLikeUnionType`: `undefined | null | {}` */
function isUnknownLikeUnionType(self: Checker, ty: TypeId): boolean {
  const parts = check_Parts(self, ty);
  if (!self.p.files.options.strictNullChecks || parts.length < 3) return false;
  // The constituents are in the order of `CompareTypes`, which starts with the flags.
  let hasUndefined: boolean = false;
  let hasNull: boolean = false;
  for (const p of parts) {
    if (!(checkerFlags(self, p) <= NULL)) break;
    hasUndefined ||= typeIdIsUndefined(p);
    hasNull ||= typeIdIsNull(p);
  }
  if (!(hasUndefined && hasNull)) return false;
  // `ObjectFlagsIsUnknownLikeUnionComputed`: the first answer sticks, no matter what's resolved later.
  const known = self.taskFacts.get3(ty);
  if ((known & UNKNOWN_LIKE_UNION_COMPUTED) !== 0) return (known & IS_UNKNOWN_LIKE_UNION) !== 0;
  const before = nonCacheableMark(self);
  const isUnknownLike = parts.some(x => isEmptyAnonymousObjectType(self, x));
  const cacheableMark = nonCacheableMark(self);
  if (before[0] === cacheableMark[0] && before[1] === cacheableMark[1]) {
    const all = UNKNOWN_LIKE_UNION_COMPUTED | IS_UNKNOWN_LIKE_UNION;
    const facts = isUnknownLike ? all : UNKNOWN_LIKE_UNION_COMPUTED;
    self.taskFacts.replace(ty, all, facts);
  }
  return isUnknownLike;
}

function hasCallOrConstructSignatures(self: Checker, ty: TypeId): boolean {
  "use inline";
  return checkerMembers(self, ty)?.hasSignatures() === true;
}

/**
 * `getNonMissingTypeOfSymbol`: the type of a property as used in comparisons. It includes
 * `undefined` when the property is optional, unless exactOptionalPropertyTypes distinguishes
 * the two.
 */
export function typeOfPropAsRead(self: Checker, prop: Pinned<Prop>, mapper: MapperId): TypeId {
  const ty = typeOfProp(self, prop, mapper);
  if ((prop.flags & PROP_FLAGS_OPTIONAL) === 0) return ty;
  if (self.p.files.options.exactOptionalPropertyTypes) return removeMissingType(self, ty, true);
  if ((prop.flags & PROP_FLAGS_WITHOUT_OPTIONALITY) !== 0) return ty;
  return cachedOptionalProperty(self, ty);
}

/**
 * `getTypeOfSymbol` of a property: with the missing type, the placeholder for an omitted
 * property.
 */
export function typeOfPropWithMissing(self: Checker, prop: Pinned<Prop>, mapper: MapperId): TypeId {
  "use inline";
  const ty = typeOfProp(self, prop, mapper);
  const optionality = PROP_FLAGS_OPTIONAL | PROP_FLAGS_WITHOUT_OPTIONALITY;
  if ((prop.flags & optionality) >>> 0 === PROP_FLAGS_OPTIONAL) return optionalProperty(self, ty);
  return ty;
}

/**
 * `propertyInType`, for looking up several names in sequence. `inherited` is `inheritedOf`
 * the shape of `members`. `ty` is the type that has `members`.
 */
export function propertyAmong(
  self: Checker,
  ty: TypeId,
  members: Members,
  inherited: Pinned<Inherited>,
  name: SemaAtom,
): [Pinned<Prop>, MapperId] | null {
  "use inline";
  const prop = members.resolved.prop(name);
  if (prop !== null && isTypeOnlyMember(self, ty, name)) return null;
  if (prop !== null) return [prop, members.mapper];
  if (prop === null && isOutsideInheritedNames(self, name)) return null;
  return augmentedProperty(self, ty, inherited, name);
}

/**
 * `getPropertyOfType(source, name)` in `propertiesRelatedTo`. `sourceLookup` is the union to look
 * the name up in, or else the type and members to pass to `propertyAmong`.
 */
function propertyOfSource(
  self: Checker,
  sourceLookup: [TypeId | null, TypeId, Members],
  inherited: Pinned<Inherited>,
  name: SemaAtom,
): [Pinned<Prop>, MapperId] | null {
  if (sourceLookup[0] !== null) {
    const union = sourceLookup[0];
    return getPropertyOfType(self, union, name);
  }
  const [, ty, members] = sourceLookup;
  return propertyAmong(self, ty, members, inherited, name);
}

/** `null` if `ty` isn't the type of an object literal. */
function literalMember(self: Checker, ty: TypeId): Pinned<LiteralMember> | null {
  if (!isObjectLiteralKind(check_Data(self, ty))) return null;
  const tyMembers = checkerMembers(self, ty);
  if (tyMembers === null) return null;
  // `anyFunctionType` has the properties of `Function` too.
  const inherited = pinned(inheritedOf(self, tyMembers.resolved.shape));
  if (inherited.count !== 1) return null;
  const required = pinned(new Vec<u32>(64));
  for (const tp of tyMembers.resolved.shape.props) {
    if ((tp.flags & PROP_FLAGS_OPTIONAL) === 0 && !isStaticPrivateName(self, tp) && inheritedProperty(self, inherited, tp.name) === null)
      required.push(tp.name);
  }
  return new LiteralMember(tyMembers, required.moved(), true);
}

export function literalsOfUnion(self: Checker, members: Lasting<TypeId[]>): LiteralsOfUnion {
  const found = pinned(LiteralsOfUnion.default());
  let holds = members.length <= LITERALS_OF_UNION_FEW;
  if (!holds) {
    let count = 0;
    for (const member of members) {
      if (!isObjectLiteralKind(check_Data(self, member))) continue;
      count++;
    }
    holds = count <= LITERALS_OF_UNION_FEW;
  }
  if (holds) return found.moved();
  const all = mappedList<TypeId, Pinned<LiteralMember> | null>(members, item => literalMember(self, item));
  found.literals.become(all);
  const owners = pinned(HashMap.default2<SemaAtom, u32, typeof OfU32>(OfU32));
  for (const literal of found.literals.all()) {
    if (literal === null) continue;
    for (const prop of literal.members.resolved.shape.props) {
      const x = owners.findOrInsert(prop.name, 0);
      owners.rows.values.room[x] = (owners.rows.values.room[x] + 1) >>> 0;
    }
  }
  const literalMembers = found.literals.all();
  let count = 0;
  for (const literalMember2 of literalMembers) {
    if (literalMember2 === null) continue;
    count++;
  }
  const many = count >>> 0;
  const foundLiteralMembers = found.literals.all();
  for (let i = 0; i < foundLiteralMembers.length; i++) {
    const literal = foundLiteralMembers[i];
    if (literal === null) continue;
    const mayBeLacked = literal.required.all().some(item => {
      return owners.rows.values.room[owners.find(item)!] < many;
    });
    literal.mayBeLacked = mayBeLacked;
  }
  const literalMembers2 = found.literals.all();
  for (let place = 0; place < literalMembers2.length; place++) {
    const literal = literalMembers2[place];
    const literalMembers: Lasting<Pinned<LiteralMember>[]> = literal !== null ? [literal] : [];
    let best: u32 | null = null;
    let top: u32 | null = null;
    for (const part of literalMembers) {
      for (const item of part.required.all()) {
        const key = owners.rows.values.room[owners.find(item)!];
        if (top === null || orderOf(key, top) < 0) {
          best = item;
          top = key;
        }
      }
    }
    if (best !== null) {
      const x = found.byRequiredName.getOrInsertWith(best, () => new Vec<usize>());
      x.push(place);
    } else {
      found.heldAgainstByAll.push(place);
    }
  }
  return found.moved();
}

export function inheritedOf(self: Checker, shape: Pinned<Listed>): Inherited {
  const x = KNOWN_Object;
  let globals: [SemaAtom, SemaAtom, SemaAtom] = [x, x, x];
  let count: usize = 0;
  if (isAnyFunctionListed(shape)) {
    // `anyFunctionType` has the properties of `Function`.
    globals = [KNOWN_Function, globals[1], globals[2]];
    count = 1;
  } else if (!(shape.call.length === 0 && shape.construct.length === 0)) {
    if (self.p.files.options.strictBindCallApply) {
      globals = [shape.call.length === 0 ? NewableFunction : CallableFunction, globals[1], globals[2]];
      count = 1;
    }
    globals = with3(globals, count, KNOWN_Function);
    count++;
  }
  return new Inherited([globals[0], globals[1], globals[2]], count + 1, /* members */ [null, null, null], /* requested */ 0);
}

/**
 * `getPropertyOfType`: includes the properties that every function and every object has.
 * `members` are those of `ty`.
 */
export function propertyInType(self: Checker, ty: TypeId, members: Members, name: SemaAtom): [Pinned<Prop>, MapperId] | null {
  const prop = members.resolved.prop(name);
  if (prop !== null && isTypeOnlyMember(self, ty, name)) return null;
  if (prop !== null) return [prop, members.mapper];
  if (prop === null && isOutsideInheritedNames(self, name)) return null;
  const inherited = pinned(inheritedOf(self, members.resolved.shape));
  return augmentedProperty(self, ty, inherited, name);
}

/**
 * `getPropertyOfType(ty, name)` where `ty` doesn't have `name` itself. `inherited` is
 * `inheritedOf` the shape of `ty`.
 */
function augmentedProperty(self: Checker, ty: TypeId, inherited: Pinned<Inherited>, name: SemaAtom): [Pinned<Prop>, MapperId] | null {
  const found = inheritedProperty(self, inherited, name);
  if (found === null) return null;
  const tyData = check_Data(self, ty);
  if (tyData.it.kind !== TypeDataKind.Intersection) return found;
  const parts = tyData.it.value;
  // `createUnionOrIntersectionProperty`: each constituent has the properties of its own
  // function type and of `Object`. The result is the property of the intersection of the
  // global types in which the constituents find `name`.
  const globals = pinned(new Vec<u32>(64));
  for (const part of parts) {
    const part2 = reducedApparentType(self, part);
    // A union has properties and no signature.
    let partInherited: Pinned<Inherited>;
    if (isUnion(self, part2)) {
      partInherited = inheritedOf(self, Listed.from(Shape.newIn()));
    } else {
      const members = checkerMembers(self, part2);
      if (members === null) continue;
      partInherited = inheritedOf(self, members.resolved.shape);
    }
    const partInheritedGlobals = partInherited.globals;
    const to = partInherited.count;
    for (let i = 0; i < to; i++) {
      const global = partInheritedGlobals[i];
      const global2 = plainGlobalRef(self, global);
      const members2 = checkerMembers(self, global2);
      if (members2 !== null && members2.resolved.prop(name) !== null) {
        if (!globals.all().includes(global2)) globals.push(global2);
        break;
      }
    }
  }
  if (globals.length < 2) return found;
  const members2 = checkerMembers(self, unionsIntersection(self, globals.all()));
  if (members2 === null) return null;
  const prop = members2.resolved.prop(name);
  if (prop === null) return null;
  return [prop, members2.mapper];
}

/** `globalRef` without type arguments. */
export function plainGlobalRef(self: Checker, name: SemaAtom): TypeId {
  const known = self.p.plainGlobalRefs.get(self.task, name);
  if (known !== null) return known;
  const scope = beginScope(self);
  const global = globalRef(self, name, []);
  const stored = endScopeAs(self, scope, false);
  if (!(stored instanceof ThrownTaskOpen)) {
    return self.p.plainGlobalRefs.insert(self.task, name, global, stored);
  }
  return global;
}

/**
 * Fills `Checker.inheritedNames` and `Checker.inheritedNameSet`. Leaves them unchanged if
 * one of the four global types doesn't exist, or doesn't exist yet.
 */
function noteInheritedNames(self: Checker): void {
  "use cold";
  const before = nonCacheableMark(self);
  let names: [u64, u64, u64, u64] = [0n, 0n, 0n, 0n];
  const nameSet = pinned(HashSet.default2<SemaAtom, typeof OfU32>(OfU32));
  let areMembersStored: boolean = true;
  const all: Lasting<u32[]> = [KNOWN_Object, KNOWN_Function, CallableFunction, NewableFunction];
  for (const global of all) {
    const global2 = plainGlobalRef(self, global);
    const members = checkerMembers(self, global2);
    if (members === null) return;
    const more = resolvedMembers(self, global2) !== null;
    areMembersStored &&= more;
    for (const prop of members.resolved.shape.props) {
      const at = Math.trunc(prop.name / 64) % 4;
      names = with4(names, at, at4(names, at) | wrapU64(1n << u64(prop.name % 64)));
      nameSet.insert(prop.name);
    }
  }
  const cacheableMark = nonCacheableMark(self);
  if (cacheableMark[0] === before[0] && cacheableMark[1] === before[1]) {
    const group = names;
    self.inheritedNames[0] = group[0];
    self.inheritedNames[1] = group[1];
    self.inheritedNames[2] = group[2];
    self.inheritedNames[3] = group[3];
    self.inheritedNameSet = areMembersStored ? nameSet : null;
  }
}

/** True if `inheritedProperty` never finds `name`, for any type, and doesn't resolve anything on the way. */
export function isNeverInherited(self: Checker, name: SemaAtom): boolean {
  const nameSet = self.inheritedNameSet;
  const pair: [u64, u64, u64, u64] = [self.inheritedNames[0], self.inheritedNames[1], self.inheritedNames[2], self.inheritedNames[3]];
  if (pair[0] === 0n && pair[1] === 0n && pair[2] === 0n && pair[3] === 0n) return false;
  let holds: boolean = (self.inheritedNames[Math.trunc(name / 64) % 4] & wrapU64(1n << u64(name % 64))) === 0n;
  if (!holds) {
    if (nameSet !== null) {
      holds = !nameSet.has(name);
    } else {
      holds = false;
    }
  }
  return holds;
}

function isOutsideInheritedNames(self: Checker, name: SemaAtom): boolean {
  "use inline";
  if ((self.inheritedNames[Math.trunc(name / 64) % 4] & wrapU64(1n << u64(name % 64))) !== 0n) return false;
  const pair: [u64, u64, u64, u64] = [self.inheritedNames[0], self.inheritedNames[1], self.inheritedNames[2], self.inheritedNames[3]];
  return !(pair[0] === 0n && pair[1] === 0n && pair[2] === 0n && pair[3] === 0n);
}

function inheritedProperty(self: Checker, from: Pinned<Inherited>, name: SemaAtom): [Pinned<Prop>, MapperId] | null {
  const pair: [u64, u64, u64, u64] = [self.inheritedNames[0], self.inheritedNames[1], self.inheritedNames[2], self.inheritedNames[3]];
  if (pair[0] === 0n && pair[1] === 0n && pair[2] === 0n && pair[3] === 0n) noteInheritedNames(self);
  const pair2: [u64, u64, u64, u64] = [self.inheritedNames[0], self.inheritedNames[1], self.inheritedNames[2], self.inheritedNames[3]];
  if (
    !(pair2[0] === 0n && pair2[1] === 0n && pair2[2] === 0n && pair2[3] === 0n) &&
    (self.inheritedNames[Math.trunc(name / 64) % 4] & wrapU64(1n << u64(name % 64))) === 0n
  )
    return null;
  const end = from.count;
  for (let i = 0; i < end; i++) {
    if (i === from.requested) {
      const global = plainGlobalRef(self, from.globals[i]);
      const next = checkerMembers(self, global);
      from.members[i] = next;
      from.requested++;
    }
    const members = from.members[i];
    if (members !== null) {
      const prop = members.resolved.prop(name);
      if (prop !== null) return [prop, members.mapper];
    }
  }
  return null;
}

/** `isTypeRelatedTo` */
export function related(self: Checker, source: TypeId, target: TypeId, relation: Relation): boolean {
  const isMarkerComparison = self.isMarkerComparison;
  self.isMarkerComparison = false;
  const isTrial = self.isTrialComparison;
  self.isTrialComparison = false;
  const entriesForQuery = self.relationEntriesForQuery;
  self.relationEntriesForQuery = null;
  if (source === target) return true;
  // A relation check made while a type is being simplified doesn't go through `enter`.
  if (isStackLow(self)) {
    bailedOut(self);
    return false;
  }
  const sd = check_Data(self, source);
  const td = check_Data(self, target);
  // Every rule uses the flags, which all variants of `undefined` and of `null` share.
  const plain = plainAs(self, source, sd);
  const typeId = plainAs(self, target, td);
  const [plainSource, plainSd] = plain;
  const [typeIdTarget, typeIdTd] = typeId;
  const regular = regularAs(self, plainSource, plainSd);
  const typeIdTargetRegularAs = regularAs(self, typeIdTarget, typeIdTd);
  const [regularSource, regularSd] = regular;
  const [typeIdTargetRegularAsTarget, typeIdTargetRegularAsTd] = typeIdTargetRegularAs;
  if (regularSource === typeIdTargetRegularAsTarget) return true;
  if (areLiteralsOfOneKind(regularSd, typeIdTargetRegularAsTd) || areEnumMembersWithOtherValues(regularSd, typeIdTargetRegularAsTd))
    return false;
  if (relation === Relation.Comparable && entriesForQuery === null) {
    const isRelated = isLiteralComparableToUnionOfUnits(
      self,
      [regularSource, regularSd],
      [typeIdTargetRegularAsTarget, typeIdTargetRegularAsTd],
    );
    if (isRelated !== null) return isRelated;
  }
  const areObjects = isObjectKind(regularSd) && isObjectKind(typeIdTargetRegularAsTd);
  if (relation !== Relation.Identity) {
    if (
      (relation === Relation.Comparable &&
        !typeIdIsNever(typeIdTargetRegularAsTarget) &&
        isSimpleTypeRelatedTo(self, typeIdTargetRegularAsTarget, typeIdTargetRegularAsTd, regularSource, regularSd, relation, null)) ||
      isSimpleTypeRelatedTo(self, regularSource, regularSd, typeIdTargetRegularAsTarget, typeIdTargetRegularAsTd, relation, null)
    ) {
      return true;
    }
  } else if (!areObjects) {
    const sourceFlags = checkerFlags(self, regularSource);
    const targetFlags = checkerFlags(self, typeIdTargetRegularAsTarget);
    if (((sourceFlags | targetFlags) & (UNION_OR_INTERSECTION | INDEXED_ACCESS | CONDITIONAL | SUBSTITUTION)) === 0) {
      // Types that may simplify to another form are excluded, so the flags are the same.
      if (sourceFlags !== targetFlags) return false;
      if ((sourceFlags & SINGLETON) !== 0) return true;
    }
  }
  // `isRelatedToEx`: an object type is related to a primitive by a simple rule or not at all.
  if (
    relation !== Relation.Identity &&
    isObjectKind(regularSd) &&
    hasPrimitiveFlagAs(self, typeIdTargetRegularAsTarget, typeIdTargetRegularAsTd)
  )
    return false;
  let missed: [Key, boolean] | null = null;
  if (areObjects) {
    const key = relationKeyAs(self, regularSource, regularSd, typeIdTargetRegularAsTarget, typeIdTargetRegularAsTd, relation, STATE_NONE);
    if (entriesForQuery === null) {
      const entry = knownRelation(self, key[0]);
      if (entry !== null) {
        // The cache is shared between threads, so another thread measuring the same symbol may have stored this
        // comparison already. Without its flags the variances would lack `UNMEASURABLE` or `UNRELIABLE`.
        if (isMarkerComparison) self.reliability |= entry & (REPORTS_UNMEASURABLE | REPORTS_UNRELIABLE);
        // The comparison of these two types was aborted when it ran.
        if ((entry & COMPLEXITY_OVERFLOW) !== 0) self.relationTooComplex = true;
        return (entry & SUCCEEDED) !== 0;
      }
    }
    missed = key;
  }
  if (isStructuredOrInstantiableKind(regularSd) || isStructuredOrInstantiableKind(typeIdTargetRegularAsTd)) {
    const around = self.isComparingForQuery;
    self.isComparingForQuery ||= entriesForQuery !== null;
    const isRelated = checkTypeRelatedTo(
      self,
      regularSource,
      typeIdTargetRegularAsTarget,
      relation,
      missed,
      isTrial,
      entriesForQuery,
      STATE_NONE,
    );
    self.isComparingForQuery = around;
    return isRelated;
  }
  return false;
}

/**
 * `checkTypeRelatedToEx` without an `errorNode`, so an overflow is reported at `c.currentNode`.
 * `related` has found no simple rule for the two types. `missed` is the key of its cache miss,
 * if it did a lookup. For `isTrial`, see `Relater.storesFailuresLocally`. In that case the caller
 * has the `errorNode`, and `relationTooComplex` tells it to report 2859 there.
 * `entriesForQuery`: see `Relater.isForQuery`.
 */
function checkTypeRelatedTo(
  self: Checker,
  source: TypeId,
  target: TypeId,
  relation: Relation,
  missed: [Key, boolean] | null,
  isTrial: boolean,
  entriesForQuery: i32 | null,
  state: u8,
): boolean {
  if (entriesForQuery !== null) {
    const entry = self.p.relations.get(self.task, new Key(source, target, QUESTION_KEY | ((state << 4) & 255)));
    if (entry !== null) {
      self.relationTooComplex ||= (entry & COMPLEXITY_OVERFLOW) !== 0;
      return (entry & SUCCEEDED) !== 0;
    }
  }
  const cuts = check_Cuts(self);
  const outermost = serialOfOutermost(self);
  if (cuts !== 0n && !isTrial) {
    const key = relationKey(self, source, target, relation, state, false)[0];
    const equals = self.relationsCutShort.find(key);
    if (equals !== null) {
      const under = self.relationsCutShort.rows.values.room[equals][0];
      const isRelated = self.relationsCutShort.rows.values.room[equals][1];
      if (under === outermost) {
        cutShortAgain(self);
        return isRelated;
      }
    }
  }
  const isOutermost = beginComparison(self, null);
  const relater = self.freeRelaters.length > 0 ? self.freeRelaters.pop() : null;
  const r = relater ?? pinned(Relater.new(relation, self.cycles, self.scopesBegun));
  r.relation = relation;
  r.topSource = source;
  r.topTarget = target;
  const count = initialRelationCount(self, relation);
  r.setRelationCount(entriesForQuery !== null ? Math.min(count, entriesForQuery) : count);
  r.isForQuery = entriesForQuery !== null;
  r.cycles = self.cycles;
  // Under the identity relation `related` uses other rules.
  r.isFromRelated = relation !== Relation.Identity;
  r.topKey = missed;
  r.storesFailuresLocally = isTrial;
  r.firstScope = self.scopesBegun;
  const scope = entriesForQuery !== null ? beginScope(self) : null;
  const questionAround = self.questionInProgress;
  let relationsOfQuestionAround: Pinned<HashMap<Key, u8, typeof OfRelateKey, Buf>> | null;
  if (entriesForQuery !== null && questionAround !== null) {
    const hashMap = self.spareRelationsOfQuery.length > 0 ? self.spareRelationsOfQuery.pop() : null;
    const own = hashMap ?? pinned(HashMap.default2_3<Key, typeof OfRelateKey>(OfRelateKey));
    const old = self.relationsOfQuery;
    self.relationsOfQuery = own;
    relationsOfQuestionAround = old;
  } else {
    relationsOfQuestionAround = null;
  }
  if (entriesForQuery !== null) {
    const literal = spanOfObjectLiteral(self, source);
    self.questionInProgress = new Question(entriesForQuery, literal);
  }
  const ternary = isRelatedToEx(self, r, source, target, REC_BOTH, state, false);
  self.questionInProgress = questionAround;
  let stored: Stored | null;
  if (scope !== null) {
    const endScope2 = endScope(self, scope);
    if (endScope2 instanceof ThrownTaskOpen) stored = null;
    else stored = endScope2;
  } else {
    stored = null;
  }
  const isForQuery = r.isForQuery;
  r.isForQuery = false;
  const overflow = r.overflow;
  // `relationCount <= 0`. Running out of native stack isn't a complexity overflow.
  const hasRunOut = r.relationCount <= 0 || isForQuery;
  const isTooComplex = overflow && hasRunOut && self.cycles === r.cycles;
  const hitCachedOverflow = r.hitCachedOverflow;
  r.maybeKeys.length = 0;
  if (r.maybeKeysSet.all.length !== 0) {
    r.maybeKeysSet.places.clear();
    r.maybeKeysSet.all.length = 0;
  }
  r.sourceStack.length = 0;
  r.targetStack.length = 0;
  r.notPushed.length = 0;
  r.sourceIdentities.length = 0;
  r.targetIdentities.length = 0;
  r.expanding = 0;
  r.overflow = false;
  r.hitCachedOverflow = false;
  if (isTrial) {
    r.failed.places.clear();
    r.failed.all.length = 0;
    if (overflow || isForQuery || !ternaryHolds(ternary)) r.failuresToStore.length = 0;
    const all = r.failuresToStore.drainFrom(0);
    for (const [key, entry, stored, replaces] of all) {
      if (replaces) setRelation(self, key, entry, stored);
      else insertRelation(self, key, entry, stored);
    }
  }
  self.freeRelaters.push(r);
  endComparison(self, isOutermost);
  if (isTooComplex) {
    if (!isForQuery) setRelationOverflow(self, source, target, relation);
    self.relationTooComplex = true;
    if (!isTrial && !isForQuery) {
      const types: Arg = { kind: ArgKind.Type, value: source };
      const types2: Arg = { kind: ArgKind.Type, value: target };
      errorAboutComparisonAtCurrentNode(self, [types, types2]);
    }
  } else if (hitCachedOverflow && !overflow && !ternaryHolds(ternary)) {
    // `reportRelationError`: the overflow replaces the relation error only if it was
    // recorded for `source` and `target`.
    const key = relationKey(self, source, target, relation, STATE_NONE, false)[0];
    const x = self.p.relations.get(self.task, key);
    if (x !== null && (x & COMPLEXITY_OVERFLOW) !== 0) self.relationTooComplex = true;
  }
  const isRelated = !overflow && ternaryHolds(ternary);
  if (isForQuery) {
    forgetRelationsOfQuery(self);
    if (relationsOfQuestionAround !== null) {
      const own = self.relationsOfQuery;
      self.relationsOfQuery = relationsOfQuestionAround;
      self.spareRelationsOfQuery.push(own);
    }
    // Where the native stack runs low, or a cycle is found, depends on more than the two types.
    if (stored !== null) {
      if (check_Cuts(self) === cuts && (!overflow || isTooComplex)) {
        const entry = isRelated ? SUCCEEDED : !isRelated && !overflow ? FAILED : FAILED | COMPLEXITY_OVERFLOW;
        insertRelation(self, new Key(source, target, QUESTION_KEY | ((state << 4) & 255)), entry, stored);
      }
    }
  }
  // `checkTypeRelatedToEx` records an overflow "such that we don't attempt the overflowing operation
  // again". Where these limits are hit depends on the caller, so the record is private to this checker.
  if (check_Cuts(self) !== cuts && !isTrial) {
    const key = relationKey(self, source, target, relation, state, false)[0];
    self.relationsCutShort.insert(key, [outermost, isRelated]);
  }
  return isRelated;
}

function spanOfObjectLiteral(self: Checker, ty: TypeId): [FileId, u32, u32] | null {
  const tyData = check_Data(self, ty);
  let file: u32;
  let literal: u32;
  if (tyData.it.kind === TypeDataKind.Anon && tyData.it.origin.kind === OriginKind.ObjectLiteral) {
    const { first: file2, second: literal2 } = tyData.it.origin;
    file = file2;
    literal = literal2;
  } else if (tyData.it.kind === TypeDataKind.Synth) {
    const shape = tyData.it.value;
    const symbolDeclaredAt = shape.symbolDeclaredAt;
    if (symbolDeclaredAt === null) return null;
    const [symbolDeclaredAtFile, , symbolDeclaredAtLiteral] = symbolDeclaredAt;
    file = symbolDeclaredAtFile;
    literal = symbolDeclaredAtLiteral;
  } else {
    return null;
  }
  const all = checkerHir(self, file).exprs;
  if (literal >= all.length) return null;
  const allLiteral = all[literal];
  return [file, allLiteral.pos, allLiteral.end];
}

function askAboutNestedLiteral(self: Checker, r: Pinned<Relater>, source: TypeId, target: TypeId, state: u8): Ternary | null {
  const questionInProgress = self.questionInProgress;
  if (questionInProgress === null) return null;
  const { entries, literal } = questionInProgress;
  const span = spanOfObjectLiteral(self, source);
  if (span === null) return null;
  const [file, pos, end] = span;
  if (literal !== null && !(file === literal[0] && literal[1] <= pos && end <= literal[2] && !(pos === literal[1] && end === literal[2])))
    return null;
  r.relationCount = (r.relationCount - 1) | 0;
  const tooComplexAround = self.relationTooComplex;
  self.relationTooComplex = false;
  const isRelated = checkTypeRelatedTo(self, source, target, r.relation, null, false, entries, state);
  const old = self.relationTooComplex;
  self.relationTooComplex = tooComplexAround;
  if (old) {
    r.overflow = true;
    return TERNARY_FALSE;
  }
  return ternaryOf(isRelated);
}

/** `isSimpleTypeRelatedTo`. `sd` and `td` are the `TypeData` of `s` and `t`. */
function isSimpleTypeRelatedTo(
  self: Checker,
  s: TypeId,
  sd: Pinned<Held>,
  t: TypeId,
  td: Pinned<Held>,
  relation: Relation,
  errorReporter: Pinned<Relater> | null,
): boolean {
  // No rule has an object type on both sides.
  if (isObjectKind(sd) && isObjectKind(td)) return false;
  return isSimpleTypeRelatedToByRule(self, s, t, relation, errorReporter);
}

/** The rules of `isSimpleTypeRelatedTo`. `s` and `t` mean the same as there. */
function isSimpleTypeRelatedToByRule(
  self: Checker,
  source: TypeId,
  target: TypeId,
  relation: Relation,
  errorReporter: Pinned<Relater> | null,
): boolean {
  const s = checkerFlags(self, source);
  const t = checkerFlags(self, target);
  if ((t & ANY) !== 0 || (s & NEVER) !== 0 || source === TYPE_ID_BLANK || source === TYPE_ID_WILDCARD) return true;
  if ((t & UNKNOWN) !== 0 && !(relation === Relation.StrictSubtype && (s & ANY) !== 0)) return true;
  if ((t & NEVER) !== 0) return false;
  // Every rule below is about a primitive or `any` as the source, or about `object` or a union as the target.
  if ((s & (PRIMITIVE | ANY)) === 0 && (t & (NON_PRIMITIVE | TF_UNION)) === 0) return false;
  if (
    ((s & STRING_LIKE) !== 0 && (t & STRING) !== 0) ||
    ((s & NUMBER_LIKE) !== 0 && (t & NUMBER) !== 0) ||
    ((s & BIGINT_LIKE) !== 0 && (t & BIGINT) !== 0) ||
    ((s & BOOLEAN_LIKE) !== 0 && (t & BOOLEAN) !== 0) ||
    ((s & ES_SYMBOL_LIKE) !== 0 && (t & ES_SYMBOL) !== 0)
  )
    return true;
  // `source.AsLiteralType().value == target.AsLiteralType().value`, of two strings or two numbers.
  let isSameValue: boolean = (s & t & (STRING_LITERAL | NUMBER_LITERAL)) !== 0;
  if (isSameValue) {
    const a = literalValue(self, source);
    const b = literalValue(self, target);
    isSameValue = a !== null && b !== null && isEqualValue(a, b);
  }
  if (isSameValue && (s & ENUM_LITERAL) !== 0 && (t & ENUM_LITERAL) === 0) return true;
  if ((s & t & ENUM_LIKE) !== 0 && ((s & t & (ENUM | TF_UNION)) !== 0 || isSameValue)) {
    const a = symbolOfEnumLike(self, source);
    const b = symbolOfEnumLike(self, target);
    if (
      a !== null &&
      b !== null &&
      (((s & t & ENUM) !== 0 && self.files.symbol(a).name === self.files.symbol(b).name) ||
        ((s & t & ENUM_LITERAL) !== 0 && ((s & t & TF_UNION) !== 0 || isSameValue))) &&
      isEnumTypeRelatedTo(self, a, b, errorReporter)
    )
      return true;
  }
  // Without strictNullChecks they are assignable to anything but `never`, which a union or an
  // intersection may reduce to.
  const isLax = !self.p.files.options.strictNullChecks && (t & UNION_OR_INTERSECTION) === 0;
  if (((s & UNDEFINED) !== 0 && (isLax || (t & (UNDEFINED | VOID)) !== 0)) || ((s & NULL) !== 0 && (isLax || (t & NULL) !== 0)))
    return true;
  if (
    (s & OBJECT) !== 0 &&
    (t & NON_PRIMITIVE) !== 0 &&
    !(relation === Relation.StrictSubtype && !isFreshObjectLiteralType(self, source) && isEmptyAnonymousObjectType(self, source))
  )
    return true;
  if (!relationIsLenient(relation)) return false;
  // So that enums can be used as bit flags.
  const isNumericMember = (t & NUMBER_LITERAL) !== 0 && (t & ENUM_LITERAL) !== 0;
  return (
    (s & ANY) !== 0 ||
    ((s & NUMBER) !== 0 && ((t & ENUM) !== 0 || isNumericMember)) ||
    ((s & NUMBER_LITERAL) !== 0 && (s & ENUM_LITERAL) === 0 && ((t & ENUM) !== 0 || (isNumericMember && isSameValue))) ||
    ((t & TF_UNION) !== 0 && isUnknownLikeUnionType(self, target))
  );
}

/** `t.AsLiteralType().value`, of a string or a number. */
function literalValue(self: Checker, ty: TypeId): EnumValue | null {
  "use inline";
  const tyData = check_Data(self, ty);
  switch (tyData.it.kind) {
    case TypeDataKind.StringLit:
      return { kind: EnumValueKind.String, value: tyData.it.value };
    case TypeDataKind.NumberLit:
      return { kind: EnumValueKind.Number, value: tyData.it.bits };
    case TypeDataKind.EnumLit:
      return tyData.it.value;
    default:
      return null;
  }
}

/**
 * `==` of two such values, or of two enum member values. Numbers are `jsnum.Number`, compared
 * as floats: `-0` equals `0`, and `NaN` differs from itself.
 */
function isEqualValue(a: EnumValue, b: EnumValue): boolean {
  "use inline";
  if (a.kind === EnumValueKind.Number && b.kind === EnumValueKind.Number) {
    const a2 = a.value;
    const b2 = b.value;
    return floatOf(a2) === floatOf(b2);
  }
  return equalsEnumValue(a, b);
}

function areEnumMembersWithOtherValues(source: Pinned<Held>, target: Pinned<Held>): boolean {
  "use inline";
  if (source.it.kind === TypeDataKind.EnumLit && target.it.kind === TypeDataKind.EnumLit) {
    if (!isEqualValue(source.it.value, target.it.value)) return true;
  }
  return false;
}

function isLiteralComparableToUnionOfUnits(self: Checker, given: [TypeId, Pinned<Held>], given2: [TypeId, Pinned<Held>]): boolean | null {
  const [source, sd] = given;
  const [target, td] = given2;
  let union: u32;
  let members: Lasting<TypeId[]>;
  let literal: u32;
  let data: Pinned<Held>;
  if (sd.it.kind === TypeDataKind.Union) {
    const sdMembers = sd.it.value;
    union = source;
    members = sdMembers;
    literal = target;
    data = td;
  } else if (td.it.kind === TypeDataKind.Union) {
    const tdMembers = td.it.value;
    union = target;
    members = tdMembers;
    literal = source;
    data = sd;
  } else {
    return null;
  }
  let isEnumMember: boolean;
  switch (data.it.kind) {
    case TypeDataKind.StringLit:
    case TypeDataKind.NumberLit:
    case TypeDataKind.BigIntLit:
    case TypeDataKind.BoolLit:
      isEnumMember = false;
      break;
    case TypeDataKind.EnumLit:
      isEnumMember = true;
      break;
    default:
      return null;
  }
  const kinds = checkerTypes(self).memberFlags(union);
  if (
    (kinds & ~(LITERAL | ENUM_LITERAL | NULLABLE)) !== 0 ||
    ((kinds & NULLABLE) !== 0 && !self.p.files.options.strictNullChecks) ||
    !hasNoFreshLiteral(self, union) ||
    mayBeReduced(self, union)
  )
    return null;
  if (containsType(self, members, literal)) return true;
  if (isEnumMember || (kinds & ENUM_LITERAL) !== 0) {
    const value = literalValue(self, literal);
    if (
      members.some(x => {
        const b = literalValue(self, x);
        return value !== null && b !== null && isEqualValue(value, b);
      })
    ) {
      return null;
    }
  }
  return false;
}

/** `t.symbol`, of a type with `TypeFlagsEnumLike`. */
function symbolOfEnumLike(self: Checker, ty: TypeId): Sym | null {
  "use inline";
  const tyData = check_Data(self, ty);
  if (tyData.it.kind === TypeDataKind.Enum || tyData.it.kind === TypeDataKind.EnumLit) {
    const symbol =
      tyData.it.kind === TypeDataKind.Enum ? tyData.it.symbol : tyData.it.kind === TypeDataKind.EnumLit ? tyData.it.member : unreachable();
    return symbol;
  }
  return unionEnumSymbol(self, ty);
}

/** `isEnumTypeRelatedTo` */
function isEnumTypeRelatedTo(self: Checker, source: Sym, target: Sym, errorReporter: Pinned<Relater> | null): boolean {
  const source2 = enumOf(self, source);
  const target2 = enumOf(self, target);
  if (source2.equals(target2)) return true;
  // A `const enum` is related only to itself.
  if (
    self.files.symbol(source2).name !== self.files.symbol(target2).name ||
    (self.files.flags(source2) & SYM_FLAGS_REGULAR_ENUM) === 0 ||
    (self.files.flags(target2) & SYM_FLAGS_REGULAR_ENUM) === 0
  )
    return false;
  const x = self.enumRelation.lookUp([source2, target2]);
  if (x !== undefined) {
    const isRelated = x;
    if (isRelated || errorReporter === null) return isRelated;
  }
  const before = nonCacheableMark(self);
  const theirs = pinned(exportsInOrder(self, target2));
  let isRelated: boolean;
  block: {
    const all = exportsInOrder(self, source2).all();
    for (const [name, member] of all) {
      // An export of a namespace merged with the enum isn't an enum member.
      if ((self.files.flags(member) & SYM_FLAGS_ENUM_MEMBER) === 0) continue;
      const found =
        theirs.all().find(([n]) => {
          return n === name;
        }) ?? null;
      const other =
        found !== null && (self.files.flags(found[1]) & SYM_FLAGS_ENUM_MEMBER) >>> 0 === SYM_FLAGS_ENUM_MEMBER ? found[1] : null;
      if (other === null) {
        if (errorReporter !== null) {
          const declared = enumType(self, target2);
          const declared2 = pinned(typeToStringFullyQualified(self, declared));
          const args: Arg = { kind: ArgKind.Sym, value: member };
          const args2: Arg = { kind: ArgKind.Bytes, value: declared2.bytes() };
          reportError(self, errorReporter, 2324, [args, args2]);
        }
        isRelated = false;
        break block;
      }
      const actual = enumMemberValueOfSymbol(self, member);
      const expected = enumMemberValueOfSymbol(self, other);
      let code: u32;
      let values: [EnumValue | null, EnumValue | null];
      if (actual !== null && expected !== null && !isEqualValue(actual, expected)) {
        code = 4125;
        values = [expected, actual];
      } else if (
        (actual !== null && actual.kind === EnumValueKind.String && expected === null) ||
        (actual === null && expected !== null && expected.kind === EnumValueKind.String)
      ) {
        const known: EnumValue =
          actual !== null && actual.kind === EnumValueKind.String && expected === null
            ? actual!
            : actual === null && expected !== null && expected.kind === EnumValueKind.String
              ? expected
              : unreachable();
        code = 4126;
        values = [known, null];
      } else {
        continue;
      }
      if (errorReporter !== null) {
        let count = 0;
        for (const item of [values[0], values[1]] as const) {
          if (item === null) continue;
          count++;
        }
        const count2 = 2 + count;
        const v = values[0];
        const buf: Pinned<Buf> | null = v !== null ? enumValueText(self, v) : null;
        const buf2 = buf ?? pinned(new Buf());
        const valuesV = values[1];
        const buf3: Pinned<Buf> | null = valuesV !== null ? enumValueText(self, valuesV) : null;
        const buf4 = buf3 ?? pinned(new Buf());
        const first: Arg = { kind: ArgKind.Bytes, value: buf2.bytes() };
        const second: Arg = { kind: ArgKind.Bytes, value: buf4.bytes() };
        reportError(
          self,
          errorReporter,
          code,
          subarray([{ kind: ArgKind.Sym, value: target2 }, { kind: ArgKind.Sym, value: other }, first, second], 0, count2),
        );
      }
      isRelated = false;
      break block;
    }
    isRelated = true;
  }
  const cacheableMark = nonCacheableMark(self);
  if (before[0] === cacheableMark[0] && before[1] === cacheableMark[1]) self.enumRelation.insert([source2, target2], isRelated);
  return isRelated;
}

/** `getNormalizedType` */
export function checkerNormalized(self: Checker, ty: TypeId, writing: boolean): TypeId {
  let t: TypeId = ty;
  for (;;) {
    const data = check_Data(self, t);
    const it = data.it;
    let n: TypeId;
    matched: {
      arm: {
        switch (it.kind) {
          case TypeDataKind.Union:
            if (!mayBeReduced(self, t)) return t;
            break arm;
          case TypeDataKind.Intersection:
            break arm;
          case TypeDataKind.IndexedAccess:
          case TypeDataKind.Cond:
            n = checkerSimplified(self, t, writing);
            break matched;
          case TypeDataKind.Tuple: {
            const flags = it.flags;
            const readonly = it.readonly;
            if (flags.some(x => x.and(ELEM_FLAGS_VARIADIC).equals(ELEM_FLAGS_VARIADIC))) {
              const elems = typeArguments(self, t);
              const simpler = pinned(new Vec<u32>(64));
              simpler.reserve(elems.length);
              for (const elem of elems) simpler.push(checkerSimplified(self, elem, writing));
              if (isSameList(simpler.all(), elems, (x, y) => x === y)) n = t;
              else n = normalizedTuple(self, simpler.all(), flags, readonly);
              break matched;
            }
            const n2 = withoutAliasOfReference(self, t);
            if (n2 !== t) noteReferenceOfDeferred(self, t, n2);
            return n2;
          }
          case TypeDataKind.Substitution: {
            const base = it.base;
            if (writing) {
              n = base;
              break matched;
            }
            n = substitutionIntersection(self, it.base, it.constraint);
            break matched;
          }
          case TypeDataKind.Ref: {
            // `createTypeReference(t.Target(), getTypeArguments(t))`, of a deferred type reference.
            const n2 = withoutAliasOfReference(self, t);
            if (n2 !== t) {
              noteReferenceOfDeferred(self, t, n2);
              n = n2;
            } else {
              n = singleBaseForNonAugmentingSubtype(self, t) ?? t;
            }
            break matched;
          }
        }
        if (isFreshLiteralKind(data)) {
          n = withFreshness(self, t, false);
          break matched;
        }
        // A union only changes if one of its members is an intersection.
        return t;
      }
      n = normalizedUnionOrIntersection(self, t, data, writing);
    }
    if (n === t) return t;
    t = n;
  }
}

/** `getNormalizedUnionOrIntersectionType` */
function normalizedUnionOrIntersection(self: Checker, t: TypeId, data: Pinned<Held>, writing: boolean): TypeId {
  const reduced = shapeReduced(self, t);
  if (reduced !== t) return reduced;
  if (data.it.kind === TypeDataKind.Intersection) {
    const parts = data.it.value;
    // `Partial<T>[K] & {}` is `T[K] & {}`.
    if (!maybeTypeOfKind(self, t, INSTANTIABLE)) return t;
    // `shouldNormalizeIntersection`
    let hasInstantiable: boolean = false;
    let hasNullableOrEmpty: boolean = false;
    const all = parts;
    let found: boolean = false;
    for (const item of all) {
      hasInstantiable = hasInstantiable || isInstantiable(self, item);
      hasNullableOrEmpty = hasNullableOrEmpty || typeIdIsNull(item) || typeIdIsUndefined(item) || isEmptyAnonymousObjectType(self, item);
      if (hasInstantiable && hasNullableOrEmpty) {
        found = true;
        break;
      }
    }
    if (found) {
      const normalized2 = mappedList<u32, u32>(parts, item => checkerNormalized(self, item, writing));
      if (!isSameList(normalized2.all(), parts, (x, y) => x === y)) return unionsIntersection(self, normalized2.all());
    }
  }
  return t;
}

/** `getSimplifiedType` */
export function checkerSimplified(self: Checker, t: TypeId, writing: boolean): TypeId {
  "use inline";
  const data2 = check_Data(self, t);
  if (data2.it.kind === TypeDataKind.IndexedAccess) return simplifiedIndexedAccess(self, t, writing);
  if (data2.it.kind === TypeDataKind.Cond) return simplifiedConditional(self, t, writing);
  return t;
}

/** `getSimplifiedIndexedAccessType` */
function simplifiedIndexedAccess(self: Checker, t: TypeId, writing: boolean): TypeId {
  const known = self.simplified[bitOf(writing)].get2(t);
  if (known !== null) return known;
  const cyclesBefore = self.cycles;
  self.simplified[bitOf(writing)].insert(t, t);
  let ty: TypeId = simplifiedIndexedAccessWorker(self, t, writing);
  if (ty !== t) ty = filter(self, ty, (given, m) => m !== t);
  // A result computed while a resolution cycle was hit isn't cacheable.
  if (self.cycles !== cyclesBefore) self.simplified[bitOf(writing)].remove(t);
  else if (ty !== t) self.simplified[bitOf(writing)].insert(t, ty);
  return ty;
}

function simplifiedIndexedAccessWorker(self: Checker, t: TypeId, writing: boolean): TypeId {
  const data2 = check_Data(self, t);
  if (data2.it.kind !== TypeDataKind.IndexedAccess) return t;
  const { obj, index } = data2.it;
  const object = checkerSimplified(self, obj, writing);
  const indexTy = checkerSimplified(self, index, writing);
  // T[A | B] is T[A] | T[B] for reading, T[A] & T[B] for writing.
  const indexTyData = check_Data(self, indexTy);
  if (indexTyData.it.kind === TypeDataKind.Union) {
    const parts = indexTyData.it.value;
    const all = parts;
    const types = pinned(new Vec<u32>());
    types.reserve(all.length);
    for (const item of all) {
      const one = indexedAccess(self, object, item);
      types.push(checkerSimplified(self, one, writing));
    }
    if (writing) return unionsIntersection(self, types.all());
    return checkerUnion(self, types.all());
  }
  if (!isInstantiable(self, indexTy)) {
    const distributed = distributeIndexOverObjectType(self, object, indexTy, writing);
    if (distributed !== null) return distributed;
  }
  // `getElementTypeOfSliceOfTupleType`. A tuple with a `...T` element, indexed outside its
  // fixed elements, gives the union of all its element types for `number`, and otherwise the
  // union of the element types from the first non-fixed element on.
  const objectData = check_Data(self, object);
  if (objectData.it.kind === TypeDataKind.Tuple) {
    const flags = objectData.it.flags;
    if (isGenericTupleType(self, object) && isNumberLike(self, indexTy)) {
      const elems = typeArguments(self, object);
      const from = indexTy === TYPE_ID_NUMBER ? 0 : fixedLength(flags);
      if (from < elems.length) {
        const end = elems.length;
        const types = pinned(new Vec<u32>());
        types.reserve(Math.max(end - from, 0));
        for (let i = from; i < end; i++) {
          types.push(
            flags[i].and(ELEM_FLAGS_VARIADIC).equals(ELEM_FLAGS_VARIADIC) ? indexedAccess(self, elems[i], TYPE_ID_NUMBER) : elems[i],
          );
        }
        if (writing) return unionsIntersection(self, types.all());
        return checkerUnion(self, types.all());
      }
    }
  }
  // { [P in K]: Box<T[P]> }[X] is Box<T[X]>.
  if (isGenericMappedType(self, object)) {
    const substituted = substituteIndexedGenericMapped(self, object, index);
    if (substituted !== null) return mapType(self, substituted, (c, m) => checkerSimplified(c, m, writing));
  }
  return t;
}

/**
 * `distributeIndexOverObjectType`: (T | U)[K] is T[K] | U[K] for reading, T[K] & U[K] for
 * writing. (T & U)[K] is T[K] & U[K].
 */
export function distributeIndexOverObjectType(self: Checker, object: TypeId, index: TypeId, writing: boolean): TypeId | null {
  const it = check_Data(self, object).it;
  let parts: Lasting<TypeId[]>;
  let isIntersection: boolean;
  if (it.kind === TypeDataKind.Union) {
    parts = it.value;
    isIntersection = false;
  } else {
    if (it.kind === TypeDataKind.Intersection && !shouldDeferIndexType(self, object, 0)) {
      parts = it.value;
      isIntersection = true;
    } else {
      return null;
    }
  }
  const all = parts;
  const types = pinned(new Vec<u32>());
  types.reserve(all.length);
  for (const item of all) {
    const one = indexedAccess(self, item, index);
    types.push(checkerSimplified(self, one, writing));
  }
  return isIntersection || writing ? unionsIntersection(self, types.all()) : checkerUnion(self, types.all());
}

/**
 * `substituteIndexedMappedType`, for a mapped type whose keys aren't resolved yet. Returns
 * `null` if its `as` clause renames them (`MappedTypeNameTypeKindRemapping`).
 */
export function substituteIndexedGenericMapped(self: Checker, object: TypeId, index: TypeId): TypeId | null {
  const origin = mappedOrigin(self, object);
  if (origin === null) return null;
  const [file, node, mapper] = origin;
  const mapped = mappedDecl(self, file, node);
  // `getMappedTypeNameTypeKind`: a name type that always yields the key itself, or no key,
  // only filters keys.
  const name = mappedNameType(self, object);
  if (name !== null) {
    const key = mappedTypeParam(self, object);
    if (!isAssignable(self, name, key)) return null;
  }
  if (typeNodeIdIsNone(mapped.ty)) return TYPE_ID_ERROR;
  const param = typeParam(self, file, mapped.param);
  const pairs = pinned(vecCopied(checkerTypes(self).mapping(mapper)));
  pairs.push([param, index]);
  const withKey = checkerTypes(self).mapper(pairs);
  const template = typeFromNode(self, file, mapped.ty);
  const template2 = instantiate(self, template, withKey);
  // Unless it declares `?` itself, the optionality comes from its modifiers type, with or
  // without `-?`.
  const optional =
    mapped.optional === MappedModifier.Add ||
    isSomeAnd(mappedModifiersType(self, object), modifiers => combinedMappedOptionality(self, modifiers) > 0);
  return optional ? optionalProperty(self, template2) : template2;
}

/** `getSimplifiedConditionalType`: `T extends U ? T : never` and `T extends U ? never : T`. */
function simplifiedConditional(self: Checker, t: TypeId, writing: boolean): TypeId {
  const known = self.simplified[bitOf(writing)].get2(t);
  if (known !== null) return known;
  const cyclesBefore = self.cycles;
  const result = simplifiedConditionalWorker(self, t, writing);
  // A result computed while a resolution cycle was hit isn't cacheable.
  if (self.cycles === cyclesBefore) self.simplified[bitOf(writing)].insert(t, result);
  return result;
}

function simplifiedConditionalWorker(self: Checker, t: TypeId, writing: boolean): TypeId {
  const check_ = condCheck(self, t);
  const extends_ = condExtends(self, t);
  const yes = condTrue(self, t);
  const no = condFalse(self, t);
  const checked = actualTypeVariable(self, check_);
  if (typeIdIsNever(no) && actualTypeVariable(self, yes) === checked) {
    if (hasAnyFlag(self, check_) || isAssignableRestrictive(self, check_, extends_)) return checkerSimplified(self, yes, writing);
    if (typeIdIsNever(unionsIntersection(self, [check_, extends_]))) return TYPE_ID_NEVER;
  } else if (typeIdIsNever(yes) && actualTypeVariable(self, no) === checked) {
    if (!hasAnyFlag(self, check_) && isAssignableRestrictive(self, check_, extends_)) return TYPE_ID_NEVER;
    if (hasAnyFlag(self, check_) || typeIdIsNever(unionsIntersection(self, [check_, extends_])))
      return checkerSimplified(self, no, writing);
  }
  return t;
}

/** `getSimplifiedTypeOrConstraint` */
function simplifiedOrConstraint(self: Checker, t: TypeId): TypeId | null {
  const simplified = checkerSimplified(self, t, false);
  if (simplified !== t) return simplified;
  return constraintOf(self, t);
}

/** `getConstraintOfType` */
export function constraintOf(self: Checker, t: TypeId): TypeId | null {
  const data2 = check_Data(self, t);
  switch (data2.it.kind) {
    case TypeDataKind.TypeParam:
    case TypeDataKind.ThisParam:
    case TypeDataKind.Marker:
      return constraintOfTypeParam(self, t);
    case TypeDataKind.IndexedAccess: {
      const { obj, index, undefined_ } = data2.it;
      // `getConstraintOfIndexedAccess`: an indexed access whose base constraint is circular has no constraint.
      if (!hasNonCircularBaseConstraint(self, t)) return null;
      return constraintOfIndexedAccess(self, obj, index, undefined_);
    }
    case TypeDataKind.Cond:
      // `getConstraintOfConditionalType`
      return hasNonCircularBaseConstraint(self, t) ? constraintFromConditional(self, t) : null;
    default:
      return baseConstraintOf(self, t);
  }
}

/** `getConstraintFromConditionalType` */
export function constraintFromConditional(self: Checker, t: TypeId): TypeId {
  "use inline";
  const constraint = constraintOfDistributiveConditional(self, t);
  if (constraint !== null) return constraint;
  return defaultConstraintOfConditional(self, t);
}

/** `getConstraintFromIndexedAccess`. `undefined` is the part of `accessFlags` that the indexed access type stores. */
function constraintOfIndexedAccess(self: Checker, obj: TypeId, index: TypeId, undefined_: boolean): TypeId | null {
  const substituted = substituteIndexedMapped(self, obj, index);
  if (substituted !== null) return substituted;
  const constraint = simplifiedOrConstraint(self, index);
  if (constraint !== null && constraint !== index) {
    const access = indexedAccessFlagged(self, obj, constraint, undefined_, null);
    if (access !== null) return access;
  }
  const typeId = simplifiedOrConstraint(self, obj);
  if (typeId !== null && typeId !== obj) return indexedAccessFlagged(self, typeId, index, undefined_, null);
  return null;
}

/** `hasNonCircularBaseConstraint` */
export function hasNonCircularBaseConstraint(self: Checker, t: TypeId): boolean {
  baseConstraint(self, t);
  // `circularConstraintType`: marked while the computation is in progress, stored with the value
  // afterwards. The read always hits, because every caller passes a kind of type that has an entry.
  if (self.constraintsMarkedCircular.all().includes(t)) return false;
  const constraint = knownConstraint(self, t);
  return !(constraint !== null && constraint[1]);
}

/** `getBaseConstraintOfType`. Returns `null` if there is none. */
export function baseConstraintOf(self: Checker, t: TypeId): TypeId | null {
  const data = check_Data(self, t);
  if (isUnionOrIntersectionKind(data) || isInstantiableKind(data) || isGenericTupleKind(data)) return resolvedBaseConstraint(self, t);
  return null;
}

/** `getBaseConstraintOrType` */
export function baseConstraintOrType(self: Checker, t: TypeId): TypeId {
  return baseConstraintOf(self, t) ?? t;
}

/** `getEffectiveConstraintOfIntersection` */
function effectiveConstraintOfIntersection(self: Checker, types: Lasting<TypeId[]>, targetIsUnion: boolean): TypeId | null {
  const constraints = pinned(new Vec<u32>());
  let hasDisjointDomainType: boolean = false;
  for (const t of types) {
    if (isInstantiable(self, t)) {
      // Follow constraints only while they're known not to be circular, so not through `T[K]`.
      let constraint: TypeId | null = constraintOf(self, t);
      let steps: i32 = 0;
      for (;;) {
        if (constraint === null) break;
        if (!isTypeParam(self, constraint)) {
          const data2 = check_Data(self, constraint);
          if (!(data2.it.kind === TypeDataKind.Keyof || data2.it.kind === TypeDataKind.Cond)) break;
        }
        if (steps >= 32) break;
        constraint = constraintOf(self, constraint);
        steps = (steps + 1) | 0;
      }
      if (constraint !== null) {
        constraints.push(constraint);
        if (targetIsUnion) constraints.push(t);
      }
    } else if (hasPrimitiveFlag(self, t) || t === TYPE_ID_OBJECT || isEmptyAnonymousObjectType(self, t)) {
      hasDisjointDomainType = true;
    }
  }
  if (constraints.length === 0 || !(targetIsUnion || hasDisjointDomainType)) return null;
  if (hasDisjointDomainType) {
    for (const t of types) {
      if (hasPrimitiveFlag(self, t) || t === TYPE_ID_OBJECT || isEmptyAnonymousObjectType(self, t)) constraints.push(t);
    }
  }
  const whole = intersectionWithoutConstraintReduction(self, constraints.all());
  return checkerNormalized(self, whole, false);
}

export function condOrigin(self: Checker, t: TypeId): [FileId, TypeNodeId, MapperId, [TypeNodeId, TypeNodeId, TypeNodeId, TypeNodeId]] {
  const data2 = check_Data(self, t);
  if (data2.it.kind !== TypeDataKind.Cond) unreachable();
  const { file, node, mapper } = data2.it;
  const kind = checkerHir(self, file).types[node].kind;
  if (kind.kind !== TypeNodeKindTag.Cond) unreachable();
  return [file, node, mapper, [kind.check_, kind.extends_, kind.yes, kind.no]];
}

/** `checkType`, `extendsType`, `resolvedTrueType` or `resolvedFalseType` of the conditional type `t`. */
export function condPiece(self: Checker, t: TypeId, which: usize): TypeId {
  const cachedValue = cachedPart(self, t, Kind.Conditional, which);
  if (cachedValue !== null) return cachedValue;
  return deriveAndCacheCondPiece(self, t, which);
}

function deriveAndCacheCondPiece(self: Checker, t: TypeId, which: usize): TypeId {
  "use noinline";
  const [file, , mapper, nodes] = condOrigin(self, t);
  return derivePart(
    self,
    [t, Kind.Conditional, which],
    c => deriveCondPiece(c, t, which),
    c => isMapperIdle(c, mapper) && isTypeNodeSettled(c, file, at4(nodes, which)),
  );
}

function deriveCondPiece(self: Checker, t: TypeId, which: usize): TypeId {
  const [file, , mapper, nodes] = condOrigin(self, t);
  const declared = typeFromNode(self, file, at4(nodes, which));
  return instantiate(self, declared, mapper);
}

export function condCheck(self: Checker, t: TypeId): TypeId {
  return condPiece(self, t, 0);
}

export function condExtends(self: Checker, t: TypeId): TypeId {
  return condPiece(self, t, 1);
}

/** `getTrueTypeFromConditionalType` */
export function condTrue(self: Checker, t: TypeId): TypeId {
  return condPiece(self, t, 2);
}

/** `getFalseTypeFromConditionalType` */
export function condFalse(self: Checker, t: TypeId): TypeId {
  return condPiece(self, t, 3);
}

/** `root.inferTypeParameters` */
function condInferParams(self: Checker, t: TypeId): Vec<TypeId> {
  const [file, , , nodes] = condOrigin(self, t);
  const params = pinned(new Vec<u32>());
  collectInferParams(self, file, nodes[1], params);
  const all = params.all();
  const vec = pinned(new Vec<u32>(64));
  vec.reserve(all.length);
  for (const item of all) vec.push(typeParam(self, file, item));
  return vec.moved();
}

/** Returns the check type if it's a naked type parameter. The conditional type then distributes over union members. */
function condDistributesOver(self: Checker, t: TypeId): TypeId | null {
  const [file, , , nodes] = condOrigin(self, t);
  const declared = typeFromNode(self, file, nodes[0]);
  return (checkerFlags(self, declared) & TYPE_PARAMETER) !== 0 ? declared : null;
}

/**
 * `getInferredTrueTypeFromConditionalType`: the true branch instantiated with `combinedMapper`.
 * `getConditionalType` creates that mapper before it defers the conditional type. Here it's recreated.
 */
function condInferredTrue(self: Checker, t: TypeId): TypeId {
  const params = pinned(condInferParams(self, t));
  if (params.length === 0) return condTrue(self, t);
  const [file, , mapper, nodes] = condOrigin(self, t);
  // `instantiateType(getActualTypeVariable(root.checkType), mapper)`
  const check_ = typeFromNode(self, file, nodes[0]);
  const check = actualTypeVariable(self, check_);
  const check2 = instantiate(self, check, mapper);
  const tupleLen = simpleTupleLen(self, file, nodes[0]);
  const checkTuples = tupleLen !== null && simpleTupleLen(self, file, nodes[1]) === tupleLen;
  // `isDeferredType(checkType, checkTuples)`
  const checkTypeDeferred = isGeneric(self, check2) || (checkTuples && hasGenericElement(self, check2));
  const context = newInference(self, params.all(), null);
  context.conditionalOuterMapper = mapper;
  if (!checkTypeDeferred) {
    const extends_ = condExtends(self, t);
    const priority = PRIORITY_NO_CONSTRAINTS | PRIORITY_ALWAYS_STRICT;
    infer(self, context, check2, extends_, priority);
  }
  const pairs = pinned(vecCopied<[u32, u32]>(checkerTypes(self).mapping(mapper), 64));
  const all = params.all();
  for (let i = 0; i < all.length; i++) {
    const param = all[i];
    // `combineTypeMappers(context.mapper, mapper)`: an inferred type is instantiated
    // with `mapper`.
    const inferred = getInferredType(self, context, i, false);
    pairs.push([param, instantiate(self, inferred, mapper)]);
  }
  recycleInference(self, context);
  const combined = checkerTypes(self).mapperOf(pairs.all());
  const declared = typeFromNode(self, file, nodes[2]);
  return instantiate(self, declared, combined);
}

/** `getDefaultConstraintOfConditionalType` */
export function defaultConstraintOfConditional(self: Checker, t: TypeId): TypeId {
  self.links.noteUncachedDerivation();
  const yes = condInferredTrue(self, t);
  const no = condFalse(self, t);
  // A branch that is `any` would make the whole assignable to anything.
  if (isAny(self, yes)) return no;
  if (isAny(self, no)) return yes;
  return checkerUnion(self, [yes, no]);
}

/** `getConstraintOfDistributiveConditionalType`, computed once (`resolvedConstraintOfDistributive`). */
function constraintOfDistributiveConditional(self: Checker, t: TypeId): TypeId | null {
  const finish = self.condDistributiveMemo.lookUp(t);
  if (finish !== undefined) {
    const cached = finish;
    return cached;
  }
  // A type that `getRestrictiveInstantiation` has already returned has no such constraint. A
  // conditional type nested in one does.
  if (self.restrictiveInstantiations.has(t)) {
    self.condDistributiveMemo.insert_2(t, null);
    return null;
  }
  const cyclesBefore = self.cycles;
  const result = constraintOfDistributiveConditionalWorker(self, t);
  // A result computed while a resolution cycle was hit may be incomplete, so it isn't cached.
  if (self.cycles === cyclesBefore) self.condDistributiveMemo.insert_2(t, result);
  return result;
}

function constraintOfDistributiveConditionalWorker(self: Checker, t: TypeId): TypeId | null {
  const param = condDistributesOver(self, t);
  if (param === null) return null;
  const [file, node, mapper]: [FileId, TypeNodeId, MapperId, [TypeNodeId, TypeNodeId, TypeNodeId, TypeNodeId]] = condOrigin(self, t);
  const check_ = condCheck(self, t);
  const constraint = simplifiedOrConstraint(self, check_);
  if (constraint === null) return null;
  if (constraint === check_) return null;
  const withConstraint = prependTypeMapping(self, param, constraint, mapper);
  const instantiated = conditionalTypeUncached(self, file, node, withConstraint, true, null);
  return !typeIdIsNever(instantiated) ? instantiated : null;
}

/** `isDistributionDependent` */
function isDistributionDependent(self: Checker, t: TypeId): boolean {
  const param = condDistributesOver(self, t);
  if (param === null) return false;
  const [file, , , nodes] = condOrigin(self, t);
  return isTypeParameterPossiblyReferenced(self, param, file, nodes[2]) || isTypeParameterPossiblyReferenced(self, param, file, nodes[3]);
}

/** `isTypeParameterPossiblyReferenced` */
function isTypeParameterPossiblyReferenced(self: Checker, tp: TypeId, file: FileId, node: TypeNodeId): boolean {
  if (typeNodeIdIsNone(node)) return false;
  const scope = checkerBound(self, file).typeScope[node];
  const referenced = identityMapperForNode(self, file, scope, node);
  return checkerTypes(self).map(referenced, tp) !== null;
}

export function mappedOrigin(self: Checker, t: TypeId): [FileId, TypeNodeId, MapperId] | null {
  const data2 = check_Data(self, t);
  if (data2.it.kind === TypeDataKind.Anon && data2.it.origin.kind === OriginKind.Mapped) {
    const { first: file, second: node } = data2.it.origin;
    return [file, node, data2.it.mapper];
  }
  return null;
}

/**
 * `getTemplateTypeFromMappedType`: with the missing type added when the mapped type makes
 * properties optional.
 */
export function mappedTemplate(self: Checker, t: TypeId): TypeId {
  const origin = mappedOrigin(self, t);
  if (origin === null) return TYPE_ID_BLANK;
  const [file, node] = origin;
  self.links.noteUncachedDerivation();
  const mapped = mappedDecl(self, file, node);
  if (typeNodeIdIsNone(mapped.ty)) return TYPE_ID_ERROR;
  const declared = typeFromNode(self, file, mapped.ty);
  const declared2 = mapped.optional === MappedModifier.Add ? optionalProperty(self, declared) : declared;
  const mapper = mappedMapper(self, t);
  return instantiate(self, declared2, mapper);
}

/**
 * `getTypeParameterFromMappedType`. An instantiated mapped type has a fresh type parameter,
 * which ranges over the instantiated keys (`instantiateAnonymousType`).
 */
export function mappedTypeParam(self: Checker, t: TypeId): TypeId {
  const origin = mappedOrigin(self, t);
  if (origin === null) return TYPE_ID_BLANK;
  const [file, node, mapper] = origin;
  const param = mappedDecl(self, file, node).param;
  return clonedTypeParam(self, file, param, mapper);
}

/**
 * `MappedType.mapper`: maps the outer type parameters of the mapped type `t`, and maps the
 * declared type parameter to `t`'s own.
 */
function mappedMapper(self: Checker, t: TypeId): MapperId {
  const origin = mappedOrigin(self, t);
  if (origin === null) return MAPPER_ID_IDENTITY;
  const [file, node, mapper] = origin;
  const declared = typeParam(self, file, mappedDecl(self, file, node).param);
  const own = mappedTypeParam(self, t);
  if (own === declared) return mapper;
  const pairs = pinned(vecCopied(checkerTypes(self).mapping(mapper)));
  pairs.retain(p => p[0] !== declared);
  pairs.push([declared, own]);
  return checkerTypes(self).mapper(pairs);
}

/** `getConstraintTypeFromMappedType` */
export function mappedKeys(self: Checker, t: TypeId): TypeId {
  // `mappedConstraint` returns the error type for a key that's in progress, and keeps returning it from
  // then on. A cycle can still be found after the part is cached, where `instantiate` ignores older
  // results. That's an error, and rare, so once the task finds one, nothing is cached or read anymore.
  if (self.mappedConstraintsInProgress.length !== 0 || self.links.hasFoundCircularMappedConstraint) {
    self.links.noteUncachedDerivation();
    return deriveMappedKeys(self, t);
  }
  const cachedValue = cachedPart(self, t, Kind.Mapped, MappedPart.ConstraintType);
  if (cachedValue !== null) return cachedValue;
  const origin = mappedOrigin(self, t);
  if (origin === null) return TYPE_ID_BLANK;
  const mapper = origin[2];
  // The type it instantiates is in `Program.mappedParamConstraints`, which is guarded by
  // the same counters and never overwrites an entry.
  return derivePart(
    self,
    [t, Kind.Mapped, MappedPart.ConstraintType],
    c => deriveMappedKeys(c, t),
    c => isMapperIdle(c, mapper) && !c.links.hasFoundCircularMappedConstraint,
  );
}

function deriveMappedKeys(self: Checker, t: TypeId): TypeId {
  const origin = mappedOrigin(self, t);
  if (origin === null) return TYPE_ID_BLANK;
  const [file, node, mapper] = origin;
  return mappedConstraint(self, file, node, mapper);
}

/** `getNameTypeFromMappedType` */
export function mappedNameType(self: Checker, t: TypeId): TypeId | null {
  const origin = mappedOrigin(self, t);
  if (origin === null) return null;
  const [file, node] = origin;
  if (typeNodeIdIsNone(mappedDecl(self, file, node).nameTy)) return null;
  self.links.noteUncachedDerivation();
  const declared = declaredNameTypeOfMapped(self, file, node);
  const mapper = mappedMapper(self, t);
  return instantiate(self, declared, mapper);
}

export function mappedOptionalModifier(self: Checker, t: TypeId): MappedModifier {
  "use inline";
  const origin = mappedOrigin(self, t);
  if (origin !== null) {
    const [file, node] = origin;
    return mappedDecl(self, file, node).optional;
  }
  return MappedModifier.None;
}

/** `getModifiersTypeFromMappedType`. `null` means `unknown`. */
export function mappedModifiersType(self: Checker, t: TypeId): TypeId | null {
  const origin = mappedOrigin(self, t);
  if (origin === null) return null;
  const [file, node, mapper] = origin;
  self.links.noteUncachedDerivation();
  const modifiersSource = mappedModifiersSource(self, file, node);
  if (modifiersSource === null) return null;
  const declared = modifiersSource[0];
  return instantiate(self, declared, mapper);
}

/** `getApparentTypeOfMappedType` */
export function apparentTypeOfMapped(self: Checker, t: TypeId): TypeId {
  // It begins with the constraint type of the mapped type as declared, so the same applies as in `mappedKeys`.
  if (self.mappedConstraintsInProgress.length !== 0 || self.links.hasFoundCircularMappedConstraint) {
    self.links.noteUncachedDerivation();
    return deriveApparentTypeOfMapped(self, t)[0];
  }
  const cachedValue = cachedPart(self, t, Kind.Mapped, MappedPart.ApparentType);
  if (cachedValue !== null) return cachedValue;
  const origin = mappedOrigin(self, t);
  if (origin === null) return t;
  const [file, node, mapper] = origin;
  // The base constraint of the modifiers type is in `Program.constraints`, guarded by the
  // counters. An array or a tuple is rebuilt each time, from instantiations with other
  // mappers, which are all final if no instantiation is in progress.
  const typeId = deriveSettled(
    self,
    c => deriveApparentTypeOfMapped(c, t),
    (c2, [apparent, hasModifiersType]) => {
      return (
        !c2.links.hasFoundCircularMappedConstraint &&
        (!hasModifiersType ||
          (isMapperIdle(c2, mapper) && isMappedModifiersSourceSettled(c2, file, node) && (apparent === t || c2.instantiationDepth === 0)))
      );
    },
  );
  const apparent = typeId[0][0];
  const stored = typeId[1];
  if (stored !== null) cachePart(self, [t, Kind.Mapped, MappedPart.ApparentType], apparent, stored);
  return apparent;
}

/**
 * `getApparentMappedTypeKeys` for `{ [P in keyof X as N]: .. }`: `N` (`name`) applied to the known keys of `X`.
 * Returns `null` if the constraint isn't declared with `keyof` (`isMappedTypeWithKeyofConstraintDeclaration`).
 */
function apparentMappedTypeKeys(self: Checker, name: TypeId, mapped: TypeId): TypeId | null {
  const origin = mappedOrigin(self, mapped);
  if (origin === null) return null;
  const [file, node, mapper] = origin;
  const modifiersSource = mappedModifiersSource(self, file, node);
  if (modifiersSource === null) return null;
  if (!modifiersSource[1]) return null;
  const declared = modifiersSource[0];
  const modifiers = instantiate(self, declared, mapper);
  const apparent = apparentType(self, modifiers);
  const param = mappedTypeParam(self, mapped);
  // `forEachMappedTypePropertyKeyTypeAndIndexSignatureKeyType`. A non-public property has the
  // key type `never`.
  const keyTypes = pinned(new Vec<u32>());
  const owner = reducedApparentTypeAsObject(self, apparent);
  if (isAny(self, apparent)) {
    keyTypes.push(TYPE_ID_STRING);
  } else {
    const members = checkerMembers(self, owner);
    if (members !== null) {
      for (const prop of members.resolved.shape.props) {
        const isPublic = (prop.flags & (PROP_FLAGS_PRIVATE | PROP_FLAGS_PROTECTED)) === 0;
        keyTypes.push(isPublic ? (keyTypeOfProp(self, owner, prop) ?? TYPE_ID_NEVER) : TYPE_ID_NEVER);
      }
      for (const item of structured(self, members).indexInfos()) keyTypes.push(item.key);
    }
  }
  const keys = pinned(roomy<u32>(keyTypes.length));
  for (const key of keyTypes.all()) {
    const one = mapperFrom(self, [param], [key]);
    keys.push(instantiate(self, name, one));
  }
  return checkerUnion(self, keys.all());
}

/** `getCombinedMappedTypeOptionality`: -1 if optionality is stripped, 1 if it's added. */
function combinedMappedOptionality(self: Checker, t: TypeId): i32 {
  if (mappedOrigin(self, t) !== null) {
    switch (mappedOptionalModifier(self, t)) {
      case MappedModifier.Remove:
        return -1;
      case MappedModifier.Add:
        return 1;
      default: {
        const of = mappedModifiersType(self, t);
        if (of !== null && of !== t) return combinedMappedOptionality(self, of);
        return 0;
      }
    }
  }
  const data2 = check_Data(self, t);
  if (data2.it.kind === TypeDataKind.Intersection) {
    const parts = data2.it.value;
    const first = combinedMappedOptionality(self, parts[0]);
    const all = parts;
    if (
      allFrom(1, all.length, i => {
        const p = all[i];
        return combinedMappedOptionality(self, p) === first;
      })
    ) {
      return first;
    }
    return 0;
  }
  return 0;
}

/** `isMappedTypeGenericIndexedAccess` */
function isMappedTypeGenericIndexedAccess(self: Checker, t: TypeId): boolean {
  const data2 = check_Data(self, t);
  if (data2.it.kind !== TypeDataKind.IndexedAccess) return false;
  const { obj, index } = data2.it;
  const origin = mappedOrigin(self, obj);
  if (origin === null) return false;
  const [file, node] = origin;
  const mapped = mappedDecl(self, file, node);
  return (
    mapped.optional !== MappedModifier.Remove &&
    typeNodeIdIsNone(mapped.nameTy) &&
    !isGenericMappedType(self, obj) &&
    isGenericIndexType(self, index)
  );
}

/**
 * `instantiateType(t, reportUnreliableMapper)`. Call when a marker type parameter of a
 * variance computation was inspected in a way that the variance doesn't account for.
 */
function reportUnreliable(self: Checker, t: TypeId): void {
  if ((checkerTypes(self).objectFlags(t) & OBJECT_FLAGS_HAS_MARKER) === OBJECT_FLAGS_HAS_MARKER) self.reliability |= REPORTS_UNRELIABLE;
}

function reportUnmeasurable(self: Checker, t: TypeId): void {
  if ((checkerTypes(self).objectFlags(t) & OBJECT_FLAGS_HAS_MARKER) === OBJECT_FLAGS_HAS_MARKER) self.reliability |= REPORTS_UNMEASURABLE;
}

/** `isMarkerType` for a reference to a class or an interface. */
function isMarkerType(self: Checker, t: TypeId): boolean {
  // `getVariances`: arrays are never measured.
  if ((checkerTypes(self).objectFlags(t) & OBJECT_FLAGS_HAS_MARKER) !== OBJECT_FLAGS_HAS_MARKER || isArray(self, t)) return false;
  const data2 = check_Data(self, t);
  if (data2.it.kind !== TypeDataKind.Ref) return false;
  const target = data2.it.target;
  const params = allTypeParamsOfSymbol(self, target);
  const args = typeArguments(self, t);
  return areMarkerArguments(self, target, listDeref(params), args);
}

/**
 * True if the instantiation of `sym` (whose type parameters are `params`) with `args` was created
 * by `createMarkerType`, that is, each parameter maps to itself except one that's replaced by a
 * marker. `variancesOf` creates these once it has started on `sym`. Until then such an
 * instantiation uses the variances of `sym` like any other, which is what starts the computation.
 */
function areMarkerArguments(self: Checker, sym: Sym, params: Lasting<TypeId[]>, args: Lasting<TypeId[]>): boolean {
  if (params.length !== args.length) return false;
  let measured: [TypeId, TypeId] | null = null;
  const count = Math.min(args.length, params.length);
  for (let i = 0; i < count; i++) {
    const arg = args[i];
    const param = params[i];
    if ((checkerTypes(self).objectFlags(arg) & OBJECT_FLAGS_HAS_MARKER) === OBJECT_FLAGS_HAS_MARKER && isTypeParam(self, arg)) {
      const old = measured;
      measured = [param, arg];
      if (old !== null) return false;
    } else if (arg !== param) {
      return false;
    }
  }
  if (measured === null) return false;
  const [param, marker] = measured;
  const modifiers = (typeParamModifiers(self, sym, param) & (FLAGS_IN | FLAGS_OUT)) >>> 0;
  // `checkTypeParameterDeferred` creates marker types with its own two markers, for a
  // parameter declared `in` or `out` but not both.
  if (marker === TYPE_ID_MARKER_SUPER_FOR_CHECK || marker === TYPE_ID_MARKER_SUB_FOR_CHECK) {
    if (modifiers !== FLAGS_IN && modifiers !== FLAGS_OUT) return false;
    // The answer depends on the current node, which isn't part of a relation's cache key. Don't
    // cache a comparison that depends on it, because a task checking an earlier file could hit
    // the entry. tsgo repeats a failed one anyway, since this check compares with `reportErrors`.
    markTaintedByPatternFrom(self, self.frames.length);
    return hasTypeParameterDeferredCheckStarted(self, sym, param);
  }
  // `getVariancesWorker` takes the variance of a parameter declared `in` or `out` from the
  // modifiers and doesn't create a marker type.
  if (modifiers !== 0) return false;
  if (self.variancesInProgress.length > 0 && self.variancesInProgress.room[self.variancesInProgress.length - 1].equals(sym)) return true;
  if (self.variancesInProgress.all().some(other => other.equals(sym))) {
    self.measurementsCrossed = wrapU64(self.measurementsCrossed + 1n);
    self.hasOtherAssumptions = true;
    return true;
  }
  if (self.p.variances.get(self.task, sym) !== null) return true;
  return self.variancesTakenOfCycles.has(sym);
}

/**
 * True if `checkTypeParameterDeferred` has reached a declaration of the type parameter `param`
 * of `sym`. That's where `createMarkerType` adds its two marker types to `markerTypes`.
 * `c.currentNode` is the type parameter it's checking now.
 */
function hasTypeParameterDeferredCheckStarted(self: Checker, sym: Sym, param: TypeId): boolean {
  const currentSourceElement = self.currentSourceElement;
  if (!(currentSourceElement !== null && currentSourceElement.kind === CurrentNodeKind.Node)) return true;
  const { first: currentFile, second: current } = currentSourceElement;
  const data2 = checkerHir(self, currentFile).data(current);
  if (data2.kind !== NodeDataKind.TypeParam) return true;
  const current2 = data2.value;
  const paramData = check_Data(self, param);
  if (paramData.it.kind !== TypeDataKind.TypeParam) return false;
  const { first: of, second: id } = paramData.it;
  const name = checkerHir(self, of).typeParams[id].name;
  const lists = pinned(typeParameterLists(self, sym));
  // No marker type of `sym` replaces one of its outer type parameters.
  const all = lists.all();
  let found: boolean = false;
  for (const item of all) {
    if (item[0] === of) {
      const range = item[1].range();
      if (id >= range[0] && id < range[1]) {
        found = true;
        break;
      }
    }
  }
  if (!found) return false;
  const now = placeInDeferredNodes(self, currentFile, current2);
  const spans = lists.all();
  let holds: boolean = false;
  for (const [file, params] of spans) {
    if (reportsSemanticErrors(self, file)) {
      const from = params.start;
      const end = (params.start + params.len) >>> 0;
      let holds2: boolean = false;
      for (let i = from; i < end; i++) {
        const tp = typeParamIdFrom(i);
        if (checkerHir(self, file).typeParams[tp].name === name) {
          const place = placeInDeferredNodes(self, file, tp);
          const x = place[0];
          const nowX = now[0];
          const placeX = place[1];
          const x2 = now[1];
          const x3 = place[2];
          const x4 = now[2];
          if ((orderOf(x, nowX) || orderOf(placeX, x2) || orderOf(x3, x4)) <= 0) {
            holds2 = true;
            break;
          }
        }
      }
      if (holds2) {
        holds = true;
        break;
      }
    }
  }
  return holds;
}

/**
 * Returns a sort key for when `checkDeferredNodes` reaches the type parameter `tp` of a class,
 * interface or type alias. It visits the files in program order, and a file's
 * `links.deferredNodes` in `checkNodeDeferred` order. A deferred node defers its contents only
 * when it's checked itself, so they come after everything deferred until then.
 */
function placeInDeferredNodes(self: Checker, file: FileId, tp: TypeParamId): [u32, u32, u32] {
  const hir = checkerHir(self, file);
  // `checkClassExpression` checks the type parameters of the class immediately.
  const declaration = hir.parent(hir.node<TypeParamId>(tp, typeParamIdToNode));
  let enclosingDeferred: u32 = 0;
  hir.findAncestor(hir.parent(declaration), node => {
    const data = hir.data(node);
    if (data.kind === NodeDataKind.Expr) {
      const e = data.value;
      const kind = hir.exprs[e].kind;
      if (
        kind.kind === ExprKindTag.Fn ||
        kind.kind === ExprKindTag.Class ||
        kind.kind === ExprKindTag.Jsx ||
        (kind.kind === ExprKindTag.Unary && kind.op === UnOp.Void)
      )
        enclosingDeferred = (enclosingDeferred + 1) >>> 0;
    }
    return false;
  });
  return [self.files.rankOfFile(file), enclosingDeferred, hir.typeParams[tp].start];
}

/** Returns the type parameter list of each declaration of the class, interface or type alias `sym`. */
function typeParameterLists(self: Checker, sym: Sym): Vec<[FileId, Span<TypeParamId>]> {
  const declarations = pinned(listIntoIter<[FileId, Decl]>(self.files.declsOf(sym)));
  const all = pinned(new Vec<[u32, Span<TypeParamId>]>());
  for (let next = declarations.iteratorNext(); next !== null; next = declarations.iteratorNext()) {
    const [file, decl] = next;
    let fileId: [FileId, Span<TypeParamId>] | null;
    switch (decl.kind) {
      case DeclKind.Class: {
        const c = decl.value;
        fileId = [file, checkerHir(self, file).classes[c].typeParams];
        break;
      }
      case DeclKind.Interface: {
        const i = decl.value;
        fileId = [file, checkerHir(self, file).interfaces[i].typeParams];
        break;
      }
      case DeclKind.Alias: {
        const a = decl.value;
        fileId = [file, checkerHir(self, file).aliases[a].typeParams];
        break;
      }
      default:
        fileId = null;
    }
    if (fileId === null) continue;
    all.push(fileId);
  }
  return all.moved();
}

/**
 * `getTypeParameterModifiers`: the modifiers that any declaration of `sym` has on its type
 * parameter `param`.
 */
export function typeParamModifiers(self: Checker, sym: Sym, param: TypeId): Flags {
  const known = self.modifiersOfTypeParameters.get([sym, param]);
  if (known !== null) return known;
  const modifiers = findTypeParamModifiers(self, sym, param);
  self.modifiersOfTypeParameters.insert([sym, param], modifiers);
  return modifiers;
}

function findTypeParamModifiers(self: Checker, sym: Sym, param: TypeId): Flags {
  const paramData = check_Data(self, param);
  if (paramData.it.kind !== TypeDataKind.TypeParam) return 0;
  const { first: of, second: id } = paramData.it;
  const own = checkerHir(self, of).typeParams[id];
  const lists = pinned(typeParameterLists(self, sym));
  // An outer type parameter of `sym` has a single declaration.
  const all = lists.all();
  let found: boolean = false;
  for (const item of all) {
    if (item[0] === of) {
      const range = item[1].range();
      if (id >= range[0] && id < range[1]) {
        found = true;
        break;
      }
    }
  }
  if (!found) return own.flags;
  let modifiers: Flags = own.flags;
  const spans = lists.all();
  for (const [file, params] of spans) {
    const from = params.start;
    const end = (params.start + params.len) >>> 0;
    for (let i = from; i < end; i++) {
      const tp = typeParamIdFrom(i);
      const other = checkerHir(self, file).typeParams[tp];
      if (other.name === own.name) modifiers = (modifiers | other.flags) >>> 0;
    }
  }
  return modifiers;
}

/**
 * `createMarkerType`: `sym` instantiated with its type parameters `params`, with `marker`
 * substituted for the one at `index`.
 */
export function createMarkerType(self: Checker, sym: Sym, params: Lasting<TypeId[]>, index: usize, marker: TypeId): TypeId {
  const args = pinned(vecCopied(params));
  args.room[index] = marker;
  const flags = self.files.flags(sym);
  if ((flags & SYM_FLAGS_TYPE_ALIAS) !== 0 && (flags & (SYM_FLAGS_CLASS | SYM_FLAGS_INTERFACE)) === 0)
    return typeReference(self, sym, args.all());
  return internKey(self, { kind: TypeKeyKind.Ref, target: sym, args: args.all() });
}

/**
 * `getVariances`, `getAliasVariances`: how instantiations of `sym` relate, given how their
 * type arguments relate. Empty while the computation is in progress.
 */
export function variancesOf(self: Checker, sym: Sym): Bytes {
  const known = self.p.variances.get(self.task, sym);
  if (known !== null) return known;
  return variancesWorker(self, sym);
}

/**
 * Called when a symbol's variances are requested while they're being measured.
 *
 * The results of a cycle of several symbols can depend on where it was entered. A published entry can't be replaced,
 * so until the next commit the task keeps what it stores in its own buffer.
 */
function noteVarianceCycle(self: Checker, sym: Sym): void {
  "use inline";
  self.inProgressVarianceReads = wrapU64(self.inProgressVarianceReads + 1n);
  if (!(self.variancesInProgress.length > 0 && self.variancesInProgress.room[self.variancesInProgress.length - 1].equals(sym)))
    self.measurementsCrossed = wrapU64(self.measurementsCrossed + 1n);
  self.task.stopWritingImmediately();
}

function closeCycleThroughMeasurement(self: Checker, sym: Sym): void {
  const measurements = self.unfinishedMeasurements;
  const isInside = measurements.length > 0 && self.stack.length > measurements.room[measurements.length - 1].stackHeight;
  const all = measurements.all();
  let ofSym: UnfinishedMeasurement | null = null;
  for (let i = all.length - 1; i >= 0; i--) {
    const item = all[i];
    if (item.sym.equals(sym)) {
      ofSym = item;
      break;
    }
  }
  if (isInside && ofSym !== null) closeCycleOfMeasurement(self, ofSym);
}

/** `getVariancesWorker`. The caller's cache lookup of `sym` missed. */
function variancesWorker(self: Checker, sym: Sym): Bytes {
  if (globalTypeOfArity(self, KNOWN_Array, 1)?.equals(sym) === true || globalTypeOfArity(self, ReadonlyArray, 1)?.equals(sym) === true)
    return takeSharedVariances(self, sym, VARIANCES_WORKER_TABLE);
  const equals = self.variancesTakenOfCycles.find(sym);
  if (equals !== null) {
    const taken = self.variancesTakenOfCycles.rows.values.room[equals];
    return taken;
  }
  if (self.variancesInProgress.all().some(other => other.equals(sym))) {
    noteVarianceCycle(self, sym);
    closeCycleThroughMeasurement(self, sym);
    return OF_TEXT_TABLE;
  }
  const measuresAgain = checkerMeasuresAgain(self, sym);
  const made = self.p.serialVariances.lock();
  let serial: Bytes | null;
  try {
    serial = made.unsynchronizedValue.get(sym);
  } finally {
    made.drop();
  }
  if (serial !== null) {
    const variances = serial as Bytes;
    if (!measuresAgain) {
      if (self.inVarianceComputation && self.task.commits()) discardTaskIfMeasuredInCycle(self, sym);
      return takeSharedVariances(self, sym, variances);
    }
  }
  const cuts = check_Cuts(self);
  const outermost = serialOfOutermost(self);
  if (cuts !== 0n) {
    const equals = self.variancesCutShort.find(sym);
    if (equals !== null) {
      const under = self.variancesCutShort.rows.values.room[equals][0];
      const known = self.variancesCutShort.rows.values.room[equals][1];
      if (under === outermost) {
        cutShortAgain(self);
        return known;
      }
    }
  }
  let hasClaim: boolean = false;
  if (self.task.commits() && !self.inVarianceComputation && !measuresAgain) {
    const claimVariances = self.p.claimVariances(sym, cuts === 0n);
    switch (claimVariances.kind) {
      case VarianceClaimKind.Known: {
        const variances = claimVariances.value;
        return takeSharedVariances(self, sym, variances);
      }
      case VarianceClaimKind.Mine:
        hasClaim = true;
        break;
      case VarianceClaimKind.Unclaimed:
        break;
    }
  }
  const before: [usize, usize, u64, u64] = sharingBlockers(self);
  self.variancesInProgress.push(sym);
  self.unfinishedMeasurements.push(new UnfinishedMeasurement(sym, self.stack.length));
  const wasComputing = self.inVarianceComputation;
  self.inVarianceComputation = true as boolean;
  const resolutionStart = self.resolutionStart;
  if (!wasComputing) {
    self.variancesMeasured.length = 0;
    self.assumedComparisons.length = 0;
    self.decisiveSymbols.length = 0;
    self.hasOtherAssumptions = false;
    self.measuredBeforeCrossing = 0;
    self.crossedBeforeMeasuring = self.measurementsCrossed;
    self.resolutionStart = self.stack.length;
  }
  const scope = beginScope(self);
  const anyReturns = self.anyReturnsInResolution;
  const flags = self.files.flags(sym);
  const isAlias = (flags & SYM_FLAGS_TYPE_ALIAS) !== 0 && (flags & (SYM_FLAGS_CLASS | SYM_FLAGS_INTERFACE)) === 0;
  const params = isAlias ? typeParamsOfSymbol(self, sym) : allTypeParamsOfSymbol(self, sym);
  const variances = pinned(new Buf(listDeref<TypeId>(params).length));
  const all = listDeref<TypeId>(params);
  for (let i = 0; i < all.length; i++) {
    const param = all[i];
    const modifiers = typeParamModifiers(self, sym, param);
    let variance: u8;
    if ((modifiers & FLAGS_OUT) !== 0) {
      if ((modifiers & FLAGS_IN) !== 0) {
        variance = INVARIANT;
      } else {
        variance = COVARIANT;
      }
    } else if ((modifiers & FLAGS_IN) !== 0) {
      variance = CONTRAVARIANT;
    } else {
      const saved = self.reliability;
      self.reliability = 0;
      const withSuper = createMarkerType(self, sym, listDeref<TypeId>(params), i, TYPE_ID_MARKER_SUPER);
      const withSub = createMarkerType(self, sym, listDeref<TypeId>(params), i, TYPE_ID_MARKER_SUB);
      let variance2: u8 = isMarkerAssignable(self, withSub, withSuper) ? COVARIANT : 0;
      if (isMarkerAssignable(self, withSuper, withSub)) variance2 |= CONTRAVARIANT;
      if (variance2 === BIVARIANT) {
        const withOther = createMarkerType(self, sym, listDeref<TypeId>(params), i, TYPE_ID_MARKER_OTHER);
        if (isMarkerAssignable(self, withOther, withSuper)) variance2 = INDEPENDENT;
      }
      if ((self.reliability & REPORTS_UNMEASURABLE) !== 0) variance2 |= UNMEASURABLE;
      if ((self.reliability & REPORTS_UNRELIABLE) !== 0) variance2 |= UNRELIABLE;
      self.reliability = saved;
      variance = variance2;
    }
    variances.push(variance);
  }
  self.inVarianceComputation = wasComputing as boolean;
  self.resolutionStart = resolutionStart;
  self.variancesInProgress.length > 0 ? self.variancesInProgress.pop() : null;
  self.unfinishedMeasurements.length > 0 ? self.unfinishedMeasurements.pop() : null;
  const variances2 = allocSliceCopy2(variances.bytes());
  let isOpen: boolean = false;
  const hasAnyForReturn = self.anyReturnsInResolution !== anyReturns && self.lowestTaint === self.frames.length;
  const result = endScope(self, scope);
  let variances3: Bytes;
  if (result instanceof ThrownTaskOpen && hasAnyForReturn && check_Cuts(self) === cuts) {
    self.hasUncommittedMeasurementCycle = true;
    closeCycle(self, 0);
    self.variancesMeasured.push([sym, variances2]);
    variances3 = self.p.variances.insert(self.task, sym, variances2, newStored());
  } else if (!(result instanceof ThrownTaskOpen)) {
    const stored: Stored = result as u64;
    self.variancesMeasured.push([sym, variances2]);
    variances3 = self.p.variances.insert(self.task, sym, variances2, stored);
  } else {
    isOpen = true;
    if (check_Cuts(self) !== cuts) self.variancesCutShort.insert(sym, [outermost, variances2]);
    variances3 = variances2;
  }
  if (self.measurementsCrossed === self.crossedBeforeMeasuring) self.measuredBeforeCrossing = self.variancesMeasured.length;
  if (!wasComputing && self.task.commits()) shareMeasuredVariances(self, [sym, hasClaim], before, isOpen);
  return variances3;
}

/**
 * Call when a measurement takes the variances of `sym` from another task. If that measured them in a cycle, it has
 * compared marker types with variances that weren't final. A measurement that finds those comparisons can get another
 * result.
 */
function discardTaskIfMeasuredInCycle(self: Checker, sym: Sym): void {
  "use cold";
  const made = self.p.variancesOfCycles.lock();
  let holds: boolean;
  try {
    holds = made.unsynchronizedValue.find(sym) !== null;
  } finally {
    made.drop();
  }
  if (holds) {
    self.task.discardUnlessFirst(() => false);
  }
}

/**
 * Stores `variances`, which this task didn't measure, as the variances of `sym`.
 * They're stored like one of this task's own results, so from now on `areMarkerArguments`
 * recognizes the marker types of `sym`, as after a measurement.
 */
function takeSharedVariances(self: Checker, sym: Sym, variances: Bytes): Bytes {
  // Those of a cycle are published by the file that decides them, together with the comparisons that they come from.
  // If this task committed them first, a file in between might not see them (`View.hides`).
  const made = self.p.variancesOfCycles.lock();
  let holds: boolean;
  try {
    holds = made.unsynchronizedValue.find(sym) !== null;
  } finally {
    made.drop();
  }
  if (holds) {
    self.variancesTakenOfCycles.insert(sym, variances);
    return variances;
  }
  const scope = beginScope(self);
  const stored = endScopeAs(self, scope, false);
  if (!(stored instanceof ThrownTaskOpen)) return self.p.variances.insert(self.task, sym, variances, stored);
  return variances;
}

/**
 * Returns the counters that a measurement must leave unchanged to be shared immediately: the
 * diagnostics reported, the diagnostics settled, the uses of order-dependent variances, and
 * `measurementsCrossed`.
 */
function sharingBlockers(self: Checker): [usize, usize, u64, u64] {
  "use inline";
  return [self.reported.length, self.task.diagnostics.length, self.orderDependentUses, self.measurementsCrossed];
}

/**
 * Call in a task that commits, when an outermost measurement, of `sym`, has ended. `hasClaim`
 * means this thread holds the claim on `sym`. `before` is `sharingBlockers` when the
 * measurement began. `isOpen` means its result wasn't stored.
 *
 * `variancesMeasured` has what was stored since it began: the variances of `sym` and of the symbols
 * measured inside it. Each is valid for every caller in this task (`endScope`), which is what lets
 * the task commit it. It's shared now, with running tasks, only if all of these also hold:
 * - Nothing was reported. A thread that takes the result doesn't evaluate the code that reported it.
 * - Nothing was used that could make the next commit find this task invalid, and the task
 *   isn't discarded. What such a task computed is dropped, and what's shared can't be
 *   retracted. What happens to the task later doesn't matter, because the measurement is over.
 * - The task has committed every cycle through a measurement. A thread that takes the variances evaluates the query
 *   in the cycle with them and closes no cycle, so they wait for the commit that has the query's result.
 *   `shareVariancesAwaitingCommit` is the exception: if a limit discards the visit of the first file in program
 *   order that isn't checked yet, its commit won't come, and it shares the measurements that it has finished.
 * - No symbol's measurement depended on that of another that
 *   was in progress (`measurementsCrossed`). The results of a cycle of several symbols can depend on where it was
 *   entered, and then the first task in program order decides them (`Program.isInvalid`). That task can share them,
 *   and any task can if they're the same from everywhere (`areVariancesOrderIndependent`).
 * - The task has recorded nothing that wasn't shared, or it's the first in program order. The commit of any other task
 *   can be discarded for what it recorded, with the errors it reported. A thread that takes the result then doesn't
 *   evaluate the code that reported them.
 * - Nothing that the task stores is published before the file ends (`Checker.keepUntilChecked`).
 *
 * A value that isn't shared is recorded (`OrderDependent`) as if every variance in it had been used.
 * The next commit compares it with the entry in `serialVariances` at that point, and registers it
 * if there's no entry. Otherwise a task that enters the same cycle elsewhere and commits first could
 * register a different value, and it would go unnoticed that this task used its own.
 *
 * A thread that takes the flags instead of measuring misses out on two things:
 * - The entries of `relations` for the marker types and for what was compared inside. Without such a cycle they're
 *   plain results, so a thread that needs one computes it. Each has its own `REPORTS_UNMEASURABLE` and
 *   `REPORTS_UNRELIABLE`, every hit adds them to `reliability`, and the code that sets them checks
 *   the type (`HAS_MARKER`), not whether a measurement is in progress. So a later measurement gets
 *   the same marks from an entry as from the comparison. The only test of `inVarianceComputation`,
 *   in `typeArgumentsRelatedTo`, is about a type with a marker. A measurement's markers are only
 *   compared during a measurement, and `checkTypeParameterDeferred` has its own markers.
 * - `instantiationCount` and `relationSizes` are lower. They only matter at a limit (2589,
 *   2859), where the task is discarded.
 */
function shareMeasuredVariances(self: Checker, given: [Sym, boolean], before: [usize, usize, u64, u64], isOpen: boolean): void {
  const [sym, hasClaim] = given;
  const now: [usize, usize, u64, u64] = sharingBlockers(self);
  const hasCrossed = now[3] !== before[3];
  const decides = self.task.decidesVariances();
  const hasNotes = self.task.orderDependentVariances.length !== 0;
  const dependsOnEntry =
    !decides &&
    !self.task.getWasDiscarded() &&
    ((now[2] !== before[2] && self.task.hasEntryDependentVariances()) || (hasCrossed && (isOpen || !areVariancesOrderIndependent(self))));
  const isDecidedElsewhere = dependsOnEntry || (hasNotes && !decides);
  const reason: NotShared | null = !(now[0] === before[0] && now[1] === before[1])
    ? NotShared.Diagnostic
    : now[2] !== before[2] ||
        isDecidedElsewhere ||
        self.hasUncommittedMeasurementCycle ||
        self.task.getCommitsOnlyBetweenFiles() ||
        self.task.overlapsACycleCommit() ||
        self.task.getWasDiscarded()
      ? NotShared.Notes
      : null;
  if (isDecidedElsewhere && reason === NotShared.Notes && !self.task.getWasDiscarded()) self.task.noteUnsharedVariances();
  if (reason === NotShared.Notes && self.hasUncommittedMeasurementCycle) noteVariancesAwaitingCommit(self);
  const measured: Lasting<[Sym, Bytes][]> = self.variancesMeasured.all();
  if (hasCrossed) {
    const from = self.measuredBeforeCrossing;
    using made = self.p.variancesOfCycles.lock();
    for (let i = from; i < measured.length; i++) {
      const value = measured[i][0];
      made.unsynchronizedValue.insert(value);
    }
  }
  const mayShare = reason === null;
  // What was measured inside can be complete even if the outermost result isn't.
  const reason2: NotShared | null = reason ?? (isOpen ? NotShared.Open : null);
  const claimed: [Sym, NotShared | null] | null = hasClaim ? [sym, reason2] : null;
  const notRegistered = pinned(self.p.shareVariances(measured, mayShare, claimed));
  const all = notRegistered.all();
  for (const [sym, variances] of all) {
    if (self.orderDependent.has(sym)) continue;
    const at = self.task.orderDependentVariances.length;
    self.orderDependent.insert(sym, at);
    self.task.orderDependentVariances.push(
      new OrderDependent(sym, variances, dependsOnEntry, /* compared */ 0xffffffff, /* failed */ 0, /* voidTargets */ 0, /* inferred */ 0),
    );
  }
}

function noteVariancesAwaitingCommit(self: Checker): void {
  const awaiting = self.variancesAwaitingCommit;
  const iterator = pinned(new Keys<Sym, u32, u32>(self.orderDependent.iter<u32, u32>()));
  let found: boolean = true;
  for (;;) {
    const noted = iterator.next();
    if (noted === null) break;
    if (
      !awaiting.all().some(([sym]) => {
        return sym.equals(noted);
      })
    ) {
      found = false;
      break;
    }
  }
  if (found && self.task.isTrustedAboutEveryCycle() && !self.task.overlapsACycleCommit() && !self.task.getWasDiscarded()) {
    awaiting.add(self.variancesMeasured.all());
  }
}

export function shareVariancesAwaitingCommit(self: Checker): void {
  const awaiting = pinned(self.variancesAwaitingCommit.taken());
  if (awaiting.length !== 0 && !self.task.isTrusted && !self.task.getWasDiscarded()) {
    pinned(self.p.shareVariances(awaiting.all(), true, null));
    const file = self.task.file;
    if (file !== null) {
      using byFile = self.p.variancesOfDiscardedVisits.lock();
      const all = awaiting.all();
      for (const [k] of all) byFile.unsynchronizedValue.insert(k, file);
    }
  }
}

/**
 * True if a visit of this file that a limit discarded shared the variances of `sym`. The last visit measures them
 * again, because the queries in the measurement's cycles get their results from it.
 */
function checkerMeasuresAgain(self: Checker, sym: Sym): boolean {
  if (!self.task.isTrusted) return false;
  const file = self.task.file;
  if (file !== null) {
    const made = self.p.variancesOfDiscardedVisits.lock();
    try {
      const equals = made.unsynchronizedValue.lookUp(sym);
      return equals !== undefined && equals === file;
    } finally {
      made.drop();
    }
  }
  return false;
}

/**
 * Call right after `relateVariances` on the type arguments `sources` and `targets` of `sym`.
 * `holds` means they're related.
 */
function noteComparedByVariances<REPORT extends Exact<boolean>>(
  self: Checker,
  sym: Sym,
  sources: Lasting<TypeId[]>,
  targets: Lasting<TypeId[]>,
  holds: boolean,
  report: REPORT,
): void {
  if (!holds && self.inVarianceComputation) noteDecisiveSymbol(self, sym);
  const at = self.orderDependent.lookUp(sym);
  if (at !== undefined) {
    self.orderDependentUses = wrapU64(self.orderDependentUses + 1n);
    self.task.holdBack();
    self.task.stopWritingImmediately();
    // How many pairs were compared.
    const count = holds ? Math.min(sources.length, targets.length) : self.failedTypeArgument;
    // During a variance computation, every variance that is read can set `reliability`.
    const isMeasuring = self.inVarianceComputation;
    const count2 = Math.min(sources.length, targets.length);
    const count3 = Math.min(count2, count);
    let sum: u32 = 0;
    for (let item = 0; item < count3; item++) {
      const source = sources[item];
      const target = targets[item];
      if (!(isMeasuring || source !== target)) continue;
      sum = (sum | (1 << Math.min(item, 31))) >>> 0;
    }
    // With other variances an earlier pair could fail first. That changes only the error elaboration.
    if (holds || report || isMeasuring)
      self.task.orderDependentVariances.room[at] = self.task.orderDependentVariances.room[at].withCompared(
        (self.task.orderDependentVariances.room[at].compared | sum) >>> 0,
      );
    if (!holds) {
      self.task.orderDependentVariances.room[at] = self.task.orderDependentVariances.room[at].withFailed(
        (self.task.orderDependentVariances.room[at].failed | (0 | (1 << Math.min(count, 31)))) >>> 0,
      );
      const count2 = Math.min(sources.length, targets.length);
      let sum: u32 = 0;
      for (let item = 0; item < count2; item++) {
        const source = sources[item];
        const target = targets[item];
        if (target !== TYPE_ID_VOID) continue;
        sum = (sum | (1 << Math.min(item, 31))) >>> 0;
      }
      self.task.orderDependentVariances.room[at] = self.task.orderDependentVariances.room[at].withVoidTargets(
        (self.task.orderDependentVariances.room[at].voidTargets | sum) >>> 0,
      );
    }
  }
}

/**
 * True if every symbol of `variancesMeasured` has the same variances whichever of them is measured first. Then it
 * makes no difference which task measures them, and no visit is thrown away because another file decides.
 *
 * Each measurement is made in a task of its own, which finds what is published and nothing else of this one. It's
 * dropped with everything it stored and reported.
 *
 * A measurement that begins at another of them can reach more symbols, whose variances depend on it in turn. If this task
 * shared its own, the first task in program order wouldn't get there. So those are measured first as well.
 *
 * What ended before a measurement in progress was crossed depends on none, so measuring it first changes nothing. What
 * ended later may have used the results of a cycle. So that's as many symbols as were measured, from each of the latter. For
 * a large cycle a thrown-away visit is cheaper.
 */
function areVariancesOrderIndependent(self: Checker): boolean {
  if (self.variancesMeasured.length > LARGEST_CYCLE || isHalfOfStackInUse(self)) return false;
  if (doAssumedComparisonsHold(self)) return true;
  const old = self.spareOfProbes;
  self.spareOfProbes = null as Pinned<Spare> | null;
  let spare = old;
  const measured = pinned(self.variancesMeasured.clone());
  let entry: usize = self.measuredBeforeCrossing;
  let isIndependent: boolean = true;
  while (isIndependent) {
    const at = entry;
    if (!(at < measured.length)) break;
    const first = measured.room[at][0];
    entry++;
    const old = spare;
    spare = null;
    const checker = self.p.checkerReusing(old);
    setRequested(checker, self.expected);
    copyLeftOutFrom(checker, self);
    checker.stackBase = self.stackBase;
    checker.stackLimit = self.stackLimit;
    checker.stackLimitOfRings = self.stackLimitOfRings;
    checker.mostStackOfRings = self.mostStackOfRings;
    checker.isStackOfRingsKnown = self.isStackOfRingsKnown;
    checker.lacksStackOfRings = self.lacksStackOfRings;
    beginTask(checker, 0xffffffff, 0);
    beginProbe(checker);
    // Inside another measurement a task neither claims nor shares.
    checker.inVarianceComputation = true;
    variancesOf(checker, first);
    const from = checker.measuredBeforeCrossing;
    const to = checker.variancesMeasured.length;
    const all: Lasting<[Sym, Bytes][]> = measured.all();
    for (const [sym] of all) {
      variancesOf(checker, sym);
    }
    const known = measured.length;
    const syms: Lasting<[Sym, Bytes][]> = checker.variancesMeasured.all();
    for (let i = 0; i < syms.length; i++) {
      const [sym, variances] = syms[i];
      let found: [Sym, Bytes] | null = null;
      for (let i2 = 0; i2 < known; i2++) {
        const item = measured.room[i2];
        if (item[0].equals(sym)) {
          found = item;
          break;
        }
      }
      const it: [Sym, Bytes] | null = found;
      if (it !== null) {
        isIndependent &&= isSame(it[1], variances);
      } else if (it === null && i >= from && i < to) {
        measured.push([sym, variances]);
      }
    }
    isIndependent &&=
      measured.length <= LARGEST_CYCLE && !checker.task.getWasDiscarded() && checker.task.orderDependentVariances.length === 0;
    spare = endProbe(checker);
  }
  self.spareOfProbes = spare;
  return isIndependent;
}

const LARGEST_CYCLE: usize = 16;

/**
 * True if what has just been measured can't depend on which symbol of the cycle is measured first. That only decides
 * which comparisons find variances in progress and are assumed to hold. So it makes no difference if all comparisons by
 * variances of the cycle hold, the assumed ones included.
 */
function doAssumedComparisonsHold(self: Checker): boolean {
  if (self.hasOtherAssumptions) return false;
  for (const [sym, variances] of subarray(self.variancesMeasured.all(), self.measuredBeforeCrossing)) {
    if (isDecisive(self, sym) || variances.some(it => (it & ALLOWS_STRUCTURAL_FALLBACK) !== 0)) return false;
  }
  const measured = self.variancesMeasured.length;
  const crossed = self.measurementsCrossed;
  const reliability = self.reliability;
  self.inVarianceComputation = true;
  const assumed = pinned(self.assumedComparisons.taken());
  const hold = assumed.all().every(it => isAssignable(self, it[0], it[1]));
  self.inVarianceComputation = false;
  self.reliability = reliability;
  return hold && self.variancesMeasured.length === measured && self.measurementsCrossed === crossed;
}

function isDecisive(self: Checker, sym: Sym): boolean {
  return self.decisiveSymbols.all().some(other => other.equals(sym));
}

function noteDecisiveSymbol(self: Checker, sym: Sym): void {
  "use noinline";
  if (!isDecisive(self, sym)) self.decisiveSymbols.push(sym);
}

/** Call where a comparison of two types with the data `sd` and `td` has failed. */
function noteFailedComparison(self: Checker, r: Pinned<Relater>, sd: Pinned<Held>, td: Pinned<Held>): void {
  "use inline";
  if (self.inVarianceComputation) noteFailedInMeasurement(self, r, sd, td);
}

/** What's being measured is compared as well, and that fails in at least one direction. So it doesn't count. */
function noteFailedInMeasurement(self: Checker, r: Pinned<Relater>, sd: Pinned<Held>, td: Pinned<Held>): void {
  "use noinline";
  if (sd.it.kind !== TypeDataKind.Ref || td.it.kind !== TypeDataKind.Ref || !sd.it.target.equals(td.it.target)) return;
  if (r.sourceStack.length !== 0 || r.targetStack.length !== 0) noteDecisiveSymbol(self, sd.it.target);
}

/** Call where `source` is taken to be related to `target`, because the variances that decide it are being measured. */
function noteAssumedComparison(self: Checker, relation: Relation, source: TypeId, target: TypeId): void {
  if (relation === Relation.Assignable) self.assumedComparisons.push([source, target]);
  else self.hasOtherAssumptions = true;
}

/** Call when `inferFromTypeArguments` has read the variances of the first `count` type parameters of `sym`. */
export function noteInferredByVariances(self: Checker, sym: Sym, count: usize): void {
  if (self.inVarianceComputation) noteDecisiveSymbol(self, sym);
  const at = self.orderDependent.lookUp(sym);
  if (at !== undefined) {
    self.orderDependentUses = wrapU64(self.orderDependentUses + 1n);
    self.task.holdBack();
    self.task.stopWritingImmediately();
    const all = checkedShrU32(0xffffffff, 32 - Math.min(count, 32)) ?? 0;
    self.task.orderDependentVariances.room[at] = self.task.orderDependentVariances.room[at].withInferred(
      (self.task.orderDependentVariances.room[at].inferred | all) >>> 0,
    );
  }
}

function isMarkerAssignable(self: Checker, source: TypeId, target: TypeId): boolean {
  "use inline";
  self.isMarkerComparison = true;
  const result = isAssignable(self, source, target);
  self.isMarkerComparison = false;
  return result;
}

/** `hasCovariantVoidArgument` */
function hasCovariantVoidArgument(self: Checker, args: Lasting<TypeId[]>, variances: Bytes): boolean {
  "use inline";
  const count = Math.min(variances.length, args.length);
  return anyFrom(0, count, i => (variances[i] & VARIANCE_MASK) === COVARIANT && args[i] === TYPE_ID_VOID);
}

function checkerIsRelatedTo(self: Checker, r: Pinned<Relater>, source: TypeId, target: TypeId, recursion: u8): Ternary {
  return isRelatedToEx(self, r, source, target, recursion, STATE_NONE, false);
}

/** `isRelatedToEx`. `REPORT` is `reportErrors`, here and in every function that has it. */
export function isRelatedToEx<REPORT extends Exact<boolean>>(
  self: Checker,
  r: Pinned<Relater>,
  originalSource: TypeId,
  originalTarget: TypeId,
  recursion: u8,
  state: u8,
  report: REPORT,
): Ternary {
  if (originalSource === originalTarget) return TERNARY_TRUE;
  let head: u32 | null;
  if (report) {
    const old = r.headMessage;
    r.headMessage = null;
    head = old;
  } else {
    head = null;
  }
  const originalSd = check_Data(self, originalSource);
  const originalTd = check_Data(self, originalTarget);
  const { relation, isFromRelated: old } = r;
  r.isFromRelated = false;
  const isFromRelated = old && originalSource === r.topSource && originalTarget === r.topTarget;
  if (!isFromRelated && isObjectKind(originalSd) && hasPrimitiveFlagAs(self, originalTarget, originalTd)) {
    const isRelated =
      (relation === Relation.Comparable &&
        !typeIdIsNever(originalTarget) &&
        isSimpleTypeRelatedTo(self, originalTarget, originalTd, originalSource, originalSd, relation, null)) ||
      isSimpleTypeRelatedTo(self, originalSource, originalSd, originalTarget, originalTd, relation, null);
    if (report && !isRelated) reportErrorResults(self, r, originalSource, originalTarget, originalSource, originalTarget, head);
    return ternaryOf(isRelated);
  }
  // The recursion stops here.
  if (report && isStackLow(self)) {
    reportErrorResults(self, r, originalSource, originalTarget, originalSource, originalTarget, head);
    return TERNARY_FALSE;
  }
  const [source, sd]: [TypeId, Pinned<Held>] = normalizedAs(self, originalSource, originalSd, false);
  const typeId = normalizedAs(self, originalTarget, originalTd, true);
  let target: TypeId = typeId[0];
  let td: Pinned<Held> = typeId[1];
  // `getRegularTypeOfObjectLiteral` recurses only into properties that are object literals
  // themselves.
  const state2 = (state & STATE_REGULAR) !== 0 && !isObjectLiteralKind(sd) ? state & (~STATE_REGULAR & 255) : state;
  if (source === target) return TERNARY_TRUE;
  if (relation === Relation.Identity) {
    if (!(isObjectKind(sd) && isObjectKind(td))) {
      const flags = checkerFlags(self, source);
      if (flags !== checkerFlags(self, target)) return TERNARY_FALSE;
      if ((flags & SINGLETON) !== 0) return TERNARY_TRUE;
    }
    return recursiveTypeRelatedTo(self, r, source, sd, target, td, STATE_NONE, recursion, false);
  }
  // Fast path: a type parameter compared with exactly its constraint, which is very common.
  if (isTypeParamKind(sd) && constraintOfTypeParam(self, source) === target) return TERNARY_TRUE;
  // A source that is never null or undefined, compared with `X | null | undefined`, is
  // compared with `X`.
  if (td.it.kind === TypeDataKind.Union) {
    const types = td.it.value;
    const x = types.length;
    if ((x === 2 || x === 3) && isDefinitelyNonNullableAs(self, source, sd)) {
      // In tsgo `undefined` and `null` come first in a union. Here `void` comes before them.
      let left = types;
      let candidate: u32 | null = null;
      for (;;) {
        const left2 = left;
        if (left2.length === 0) break;
        left = subarray(left2, 1);
        const t = left2[0];
        if (!(!typeIdIsNull(t) && !typeIdIsUndefined(t))) continue;
        candidate = t;
        break;
      }
      let result: u32 | null = null;
      for (;;) {
        const left2 = left;
        if (left2.length === 0) break;
        left = subarray(left2, 1);
        const t = left2[0];
        if (!(!typeIdIsNull(t) && !typeIdIsUndefined(t))) continue;
        result = t;
        break;
      }
      if (candidate !== null && result === null) {
        target = checkerNormalized(self, candidate, true);
        if (source === target) return TERNARY_TRUE;
        td = check_Data(self, target);
      }
    }
  }
  const areDistinctLiterals = areLiteralsOfOneKind(sd, td) || areEnumMembersWithOtherValues(sd, td);
  const errorReporter: Pinned<Relater> | null = report ? r : null;
  if (
    !(isFromRelated && source === originalSource && target === originalTarget) &&
    !areDistinctLiterals &&
    ((relation === Relation.Comparable && !typeIdIsNever(target) && isSimpleTypeRelatedTo(self, target, td, source, sd, relation, null)) ||
      isSimpleTypeRelatedTo(self, source, sd, target, td, relation, errorReporter))
  )
    return TERNARY_TRUE;
  const sourceIsStructuredOrInstantiable = isStructuredOrInstantiableKind(sd);
  if (sourceIsStructuredOrInstantiable || isStructuredOrInstantiableKind(td)) {
    if (!report && r.isForQuery && (state2 & (~STATE_REGULAR & 255)) === 0 && isObjectLiteralKind(sd)) {
      const answer = askAboutNestedLiteral(self, r, source, target, state2);
      if (answer !== null) return answer;
    }
    if (
      (state2 & (STATE_TARGET | STATE_REGULAR)) === 0 &&
      isFreshObjectLiteralKind(sd) &&
      hasExcessProperties(self, r, source, target, report)
    ) {
      if (report) {
        const printedTarget = hasAlias(self, originalTarget) ? originalTarget : target;
        reportRelationError(self, r, head, source, printedTarget);
      }
      return TERNARY_FALSE;
    }
    let holds2: boolean =
      (state2 & STATE_TARGET) === 0 &&
      (isObjectKind(td) || td.it.kind === TypeDataKind.Intersection) &&
      (isObjectKind(sd) || sd.it.kind === TypeDataKind.Intersection || hasPrimitiveFlagAs(self, source, sd)) &&
      (relation !== Relation.Comparable || isUnit(self, source));
    if (holds2) holds2 = !(sd.it.kind === TypeDataKind.Ref && isReferenceToGlobal(self, source, KNOWN_Object, 0));
    let isPerformingCommonPropertyChecks: boolean = holds2 && isWeakTypeAs(self, target, td);
    if (isPerformingCommonPropertyChecks) {
      const apparent = reducedApparentTypeAsObject(self, source);
      const m = checkerMembers(self, apparent);
      isPerformingCommonPropertyChecks = m !== null && (m.resolved.shape.props.length !== 0 || m.hasSignatures());
    }
    if (isPerformingCommonPropertyChecks && !hasCommonProperties(self, source, target)) {
      if (report) {
        const shownSource = hasAlias(self, originalSource) ? originalSource : source;
        const shownTarget = hasAlias(self, originalTarget) ? originalTarget : target;
        let isIntendedToBeCalled: boolean = false;
        const all: Lasting<boolean[]> = [false, true];
        for (const construct of [false, true] as const) {
          if (!isIntendedToBeCalled) {
            const all = listDeref<SigId>(signatures(self, source, construct));
            if (all.length > 0) {
              const first = all[0];
              const returned = sigReturn(self, first);
              isIntendedToBeCalled = ternaryHolds(checkerIsRelatedTo(self, r, returned, target, REC_SOURCE));
            }
          }
        }
        const code = isIntendedToBeCalled ? 0xa00 : 2559;
        reportError(self, r, code, [
          { kind: ArgKind.Type, value: shownSource },
          { kind: ArgKind.Type, value: shownTarget },
        ]);
      }
      return TERNARY_FALSE;
    }
    // `typeRelatedToSomeType`: each member of a union is related to the union. An object
    // literal is searched for by its regular (non-fresh) type. Cases where
    // `recursiveTypeRelatedTo` might give a different result are left to it.
    if (td.it.kind === TypeDataKind.Union) {
      const types = td.it.value;
      if (
        sd.it.kind !== TypeDataKind.Union &&
        !isObjectLiteralKind(sd) &&
        !r.overflow &&
        r.expanding === 0 &&
        r.relationCount > 0 &&
        r.sourceStack.length < 100 &&
        r.targetStack.length < 100 &&
        containsType(self, types, source)
      )
        return TERNARY_TRUE;
    }
    let skipCaching: boolean;
    done2: {
      if (sd.it.kind === TypeDataKind.Union) {
        const s = sd.it.value;
        const t = td;
        if (s.length < 4 && t.it.kind !== TypeDataKind.Union) {
          skipCaching = true;
          break done2;
        }
      }
      if (td.it.kind === TypeDataKind.Union && td.it.value.length < 4 && !sourceIsStructuredOrInstantiable) {
        skipCaching = true;
      } else {
        skipCaching = false;
      }
    }
    const ternary = skipCaching
      ? unionOrIntersectionRelatedToAs(self, r, source, sd, target, td, state2, report)
      : recursiveTypeRelatedTo(self, r, source, sd, target, td, state2, recursion, report);
    if (ternaryHolds(ternary)) return ternary;
  }
  // `typeRelatedToSomeType` continues with `getRegularTypeOfObjectLiteral(source)`.
  if (report) {
    const originalSource2 = (state2 & STATE_REGULAR) === 0 ? originalSource : regularTypeOfObjectLiteral(self, originalSource);
    const source2 = (state2 & STATE_REGULAR) === 0 ? source : regularTypeOfObjectLiteral(self, source);
    reportErrorResults(self, r, originalSource2, originalTarget, source2, target, head);
  }
  return TERNARY_FALSE;
}

/** `isImplementationCompatibleWithOverload` */
export function isImplementationCompatibleWithOverload(self: Checker, implementation: SigId, overload: SigId): boolean {
  const source = erasedSig(self, implementation);
  const target = erasedSig(self, overload);
  const sourceReturn = sigReturn(self, source);
  const targetReturn = sigReturn(self, target);
  // Their return types must be related in one direction or the other.
  if (targetReturn !== TYPE_ID_VOID && !isAssignable(self, targetReturn, sourceReturn) && !isAssignable(self, sourceReturn, targetReturn))
    return false;
  // `isSignatureAssignableTo`
  const r = pinned(Relater.new(Relation.Assignable, self.cycles, self.scopesBegun));
  r.comparesTypesAssignable = true;
  return ternaryHolds(compareSignaturesRelated(self, r, source, target, [implementation, overload], IGNORE_RETURN_TYPES, 0, false));
}

/** `hasExcessProperties` */
function hasExcessProperties<REPORT extends Exact<boolean>>(
  self: Checker,
  r: Pinned<Relater>,
  source: TypeId,
  target: TypeId,
  report: REPORT,
): boolean {
  if (!isExcessPropertyCheckTarget(self, target)) return false;
  const sd = check_Data(self, source);
  const td = check_Data(self, target);
  // `ObjectFlagsJSLiteral` on the target itself: without noImplicitAny a JS literal accepts any property.
  if (hasJsLiteralFlag(self, target)) return false;
  const it = sd.it;
  const isJsx = it.kind === TypeDataKind.Synth && it.value.literal === Literalness.JsxAttributes;
  // A target that accepts anything accepts any object literal, but not any JSX attribute.
  if (relationIsLenient(r.relation) && (containsGlobalObjectType(self, target) || (!isJsx && isEmptyObjectType(self, target))))
    return false;
  // The type of an object literal checked under `CheckModeSkipContextSensitive` is fresh. It
  // reaches the strict subtype relation through `removeSubtypes`. `chooseOverload` compares
  // its `getRegularTypeOfObjectLiteral`, under the other relations.
  let isFreshPartial = r.relation === Relation.StrictSubtype;
  if (isFreshPartial) {
    const it = sd.it;
    isFreshPartial = it.kind === TypeDataKind.Synth && it.value.literal === Literalness.Partial;
  }
  let reducedTarget: TypeId = target;
  const isUnion = td.it.kind === TypeDataKind.Union;
  if (isUnion) {
    const isRelatedToSimple = (c: Checker, s: TypeId, t: TypeId): boolean => ternaryHolds(checkerIsRelatedTo(c, r, s, t, REC_BOTH));
    reducedTarget =
      findMatchingDiscriminantType(self, source, target, isRelatedToSimple) ?? filterPrimitivesIfContainsNonPrimitive(self, target);
  }
  const literal: [FileId, ExprId] | null =
    sd.it.kind === TypeDataKind.Anon && sd.it.origin.kind === OriginKind.ObjectLiteral ? [sd.it.origin.first, sd.it.origin.second] : null;
  const sm = checkerMembers(self, source);
  if (sm === null) return false;
  for (const prop of sm.resolved.shape.props) {
    // `isIgnoredJsxProperty`
    if (isJsx && containsChar(check_Atoms(self).bytes(prop.name), ch("-"))) continue;
    // `shouldCheckAsExcessProperty`: properties copied by a spread aren't checked.
    const source = prop.source;
    if (source.kind === PropSourceKind.Literal && literal !== null) {
      const { first: file, second: p } = source;
      const [of, e] = literal;
      if (!(file === of && checkerBound(self, of).propOwner[p] === e)) continue;
    } else if (source.kind === PropSourceKind.Literal && literal === null) {
    } else if ((source.kind === PropSourceKind.Type || source.kind === PropSourceKind.Copy) && literal === null) {
      // The synthesized children property is declared in the attributes node, so it's checked like an
      // explicit attribute. `JSX_CHILDREN` is set only where the attributes type is fresh. A property copied
      // by a spread is declared elsewhere. A `Partial` shape has only properties declared in the literal.
      if (!(
        isFreshPartial ||
        (prop.flags & PROP_FLAGS_DECLARED_IN_LITERAL) !== 0 ||
        (isJsx && (prop.flags & PROP_FLAGS_JSX_CHILDREN) !== 0)
      ))
        continue;
    } else {
      continue;
    }
    if (!isKnownProperty(self, reducedTarget, prop.name)) {
      if (report) {
        const errorTarget = filter(self, reducedTarget, (c, m) => isExcessPropertyCheckTarget(c, m));
        const args: Arg = { kind: ArgKind.Prop, value: prop };
        const args2: Arg = { kind: ArgKind.Type, value: errorTarget };
        if (isInJsxOpeningLikeElement(self, r.errorNode)) {
          // `ast.IsJsxAttribute(prop.ValueDeclaration)`
          const declaration = valueDeclaration(prop);
          if (declaration !== null && declaration.kind === PropSourceKind.Literal) {
            const { first: file, second: p } = declaration;
            if (r.errorNode[0] === file) {
              const owner = exprIdSome(checkerBound(self, file).propOwner[p]);
              if (owner !== null) {
                if (checkerHir(self, file).exprs[owner].kind.kind === ExprKindTag.Jsx) {
                  const p2 = checkerBound(self, file).firstDeclarationOfLiteralMember(p);
                  const end = endOfJsxAttrName(self, file, p2);
                  r.errorNode = [file, checkerHir(self, file).props[p2].pos, end];
                }
              }
            }
          }
          reportUnknownJsxAttribute(self, r, prop, errorTarget);
          return true;
        }
        // Only a name that is an identifier in the current file is treated as a
        // possible misspelling.
        // `prop.ValueDeclaration`
        const declaration = valueDeclaration(prop);
        let isIdentifier: boolean;
        if (declaration !== null && declaration.kind === PropSourceKind.Literal && r.errorNode[0] === declaration.first) {
          const { first: file, second: p } = declaration;
          const p2 = checkerBound(self, file).firstDeclarationOfLiteralMember(p);
          const hir = checkerHir(self, file);
          const propNode = checkerHir(self, file).props[p2];
          r.errorNode = [file, propNode.pos, endOfPropName(self, file, p2)];
          isIdentifier = propNode.key.kind === PropKeyKind.Name;
          if (isIdentifier) {
            const all = cowDeref_U8s(hir.text);
            const at = propNode.pos;
            isIdentifier = !(
              at < all.length &&
              (all[at] === 34 || all[at] === 39 || all[at] === 46 || all[at] === 91 || (all[at] >= 48 && all[at] <= 57))
            );
          }
        } else {
          isIdentifier = false;
        }
        let suggestion: Arg | null = null;
        if (isIdentifier) {
          const properties = propertiesOfType(self, errorTarget);
          const nameBytes = check_Atoms(self).bytes(prop.name);
          const property = suggestedProperty(self, nameBytes, properties);
          suggestion = property !== null ? { kind: ArgKind.Atom, value: properties[property].name } : null;
        }
        const name: Arg | null = suggestion;
        if (name !== null) reportError(self, r, 2561, [args, args2, name]);
        else reportError(self, r, 2353, [args, args2]);
      }
      return true;
    }
    if (isUnion) {
      const actual = typeOfProp(self, prop, sm.mapper);
      const reducedTargetParts = check_Parts(self, reducedTarget);
      const expected2 = pinned(new Vec<u32>(64));
      expected2.reserve(reducedTargetParts.length);
      for (const reducedTargetPart of reducedTargetParts) expected2.push(typeOfPropertyInType(self, reducedTargetPart, prop.name));
      const expected = checkerUnion(self, expected2.all());
      if (!ternaryHolds(isRelatedToEx(self, r, actual, expected, REC_BOTH, STATE_NONE, report))) {
        if (report) reportError(self, r, 2326, [{ kind: ArgKind.Prop, value: prop }]);
        return true;
      }
    }
  }
  return false;
}

/**
 * `ast.IsJsxOpeningLikeElement(node) || ast.IsJsxOpeningLikeElement(node.Parent)` for the error
 * node at `errorSpan`: an opening fragment, or the tag name of an opening element. No error node
 * is a `JsxAttributes`.
 */
function isInJsxOpeningLikeElement(self: Checker, errorSpan: [FileId, u32, u32]): boolean {
  const hir = checkerHir(self, errorSpan[0]);
  const list = hir.jsx;
  const all: Lasting<Jsx[]> = list !== null ? list.all() : [];
  return all.some(x => {
    const tag = exprIdSome(x.tag);
    return tag !== null ? hir.exprs[tag].pos === errorSpan[1] && hir.exprs[tag].end === errorSpan[2] : x.openingEnd === errorSpan[2];
  });
}

/** `isTypeSubsetOf(globalObjectType, target)` */
function containsGlobalObjectType(self: Checker, target: TypeId): boolean {
  const isLarge = hasManyMembers(self, target);
  if (isLarge) {
    const hasObject = self.unionsWithGlobalObject.lookUp(target);
    if (hasObject !== undefined) {
      return hasObject;
    }
  }
  const hasObject = check_Parts(self, target).some(x => isReferenceToGlobal(self, x, KNOWN_Object, 0));
  if (isLarge) self.unionsWithGlobalObject.insert(target, hasObject);
  return hasObject;
}

/** `getTypeOfPropertyInType` */
function typeOfPropertyInType(self: Checker, t: TypeId, name: SemaAtom): TypeId {
  const t2 = apparentType(self, t);
  const data2 = check_Data(self, t2);
  let prop: [Pinned<Prop>, MapperId] | null;
  if (data2.it.kind === TypeDataKind.Union) {
    // `getPropertyOfUnionOrIntersectionType`
    const property = unionProperty(self, t2, name);
    prop = property !== null && (property.flags & PROP_FLAGS_READ_PARTIAL) === 0 ? [property, MAPPER_ID_IDENTITY] : null;
  } else if (data2.it.kind === TypeDataKind.Intersection) {
    const members = checkerMembers(self, t2);
    if (members !== null) prop = propertyInType(self, t2, members, name);
    else prop = null;
  } else {
    // `getPropertyOfObjectType`
    const members2 = checkerMembers(self, t2);
    if (members2 !== null) {
      const f = (members: Members): [Pinned<Prop>, MapperId] | null => {
        const prop = members.resolved.prop(name);
        if (prop === null) return null;
        return [prop, members.mapper];
      };
      prop = f(members2);
    } else {
      prop = null;
    }
  }
  if (prop !== null) {
    const [prop2, mapper] = prop;
    return typeOfPropWithMissing(self, prop2, mapper);
  }
  const members = membersForIndexInfos(self, t2);
  if (members === null) return TYPE_ID_UNDEFINED;
  const applicableIndexInfo = applicableIndexInfoForName(self, members, name);
  return applicableIndexInfo !== null ? applicableIndexInfo.value : TYPE_ID_UNDEFINED;
}

/** `isExcessPropertyCheckTarget` */
function isExcessPropertyCheckTarget(self: Checker, t: TypeId): boolean {
  const data = check_Data(self, t);
  switch (data.it.kind) {
    case TypeDataKind.Union: {
      const parts = data.it.value;
      return parts.some(x => isExcessPropertyCheckTarget(self, x));
    }
    case TypeDataKind.Intersection: {
      const parts = data.it.value;
      return parts.every(x => isExcessPropertyCheckTarget(self, x));
    }
    case TypeDataKind.Substitution:
      return isExcessPropertyCheckTarget(self, data.it.base);
    case TypeDataKind.Synth: {
      const shape = data.it.value;
      // `ObjectFlagsObjectLiteralPatternWithComputedProperties`: its other properties are
      // unknown.
      return shape.literal !== Literalness.PatternWithComputedNames;
    }
    default:
      return t === TYPE_ID_OBJECT || isObjectKind(data);
  }
}

/** `isKnownProperty` */
function isKnownProperty(self: Checker, t: TypeId, name: SemaAtom): boolean {
  const data = check_Data(self, t);
  if (data.it.kind === TypeDataKind.Union || data.it.kind === TypeDataKind.Intersection) {
    const parts = data.it.value;
    return isExcessPropertyCheckTarget(self, t) && parts.some(x => isKnownProperty(self, x, name));
  }
  if (data.it.kind === TypeDataKind.Substitution) return isKnownProperty(self, data.it.base, name);
  if (!isObjectKind(data)) return false;
  const members = checkerMembers(self, t);
  if (members === null) return true;
  if (members.resolved.prop(name) !== null || applicableIndexInfoForName(self, members, name) !== null) return true;
  // A name derived from a symbol is accepted by a string index signature.
  return check_Atoms(self).isSymbolName(name) && members.indexInfos().some(x => x.key === TYPE_ID_STRING);
}

/** `isWeakType`: the type has properties, all of them optional, and nothing else. */
export function isWeakType(self: Checker, t: TypeId): boolean {
  const data = check_Data(self, t);
  const it = data.it;
  if (isObjectKind(data)) {
    const members2 = checkerMembers(self, t);
    return members2 !== null && members2.resolved.isWeak;
  }
  if (it.kind === TypeDataKind.Substitution) return isWeakType(self, it.base);
  if (it.kind === TypeDataKind.Intersection) {
    const parts = it.value;
    return parts.every(x => isWeakType(self, x));
  }
  return false;
}

function isWeakTypeAs(self: Checker, t: TypeId, data: Pinned<Held>): boolean {
  "use inline";
  if (isObjectKind(data)) {
    const members2 = checkerMembers(self, t);
    return members2 !== null && members2.resolved.isWeak;
  }
  return isWeakType(self, t);
}

/** `hasCommonProperties` */
function hasCommonProperties(self: Checker, source: TypeId, target: TypeId): boolean {
  const apparent = reducedApparentTypeAsObject(self, source);
  const sm = checkerMembers(self, apparent);
  if (sm === null) return false;
  const it = check_Data(self, source).it;
  const isJsx = it.kind === TypeDataKind.Synth && it.value.literal === Literalness.JsxAttributes;
  // An attribute with a hyphen in its name is treated as known.
  return sm.resolved.shape.props.some(
    x => (isJsx && containsChar(check_Atoms(self).bytes(x.name), ch("-"))) || isKnownProperty(self, target, x.name),
  );
}

/** `filterPrimitivesIfContainsNonPrimitive` */
function filterPrimitivesIfContainsNonPrimitive(self: Checker, union: TypeId): TypeId {
  if (maybeTypeOfKind(self, union, NON_PRIMITIVE)) {
    const typesTypeId = filter(self, union, (c, m) => !hasPrimitiveFlag(c, m));
    if (!typeIdIsNever(typesTypeId)) return typesTypeId;
  }
  return union;
}

/** `findMatchingDiscriminantType`. `isRelatedTo` is `isRelatedTo`, reduced to "isn't `TernaryFalse`". */
export function findMatchingDiscriminantType(
  self: Checker,
  source: TypeId,
  target: TypeId,
  isRelatedTo: (a: Checker, b: TypeId, c: TypeId) => boolean,
): TypeId | null {
  if (!isUnion(self, target) || !(isObjectType(self, source) || isIntersection(self, source))) return null;
  const matching = matchingUnionConstituentForType(self, target, source);
  if (matching !== null) return matching;
  const sm = checkerMembers(self, source);
  if (sm === null) return null;
  const all = sm.resolved.shape.props;
  const discriminants = pinned(new Vec<Pinned<Prop>>(64));
  for (const item of all) {
    if (!self.isDiscriminantProperty(target, item.name)) continue;
    discriminants.push(item);
  }
  if (discriminants.length === 0) return null;
  const items = pinned(new Vec<[u32, u32]>(64));
  for (const prop of discriminants.all()) items.push([prop.name, typeOfProp(self, prop, sm.mapper)]);
  const discriminated = discriminateByItems(self, target, items.all(), isRelatedTo);
  return discriminated !== target ? discriminated : null;
}

/**
 * `unionOrIntersectionRelatedTo`. The order matters: unions before intersections, "each"
 * before "some". `sd` and `td` are the `TypeData` of `source` and `target`.
 */
function unionOrIntersectionRelatedToAs<REPORT extends Exact<boolean>>(
  self: Checker,
  r: Pinned<Relater>,
  source: TypeId,
  sd: Pinned<Held>,
  target: TypeId,
  td: Pinned<Held>,
  state: u8,
  report: REPORT,
): Ternary {
  const targetIsUnion = td.it.kind === TypeDataKind.Union;
  if (sd.it.kind === TypeDataKind.Union) {
    // `A & B` is related to `A`: the source was distributed from an intersection that contains the target.
    // `A` is related to `A | B`: the list of unions the target was built from is often much
    // shorter than its resolved member list.
    if (targetIsUnion) {
      const unionOrigin = checkerOrigin(self, source);
      if (unionOrigin.kind === UnionOriginKind.Intersection) {
        const origin = unionOrigin.value;
        if (storedAlias(self, target) !== null && origin.includes(target)) return TERNARY_TRUE;
      }
    }
    if (targetIsUnion) {
      const unionOrigin = checkerOrigin(self, target);
      if (unionOrigin.kind === UnionOriginKind.Union) {
        const origin = unionOrigin.value;
        if (storedAlias(self, source) !== null && origin.includes(source)) return TERNARY_TRUE;
      }
    }
    // `TypeFlagsPrimitive`: `boolean` and an enum have it, but a union of only some members of an enum doesn't.
    if (report && !checkerIsBoolean(self, source) && unionEnumSymbol(self, source) === null) {
      if (r.relation === Relation.Comparable) return someTypeRelatedToType(self, r, source, target, state, true);
      return eachTypeRelatedToType(self, r, source, target, state, true);
    }
    if (r.relation === Relation.Comparable) return someTypeRelatedToType(self, r, source, target, state, false);
    return eachTypeRelatedToType(self, r, source, target, state, false);
  }
  if (targetIsUnion) {
    // `getRegularTypeOfObjectLiteral`: the regular type is no longer fresh but is still an
    // object literal type, which is what allows a subtype to omit optional properties, and
    // still a JSX attributes type, where a name with a hyphen is always known. Nothing in
    // it is widened, so alternatives don't get each other's properties.
    let state2: u8;
    if (isObjectLiteralKind(sd)) {
      if ((state & STATE_REGULAR) === 0) resolveSpreadSymbolsOfRegularLiteral(self, source);
      state2 = state | STATE_REGULAR;
    } else {
      state2 = state;
    }
    if (report && !hasPrimitiveFlag(self, source) && !hasPrimitiveFlag(self, target))
      return typeRelatedToSomeType(self, r, source, target, state2, true);
    return typeRelatedToSomeType(self, r, source, target, state2, false);
  }
  const again = td;
  if (again.it.kind === TypeDataKind.Intersection) {
    const state2 = STATE_TARGET | (state & STATE_REGULAR);
    return typeRelatedToEachType(self, r, source, target, state2, report);
  }
  // The source is an intersection. `T & 1` with `T extends 1 | 2` must not be comparable to
  // `2`.
  let source2: TypeId = source;
  if (r.relation === Relation.Comparable && hasPrimitiveFlagAs(self, target, td)) {
    const types = constituents(self, source2);
    const constraints = pinned(new Vec<u32>(64));
    constraints.reserve(types.length);
    for (const type2 of types) constraints.push(isInstantiable(self, type2) ? (baseConstraintOf(self, type2) ?? TYPE_ID_UNKNOWN) : type2);
    if (!isSameList<u32>(constraints.all(), types, (x, y) => x === y)) {
      source2 = unionsIntersection(self, constraints.all());
      if (typeIdIsNever(source2)) return TERNARY_FALSE;
      if (!isIntersection(self, source2)) {
        const ternary = checkerIsRelatedTo(self, r, source2, target, REC_SOURCE);
        if (ternaryHolds(ternary)) return ternary;
        // Comparable in the other direction.
        return checkerIsRelatedTo(self, r, target, source2, REC_SOURCE);
      }
    }
  }
  // Not reported, because whether some member of it is related gives no useful elaboration.
  return someTypeRelatedToType(self, r, source2, target, STATE_SOURCE, false);
}

export function constituents(self: Checker, t: TypeId): Lasting<TypeId[]> {
  const data2 = check_Data(self, t);
  if (data2.it.kind === TypeDataKind.Union || data2.it.kind === TypeDataKind.Intersection) {
    const parts = data2.it.value;
    return parts;
  }
  return [];
}

/** `constituents`, plus a flag that's true if `t` is a union. */
function constituentsAndIsUnion(self: Checker, t: TypeId): [Lasting<TypeId[]>, boolean] {
  const data2 = check_Data(self, t);
  if (data2.it.kind === TypeDataKind.Union) {
    const parts = data2.it.value;
    return [parts, true];
  }
  if (data2.it.kind === TypeDataKind.Intersection) {
    const parts = data2.it.value;
    return [parts, false];
  }
  return [[], false];
}

/** `someTypeRelatedToType`: the failure of the last member is reported. */
function someTypeRelatedToType<REPORT extends Exact<boolean>>(
  self: Checker,
  r: Pinned<Relater>,
  source: TypeId,
  target: TypeId,
  state: u8,
  report: REPORT,
): Ternary {
  const [types, isUnion] = constituentsAndIsUnion(self, source);
  if (isUnion && containsType(self, types, target)) return TERNARY_TRUE;
  for (let i = 0; i < types.length; i++) {
    const t = types[i];
    const related =
      report && i + 1 === types.length
        ? isRelatedToEx(self, r, t, target, REC_SOURCE, state, true)
        : isRelatedToEx(self, r, t, target, REC_SOURCE, state, false);
    if (ternaryHolds(related)) return related;
  }
  return TERNARY_FALSE;
}

/** `eachTypeRelatedToType`: the failure of the first unrelated member is reported. */
function eachTypeRelatedToType<REPORT extends Exact<boolean>>(
  self: Checker,
  r: Pinned<Relater>,
  source: TypeId,
  target: TypeId,
  state: u8,
  report: REPORT,
): Ternary {
  let result: Ternary = TERNARY_TRUE;
  const sources = constituents(self, source);
  const strippedTargetIfNeeded = undefinedStrippedTargetIfNeeded(self, sources, target);
  const targets = strippedTargetIfNeeded.targets;
  const skipped = strippedTargetIfNeeded.skipped;
  const { count, corresponds } = strippedTargetIfNeeded;
  const literalWalk = beginLiteralWalk(self, sources, target);
  let walk: LiteralWalk = literalWalk[0];
  const inCommon = literalWalk[1];
  for (let i = inCommon; i < sources.length; i++) {
    const t = sources[i];
    const ref = new Ref<LiteralWalk>(walk);
    const ahead = isAhead(self, ref, t);
    walk = ref.value;
    if (ahead) continue;
    // Many unions are mappings of one another, so the members at the same index are related.
    if (corresponds) {
      const at = i % count;
      const related = isRelatedToEx(
        self,
        r,
        t,
        targets[at < skipped[0] ? at : at + Math.max(skipped[1] - skipped[0], 0)],
        REC_BOTH,
        state,
        false,
      );
      if (ternaryHolds(related)) {
        const ref = new Ref<u8>(result);
        ref.value = ternaryBitandAssign(ref.value, related);
        result = ref.value;
        continue;
      }
    }
    const related = isRelatedToEx(self, r, t, target, REC_SOURCE, state, report);
    if (!ternaryHolds(related)) return TERNARY_FALSE;
    const ref2 = new Ref<u8>(result);
    ref2.value = ternaryBitandAssign(ref2.value, related);
    result = ref2.value;
  }
  return result;
}

/** The walk over the constituents of `target`, and how many of `sources` it begins with, which the walk is already past. */
function beginLiteralWalk(self: Checker, sources: Lasting<TypeId[]>, target: TypeId): [LiteralWalk, usize] {
  const it = check_Data(self, target).it;
  if (!(it.kind === TypeDataKind.Union && it.value.length >= MANY_TARGETS)) return [LiteralWalk.default(), 0];
  const parts = it.value;
  const targets = parts;
  const onlyLiterals = (checkerTypes(self).memberFlags(target) & ~LITERAL) === 0;
  const inCommon = onlyLiterals ? commonPrefixLen(sources, targets) : 0;
  const walk = new LiteralWalk(subarray(targets, inCommon), onlyLiterals, targets);
  return [walk, inCommon];
}

/** True if `walk` has `t` ahead of it. The members of a filtered union are met on one way through the union. */
function isAhead(self: Checker, walk: Ref<LiteralWalk>, t: TypeId): boolean {
  if (isLiteralAhead(self, walk, t)) return true;
  const all = walk.value.members;
  const found = positionFrom(0, all.length, i => all[i] === t);
  walk.value = walk.value.withMembers(found !== null ? subarray(walk.value.members, found + 1) : []);
  return found !== null;
}

/** True if `t` is a literal that `walk` has ahead of it. The walk moves behind `t`, or to where it would be. */
function isLiteralAhead(self: Checker, walk: Ref<LiteralWalk>, t: TypeId): boolean {
  if (walk.value.ahead.length === 0) return false;
  const first = walk.value.ahead[0];
  const rest = subarray(walk.value.ahead, 1);
  if (walk.value.onlyLiterals && first === t) {
    walk.value = walk.value.withAhead(rest);
    return true;
  }
  if ((checkerFlags(self, t) & LITERAL) === 0) return false;
  const result = binarySearchTypes(self, walk.value.ahead, t);
  let isFound: boolean;
  let passed: usize;
  if (!(result instanceof ThrownUsize)) {
    isFound = true;
    passed = result + 1;
  } else {
    const at = result.error;
    isFound = false;
    passed = at;
  }
  walk.value = walk.value.withAhead(subarray(walk.value.ahead, passed));
  return isFound;
}

/**
 * `getUndefinedStrippedTargetIfNeeded`: `undefined`, which optionality adds, would break the
 * positional correspondence with `sources`. It's found by position, because a union's
 * constituents are in `CompareTypes` order, which starts with the flags.
 */
function undefinedStrippedTargetIfNeeded(self: Checker, sources: Lasting<TypeId[]>, target: TypeId): StrippedTarget {
  const targetData = check_Data(self, target);
  const typeIds: Lasting<TypeId[]> = targetData.it.kind === TypeDataKind.Union ? targetData.it.value : [];
  let count = 0;
  for (const type2 of sources) {
    if (!(checkerFlags(self, type2) < UNDEFINED)) break;
    count++;
  }
  let count2 = 0;
  for (let i = count; i < sources.length; i++) {
    if (!typeIdIsUndefined(sources[i])) break;
    count2++;
  }
  let skipped: [usize, usize];
  if (count >= count + count2) {
    let count3 = 0;
    for (const type2 of typeIds) {
      if (!(checkerFlags(self, type2) < UNDEFINED)) break;
      count3++;
    }
    let count4 = 0;
    for (let i = count3; i < typeIds.length; i++) {
      if (!typeIdIsUndefined(typeIds[i])) break;
      count4++;
    }
    skipped = [count3, count3 + count4];
  } else {
    skipped = [0, 0];
  }
  const targetsCount = typeIds.length - Math.max(skipped[1] - skipped[0], 0);
  const corresponds = targetsCount > 1 && sources.length >= targetsCount && sources.length % targetsCount === 0;
  return new StrippedTarget(typeIds, skipped, targetsCount, corresponds);
}

/** `getMatchingUnionConstituentForType` */
export function matchingUnionConstituentForType(self: Checker, union: TypeId, ty: TypeId): TypeId | null {
  const keyProperty = self.keyProperty(union);
  if (keyProperty === null) return null;
  const [name, constituents] = keyProperty;
  const key = typeOfProperty(self, ty, name);
  if (key === null) return null;
  // `getConstituentTypeForKeyType`
  const k = regular(self, key);
  const found = constituents.get(k);
  return found !== null && found !== TYPE_ID_UNKNOWN ? found : null;
}

/** `typeRelatedToSomeType` */
function typeRelatedToSomeType<REPORT extends Exact<boolean>>(
  self: Checker,
  r: Pinned<Relater>,
  source: TypeId,
  target: TypeId,
  state: u8,
  report: REPORT,
): Ternary {
  const [types, isUnion] = constituentsAndIsUnion(self, target);
  if (isUnion) {
    if (containsType(self, types, source)) return TERNARY_TRUE;
    // A literal is related to a union of primitives only if the union contains it, in its
    // fresh or its regular form, or contains its primitive type.
    const sd = check_Data(self, source);
    // Beyond that, a number is only assignable to an enum or to a member of one.
    const isPlainLiteral =
      sd.it.kind === TypeDataKind.StringLit ||
      sd.it.kind === TypeDataKind.BoolLit ||
      sd.it.kind === TypeDataKind.BigIntLit ||
      (sd.it.kind === TypeDataKind.NumberLit &&
        (relationIsSubtype(r.relation) || (checkerTypes(self).memberFlags(target) & ENUM_LIKE) === 0));
    if (r.relation !== Relation.Comparable && isPlainLiteral && isUnionOfPrimitives(self, target)) {
      const alternate = withFreshness(self, source, !isFreshLiteralKind(sd));
      const again = sd;
      let primitive: TypeId | null;
      switch (again.it.kind) {
        case TypeDataKind.StringLit:
          primitive = TYPE_ID_STRING;
          break;
        case TypeDataKind.NumberLit:
          primitive = TYPE_ID_NUMBER;
          break;
        case TypeDataKind.BigIntLit:
          primitive = TYPE_ID_BIGINT;
          break;
        default:
          primitive = null;
      }
      // Pattern literal types are primitives too, and need a full comparison.
      if (!maybeTypeOfKind(self, target, TEMPLATE_LITERAL | STRING_MAPPING))
        return ternaryOf((primitive !== null && containsType(self, types, primitive)) || containsType(self, types, alternate));
    }
    const matching = matchingUnionConstituentForType(self, target, source);
    if (matching !== null) {
      const related = isRelatedToEx(self, r, source, matching, REC_TARGET, state, false);
      if (ternaryHolds(related)) return related;
    }
  }
  for (const t of types) {
    const related = isRelatedToEx(self, r, source, t, REC_TARGET, state, false);
    if (ternaryHolds(related)) return related;
  }
  // Elaborates only against the best matching member.
  if (report) {
    const best = bestMatchingType(self, source, target, (c, s, t) => ternaryHolds(checkerIsRelatedTo(c, r, s, t, REC_BOTH)));
    if (best !== null) isRelatedToEx(self, r, source, best, REC_TARGET, state, true);
  }
  return TERNARY_FALSE;
}

/** True if every member of `union` is primitive. */
function isUnionOfPrimitives(self: Checker, union: TypeId): boolean {
  "use inline";
  // An intersection is never primitive.
  return (checkerTypes(self).memberFlags(union) & ~PRIMITIVE) === 0 && !mayBeReduced(self, union);
}

/** `typeRelatedToEachType` */
function typeRelatedToEachType<REPORT extends Exact<boolean>>(
  self: Checker,
  r: Pinned<Relater>,
  source: TypeId,
  target: TypeId,
  state: u8,
  report: REPORT,
): Ternary {
  let ternary: Ternary = TERNARY_TRUE;
  for (const t of constituents(self, target)) {
    const related = isRelatedToEx(self, r, source, t, REC_TARGET, state, report);
    if (!ternaryHolds(related)) return TERNARY_FALSE;
    ternary = ternaryBitandAssign(ternary, related);
  }
  return ternary;
}

/** `eachTypeRelatedToSomeType` */
function eachTypeRelatedToSomeType(self: Checker, r: Pinned<Relater>, source: TypeId, target: TypeId): Ternary {
  let ternary: Ternary = TERNARY_TRUE;
  for (const t of constituents(self, source)) {
    const related = typeRelatedToSomeType(self, r, t, target, STATE_NONE, false);
    if (!ternaryHolds(related)) return TERNARY_FALSE;
    ternary = ternaryBitandAssign(ternary, related);
  }
  return ternary;
}

/**
 * `isTypeReferenceWithGenericArguments`. A tuple is a reference to its tuple target. A marker
 * doesn't count as a type parameter. The reliability flags cached with a comparison depend on its
 * markers, so it must not share a key with a comparison that has type parameters in their place.
 */
function isTypeReferenceWithGenericArguments(self: Checker, t: TypeId): boolean {
  "use inline";
  return hasTypeVariables(self, t) && checkerHasGenericArguments(self, t);
}

function checkerHasGenericArguments(self: Checker, t: TypeId): boolean {
  const known = checkerTypes(self).hasGenericArguments(t);
  if (known !== null) return known;
  // The worker reads the type and its type arguments.
  const hasGenericArguments = hasGenericArgumentsWorker(self, t);
  checkerTypes(self).setHasGenericArguments(t, hasGenericArguments);
  return hasGenericArguments;
}

function hasGenericArgumentsWorker(self: Checker, t: TypeId): boolean {
  // `isNonDeferredTypeReference`
  const data2 = check_Data(self, t);
  if (!(
    (data2.it.kind === TypeDataKind.Ref && data2.it.args.kind === TypeArgumentsKind.Given) ||
    (data2.it.kind === TypeDataKind.Tuple && data2.it.elems.kind === TypeArgumentsKind.Given)
  ))
    return false;
  const args =
    data2.it.kind === TypeDataKind.Ref && data2.it.args.kind === TypeArgumentsKind.Given
      ? getValueOfTypeArguments(getArgsOfTypeData(data2.it))
      : data2.it.kind === TypeDataKind.Tuple && data2.it.elems.kind === TypeArgumentsKind.Given
        ? getValueOfTypeArguments(getElemsOfTypeData(data2.it))
        : unreachable();
  return args.some(x => {
    const data2 = check_Data(self, x);
    return (
      data2.it.kind === TypeDataKind.TypeParam || data2.it.kind === TypeDataKind.ThisParam || isTypeReferenceWithGenericArguments(self, x)
    );
  });
}

/**
 * `getTupleKey`: the element flags, the labels and `readonly` identify a tuple target. A label
 * is hashed by its text, because the id of a HIR atom depends on which parser thread came first.
 */
function writeTupleTarget(self: Checker, hasher: Pinned<FxHasher>, flags: Lasting<Wide[]>, readonly: boolean): void {
  hasher.writeU8(readonly ? ch("!") : ch("t"));
  hasher.writeUsize(flags.length);
  for (const flag of flags) {
    hasher.writeU32(int(elemFlagsWithLabel(flag, LABELED_DECLARATION_NONE).low & 0xffffffffn));
    const label = elemFlagsLabeledDeclaration(flag);
    if (!atomIsNone(label.name)) {
      hasher.write(check_Atoms(self).bytes(label.name));
      hasher.writeU32(label.file);
      hasher.writeU32(label.pos);
    }
  }
}

/** The `writeTypeReference` closure of `writeGenericTypeReferences`. */
function writeTypeReference(
  self: Checker,
  key: Pinned<GenericKeyBuilder>,
  reference: TypeId,
  depth: u32,
  ignoreConstraints: boolean,
): void {
  const referenceData = check_Data(self, reference);
  if (referenceData.it.kind === TypeDataKind.Ref) {
    const target = referenceData.it.target;
    key.hasher.writeU8(ch("r"));
    key.hasher.writeU32(target.file);
    key.hasher.writeU32(target.id);
  } else if (referenceData.it.kind === TypeDataKind.Tuple) {
    const flags = referenceData.it.flags;
    const readonly = referenceData.it.readonly;
    writeTupleTarget(self, key.hasher, flags, readonly);
  } else {
    return;
  }
  for (const arg of typeArguments(self, reference)) {
    const isThis = check_Data(self, arg).it.kind === TypeDataKind.ThisParam;
    if (isThis || check_Data(self, arg).it.kind === TypeDataKind.TypeParam) {
      // The constraint of a `this` type is the class or interface it belongs to.
      const isUnconstrained = ignoreConstraints || (!isThis && constraintOfTypeParam(self, arg) === null);
      if (!isUnconstrained) {
        key.constrained = true;
      } else {
        const index = key.typeParamIndex(arg);
        if (index !== null) {
          key.hasher.writeU8(ch("="));
          key.hasher.writeUsize(index);
          continue;
        }
      }
    } else if (depth < 4 && isTypeReferenceWithGenericArguments(self, arg)) {
      key.hasher.writeU8(ch("<"));
      writeTypeReference(self, key, arg, (depth + 1) >>> 0, ignoreConstraints);
      key.hasher.writeU8(ch(">"));
      continue;
    }
    key.hasher.writeU8(ch("-"));
    key.hasher.writeU32(arg);
    key.hasOwnId ||= typeIdIsLocal(arg);
  }
}

/** `getRelationKey`. The second value is `constrained`, true if a constrained type parameter was written by id. */
function relationKey(
  self: Checker,
  source: TypeId,
  target: TypeId,
  relation: Relation,
  state: u8,
  ignoreConstraints: boolean,
): [Key, boolean] {
  const flags = relation | ((state << 4) & 255);
  // tsgo orders the pair by id. The order decides how `genericRelationKey` numbers the type parameters.
  const isSwapped = relation === Relation.Identity && contentOrder(self, source, target) > 0;
  let source2: u32;
  let target2: u32;
  if (isSwapped) {
    source2 = target;
    target2 = source;
  } else {
    source2 = source;
    target2 = target;
  }
  if (!isTypeReferenceWithGenericArguments(self, source2) || !isTypeReferenceWithGenericArguments(self, target2))
    return [new Key(source2, target2, flags), false];
  return genericRelationKey(self, source2, target2, flags, ignoreConstraints);
}

/** `relationKey` that doesn't ignore constraints. `sd` and `td` are the `TypeData` of `source` and `target`. */
function relationKeyAs(
  self: Checker,
  source: TypeId,
  sd: Pinned<Held>,
  target: TypeId,
  td: Pinned<Held>,
  relation: Relation,
  state: u8,
): [Key, boolean] {
  // Nothing else has type arguments.
  if (
    (sd.it.kind === TypeDataKind.Ref || sd.it.kind === TypeDataKind.Tuple) &&
    (td.it.kind === TypeDataKind.Ref || td.it.kind === TypeDataKind.Tuple)
  )
    return relationKeyOfReferences(self, source, target, relation, state);
  const flags = relation | ((state << 4) & 255);
  if (relation === Relation.Identity && contentOrder(self, source, target) > 0) return [new Key(target, source, flags), false];
  return [new Key(source, target, flags), false];
}

function relationKeyOfReferences(self: Checker, source: TypeId, target: TypeId, relation: Relation, state: u8): [Key, boolean] {
  "use noinline";
  return relationKey(self, source, target, relation, state, false);
}

/** `writeGenericTypeReferences`. `flags` are the key's flags. */
function genericRelationKey(self: Checker, source: TypeId, target: TypeId, flags: u8, ignoreConstraints: boolean): [Key, boolean] {
  const cyclesBefore = self.cycles;
  const key = pinned(
    new GenericKeyBuilder(
      FxHasher.default(),
      /* typeParams */ new Array<u32>(8).fill(TYPE_ID_NEVER),
      /* typeParamCount */ 0,
      /* constrained */ false,
      /* hasOwnId */ false,
    ),
  );
  writeTypeReference(self, key, source, 0, ignoreConstraints);
  key.hasher.writeU8(ch(","));
  writeTypeReference(self, key, target, 0, ignoreConstraints);
  // If a constraint couldn't be resolved, it's unknown whether its type parameter is constrained.
  if (self.cycles !== cyclesBefore) return [new Key(source, target, flags), false];
  const hash = key.hasher.finish();
  // In a hash the bit `LOCAL` is noise. Symbols, indices and published ids are the same for
  // every task, now and later.
  const local = key.hasOwnId ? LOCAL : 0;
  return [
    new Key(((int(hash & 0xffffffffn) & ~LOCAL) | local) >>> 0, (int(hash >> 32n) & ~LOCAL) >>> 0, flags | GENERIC_KEY),
    key.constrained,
  ];
}

/**
 * Returns the key of the comparison that `recursiveTypeRelatedTo` makes. `sd` and `td` are
 * the `TypeData` of `source` and `target`.
 */
function recursiveRelationKey(
  self: Checker,
  r: Pinned<Relater>,
  source: TypeId,
  sd: Pinned<Held>,
  target: TypeId,
  td: Pinned<Held>,
  state: u8,
): RecursiveRelationKey {
  // `related` has already done the cache lookup.
  const old = r.topKey;
  r.topKey = null;
  const missed = old !== null && state === STATE_NONE && source === r.topSource && target === r.topTarget ? old : null;
  let key: Key;
  let constrained: boolean;
  if (missed !== null) {
    key = missed[0];
    constrained = missed[1];
  } else {
    const relationKey = relationKeyAs(self, source, sd, target, td, r.relation, state);
    key = relationKey[0];
    constrained = relationKey[1];
  }
  return new RecursiveRelationKey(key, constrained, missed !== null);
}

/**
 * `recursiveTypeRelatedTo`. Returns the cached result if there is one, `MAYBE` if the
 * comparison is in progress or both types expand infinitely, and otherwise compares
 * structurally. `sd` and `td` are the `TypeData` of `source` and `target`.
 */
function recursiveTypeRelatedTo<REPORT extends Exact<boolean>>(
  self: Checker,
  r: Pinned<Relater>,
  source: TypeId,
  sd: Pinned<Held>,
  target: TypeId,
  td: Pinned<Held>,
  state: u8,
  recursion: u8,
  report: REPORT,
): Ternary {
  if (r.overflow) return TERNARY_FALSE;
  const recursiveRelationKey2 = recursiveRelationKey(self, r, source, sd, target, td, state);
  const { key, constrained, missed } = recursiveRelationKey2;
  let cached: u8 | null;
  if (missed) {
    cached = null;
  } else if (!missed && r.isForQuery) {
    cached = self.relationsOfQuery.get(key);
  } else {
    cached = knownRelation(self, key);
  }
  if (cached !== null) {
    if (!(report && (cached & FAILED) !== 0 && (cached & COMPLEXITY_OVERFLOW) === 0)) {
      // A cached failure is recomputed to produce its error elaboration.
      self.reliability |= cached & (REPORTS_UNMEASURABLE | REPORTS_UNRELIABLE);
      if (report && (cached & COMPLEXITY_OVERFLOW) !== 0) {
        reportError(self, r, 2859, [
          { kind: ArgKind.Type, value: source },
          { kind: ArgKind.Type, value: target },
        ]);
      }
      // The comparison was aborted when it ran.
      if ((cached & COMPLEXITY_OVERFLOW) !== 0) r.hitCachedOverflow = true;
      const succeeded = (cached & SUCCEEDED) !== 0;
      if (!succeeded) noteFailedComparison(self, r, sd, td);
      return ternaryOf(succeeded);
    }
  }
  if (!report && r.storesFailuresLocally) {
    if (r.failed.has(key)) return TERNARY_FALSE;
  }
  const waiting = r.isForQuery ? r.maybeKeys.length : 0;
  if (r.relationCount <= waiting) {
    if (!r.isForQuery) noteGaveUp(self);
    r.overflow = true;
    return TERNARY_FALSE;
  }
  if (r.hasMaybeKey(key)) return TERNARY_MAYBE;
  // `broadestEquivalentId`: the key the comparison would have if no type parameter had a constraint.
  if (constrained) {
    const broadest = relationKey(self, source, target, r.relation, state, true)[0];
    if (!broadest.equals(key) && r.hasMaybeKey(broadest)) return TERNARY_MAYBE;
  }
  // As in TypeScript 7.1. 7.0 gives up here and reports 2321. Which comparison is the 100th depends on where the
  // outermost one started and on what is cached, so only the last round's task answers. Any other task is
  // discarded, and ends the comparison right away. The results that follow from the answer stay in the task, like
  // those of `REC_BOTH` below. A question of `aot::Queries` is given up: what is built on its answer takes no comparison on trust.
  if (r.sourceStack.length === 100 || r.targetStack.length === 100) {
    if (r.isForQuery) {
      r.overflow = true;
      return TERNARY_FALSE;
    }
    noteGaveUp(self);
    if (self.task.getWasDiscarded()) {
      r.overflow = true;
      return TERNARY_FALSE;
    }
    self.comparisonsOfDeeplyNestedTypes = wrapU64(self.comparisonsOfDeeplyNestedTypes + 1n);
    return TERNARY_MAYBE;
  }
  if (isStackLow(self)) {
    r.overflow = true;
    return TERNARY_FALSE;
  }
  const maybeStart = r.maybeKeys.length;
  const varianceReads = self.inProgressVarianceReads;
  const scope = beginScope(self);
  const cuts = self.comparisonsOfDeeplyNestedTypes;
  const anyReturns = self.anyReturnsInResolution;
  r.pushMaybeKey(key);
  const saveExpanding = r.expanding;
  // A member of a union or a constraint is pushed on one stack only, so an index doesn't give the push order.
  const push = Math.imul(2, r.sourceStack.length + r.targetStack.length) >>> 0;
  if ((recursion & REC_SOURCE) !== 0) {
    r.sourceStack.push([source, (push + 1) >>> 0]);
    if (
      (r.expanding & REC_SOURCE) === 0 &&
      r.sourceStack.length >= 3 &&
      isLastDeeplyNested(self, [r.sourceStack.all(), r.targetStack.all()], true, r.sourceIdentities)
    ) {
      const isAmongAliases = isAmongDeclaredAliases(self, r.sourceStack.all(), r.notPushed.all(), r.firstScope);
      r.expanding |= isAmongAliases ? REC_SOURCE << REC_AMONG_ALIASES : REC_SOURCE;
    }
  } else {
    r.notPushed.push([source, (push + 1) >>> 0]);
  }
  if ((recursion & REC_TARGET) !== 0) {
    r.targetStack.push([target, push]);
    if (
      (r.expanding & REC_TARGET) === 0 &&
      r.targetStack.length >= 3 &&
      isLastDeeplyNested(self, [r.sourceStack.all(), r.targetStack.all()], false, r.targetIdentities)
    ) {
      const isAmongAliases = isAmongDeclaredAliases(self, r.targetStack.all(), r.notPushed.all(), r.firstScope);
      r.expanding |= isAmongAliases ? REC_TARGET << REC_AMONG_ALIASES : REC_TARGET;
    }
  } else {
    r.notPushed.push([target, push]);
  }
  const saveReliability = self.reliability;
  self.reliability = 0;
  let result: Ternary;
  if ((r.expanding & REC_BOTH) !== 0 && ((r.expanding | (r.expanding >> REC_AMONG_ALIASES)) & REC_BOTH) === REC_BOTH) {
    self.comparisonsOfDeeplyNestedTypes = wrapU64(self.comparisonsOfDeeplyNestedTypes + 1n);
    self.task.holdBack();
    result = TERNARY_MAYBE;
  } else {
    result = structuredTypeRelatedTo(self, r, source, sd, target, td, state, report);
  }
  // Past the limit, the entry waits for the commit. An entry about the visited file is never shared in the
  // first place, as long as it isn't held back. If it were, the commit would publish it.
  if (!r.isForQuery && r.relationCount < r.waitsForCommitBelow && !isOfVisitedFile2(key, self.task.own, ownVisit)) self.task.holdBack();
  const hasAnyForReturn = self.anyReturnsInResolution !== anyReturns && self.lowestTaint === self.frames.length;
  const endScope2 = endScope(self, scope);
  const stored = endScope2 instanceof ThrownTaskOpen ? null : endScope2;
  const replaces = self.inProgressVarianceReads !== varianceReads;
  const propagating = self.reliability;
  if (hasAnyForReturn && !r.isForQuery && !r.overflow) keepAnyReturnComparison(self, key, result, propagating);
  self.reliability |= saveReliability;
  if ((recursion & REC_SOURCE) !== 0) {
    if (r.sourceStack.length > 0) r.sourceStack.pop();
    if (r.sourceIdentities.length > r.sourceStack.length) {
      r.sourceIdentities.truncate(r.sourceStack.length);
    }
  } else {
    r.notPushed.length > 0 ? r.notPushed.pop() : null;
  }
  if ((recursion & REC_TARGET) !== 0) {
    if (r.targetStack.length > 0) r.targetStack.pop();
    if (r.targetIdentities.length > r.targetStack.length) {
      r.targetIdentities.truncate(r.targetStack.length);
    }
  } else {
    r.notPushed.length > 0 ? r.notPushed.pop() : null;
  }
  r.expanding = saveExpanding;
  if (ternaryHolds(result)) {
    if (result === TERNARY_TRUE || (r.sourceStack.length === 0 && r.targetStack.length === 0)) {
      // Results that were true under assumptions are definite now that no assumption is
      // left. Unknown results stay unknown.
      // Where two types count as deeply nested depends on the comparisons around this one.
      const isCut = self.comparisonsOfDeeplyNestedTypes !== cuts;
      const next = isCut && self.task.commits();
      const outerPerTask = self.storesRelationsPerTask;
      self.storesRelationsPerTask = next;
      const x = result === TERNARY_TRUE || result === TERNARY_MAYBE;
      const keys = x && (report || replaces) ? MaybeKeys.SucceededReplacing : x ? MaybeKeys.Succeeded : MaybeKeys.Forgotten;
      resetMaybeStack(self, r, maybeStart, propagating, keys, stored);
      self.storesRelationsPerTask = outerPerTask;
    }
  } else {
    noteFailedComparison(self, r, sd, td);
    // A result that's false under assumptions is false without them, and so is one that an overflow cut
    // off. That doesn't hold if the native stack ran low, which isn't an overflow in typescript-go.
    const isCutShort = (r.overflow as boolean) && (r.isForQuery || r.relationCount > 0);
    if (r.storesFailuresLocally) {
      if (!isCutShort) {
        r.failed.insert(key);
        if (stored !== null) {
          const entry = FAILED | propagating;
          r.failuresToStore.push([key, entry, stored, replaces]);
        }
      }
    } else if (stored !== null) {
      if (!isCutShort && cached === null) {
        // A variance measurement during this comparison may have compared the same generic key and stored its own
        // result. As in typescript-go, this one replaces it (see `noteVarianceCycle`).
        // Otherwise the first result stays. That matches typescript-go's output where a comparison re-enters
        // itself through the type of a variable whose initializer is being checked.
        if (r.isForQuery) self.relationsOfQuery.insert(key, FAILED | propagating);
        else if (replaces) setRelation(self, key, FAILED | propagating, stored);
        else insertRelation(self, key, FAILED | propagating, stored);
      }
    }
    r.relationCount = (r.relationCount - 1) | 0;
    r.forgetMaybeKeysFrom(maybeStart);
  }
  return result;
}

/**
 * `checkTypeRelatedToEx` after a run with `reportErrors` that set `r.overflow`. Returns the error
 * code. The comparison is recorded as failed, "such that we don't attempt the overflowing operation
 * again". Returns `null` if the native stack ran low, which isn't an overflow in typescript-go.
 */
export function recordOverflow(self: Checker, r: Pinned<Relater>, source: TypeId, target: TypeId): u32 | null {
  "use inline";
  if (r.relationCount > 0) return null;
  setRelationOverflow(self, source, target, r.relation);
  return 2859;
}

/**
 * `relation.set(id, RelationComparisonResultFailed|RelationComparisonResultComplexityOverflow)`
 * of `checkTypeRelatedToEx`. It replaces the plain failure that `recursiveTypeRelatedTo` has
 * stored for the two types.
 */
function setRelationOverflow(self: Checker, source: TypeId, target: TypeId, relation: Relation): void {
  noteGaveUp(self);
  const key = relationKey(self, source, target, relation, STATE_NONE, false)[0];
  const scope = beginScope(self);
  const stored = endScopeAs(self, scope, false);
  if (!(stored instanceof ThrownTaskOpen)) setRelation(self, key, FAILED | COMPLEXITY_OVERFLOW, stored);
}

/** `relation.set(key, entry)` */
function setRelation(self: Checker, key: Key, entry: u8, stored: Stored): void {
  "use inline";
  if (self.storesRelationsPerTask || self.p.relations.get(self.task, key) === null) {
    insertRelation(self, key, entry, stored);
    return;
  }
  self.p.relations.rewrite(self.task, key, entry, stored);
}

/** `getNonCircularReturnTypeOfSignature`, for the comparisons of `r`. */
function returnTypeToCompare(self: Checker, r: Pinned<Relater>, sig: SigId): TypeId {
  const cachedType = cachedReturnType(self, sig);
  if (cachedType !== null) return cachedType;
  const waiting = self.comparisonsWaitingForReturns.length;
  self.comparisonsWaitingForReturns.add(r.maybeKeys.all());
  const ty = nonCircularReturnTypeOfSignature(self, sig);
  self.comparisonsWaitingForReturns.truncate(waiting);
  return ty;
}

/**
 * `relation.set(key, entry)` for a comparison that read `any` for a return type another comparison waits for. Nothing
 * replaces the entry, unless that one compares the same types. It's only valid for the task, which began there.
 */
function keepAnyReturnComparison(self: Checker, key: Key, result: Ternary, propagating: u8): void {
  "use cold";
  let entry: u8;
  if (result === TERNARY_TRUE) {
    entry = SUCCEEDED;
  } else {
    if (ternaryHolds(result)) return;
    entry = FAILED;
  }
  if (!self.comparisonsWaitingForReturns.all().some(other => other.equals(key))) {
    const entries = self.relationsOfThisTask;
    const default_ = entry | propagating;
    const entriesEntry = entries.entry(key);
    let x: Aim<u8>;
    if (entriesEntry.kind === EntryKind.Occupied) {
      const it = entriesEntry.value;
      const at = it.at;
      x = new ToPlace<u8>(
        () => it.rows.values.room[at],
        x2 => {
          it.rows.values.room[at] = x2;
        },
      );
    } else {
      const it = entriesEntry.value;
      const at = it.rows.add(it.hash, it.key, default_);
      x = new ToPlace<u8>(
        () => it.rows.values.room[at],
        x2 => {
          it.rows.values.room[at] = x2;
        },
      );
    }
  }
}

/** `relation.set(key, entry)` for a key that has no entry. */
function insertRelation(self: Checker, key: Key, entry: u8, stored: Stored): void {
  const at = key.third & 15;
  self.relationSizes[at] = (self.relationSizes[at] + 1) | 0;
  if (self.storesRelationsPerTask) {
    const entry2 = self.relationsOfThisTask.entry(key);
    let x: Aim<u8>;
    if (entry2.kind === EntryKind.Occupied) {
      const it = entry2.value;
      const at = it.at;
      x = new ToPlace<u8>(
        () => it.rows.values.room[at],
        x2 => {
          it.rows.values.room[at] = x2;
        },
      );
    } else {
      const it = entry2.value;
      const at = it.rows.add(it.hash, it.key, entry);
      x = new ToPlace<u8>(
        () => it.rows.values.room[at],
        x2 => {
          it.rows.values.room[at] = x2;
        },
      );
    }
    return;
  }
  // A task that finds a comparison of marker types doesn't measure the variances that it's part of. So they're
  // published together, by the commit.
  const stored2: Stored = (self.inVarianceComputation as boolean) ? storedHeldBack(stored) : stored;
  self.p.relations.insert(self.task, key, entry, stored2);
}

function forgetRelationsOfQuery(self: Checker): void {
  if (self.relationsOfQuery.rows.keys.length > MOST_ENTRIES_KEPT_ALLOCATED) {
    self.relationsOfQuery = HashMap.default2_3(OfRelateKey);
    return;
  }
  self.relationsOfQuery.clear();
}

const MOST_ENTRIES_KEPT_ALLOCATED: usize = 1 << 10;

/** `getIndexedAccessTypeOrUndefined(baseObjectType, baseIndexType, accessFlags)` of `structuredTypeRelatedToWorker`: what can be written to `T[K]`. */
function writeConstraint(self: Checker, object: TypeId, index: TypeId, accessFlags: AccessFlags): TypeId | null {
  // With no query in progress, what is evaluated here depends on the arguments alone.
  if (!self.isComparingForQuery || self.stack.length !== 0) return indexedAccessWithFlags(self, object, index, accessFlags);
  if (self.writeConstraintsRefusedForSize.has([object, index, accessFlags])) {
    refuseCrossProductOfTwoUnions(self);
    return TYPE_ID_ERROR;
  }
  const refusals = self.sizeRefusalsInQueries;
  const interruptions2 = interruptions(self);
  const [unmarkedRejections, cuts, rejectedAt] = interruptions2;
  const refusals2 = self.sizeRefusalsInQueries;
  const before = self.cycles;
  const before2 = wrapU64(self.taints - refusals);
  const before3 = wrapU64(cuts - refusals);
  const constraint = indexedAccessWithFlags(self, object, index, accessFlags);
  if (constraint === TYPE_ID_ERROR && self.sizeRefusalsInQueries !== refusals2) {
    // Whatever else keeps a result from being stored.
    const refusals = self.sizeRefusalsInQueries;
    const [unmarkedRejections2, cuts, rejectedAt2] = interruptions(self);
    if (
      self.cycles === before &&
      wrapU64(self.taints - refusals) === before2 &&
      unmarkedRejections2 === unmarkedRejections &&
      wrapU64(cuts - refusals) === before3 &&
      rejectedAt2 === rejectedAt
    )
      self.writeConstraintsRefusedForSize.insert([object, index, accessFlags]);
  }
  return constraint;
}

/**
 * Returns the entry in `Program.relations`, or else in `relationsOfThisTask`. Anything
 * computed from the latter is also only valid for this task.
 */
function knownRelation(self: Checker, key: Key): u8 | null {
  const known = self.p.relations.get(self.task, key);
  if (known !== null || self.relationsOfThisTask.rows.keys.length === 0) return known;
  const cachedValue = self.relationsOfThisTask.lookUp(key);
  if (cachedValue === undefined) return null;
  self.comparisonsOfDeeplyNestedTypes = wrapU64(self.comparisonsOfDeeplyNestedTypes + 1n);
  self.task.holdBack();
  return cachedValue;
}

/** `(16_000_000 - relation.size()) / 8`, see `Checker.relationSizes`. */
export function initialRelationCount(self: Checker, relation: Relation): i32 {
  "use inline";
  return Math.trunc(((0xf42400 - self.relationSizes[relation]) | 0) / 8);
}

/** `resetMaybeStack` */
function resetMaybeStack(
  self: Checker,
  r: Pinned<Relater>,
  maybeStart: usize,
  propagating: u8,
  keys: MaybeKeys,
  stored: Stored | null,
): void {
  while (r.maybeKeys.length > maybeStart) {
    const key = r.popMaybeKey();
    if (key === null) break;
    if (keys === MaybeKeys.Forgotten) continue;
    if ((keys === MaybeKeys.Succeeded || keys === MaybeKeys.SucceededReplacing) && stored !== null && r.isForQuery) {
      self.relationsOfQuery.insert(key, SUCCEEDED | propagating);
    } else if (keys === MaybeKeys.Succeeded && stored !== null) {
      insertRelation(self, key, SUCCEEDED | propagating, stored);
    } else if (keys === MaybeKeys.SucceededReplacing && stored !== null) {
      setRelation(self, key, SUCCEEDED | propagating, stored);
    }
    r.relationCount = (r.relationCount - 1) | 0;
  }
}

/**
 * `isDeeplyNestedType`. True if `stack` contains `max_depth` instantiations of the declaration
 * that `t` is an instantiation of, each created later than the previous one. A homomorphic
 * mapped type is as deeply nested as the type it's applied to. `stacks` are the source stack
 * and the target stack, and `stack` is the source stack if `isSource`.
 */
export function isDeeplyNestedType(
  self: Checker,
  t: TypeId,
  stacks: [Lasting<[TypeId, u32][]>, Lasting<[TypeId, u32][]>],
  isSource: boolean,
  maxDepth: usize,
): boolean {
  "use inline";
  return at2(stacks, bitOf(!isSource)).length >= maxDepth && isDeeplyNestedAmong(self, t, stacks, isSource, [], maxDepth);
}

/**
 * `isDeeplyNestedType(source, sourceStack, sourceDepth, 10)` for a conditional type. On the way into
 * `Exclude<Exclude<.., A>, B>` tsgo compares the instantiations that the constraint of each level makes, which are
 * newer level by level. Here a level's constraint is the type inside it, which is lower, so height says nothing
 * about which is newer. Every level is pushed after the one around it.
 */
function isConditionalSourceDeeplyNested(self: Checker, source: TypeId, sourceStack: Lasting<[TypeId, u32][]>): boolean {
  const maxDepth = 10;
  if (sourceStack.length < maxDepth) return false;
  const identity = recursionIdentity(self, source);
  let count: usize = 0;
  for (const [onStack] of sourceStack) {
    if (hasMatchingRecursionIdentity(self, onStack, identity)) {
      count++;
      if (count >= maxDepth) return true;
    }
  }
  return false;
}

/** `known` has an `OnStack` for each entry of the stack, or is empty. */
function isDeeplyNestedAmong(
  self: Checker,
  t: TypeId,
  stacks: [Lasting<[TypeId, u32][]>, Lasting<[TypeId, u32][]>],
  isSource: boolean,
  known: Lasting<OnStack[]>,
  maxDepth: usize,
): boolean {
  const stack = at2(stacks, bitOf(!isSource));
  if (stack.length < maxDepth) return false;
  const [t2, data]: [TypeId, Pinned<Held>] = mappedTargetWithSymbol(self, t);
  if (data.it.kind === TypeDataKind.Intersection) {
    const parts = data.it.value;
    if (parts.some(x => isDeeplyNestedAmong(self, x, stacks, isSource, known, maxDepth))) return true;
  }
  const identity = recursionIdentityAs(self, t2, data);
  const bit = identityBit(identity);
  let count: usize = 0;
  let last: TypeId | null = null;
  for (let i = 0; i < stack.length; i++) {
    const onStack = stack[i][0];
    if (i < known.length && (known[i].mayMatch & bit) === 0n) continue;
    if (hasMatchingRecursionIdentity(self, onStack, identity)) {
      if (last === null || isAtLeastAsNew(self, onStack, last, stacks)) {
        count++;
        if (count >= maxDepth) return true;
      }
      last = onStack;
    }
  }
  return false;
}

/**
 * True if `t.id >= last.id` in tsgo, for `isDeeplyNestedType`. Height doesn't order two instantiations with the
 * same height. Counting each as newer than the other would cut off a comparison that only swaps the same two
 * types between the source stack and the target stack. tsgo creates an instantiation when a comparison first
 * reaches it, and the target's before the source's, so the type that was pushed first is the older one. Push
 * numbers grow with every level, and a level's target has a lower one than its source. No two entries share one,
 * so of two different types with the same height, exactly one is newer. A lower type is older: a walk into a finite
 * type meets its parts, and a declaration's own instantiations exist before the one that is compared. The exception
 * is a conditional type that was pushed later and that `last`, a conditional type too, isn't built from. No
 * declaration names it. The comparison made it after `last`, as `Exclude<A, 3>` for the constraint of
 * `Exclude<Exclude<A, 2>, 3>`.
 */
function isAtLeastAsNew(self: Checker, t: TypeId, last: TypeId, stacks: [Lasting<[TypeId, u32][]>, Lasting<[TypeId, u32][]>]): boolean {
  if (t === last) return true;
  const nestingOrder = checkerTypes(self).nestingOrder(t, last);
  if (nestingOrder > 0) return true;
  if (nestingOrder === 0) {
    let best: u32 | null = null;
    let top: u32 | null = null;
    for (const item of [stacks[0], stacks[1]] as const) {
      const f = (stack: Lasting<[TypeId, u32][]>): u32 | null => {
        const result = stack.find(item => item[0] === t) ?? null;
        if (result === null) return null;
        return result[1];
      };
      const f2 = f(item);
      if (f2 === null) continue;
      if (top === null || orderOf(f2, top) < 0) {
        best = f2;
        top = f2;
      }
    }
    let best2: u32 | null = null;
    let top2: u32 | null = null;
    for (const item of [stacks[0], stacks[1]] as const) {
      const f = (stack: Lasting<[TypeId, u32][]>): u32 | null => {
        const result = stack.find(item => item[0] === last) ?? null;
        if (result === null) return null;
        return result[1];
      };
      const f2 = f(item);
      if (f2 === null) continue;
      if (top2 === null || orderOf(f2, top2) < 0) {
        best2 = f2;
        top2 = f2;
      }
    }
    return orderOfOptions(best, best2, (x, y) => orderOf(x, y)) >= 0;
  }
  let holds: boolean = check_Data(self, t).it.kind === TypeDataKind.Cond && check_Data(self, last).it.kind === TypeDataKind.Cond;
  if (holds) {
    let best: u32 | null = null;
    let top: u32 | null = null;
    for (const item of [stacks[0], stacks[1]] as const) {
      const f = (stack: Lasting<[TypeId, u32][]>): u32 | null => {
        const result = stack.find(item => item[0] === t) ?? null;
        if (result === null) return null;
        return result[1];
      };
      const f2 = f(item);
      if (f2 === null) continue;
      if (top === null || orderOf(f2, top) < 0) {
        best = f2;
        top = f2;
      }
    }
    let best2: u32 | null = null;
    let top2: u32 | null = null;
    for (const item of [stacks[0], stacks[1]] as const) {
      const f = (stack: Lasting<[TypeId, u32][]>): u32 | null => {
        const result = stack.find(item => item[0] === last) ?? null;
        if (result === null) return null;
        return result[1];
      };
      const f2 = f(item);
      if (f2 === null) continue;
      if (top2 === null || orderOf(f2, top2) < 0) {
        best2 = f2;
        top2 = f2;
      }
    }
    holds = orderOfOptions(best, best2, (x, y) => orderOf(x, y)) > 0;
  }
  return holds && !checkerTypes(self).isBuiltFrom(last, t);
}

/**
 * `isDeeplyNestedType` of the last entry of the stack, at depth 3. `identities` has an `OnStack` for
 * each entry of a prefix of the stack. The caller truncates it when it pops.
 */
function isLastDeeplyNested(
  self: Checker,
  stacks: [Lasting<[TypeId, u32][]>, Lasting<[TypeId, u32][]>],
  isSource: boolean,
  identities: Pinned<Vec<OnStack>>,
): boolean {
  const stack = at2(stacks, bitOf(!isSource));
  const maxDepth = 3 as usize;
  if (stack.length < maxDepth) return false;
  const from = identities.length;
  for (let i = from; i < stack.length; i++) {
    const onStack = stack[i][0];
    const identity = plainRecursionIdentity(self, onStack);
    let mayMatch: u64;
    if (identity[0] === NOT_PLAIN[0] && identity[1] === NOT_PLAIN[1] && identity[2] === NOT_PLAIN[2]) {
      mayMatch = identitiesThatMayMatch(self, onStack);
    } else {
      const onStackData = check_Data(self, onStack);
      if (onStackData.it.kind === TypeDataKind.Ref || onStackData.it.kind === TypeDataKind.Tuple) {
        mayMatch = identityBit(identity) | identityBit([0, onStack, 0]);
      } else {
        mayMatch = identityBit(identity);
      }
    }
    identities.push(new OnStack(identity, mayMatch));
  }
  if (!(stack.length > 0 && identities.length > 0)) return false;
  const t = stack[stack.length - 1][0];
  const cachedValue = identities.room[identities.length - 1].identity;
  if (cachedValue[0] === NOT_PLAIN[0] && cachedValue[1] === NOT_PLAIN[1] && cachedValue[2] === NOT_PLAIN[2])
    return isDeeplyNestedAmong(self, t, stacks, isSource, identities.all(), maxDepth);
  const identity = currentRecursionIdentity(self, t, cachedValue);
  const bit = identityBit(identity);
  let count: usize = 0;
  let last: TypeId | null = null;
  const all = identities.all();
  const count2 = Math.min(stack.length, all.length);
  for (let i = 0; i < count2; i++) {
    const onStack = stack[i][0];
    const known = all[i];
    if ((known.mayMatch & bit) === 0n) continue;
    const cachedValue = known.identity;
    let matches: boolean;
    if (cachedValue[0] === NOT_PLAIN[0] && cachedValue[1] === NOT_PLAIN[1] && cachedValue[2] === NOT_PLAIN[2]) {
      matches = hasMatchingRecursionIdentity(self, onStack, identity);
    } else {
      matches =
        (cachedValue[0] === identity[0] && cachedValue[1] === identity[1] && cachedValue[2] === identity[2]) ||
        (identity[0] === 0 && identity[1] === onStack && identity[2] === 0);
      if (matches) {
        const recursionIdentity = currentRecursionIdentity(self, onStack, cachedValue);
        matches = recursionIdentity[0] === identity[0] && recursionIdentity[1] === identity[1] && recursionIdentity[2] === identity[2];
      }
    }
    if (matches) {
      if (last === null || isAtLeastAsNew(self, onStack, last, stacks)) {
        count++;
        if (count >= maxDepth) return true;
      }
      last = onStack;
    }
  }
  return false;
}

/** See `OnStack.mayMatch`. */
function identitiesThatMayMatch(self: Checker, t: TypeId): u64 {
  const isMapped = isMappedKind(check_Data(self, t));
  const [of, data]: [TypeId, Pinned<Held>] = mappedTargetWithSymbol(self, t);
  // The next request may find another target.
  if (isMapped && self.p.mappedTargets.get(self.task, t) === null) return 0xffffffffffffffffn;
  if (data.it.kind === TypeDataKind.Intersection) {
    const parts = data.it.value;
    // See `currentRecursionIdentity`.
    const all = parts;
    let sum: u64 = 0n;
    for (const item of all) sum = sum | identitiesThatMayMatch(self, item);
    return sum;
  }
  if (data.it.kind === TypeDataKind.Ref || data.it.kind === TypeDataKind.Tuple)
    return identityBit(recursionIdentityAs(self, of, data)) | identityBit([0, of, 0]);
  return identityBit(recursionIdentityAs(self, of, data));
}

/**
 * `recursionIdentity`. Returns `NOT_PLAIN` for a mapped type, which uses the type it's
 * applied to, and for an intersection, which uses its members.
 */
function plainRecursionIdentity(self: Checker, t: TypeId): [u8, u32, u32] {
  const data = check_Data(self, t);
  if (isMappedKind(data) || data.it.kind === TypeDataKind.Intersection) return NOT_PLAIN;
  return recursionIdentityAs(self, t, data);
}

/**
 * `recursionIdentity` of `t`, given the identity `cachedValue` computed earlier. `markFromTypeNode`
 * may have run since then, and a reference or tuple with the flag is its own identity.
 */
function currentRecursionIdentity(self: Checker, t: TypeId, cachedValue: [u8, u32, u32]): [u8, u32, u32] {
  "use inline";
  const x = cachedValue[0];
  if ((x === 1 || x === 5) && checkerTypes(self).isFromTypeNode(t)) return [0, t, 0];
  return cachedValue;
}

/**
 * `getMappedTargetWithSymbol`: the type a homomorphic mapped type is applied to, through any
 * number of nested ones, provided that type has a symbol. `Id<{ x: .. }>` is then
 * distinguished by the type literal it's applied to. Returned with its `TypeData`.
 */
function mappedTargetWithSymbol(self: Checker, t: TypeId): [TypeId, Pinned<Held>] {
  "use inline";
  const data = check_Data(self, t);
  if (isMappedKind(data)) {
    const t2 = targetWithSymbolOfMapped(self, t);
    return [t2, check_Data(self, t2)];
  }
  return [t, data];
}

function targetWithSymbolOfMapped(self: Checker, of: TypeId): TypeId {
  const known = self.p.mappedTargets.get(self.task, of);
  if (known !== null) return known;
  const scope = beginScope(self);
  let t: TypeId = of;
  // Circular aliases are reported elsewhere. Here the loop must terminate.
  for (let i = 0; i < 64; i++) {
    const origin = mappedOrigin(self, t);
    if (origin === null) break;
    const mapper = origin[2];
    // `ObjectFlagsInstantiatedMapped`: not the declared mapped type.
    if (
      checkerTypes(self)
        .mapping(mapper)
        .every(x => x[0] === x[1])
    )
      break;
    const target = mappedModifiersType(self, t);
    if (target === null) break;
    const targetData = check_Data(self, target);
    let found: boolean;
    if (targetData.it.kind === TypeDataKind.Intersection) {
      const parts = targetData.it.value;
      const all = parts;
      let holds: boolean = false;
      for (const item of all) {
        const data2 = check_Data(self, item);
        let holds2: boolean;
        switch (data2.it.kind) {
          case TypeDataKind.Ref:
          case TypeDataKind.Anon:
          case TypeDataKind.Fns:
          case TypeDataKind.TypeParam:
          case TypeDataKind.ThisParam:
            holds2 = true;
            break;
          case TypeDataKind.Synth: {
            const shape = data2.it.value;
            holds2 = shapeHasSymbol(shape);
            break;
          }
          default:
            holds2 = false;
        }
        if (holds2) {
          holds = true;
          break;
        }
      }
      found = holds;
    } else {
      const again2 = check_Data(self, target);
      switch (again2.it.kind) {
        case TypeDataKind.Ref:
        case TypeDataKind.Anon:
        case TypeDataKind.Fns:
        case TypeDataKind.TypeParam:
        case TypeDataKind.ThisParam:
          found = true;
          break;
        case TypeDataKind.Synth: {
          const shape = again2.it.value;
          found = shapeHasSymbol(shape);
          break;
        }
        default:
          found = false;
      }
    }
    if (!found || target === t) break;
    t = target;
  }
  const stored = endScopeByCounters(self, scope);
  if (!(stored instanceof ThrownTaskOpen)) {
    return self.p.mappedTargets.insert(self.task, of, t, stored);
  }
  return t;
}

/** Remembers what `normalized` has made of the deferred reference `t`, for `isAmongDeclaredAliases`. */
function noteReferenceOfDeferred(self: Checker, t: TypeId, reference: TypeId): void {
  "use cold";
  const deferred = checkerTypes(self).deferred(t);
  if (!self.answersLowering && deferred !== null && deferred.mapper === MAPPER_ID_IDENTITY) {
    self.referencesOfDeclaredAliases.insert(reference, self.scopesBegun);
  }
}

/**
 * True if the last type on `stack`, which is deeply nested, is so because the comparisons that the `Relater` has
 * begun since `firstScope` go from one array or tuple to the next that aliases without type parameters declare.
 * There are finitely many of those, so if it's true of both sides, the comparison ends without being cut off. tsgo
 * may cut it off, depending on which types earlier comparisons have made, and the answer then depends on which of
 * the comparisons below it have been made before. Those can be another task's.
 *
 * What isn't from such a declaration, as the types of the outermost comparison, is fine if it isn't nested deeply.
 */
function isAmongDeclaredAliases(
  self: Checker,
  stack: Lasting<[TypeId, u32][]>,
  notPushed: Lasting<[TypeId, u32][]>,
  firstScope: u64,
): boolean {
  "use cold";
  const declared = self.referencesOfDeclaredAliases;
  if (!(stack.length > 0)) return false;
  const t = stack[stack.length - 1][0];
  const at = stack[stack.length - 1][1];
  const below: Lasting<[TypeId, u32][]> = subarray(stack, 0, stack.length - 1);
  // A type literal or a union is nested in itself. A source's number is odd, a target's even.
  let found: [u32, u32] | null = null;
  for (let i = below.length - 1; i >= 0; i--) {
    const item = below[i];
    if (item[0] === t) {
      found = item;
      break;
    }
  }
  const before = found;
  const data2 = check_Data(self, t);
  const holds =
    data2.it.kind === TypeDataKind.Union ? true : data2.it.kind === TypeDataKind.Anon ? data2.it.mapper === MAPPER_ID_IDENTITY : false;
  let isNestedByDeclared: boolean = holds;
  if (isNestedByDeclared) {
    let holds: boolean = false;
    outer: {
      for (const item of below) {
        const number = item[1];
        if (number % 2 === at % 2 && (before === null || number > before[1])) {
          const t = item[0];
          const finish = declared.lookUp(t);
          if (finish !== undefined && finish >= firstScope) {
            holds = true;
            break outer;
          }
        }
      }
      for (const item of notPushed) {
        const number = item[1];
        if (number % 2 === at % 2 && (before === null || number > before[1])) {
          const t = item[0];
          const finish = declared.lookUp(t);
          if (finish !== undefined && finish >= firstScope) {
            holds = true;
            break outer;
          }
        }
      }
    }
    isNestedByDeclared = holds;
  }
  let holds2: boolean = isNestedByDeclared;
  if (!holds2) {
    const finish = declared.lookUp(t);
    holds2 = finish !== undefined && finish >= firstScope;
  }
  if (!(holds2 && !self.answersLowering)) return false;
  let count = 0;
  for (const [t] of stack) {
    const data2 = check_Data(self, t);
    if (!(data2.it.kind === TypeDataKind.Ref || data2.it.kind === TypeDataKind.Tuple)) continue;
    const finish = declared.find(t);
    if (!!(finish !== null && declared.rows.values.room[finish] >= firstScope)) continue;
    count++;
  }
  return count < 3;
}

/** `hasMatchingRecursionIdentity` */
function hasMatchingRecursionIdentity(self: Checker, t: TypeId, identity: [u8, u32, u32]): boolean {
  const [t2, data]: [TypeId, Pinned<Held>] = mappedTargetWithSymbol(self, t);
  const it = data.it;
  if (it.kind === TypeDataKind.Intersection) {
    const parts = it.value;
    // Fast path: the identity of a reference that isn't deferred is either the type itself
    // or its target symbol.
    return parts.some(x => hasMatchingRecursionIdentity(self, x, identity));
  }
  if (it.kind === TypeDataKind.Ref && it.args.kind === TypeArgumentsKind.Given) {
    const target = it.target;
    if (
      !(identity[0] === 0 && identity[1] === t2 && identity[2] === 0) &&
      !(identity[0] === 1 && identity[1] === target.file && identity[2] === target.id)
    )
      return false;
  }
  const recursionIdentity = recursionIdentityAs(self, t2, data);
  return recursionIdentity[0] === identity[0] && recursionIdentity[1] === identity[1] && recursionIdentity[2] === identity[2];
}

/**
 * True for the type of an array literal that contains object literals, widened or not. Here an object
 * literal's members are resolved lazily. tsgo resolves them eagerly, so its `isDeeplyNestedType` never
 * treats the inner array type as newer than the enclosing one. `data` is the `TypeData` of `t`.
 */
function containsObjectLiterals(self: Checker, t: TypeId, data: Pinned<Held>): boolean {
  const it = data.it;
  let typeIds: Lasting<TypeId[]>;
  if (it.kind === TypeDataKind.Tuple && it.elems.kind === TypeArgumentsKind.Given) {
    const elems = it.elems.value;
    // A type declared by a type node isn't the type of an array literal.
    typeIds = elems;
  } else {
    if (it.kind !== TypeDataKind.Ref || it.args.kind !== TypeArgumentsKind.Given) return false;
    const args = it.args.value;
    if (args.length === 0 || !isArray(self, t)) return false;
    typeIds = args;
  }
  return typeIds.some(x =>
    someType(self, x, (c, m) => {
      const data2 = check_Data(c, m);
      if (
        data2.it.kind === TypeDataKind.Anon &&
        (data2.it.origin.kind === OriginKind.ObjectLiteral || data2.it.origin.kind === OriginKind.WidenedLiteral)
      )
        return true;
      if (data2.it.kind === TypeDataKind.Synth) {
        const shape = data2.it.value;
        return literalnessIsOfExpression(shape.literal);
      }
      return false;
    }),
  );
}

/** `getRecursionIdentity` */
export function recursionIdentity(self: Checker, t: TypeId): [u8, u32, u32] {
  return recursionIdentityAs(self, t, check_Data(self, t));
}

/** `data` is the `TypeData` of `t`. */
function recursionIdentityAs(self: Checker, t: TypeId, data: Pinned<Held>): [u8, u32, u32] {
  "use inline";
  const isFromTypeNode = (data.it.kind === TypeDataKind.Ref || data.it.kind === TypeDataKind.Tuple) && checkerTypes(self).isFromTypeNode(t);
  return recursionIdentityGiven(self, t, data, isFromTypeNode);
}

/** `data` is the `TypeData` of `t`, `isFromTypeNode` its `ObjectFlagsFromTypeNode`. */
function recursionIdentityGiven(self: Checker, t: TypeId, data: Pinned<Held>, isFromTypeNode: boolean): [u8, u32, u32] {
  const it = data.it;
  let deferred: DeferredTypeArguments;
  let sym: Sym;
  arm2: {
    arm: {
      switch (it.kind) {
        case TypeDataKind.Ref:
          if (it.args.kind === TypeArgumentsKind.Deferred) {
            deferred = it.args.value;
            break arm;
          }
          if (isFromTypeNode || checkerTypes(self).isArrayLiteral(t) || containsObjectLiterals(self, t, data)) return [0, t, 0];
          sym = it.target;
          break arm2;
        case TypeDataKind.Tuple: {
          if (it.elems.kind === TypeArgumentsKind.Deferred) {
            deferred = it.elems.value;
            break arm;
          }
          if (isFromTypeNode || checkerTypes(self).isArrayLiteral(t) || containsObjectLiterals(self, t, data)) return [0, t, 0];
          const flags = it.flags;
          const readonly = it.readonly;
          const hasher = pinned(FxHasher.default());
          writeTupleTarget(self, hasher, flags, readonly);
          return [5, flags.length, int(hasher.finish() & 0xffffffffn)];
        }
        case TypeDataKind.Anon: {
          const origin = it.origin;
          switch (origin.kind) {
            case OriginKind.Function:
              sym = origin.value;
              break arm2;
            case OriginKind.EnumObject:
              sym = origin.value;
              break arm2;
            case OriginKind.Module:
              sym = origin.value;
              break arm2;
            case OriginKind.TypeLiteral: {
              const { first: file, second: node } = origin;
              return [2, file, node];
            }
            case OriginKind.Mapped: {
              const { first: file, second: node } = origin;
              return [2, file, node];
            }
            case OriginKind.WidenedLiteral: {
              const file = origin.first;
              // `getWidenedTypeOfObjectLiteral` creates an anonymous object type with the symbol of the literal.
              return [6, file, origin.second];
            }
          }
          break;
        }
        case TypeDataKind.ThisParam:
          sym = it.value;
          break arm2;
        case TypeDataKind.Fns: {
          const decls = it.decls;
          return [4, decls[0][0], decls[0][1]];
        }
        case TypeDataKind.TypeParam: {
          const file = it.first;
          // All clones of a type parameter have its symbol.
          return [3, file, it.second];
        }
        case TypeDataKind.Cond:
          return [2, it.file, it.node];
        case TypeDataKind.IndexedAccess: {
          // The leftmost object type: `A` in `A[P1][P2][P3]`.
          let of: TypeId = it.obj;
          for (;;) {
            const ofData = check_Data(self, of);
            if (ofData.it.kind !== TypeDataKind.IndexedAccess) break;
            of = ofData.it.obj;
          }
          return [0, of, 0];
        }
      }
      // `ObjectFlagsFromTypeNode`, `isObjectOrArrayLiteralType`
      return [0, t, 0];
    }
    // `t.AsTypeReference().node != nil`
    return [2, deferred.file, deferred.node];
  }
  // The `this` type has the symbol of its class or interface.
  return [1, sym.file, sym.id];
}

/** `structuredTypeRelatedTo`. `sd` and `td` are the `TypeData` of `source` and `target`. */
function structuredTypeRelatedTo<REPORT extends Exact<boolean>>(
  self: Checker,
  r: Pinned<Relater>,
  source: TypeId,
  sd: Pinned<Held>,
  target: TypeId,
  td: Pinned<Held>,
  state: u8,
  report: REPORT,
): Ternary {
  const saved: ErrorState | null = report ? r.getErrorState() : null;
  let ternary: Ternary = structuredTypeRelatedToWorker(self, r, source, sd, target, td, state, report);
  if (r.relation === Relation.Identity) return ternary;
  const sourceIsIntersection = sd.it.kind === TypeDataKind.Intersection;
  const targetIsUnion = td.it.kind === TypeDataKind.Union;
  // The constraint of an intersection is the intersection of the constraints of its
  // constituents, and may resolve to a type that none of them resolves to: `T & U`, each
  // extending `string | number`; `V & number`.
  if (!ternaryHolds(ternary) && (sourceIsIntersection || (isTypeParamKind(sd) && targetIsUnion))) {
    const typeIds: Lasting<TypeId[]> = sd.it.kind === TypeDataKind.Intersection ? sd.it.value : [source];
    const constraint = effectiveConstraintOfIntersection(self, typeIds, targetIsUnion);
    if (constraint !== null && everyType(self, constraint, (given, c) => c !== source))
      ternary = isRelatedToEx(self, r, constraint, target, REC_SOURCE, state, false);
  }
  let holds2: boolean = ternaryHolds(ternary) && (state & STATE_TARGET) === 0;
  if (holds2) {
    const again = td;
    holds2 = again.it.kind === TypeDataKind.Intersection;
  }
  if (holds2 && !isGenericObjectType(self, target) && (isObjectKind(sd) || sourceIsIntersection)) {
    // A constituent-by-constituent comparison doesn't detect excess or missing properties in nested types. The
    // properties of a literal that's no longer fresh aren't fresh either (`getRegularTypeOfObjectLiteral`).
    const ref = new Ref<u8>(ternary);
    ref.value = ternaryBitandAssign(
      ref.value,
      propertiesOfApparentTypeRelatedTo(self, r, source, target, false, state & STATE_REGULAR, report),
    );
    ternary = ref.value;
    if (ternaryHolds(ternary) && (state & STATE_REGULAR) === 0 && isFreshObjectLiteralType(self, source)) {
      ternary = ternaryBitandAssign(ternary, indexSignaturesRelatedTo(self, r, source, target, STATE_NONE, report));
    }
  } else if (
    ternaryHolds(ternary) &&
    isObjectKind(td) &&
    !(isMappedKind(td) && isGeneric(self, target)) &&
    sourceIsIntersection &&
    !isArrayOrTuple(self, target) &&
    isSourceIntersectionNeedingExtraCheck(self, source, target)
  ) {
    // `T & { a: boolean }` is related to `{ a?: string }` through its first constituent.
    const ref = new Ref<u8>(ternary);
    ref.value = ternaryBitandAssign(ref.value, propertiesOfApparentTypeRelatedTo(self, r, source, target, true, state, report));
    ternary = ref.value;
  }
  if (saved !== null && ternaryHolds(ternary)) r.restoreErrorState(saved);
  return ternary;
}

/**
 * `propertiesRelatedTo`, as `structuredTypeRelatedTo` calls it. `getPropertyOfType` reads the
 * apparent type, which is a union for an intersection with a member whose constraint is a union.
 */
function propertiesOfApparentTypeRelatedTo<REPORT extends Exact<boolean>>(
  self: Checker,
  r: Pinned<Relater>,
  source: TypeId,
  target: TypeId,
  optionalsOnly: boolean,
  state: u8,
  report: REPORT,
): Ternary {
  if (!isIntersection(self, source)) return propertiesRelatedTo(self, r, source, target, [], optionalsOnly, state, report);
  const apparent = apparentType(self, source);
  // `createUnionOrIntersectionProperty` reads the apparent type of each member.
  const all = check_Parts(self, apparent);
  const members2 = pinned(new Vec<u32>(64));
  members2.reserve(all.length);
  for (const item of all) members2.push(apparentType(self, item));
  // `!c.isErrorType(t) && t.flags&TypeFlagsNever == 0`
  let kept = 0;
  for (let i = 0; i < members2.length; i++) {
    if (!isErrorType(self, members2.room[i]) && !typeIdIsNever(members2.room[i])) swap(members2.room, kept++, i);
  }
  members2.length = kept;
  let properties: TypeId;
  if (members2.length < 2) {
    const apparent = members2.length > 0 ? members2.room[0] : source;
    // `getPropertyOfType` finds nothing in a type that isn't an object type, such as `any`,
    // which `T & U` resolves to if `U` extends `any`.
    if (checkerMembers(self, apparent) !== null) properties = apparent;
    else properties = synth(self, Shape.newIn());
  } else if (isObjectLiteralKind(check_Data(self, target))) {
    // `propertiesRelatedTo` lists the source's properties only if the target is the type of an object
    // literal. Otherwise it looks them up by the target's property names, and a union property is
    // created on lookup, along with the types of the properties it combines. If every member has an
    // index signature, the list would contain the names from all of them. One real case has 150 props
    // types with 300 properties each, where the target only has `theme` and `ownerState`.
    properties = objectOfApparentUnion(self, apparent, members2.all());
  } else {
    properties = apparent;
  }
  const excluded: Lasting<u32[]> = [];
  const ref: Gc<Ref<[Members, Members] | null>> = new Ref<[Members, Members] | null>(null);
  return propertiesRelatedToEx(self, r, source, properties, target, excluded, optionalsOnly, state, ref, report);
}

/**
 * Returns an object type with the properties of the union `apparent`. `members` are the
 * apparent types of its members.
 */
function objectOfApparentUnion(self: Checker, apparent: TypeId, members: Lasting<TypeId[]>): TypeId {
  // `getPropertiesOfUnionOrIntersectionType`: "The properties of a union type are those that are present in all
  // constituent types, so we only need to check the properties of the first type without index signature".
  const props = pinned(new Vec<Pinned<Prop>>());
  const namesOfProps = pinned(HashSet.default2<SemaAtom, typeof OfU32>(OfU32));
  const wasListing = self.unionMembers.setListing(true);
  for (const current of members) {
    const currentMembers = checkerMembers(self, current);
    if (currentMembers === null) continue;
    for (const prop of currentMembers.resolved.shape.props) {
      if (!namesOfProps.has(prop.name)) {
        const propertyOfType = getPropertyOfType(self, apparent, prop.name);
        if (propertyOfType !== null) {
          const [combined, mapper] = propertyOfType;
          const combined2 = pinned(combined.cloneIn());
          instantiateProp(self, combined2, mapper);
          namesOfProps.insert(combined2.name);
          props.push(combined2);
        }
      }
    }
    if (structured(self, currentMembers).indexInfos().length === 0) break;
  }
  self.unionMembers.setListing(wasListing);
  const base = pinned(Shape.newIn());
  return synth(
    self,
    new Shape(
      base.symbolDeclaredAt,
      base.symbol,
      props.moved(),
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

/** `isSourceIntersectionNeedingExtraCheck` */
function isSourceIntersectionNeedingExtraCheck(self: Checker, source: TypeId, target: TypeId): boolean {
  const apparent = apparentType(self, source);
  const holds =
    (isObjectType(self, apparent) || isUnionOrIntersection(self, apparent)) &&
    !constituents(self, source).some(x => x === target || isNonInferrable(self, x));
  return holds;
}

/** The `relateVariances` closure of `structuredTypeRelatedToWorker`. `Some` is the final result. */
function relateVariances<REPORT extends Exact<boolean>>(
  self: Checker,
  r: Pinned<Relater>,
  sources: Lasting<TypeId[]>,
  targets: Lasting<TypeId[]>,
  variances: Bytes,
  state: u8,
  shared: Pinned<WorkerState>,
  report: REPORT,
): Ternary | null {
  const ternary = typeArgumentsRelatedTo(self, r, sources, targets, variances, state, report);
  if (ternaryHolds(ternary)) return ternary;
  // The comparison failed assuming that the type arguments fully determine the relation,
  // which may not be true.
  if (variances.some(x => (x & ALLOWS_STRUCTURAL_FALLBACK) !== 0)) {
    // The errors from the type arguments may be unhelpful, because the type parameter was
    // assumed to be the same on both sides.
    if (report) {
      shared.originalErrorChain = null as Pinned<Rc<ErrorChain, Gc<Ref<ErrorChain>>>> | null;
      r.restoreErrorState(shared.saveErrorState);
    }
    return null;
  }
  // A `void` type argument in a covariant position accepts anything.
  const allowStructuralFallback = hasCovariantVoidArgument(self, targets, variances);
  shared.varianceCheckFailed = !allowStructuralFallback;
  if (variances.length !== 0 && !allowStructuralFallback) {
    // With an invariant type parameter the structural comparison shows why it is invariant.
    if (!(report && variances.some(x => (x & VARIANCE_MASK) === INVARIANT))) return TERNARY_FALSE;
    const errorChain = r.errorChain;
    shared.originalErrorChain = errorChain !== null ? Rc.another(errorChain.it) : null;
    r.restoreErrorState(shared.saveErrorState);
  }
  return null;
}

/**
 * The case `r.relation == r.c.identityRelation` of `structuredTypeRelatedToWorker`. Returns `null` if the
 * comparison continues as for any other relation. `sd` and `td` are the `TypeData` of `source` and `target`.
 */
function structuredTypeIdenticalTo(
  self: Checker,
  r: Pinned<Relater>,
  source: TypeId,
  sd: Pinned<Held>,
  target: TypeId,
  td: Pinned<Held>,
): Ternary | null {
  if (sd.it.kind === TypeDataKind.Union || sd.it.kind === TypeDataKind.Intersection) {
    let ternary: Ternary = eachTypeRelatedToSomeType(self, r, source, target);
    if (ternaryHolds(ternary)) {
      const ref = new Ref<u8>(ternary);
      ref.value = ternaryBitandAssign(ref.value, eachTypeRelatedToSomeType(self, r, target, source));
      ternary = ref.value;
    }
    return ternary;
  }
  if (sd.it.kind === TypeDataKind.Keyof && td.it.kind === TypeDataKind.Keyof) {
    return checkerIsRelatedTo(self, r, sd.it.value, td.it.value, REC_BOTH);
  }
  if (sd.it.kind === TypeDataKind.IndexedAccess && td.it.kind === TypeDataKind.IndexedAccess) {
    const { obj: so, index: si } = sd.it;
    const { obj: to, index: ti } = td.it;
    let ternary: Ternary = checkerIsRelatedTo(self, r, so, to, REC_BOTH);
    if (ternaryHolds(ternary)) {
      const ref = new Ref<u8>(ternary);
      ref.value = ternaryBitandAssign(ref.value, checkerIsRelatedTo(self, r, si, ti, REC_BOTH));
      ternary = ref.value;
      if (ternaryHolds(ternary)) return ternary;
    }
  } else if (sd.it.kind === TypeDataKind.Substitution && td.it.kind === TypeDataKind.Substitution) {
    const { base: sb, constraint: sc } = sd.it;
    const { base: tb, constraint: tc } = td.it;
    let ternary: Ternary = checkerIsRelatedTo(self, r, sb, tb, REC_BOTH);
    if (ternaryHolds(ternary)) {
      const ref = new Ref<u8>(ternary);
      ref.value = ternaryBitandAssign(ref.value, checkerIsRelatedTo(self, r, sc, tc, REC_BOTH));
      ternary = ref.value;
      if (ternaryHolds(ternary)) return ternary;
    }
  } else if (sd.it.kind === TypeDataKind.Cond && td.it.kind === TypeDataKind.Cond) {
    if ((condDistributesOver(self, source) !== null) === (condDistributesOver(self, target) !== null)) {
      let ternary: Ternary = TERNARY_TRUE;
      for (let which = 0; which < 4; which++) {
        const s = condPiece(self, source, which);
        const t = condPiece(self, target, which);
        const ref = new Ref<u8>(ternary);
        ref.value = ternaryBitandAssign(ref.value, checkerIsRelatedTo(self, r, s, t, REC_BOTH));
        ternary = ref.value;
        if (!ternaryHolds(ternary)) break;
      }
      if (ternaryHolds(ternary)) return ternary;
    }
  } else if (sd.it.kind === TypeDataKind.Template && td.it.kind === TypeDataKind.Template) {
    const st = sd.it.texts;
    const sy = sd.it.types;
    const tt = td.it.texts;
    const ty = td.it.types;
    if (atomAtomsEq(st, tt)) {
      let ternary: Ternary = TERNARY_TRUE;
      const count = Math.min(sy.length, ty.length);
      for (let i = 0; i < count; i++) {
        const s = sy[i];
        const t = ty[i];
        const ref = new Ref<u8>(ternary);
        ref.value = ternaryBitandAssign(ref.value, checkerIsRelatedTo(self, r, s, t, REC_BOTH));
        ternary = ref.value;
        if (!ternaryHolds(ternary)) return ternary;
      }
      return ternary;
    }
  } else if (sd.it.kind === TypeDataKind.StringMapping && td.it.kind === TypeDataKind.StringMapping) {
    const { what: sk, ty: s } = sd.it;
    const { what: tk, ty: t } = td.it;
    if (sk === tk) return checkerIsRelatedTo(self, r, s, t, REC_BOTH);
  }
  if (!isObjectKind(sd)) return TERNARY_FALSE;
  return null;
}

/** `structuredTypeRelatedToWorker`. `sd` and `td` are the `TypeData` of `source` and `target`. */
function structuredTypeRelatedToWorker<REPORT extends Exact<boolean>>(
  self: Checker,
  r: Pinned<Relater>,
  source: TypeId,
  sd: Pinned<Held>,
  target: TypeId,
  td: Pinned<Held>,
  state: u8,
  report: REPORT,
): Ternary {
  const relation = r.relation;
  const shared = pinned(WorkerState.default());
  if (report) shared.saveErrorState = r.getErrorState();
  if (relation === Relation.Identity) {
    const result = structuredTypeIdenticalTo(self, r, source, sd, target, td);
    if (result !== null) return result;
  } else if (isUnionOrIntersectionKind(sd) || isUnionOrIntersectionKind(td)) {
    const ternary = unionOrIntersectionRelatedToAs(self, r, source, sd, target, td, state, report);
    if (ternaryHolds(ternary)) return ternary;
    const targetIsUnion = td.it.kind === TypeDataKind.Union;
    // Decomposing unions and intersections in order doesn't cover a generic source, an object
    // type compared with a union (`{ a, b: boolean }` and `{ a, b: true } | { a, b: false }`),
    // or an intersection compared with an object type, a union or a generic type.
    if (!(
      isInstantiableKind(sd) ||
      (isObjectKind(sd) && targetIsUnion) ||
      (sd.it.kind === TypeDataKind.Intersection && (isObjectKind(td) || targetIsUnion || isInstantiableKind(td)))
    ))
      return TERNARY_FALSE;
  }
  // For two instantiations of the same generic alias, relate the type arguments by variance.
  // tsgo limits alias variance probing to object and conditional source types. The target can
  // be any type with that alias, including a union.
  let objectKind = isObjectKind(sd);
  if (!objectKind) {
    const again = sd;
    objectKind = again.it.kind === TypeDataKind.EvolvingArray || again.it.kind === TypeDataKind.Cond;
  }
  if (objectKind) {
    const alias = sameAlias(self, source, target);
    if (alias !== null && alias[3]) {
      const [alias2, sourceArgs, targetArgs] = alias;
      const params = typeParamsOfSymbol(self, alias2);
      if (
        !areMarkerArguments(self, alias2, listDeref<TypeId>(params), sourceArgs.all()) &&
        !areMarkerArguments(self, alias2, listDeref<TypeId>(params), targetArgs.all())
      ) {
        const variances = variancesOf(self, alias2);
        // The variances are being measured.
        if (variances.length === 0) {
          noteAssumedComparison(self, r.relation, source, target);
          return TERNARY_UNKNOWN;
        }
        const ternary = relateVariances(self, r, sourceArgs.all(), targetArgs.all(), variances, state, shared, report);
        const holds2 = ternary !== null && ternaryHolds(ternary);
        noteComparedByVariances(self, alias2, sourceArgs.all(), targetArgs.all(), holds2, report);
        if (ternary !== null) return ternary;
      }
    }
  }
  // `[...U]` is related to `T` if `U` is; `U` is related to `readonly [...T]`, and to
  // `[...T]` if `U` is a mutable array or tuple.
  if (sd.it.kind === TypeDataKind.Tuple) {
    const flags = sd.it.flags;
    const readonly = sd.it.readonly;
    if (flags.length === 1 && flags[0].and(ELEM_FLAGS_VARIADIC).equals(ELEM_FLAGS_VARIADIC) && !readonly) {
      const element = typeArguments(self, source)[0];
      const ternary = checkerIsRelatedTo(self, r, element, target, REC_SOURCE);
      if (ternaryHolds(ternary)) return ternary;
    }
  }
  if (td.it.kind === TypeDataKind.Tuple) {
    const flags = td.it.flags;
    const readonly = td.it.readonly;
    if (flags.length === 1 && flags[0].and(ELEM_FLAGS_VARIADIC).equals(ELEM_FLAGS_VARIADIC)) {
      if (readonly || holdsFor(baseConstraintOrType(self, source), constraint => isMutableArrayOrTuple(self, constraint))) {
        const element = typeArguments(self, target)[0];
        const ternary = checkerIsRelatedTo(self, r, source, element, REC_TARGET);
        if (ternaryHolds(ternary)) return ternary;
      }
    }
  }
  // ── by kind of target ──
  const again = td;
  const it = again.it;
  matched: {
    switch (it.kind) {
      case TypeDataKind.TypeParam:
      case TypeDataKind.ThisParam:
      case TypeDataKind.Marker:
        // `{ [P in Q]: X }` is related to `T` if `keyof T` is related to `Q` and `X` is
        // related to `T[Q]`.
        if (isMappedKind(sd) && mappedNameType(self, source) === null) {
          const keys = keyof(self, target);
          const covered = mappedKeys(self, source);
          if (
            ternaryHolds(checkerIsRelatedTo(self, r, keys, covered, REC_BOTH)) &&
            mappedOptionalModifier(self, source) !== MappedModifier.Add
          ) {
            const template = mappedTemplate(self, source);
            const param = mappedTypeParam(self, source);
            const expected = indexedAccess(self, target, param);
            const ternary = isRelatedToEx(self, r, template, expected, REC_BOTH, STATE_NONE, report);
            if (ternaryHolds(ternary)) return ternary;
          }
        }
        if (relation === Relation.Comparable && isTypeParam(self, source)) {
          // Two type parameters are comparable only if one is constrained to the other.
          const constraint = constraintOfTypeParam(self, source);
          if (constraint !== null && isSomeTypeOfKind(self, constraint, TYPE_PARAMETER))
            return checkerIsRelatedTo(self, r, constraint, target, REC_SOURCE);
          return TERNARY_FALSE;
        }
        break matched;
      case TypeDataKind.IndexedAccess: {
        const { obj: object, index } = it;
        const sourceData = check_Data(self, source);
        if (sourceData.it.kind === TypeDataKind.IndexedAccess) {
          const so = sourceData.it.obj;
          const si = sourceData.it.index;
          // `S[K]` is related to `T[J]` if `S` is related to `T` and `K` is related to
          // `J`.
          let ternary: Ternary = isRelatedToEx(self, r, so, object, REC_BOTH, STATE_NONE, report);
          if (ternaryHolds(ternary)) {
            const ref = new Ref<u8>(ternary);
            ref.value = ternaryBitandAssign(ref.value, isRelatedToEx(self, r, si, index, REC_BOTH, STATE_NONE, report));
            ternary = ref.value;
          }
          if (ternaryHolds(ternary)) return ternary;
          if (report) {
            const errorChain = r.errorChain;
            shared.originalErrorChain = errorChain !== null ? Rc.another(errorChain.it) : null;
          }
        }
        // `S` is related to `T[K]` if it's related to the type that can be written to
        // `T[K]` for any `T` and `K`. That type is computed from their constraints.
        if (relationIsLenient(relation)) {
          const baseObject = baseConstraintOrType(self, object);
          const baseIndex = baseConstraintOrType(self, index);
          if (!isGenericObjectType(self, baseObject) && !isGenericIndexType(self, baseIndex)) {
            const constraint = writeConstraint(
              self,
              baseObject,
              baseIndex,
              baseObject !== object ? ACCESS_FLAGS_WRITING | ACCESS_FLAGS_NO_INDEX_SIGNATURES : ACCESS_FLAGS_WRITING,
            );
            if (constraint !== null) {
              if (report && shared.originalErrorChain !== null) r.restoreErrorState(shared.saveErrorState);
              const ternary = isRelatedToEx(self, r, source, constraint, REC_TARGET, state, report);
              if (ternaryHolds(ternary)) return ternary;
              // Keep the shorter of the two error chains.
              if (
                report &&
                shared.originalErrorChain !== null &&
                r.errorChain !== null &&
                chainDepth(shared.originalErrorChain) <= chainDepth(r.errorChain)
              ) {
                const originalErrorChain: Pinned<Rc<ErrorChain, Gc<Ref<ErrorChain>>>> | null = shared.originalErrorChain;
                r.errorChain = originalErrorChain !== null ? Rc.another(originalErrorChain.it) : null;
              }
            }
          }
        }
        if (report) shared.originalErrorChain = null as Pinned<Rc<ErrorChain, Gc<Ref<ErrorChain>>>> | null;
        break matched;
      }
      case TypeDataKind.Keyof: {
        const of = it.value;
        // `keyof S` is related to `keyof T` if `T` is related to `S`.
        const sourceData = check_Data(self, source);
        if (sourceData.it.kind === TypeDataKind.Keyof) {
          const ternary = checkerIsRelatedTo(self, r, of, sourceData.it.value, REC_BOTH);
          if (ternaryHolds(ternary)) return ternary;
        }
        const ofData = check_Data(self, of);
        if (ofData.it.kind === TypeDataKind.Tuple) {
          const flags = ofData.it.flags;
          // A deferred `keyof` of a tuple means the tuple has variadic elements.
          const known = knownKeysOfTupleType(self, flags, ofData.it.readonly);
          const ternary = isRelatedToEx(self, r, source, known, REC_TARGET, STATE_NONE, report);
          if (ternaryHolds(ternary)) return ternary;
        } else {
          const constraint = simplifiedOrConstraint(self, of);
          if (constraint !== null) {
            // Only a definite result counts, or `T extends { [K in keyof T]: string }`
            // would accept anything.
            // `IndexFlagsNoReducibleCheck`: a union is its own constraint, and its
            // `keyof` must not be deferred again.
            const keys = getIndexTypeEx(self, constraint, INDEX_FLAGS_NO_REDUCIBLE_CHECK);
            if (isRelatedToEx(self, r, source, keys, REC_TARGET, STATE_NONE, report) === TERNARY_TRUE) return TERNARY_TRUE;
          } else if (isGenericMappedType(self, of)) {
            // Without the generic keys, because they refer to a type parameter that
            // isn't in scope outside the mapped type.
            const name = mappedNameType(self, of);
            let keys: TypeId;
            if (name !== null) {
              // The known keys, and the keys that are still generic.
              const known = apparentMappedTypeKeys(self, name, of);
              if (known !== null) keys = checkerUnion(self, [known, name]);
              else keys = name;
            } else {
              keys = mappedKeys(self, of);
            }
            if (isRelatedToEx(self, r, source, keys, REC_TARGET, STATE_NONE, report) === TERNARY_TRUE) return TERNARY_TRUE;
          }
        }
        break matched;
      }
      case TypeDataKind.Cond: {
        const { file, node } = it;
        if (isDeeplyNestedType(self, target, [r.sourceStack.all(), r.targetStack.all()], false, 10)) return TERNARY_MAYBE;
        const it2 = check_Data(self, source).it;
        const sameRoot = it2.kind === TypeDataKind.Cond && it2.file === file && it2.node === node;
        // Only without `infer`, when the result doesn't depend on distribution, and when
        // the source isn't instantiated from the same conditional type.
        if (pinned(condInferParams(self, target)).length === 0 && !isDistributionDependent(self, target) && !sameRoot) {
          const check_ = condCheck(self, target);
          const extends_ = condExtends(self, target);
          // It may always take one branch and be deferred anyway.
          const skipTrue = !isAssignablePermissive(self, check_, extends_);
          const skipFalse = !skipTrue && isAssignableRestrictive(self, check_, extends_);
          let ternary: Ternary;
          if (skipTrue) {
            ternary = TERNARY_TRUE;
          } else {
            const yes = condTrue(self, target);
            ternary = isRelatedToEx(self, r, source, yes, REC_TARGET, state, false);
          }
          let result: Ternary = ternary;
          if (ternaryHolds(result)) {
            if (!skipFalse) {
              const no = condFalse(self, target);
              const ref = new Ref<u8>(result);
              ref.value = ternaryBitandAssign(ref.value, isRelatedToEx(self, r, source, no, REC_TARGET, state, false));
              result = ref.value;
            }
            if (ternaryHolds(result)) return result;
          }
        }
        break matched;
      }
      case TypeDataKind.Template: {
        const targetData = check_Data(self, target);
        if (targetData.it.kind !== TypeDataKind.Template) unreachable();
        const texts = targetData.it.texts;
        const types = targetData.it.types;
        const sourceData = check_Data(self, source);
        if (sourceData.it.kind === TypeDataKind.Template) {
          const st = sourceData.it.texts;
          if (relation === Relation.Comparable) return ternaryOf(!templatesDefinitelyUnrelated(self, st, texts));
          // `foo-${number}` is related to `foo-${string}` even though `number` isn't related to `string`.
          reportUnreliable(self, source);
        }
        if (
          isTypeMatchedByTemplateLiteralType(
            self,
            source,
            texts,
            types,
            (c, s, t) => checkerIsRelatedTo(c, r, s, t, REC_BOTH) !== TERNARY_FALSE,
          )
        )
          return TERNARY_TRUE;
        break matched;
      }
      case TypeDataKind.StringMapping:
        if (check_Data(self, source).it.kind !== TypeDataKind.StringMapping && isMemberOfStringMapping(self, source, target))
          return TERNARY_TRUE;
        break matched;
    }
    if (relation !== Relation.Identity && isMappedKind(td) && isGeneric(self, target)) {
      // `S` against `{ [P in Q]: T }` or `{ [P in Q as R]: T }`.
      const nameType = mappedNameType(self, target);
      const keysRemapped = nameType !== null;
      const template = mappedTemplate(self, target);
      const modifier = mappedOptionalModifier(self, target);
      const param = mappedTypeParam(self, target);
      if (modifier !== MappedModifier.Remove) {
        // `S` is related to `{ [P in Q]: S[P] }`.
        if (
          !keysRemapped &&
          check_Data(self, template).equals(new Held({ kind: TypeDataKind.IndexedAccess, obj: source, index: param, undefined_: false }))
        )
          return TERNARY_TRUE;
        if (!isGenericMappedType(self, source)) {
          const targetKeys = nameType ?? mappedKeys(self, target);
          const sourceKeys = getIndexTypeEx(self, source, INDEX_FLAGS_NO_INDEX_SIGNATURES);
          const includeOptional = (modifier as MappedModifier) === MappedModifier.Add;
          const filtered = includeOptional ? unionsIntersection(self, [targetKeys, sourceKeys]) : null;
          const keysMatch =
            filtered !== null ? !typeIdIsNever(filtered) : ternaryHolds(checkerIsRelatedTo(self, r, targetKeys, sourceKeys, REC_BOTH));
          if (keysMatch) {
            // For a template `Obj[P]`, comparing `S` with `Obj` is enough and doesn't create new types.
            const nonNull = filter(self, template, (given, m) => !typeIdIsNull(m) && !typeIdIsUndefined(m));
            done5: {
              if (!keysRemapped) {
                const nonNullData = check_Data(self, nonNull);
                if (nonNullData.it.kind === TypeDataKind.IndexedAccess) {
                  const obj = nonNullData.it.obj;
                  if (nonNullData.it.index === param) {
                    const ternary = isRelatedToEx(self, r, source, obj, REC_TARGET, STATE_NONE, report);
                    if (ternaryHolds(ternary)) return ternary;
                    break done5;
                  }
                }
              }
              const indexing = keysRemapped
                ? (filtered ?? targetKeys)
                : filtered !== null
                  ? unionsIntersection(self, [filtered, param])
                  : param;
              const access = indexedAccess(self, source, indexing);
              const ternary = isRelatedToEx(self, r, access, template, REC_BOTH, STATE_NONE, report);
              if (ternaryHolds(ternary)) return ternary;
            }
          }
          if (report) {
            const errorChain = r.errorChain;
            shared.originalErrorChain = errorChain !== null ? Rc.another(errorChain.it) : null;
            r.restoreErrorState(shared.saveErrorState);
          }
        }
      }
      break matched;
    }
  }
  // ── by kind of source ──
  const again2 = sd;
  const it2 = again2.it;
  matched2: {
    switch (it2.kind) {
      case TypeDataKind.TypeParam:
      case TypeDataKind.ThisParam:
      case TypeDataKind.Marker:
      case TypeDataKind.IndexedAccess: {
        // `S[K]` against `T[J]` was handled above.
        let sourceData = check_Data(self, source).it.kind === TypeDataKind.IndexedAccess;
        if (sourceData) {
          // Skipped against another conditional type, because the check type is replaced by
          // its constraint and too much would be related.
          sourceData = check_Data(self, target).it.kind === TypeDataKind.IndexedAccess;
        }
        if (!sourceData) {
          const constraint = constraintOf(self, source) ?? TYPE_ID_UNKNOWN;
          const ternary = isRelatedToEx(self, r, constraint, target, REC_SOURCE, state, false);
          if (ternaryHolds(ternary)) return ternary;
          // `getTypeWithThisArgument`: in the members it has through its constraint,
          // `this` is the type variable itself.
          const withThis = typeWithThisArgument(self, constraint, source);
          if (report && constraint !== TYPE_ID_UNKNOWN && !(isTypeParam(self, target) && isTypeParam(self, source))) {
            const ternary = isRelatedToEx(self, r, withThis, target, REC_SOURCE, state, true);
            if (ternaryHolds(ternary)) return ternary;
          } else if (withThis !== constraint) {
            const ternary = isRelatedToEx(self, r, withThis, target, REC_SOURCE, state, false);
            if (ternaryHolds(ternary)) return ternary;
          }
          if (isMappedTypeGenericIndexedAccess(self, source)) {
            const sourceData = check_Data(self, source);
            if (sourceData.it.kind === TypeDataKind.IndexedAccess) {
              const obj = sourceData.it.obj;
              const indexConstraint = constraintOf(self, sourceData.it.index);
              if (indexConstraint !== null) {
                // For `{ [P in K]: E }[X]`, `E` with `X` substituted for `P` was already
                // tried. Now try the constraint of `X`.
                const access = indexedAccess(self, obj, indexConstraint);
                const ternary = isRelatedToEx(self, r, access, target, REC_SOURCE, STATE_NONE, report);
                if (ternaryHolds(ternary)) return ternary;
              }
            }
          }
        }
        break matched2;
      }
      case TypeDataKind.Keyof: {
        const of = it2.value;
        const anyKey = checkerUnion(self, GET_INDEX_TYPE_EX_TABLE);
        const ternary =
          report && !isGenericMappedType(self, of)
            ? isRelatedToEx(self, r, anyKey, target, REC_SOURCE, STATE_NONE, true)
            : checkerIsRelatedTo(self, r, anyKey, target, REC_SOURCE);
        if (ternaryHolds(ternary)) return ternary;
        if (isGenericMappedType(self, of)) {
          const name = mappedNameType(self, of);
          const keys = name !== null ? (apparentMappedTypeKeys(self, name, of) ?? name) : mappedKeys(self, of);
          const ternary = isRelatedToEx(self, r, keys, target, REC_SOURCE, STATE_NONE, report);
          if (ternaryHolds(ternary)) return ternary;
        }
        break matched2;
      }
      case TypeDataKind.Cond: {
        if (isConditionalSourceDeeplyNested(self, source, r.sourceStack.all())) return TERNARY_MAYBE;
        const again3 = check_Data(self, target);
        if (again3.it.kind === TypeDataKind.Cond) {
          // `T1 extends U1 ? X1 : Y1` is related to `T2 extends U2 ? X2 : Y2` if one of
          // `T1` and `T2` is related to the other, `U1` and `U2` are identical, `X1` is
          // related to `X2` and `Y1` is related to `Y2`.
          const sourceParams = pinned(condInferParams(self, source));
          let sourceExtends: TypeId = condExtends(self, source);
          const targetExtends = condExtends(self, target);
          let mapper: MapperId = MAPPER_ID_IDENTITY;
          // The inference also runs when both sides have the same extends type. It requests the variances of
          // the generic types in it, and in a cycle of variance computations their values depend on which is
          // requested first.
          if (sourceParams.length !== 0) {
            const outerMapper = condOrigin(self, source)[2];
            const inferred = pinned(
              inferFromTypesComparing(
                self,
                sourceParams.all(),
                targetExtends,
                sourceExtends,
                outerMapper,
                (c, s, t) => checkerIsRelatedTo(c, r, s, t, REC_BOTH) !== TERNARY_FALSE,
              ),
            );
            mapper = mapperFrom(self, sourceParams.all(), inferred.all());
            sourceExtends = instantiate(self, sourceExtends, mapper);
          }
          if (isIdentical(self, sourceExtends, targetExtends)) {
            const sc = condCheck(self, source);
            const tc = condCheck(self, target);
            if (
              ternaryHolds(checkerIsRelatedTo(self, r, sc, tc, REC_BOTH)) ||
              ternaryHolds(checkerIsRelatedTo(self, r, tc, sc, REC_BOTH))
            ) {
              const sy = condTrue(self, source);
              const ty = condTrue(self, target);
              const sy2 = instantiate(self, sy, mapper);
              let ternary: Ternary = isRelatedToEx(self, r, sy2, ty, REC_BOTH, STATE_NONE, report);
              if (ternaryHolds(ternary)) {
                const sn = condFalse(self, source);
                const tn = condFalse(self, target);
                const ref = new Ref<u8>(ternary);
                ref.value = ternaryBitandAssign(ref.value, isRelatedToEx(self, r, sn, tn, REC_BOTH, STATE_NONE, report));
                ternary = ref.value;
              }
              if (ternaryHolds(ternary)) return ternary;
            }
          }
        }
        // A conditional type is one of its branches.
        const defaultConstraint = defaultConstraintOfConditional(self, source);
        const ternary = isRelatedToEx(self, r, defaultConstraint, target, REC_SOURCE, STATE_NONE, report);
        if (ternaryHolds(ternary)) return ternary;
        const again4 = check_Data(self, target);
        if (again4.it.kind !== TypeDataKind.Cond && hasNonCircularBaseConstraint(self, source)) {
          const distributive = constraintOfDistributiveConditional(self, source);
          if (distributive !== null) {
            if (report) r.restoreErrorState(shared.saveErrorState);
            const ternary = isRelatedToEx(self, r, distributive, target, REC_SOURCE, STATE_NONE, report);
            if (ternaryHolds(ternary)) return ternary;
          }
        }
        break matched2;
      }
      case TypeDataKind.Template:
        if (!isObjectType(self, target)) {
          const again3 = check_Data(self, target);
          if (again3.it.kind !== TypeDataKind.Template) {
            const constraint = baseConstraintOf(self, source);
            if (constraint !== null && constraint !== source) {
              const ternary = isRelatedToEx(self, r, constraint, target, REC_SOURCE, STATE_NONE, report);
              if (ternaryHolds(ternary)) return ternary;
            }
          }
          break matched2;
        }
        break;
      case TypeDataKind.StringMapping: {
        const { what: kind, ty } = it2;
        const targetData = check_Data(self, target);
        if (targetData.it.kind === TypeDataKind.StringMapping) {
          const { what: tk, ty: tt } = targetData.it;
          if (kind !== tk) return TERNARY_FALSE;
          const ternary = isRelatedToEx(self, r, ty, tt, REC_BOTH, STATE_NONE, report);
          if (ternaryHolds(ternary)) return ternary;
        } else {
          const constraint = baseConstraintOf(self, source);
          if (constraint !== null) {
            const ternary = isRelatedToEx(self, r, constraint, target, REC_SOURCE, STATE_NONE, report);
            if (ternaryHolds(ternary)) return ternary;
          }
        }
        break matched2;
      }
    }
    return objectsRelatedTo(self, r, source, sd, target, td, state, shared, report);
  }
  return TERNARY_FALSE;
}

/**
 * The `default` case of the second `switch` of `structuredTypeRelatedToWorker`. `sd` and `td`
 * are the `TypeData` of `source` and `target`.
 */
function objectsRelatedTo<REPORT extends Exact<boolean>>(
  self: Checker,
  r: Pinned<Relater>,
  source: TypeId,
  sd: Pinned<Held>,
  target: TypeId,
  td: Pinned<Held>,
  state: u8,
  shared: Pinned<WorkerState>,
  report: REPORT,
): Ternary {
  const relation = r.relation;
  const targetIsMapped = isMappedKind(td);
  // `isPartialMappedType(target) && isEmptyObjectType(source)`
  if (
    !relationIsSubtype(relation) &&
    targetIsMapped &&
    mappedOptionalModifier(self, target) === MappedModifier.Add &&
    isEmptyObjectType(self, source)
  )
    return TERNARY_TRUE;
  if (targetIsMapped && isGeneric(self, target)) {
    if (isGenericMappedType(self, source)) {
      const ternary = mappedTypeRelatedTo(self, r, source, target, report);
      if (ternaryHolds(ternary)) return ternary;
    }
    return TERNARY_FALSE;
  }
  const sourceIsPrimitive = hasPrimitiveFlagAs(self, source, sd);
  let source2: TypeId = source;
  let sd2: Pinned<Held> = sd;
  if (relation !== Relation.Identity) {
    // An object type other than a mapped one is its own apparent type.
    if (!isObjectKind(sd2) || isMappedKind(sd2)) {
      const apparent = apparentType(self, source2);
      // The diagnostic prints this type, and `apparentType` leaves some intersections
      // unchanged. One that it has replaced is already the apparent type. For example,
      // the apparent type of `string & String` is `String`.
      if (report && apparent === source2) {
        // If it's still an intersection, `printedSource` makes it again.
        const printed = apparentTypeOfIntersection(self, source2);
        if (!isIntersection(self, printed) || printed !== printedSource(self, source2)) source2 = printed;
      } else {
        source2 = apparent;
      }
      sd2 = check_Data(self, source2);
    }
  } else if (isGenericMappedType(self, source2)) {
    return TERNARY_FALSE;
  }
  done: {
    if (sd2.it.kind === TypeDataKind.Ref && td.it.kind === TypeDataKind.Ref) {
      const st = sd2.it.target;
      if (st.equals(td.it.target) && !isMarkerType(self, source2) && !isMarkerType(self, target)) {
        // "When strictNullChecks is disabled, the element type of the empty array literal is
        // undefinedWideningType, and an empty array literal wouldn't be assignable to a
        // `never[]` without this check."
        if (isEmptyArrayLiteralType(self, source2)) return TERNARY_TRUE;
        // For two instantiations of the same generic type, relate the type arguments by variance.
        const variances = variancesOf(self, st);
        // The variance computation is in progress. So only occurrences that aren't inside
        // instantiations of the type itself count.
        if (variances.length === 0) {
          noteAssumedComparison(self, relation, source2, target);
          return TERNARY_UNKNOWN;
        }
        const sa = typeArguments(self, source2);
        const ta = typeArguments(self, target);
        const ternary = relateVariances(self, r, sa, ta, variances, state, shared, report);
        noteComparedByVariances(self, st, sa, ta, ternary !== null && ternaryHolds(ternary), report);
        if (ternary !== null) return ternary;
        break done;
      }
    }
    if (
      td.it.kind === TypeDataKind.Ref &&
      isArray(self, target) &&
      ((isReferenceToGlobal(self, target, ReadonlyArray, 1) && everyType(self, source2, (c, m) => isArrayOrTuple(c, m))) ||
        everyType(self, source2, (c2, m2) => {
          const data2 = check_Data(c2, m2);
          if (data2.it.kind === TypeDataKind.Tuple && !data2.it.readonly) return true;
          return false;
        }))
    ) {
      if (relation !== Relation.Identity) {
        const s = indexTypeOfType(self, source2, TYPE_ID_NUMBER) ?? TYPE_ID_ANY;
        const t = indexTypeOfType(self, target, TYPE_ID_NUMBER) ?? TYPE_ID_ANY;
        return isRelatedToEx(self, r, s, t, REC_BOTH, STATE_NONE, report);
      }
      return TERNARY_FALSE;
    }
    if (sd2.it.kind === TypeDataKind.Tuple && td.it.kind === TypeDataKind.Tuple && isGenericTupleKind(sd2) && !isGenericTupleKind(td)) {
      const constraint = baseConstraintOrType(self, source2);
      if (constraint !== source2) return isRelatedToEx(self, r, constraint, target, REC_SOURCE, STATE_NONE, report);
    } else if (
      relationIsSubtype(relation) &&
      isFreshObjectLiteralType(self, target) &&
      isEmptyObjectType(self, target) &&
      !isEmptyObjectType(self, source2)
    ) {
      return TERNARY_FALSE;
    }
  }
  // Regardless of the union, intersection and type argument comparisons, a structural
  // comparison may succeed. An intersection counts as one object type.
  const sourceIsObjectOrIntersection = isObjectKind(sd2) || sd2.it.kind === TypeDataKind.Intersection;
  if (sourceIsObjectOrIntersection && isObjectKind(td)) {
    // `reportStructuralErrors`: only if nothing has been reported yet.
    const ternary =
      report && isSameChain(r.errorChain, shared.saveErrorState.chain) && !sourceIsPrimitive
        ? objectMembersRelatedTo(self, r, source2, sd2, target, td, state, sourceIsPrimitive, true)
        : objectMembersRelatedTo(self, r, source2, sd2, target, td, state, sourceIsPrimitive, false);
    if (ternaryHolds(ternary)) {
      if (!shared.varianceCheckFailed) return ternary;
      // The structural comparison has nothing to report, so the errors from the type arguments remain.
      if (report) {
        if (shared.originalErrorChain !== null) {
          const originalErrorChain: Pinned<Rc<ErrorChain, Gc<Ref<ErrorChain>>>> | null = shared.originalErrorChain;
          r.errorChain = originalErrorChain !== null ? Rc.another(originalErrorChain.it) : null;
        } else if (r.errorChain === null) {
          const chain = shared.saveErrorState.chain;
          r.errorChain = chain !== null ? Rc.another(chain.it) : null;
        }
      }
    }
  }
  // An object type is related to a discriminated union if every combination of its
  // discriminant values matches some member.
  if (sourceIsObjectOrIntersection && td.it.kind === TypeDataKind.Union) {
    const objectOnly = filter(self, target, (c, m) => {
      if (isObjectType(c, m)) return true;
      const data2 = check_Data(c, m);
      return data2.it.kind === TypeDataKind.Intersection || data2.it.kind === TypeDataKind.Substitution;
    });
    if (isUnion(self, objectOnly)) {
      const ternary = typeRelatedToDiscriminatedType(self, r, source2, objectOnly, state & STATE_REGULAR);
      if (ternaryHolds(ternary)) return ternary;
    }
  }
  return TERNARY_FALSE;
}

/**
 * The four comparisons of `structuredTypeRelatedToWorker` under `reportStructuralErrors`,
 * which is `REPORT` here.
 */
function objectMembersRelatedTo<REPORT extends Exact<boolean>>(
  self: Checker,
  r: Pinned<Relater>,
  source: TypeId,
  sd: Pinned<Held>,
  target: TypeId,
  td: Pinned<Held>,
  state: u8,
  sourceIsPrimitive: boolean,
  report: REPORT,
): Ternary {
  let both: [Members, Members] | null = null;
  if (report) r.reportsBroughtMembersLast = true;
  const ref = new Ref<[Members, Members] | null>(both);
  const result = propertiesRelatedToEx(self, r, source, null, target, [], false, state, ref, report);
  both = ref.value;
  let ternary: Ternary = result;
  let lacksBroughtMembers: boolean = report;
  if (lacksBroughtMembers) {
    const old = r.lacksBroughtMembers;
    r.lacksBroughtMembers = false;
    lacksBroughtMembers = old;
  }
  const targetMembers: Members | null = td.it.kind === TypeDataKind.Synth ? null : both !== null ? both[1] : null;
  if (ternaryHolds(ternary)) {
    if (!(targetMembers !== null && !targetMembers.hasSignaturesOfKind(false))) {
      const ref = new Ref<u8>(ternary);
      ref.value = ternaryBitandAssign(ref.value, signaturesRelatedToAmong(self, r, source, sd, target, td, false, state, both, report));
      ternary = ref.value;
    }
    if (ternaryHolds(ternary)) {
      if (!(targetMembers !== null && !targetMembers.hasSignaturesOfKind(true))) {
        const ref = new Ref<u8>(ternary);
        ref.value = ternaryBitandAssign(ref.value, signaturesRelatedToAmong(self, r, source, sd, target, td, true, state, both, report));
        ternary = ref.value;
      }
      if (ternaryHolds(ternary)) {
        if (!(both !== null && both[1].indexInfos().length === 0)) {
          const ref = new Ref<u8>(ternary);
          ref.value = ternaryBitandAssign(
            ref.value,
            indexSignaturesRelatedToAmong(self, r, source, target, sourceIsPrimitive, state, both, report),
          );
          ternary = ref.value;
        }
      }
    }
  }
  if (lacksBroughtMembers && ternaryHolds(ternary)) return propertiesRelatedTo(self, r, source, target, [], false, state, report);
  return ternary;
}

/**
 * Returns the type that `getPropertiesOfType`, `getPropertyOfType` and `getIndexInfosOfType`
 * use: `getReducedApparentType(ty)`, and for a union the properties common to all its members
 * (`getPropertiesOfUnionOrIntersectionType`).
 */
export function reducedApparentTypeAsObject(self: Checker, ty: TypeId): TypeId {
  const ty2 = reducedApparentType(self, ty);
  if (isUnion(self, ty2)) return unionAsObject(self, ty2);
  return ty2;
}

export function isMutableArrayOrTuple(self: Checker, t: TypeId): boolean {
  "use inline";
  if (isReferenceToGlobal(self, t, KNOWN_Array, 1)) return true;
  const data2 = check_Data(self, t);
  return data2.it.kind === TypeDataKind.Tuple && !data2.it.readonly;
}

/** `typeArgumentsRelatedTo` */
function typeArgumentsRelatedTo<REPORT extends Exact<boolean>>(
  self: Checker,
  r: Pinned<Relater>,
  sources: Lasting<TypeId[]>,
  targets: Lasting<TypeId[]>,
  variances: Bytes,
  state: u8,
  report: REPORT,
): Ternary {
  if (sources.length !== targets.length && r.relation === Relation.Identity) {
    self.failedTypeArgument = 0;
    return TERNARY_FALSE;
  }
  let result: Ternary = TERNARY_TRUE;
  const end = Math.min(sources.length, targets.length);
  for (let i = 0; i < end; i++) {
    // Covariant when the variance is unknown, which is while the variance of a recursive
    // type is being computed.
    const flags = i < variances.length ? variances[i] : COVARIANT;
    const variance = flags & VARIANCE_MASK;
    // The type argument of an independent type parameter is never observed.
    if (variance === INDEPENDENT) continue;
    const s = sources[i];
    const t = targets[i];
    let related: Ternary;
    if ((flags & UNMEASURABLE) !== 0) {
      // Stricter than invariant: with `-?` in a mapped type, the outputs may be unrelated
      // no matter how the inputs relate.
      if (r.relation === Relation.Identity) related = checkerIsRelatedTo(self, r, s, t, REC_BOTH);
      else related = ternaryOf(isIdentical(self, s, t));
    } else {
      if (self.inVarianceComputation && (flags & UNRELIABLE) !== 0) reportUnreliable(self, s);
      switch (variance) {
        case COVARIANT:
          related = isRelatedToEx(self, r, s, t, REC_BOTH, state, report);
          break;
        case CONTRAVARIANT:
          related = isRelatedToEx(self, r, t, s, REC_BOTH, state, report);
          break;
        case BIVARIANT: {
          const related2 = checkerIsRelatedTo(self, r, t, s, REC_BOTH);
          if (ternaryHolds(related2)) related = related2;
          else related = isRelatedToEx(self, r, s, t, REC_BOTH, state, report);
          break;
        }
        default: {
          let related2: Ternary = isRelatedToEx(self, r, s, t, REC_BOTH, state, report);
          if (ternaryHolds(related2)) {
            const ref = new Ref<u8>(related2);
            ref.value = ternaryBitandAssign(ref.value, isRelatedToEx(self, r, t, s, REC_BOTH, state, report));
            related2 = ref.value;
          }
          related = related2;
        }
      }
    }
    if (!ternaryHolds(related)) {
      self.failedTypeArgument = i;
      return TERNARY_FALSE;
    }
    const ref = new Ref<u8>(result);
    ref.value = ternaryBitandAssign(ref.value, related);
    result = ref.value;
  }
  return result;
}

/** `modifiersRelated` in `mappedTypeRelatedTo` */
function mappedTypeModifiersRelated(self: Checker, relation: Relation, source: TypeId, target: TypeId): boolean {
  if (relation === Relation.Comparable) return true;
  if (relation === Relation.Identity) {
    const origin = mappedOrigin(self, source);
    const mappedModifier: [MappedModifier, MappedModifier] | null =
      origin !== null ? [mappedDecl(self, origin[0], origin[1]).optional, mappedDecl(self, origin[0], origin[1]).readonly] : null;
    const fileId = mappedOrigin(self, target);
    const mappedModifier2: [MappedModifier, MappedModifier] | null =
      fileId !== null ? [mappedDecl(self, fileId[0], fileId[1]).optional, mappedDecl(self, fileId[0], fileId[1]).readonly] : null;
    return mappedModifier === null || mappedModifier2 === null
      ? mappedModifier === null && mappedModifier2 === null
      : mappedModifier[0] === mappedModifier2[0] && mappedModifier[1] === mappedModifier2[1];
  }
  return combinedMappedOptionality(self, source) <= combinedMappedOptionality(self, target);
}

/**
 * `mappedTypeRelatedTo`: `[P in S]: X` is related to `[Q in T]: Y` if `T` is related to `S`
 * and `X`, with `Q` substituted for `P`, is related to `Y`.
 */
function mappedTypeRelatedTo<REPORT extends Exact<boolean>>(
  self: Checker,
  r: Pinned<Relater>,
  source: TypeId,
  target: TypeId,
  report: REPORT,
): Ternary {
  if (!mappedTypeModifiersRelated(self, r.relation, source, target)) return TERNARY_FALSE;
  const targetKeys = mappedKeys(self, target);
  const sourceKeys = mappedKeys(self, source);
  if (combinedMappedOptionality(self, source) < 0) reportUnmeasurable(self, sourceKeys);
  else reportUnreliable(self, sourceKeys);
  const ternary = isRelatedToEx(self, r, targetKeys, sourceKeys, REC_BOTH, STATE_NONE, report);
  if (!ternaryHolds(ternary)) return TERNARY_FALSE;
  const sp = mappedTypeParam(self, source);
  const tp = mappedTypeParam(self, target);
  const mapper = mapperFrom(self, [sp], [tp]);
  const n = mappedNameType(self, source);
  const typeId = n !== null ? instantiate(self, n, mapper) : null;
  const n2 = mappedNameType(self, target);
  if (typeId !== (n2 !== null ? instantiate(self, n2, mapper) : null)) return TERNARY_FALSE;
  const st = mappedTemplate(self, source);
  const tt = mappedTemplate(self, target);
  const st2 = instantiate(self, st, mapper);
  return u8Bitand(ternary, isRelatedToEx(self, r, st2, tt, REC_BOTH, STATE_NONE, report));
}

/**
 * `typeRelatedToDiscriminatedType`. `state` is `STATE_REGULAR` if `source` is an object
 * literal that's no longer fresh.
 */
function typeRelatedToDiscriminatedType(self: Checker, r: Pinned<Relater>, source: TypeId, target: TypeId, state: u8): Ternary {
  const sm = checkerMembers(self, source);
  if (sm === null) return TERNARY_FALSE;
  // `findDiscriminantProperties`. It runs over all the properties before anything is counted,
  // because the test resolves the property's type in every member of `target`. Each property
  // is paired with its type in the source.
  const discriminants = pinned(new Vec<[Pinned<Prop>, u32]>());
  for (const prop of sm.resolved.shape.props) if (self.isDiscriminantProperty(target, prop.name)) discriminants.push([prop, TYPE_ID_NEVER]);
  if (discriminants.length === 0) return TERNARY_FALSE;
  let combinations: usize = 1;
  const props = discriminants.all();
  for (let i = 0; i < props.length; i++) {
    const prop = props[i];
    const next = typeOfPropAsRead(self, props[i][0], sm.mapper);
    props[i] = [props[i][0], next];
    const more = check_Parts(self, props[i][1]).length;
    combinations *= more;
    if (combinations > 25 || combinations === 0) return TERNARY_FALSE;
  }
  const discriminantsProps = discriminants.all();
  const excluded = pinned(new Vec<u32>());
  excluded.reserve(discriminantsProps.length);
  for (const [p] of discriminantsProps) excluded.push(p.name);
  // Every query on a member uses `getReducedApparentType`.
  const targetParts = check_Parts(self, target);
  const types = pinned(new Vec<u32>(64));
  types.reserve(targetParts.length);
  for (const targetPart of targetParts) types.push(reducedApparentTypeAsObject(self, targetPart));
  // Every combination must match some member. `matchingTypes` is in match order.
  const matchingTypes = pinned(new Vec<u32>(64));
  const skipOptional = self.p.files.options.strictNullChecks || r.relation === Relation.Comparable;
  const combination = pinned(vecOf<u32>(filled<u32>(discriminants.length, TYPE_ID_NEVER)));
  for (let i = 0; i < combinations; i++) {
    let n: usize = i;
    const all = combination.all();
    const props = discriminants.all();
    const count = Math.min(all.length, props.length);
    for (let i2 = count - 1; i2 >= 0; i2--) {
      const ty = props[i2][1];
      const sourceTypes = check_Parts(self, ty);
      all[i2] = sourceTypes[n % sourceTypes.length];
      n = Math.trunc(n / sourceTypes.length);
    }
    let hasMatch: boolean = false;
    outer2: for (const t of types.all()) {
      const tm = checkerMembers(self, t);
      if (tm === null) continue;
      const props = discriminants.all();
      const all = combination.all();
      const count = Math.min(props.length, all.length);
      for (let i2 = 0; i2 < count; i2++) {
        const prop = props[i2][0];
        const chosen = all[i2];
        const property = propertyInType(self, t, tm, prop.name);
        if (property === null) continue outer2;
        const [targetProp, targetMapper] = property;
        if (isSamePropertySymbol(self, [prop, sm.mapper], [targetProp, targetMapper])) continue;
        if (
          !ternaryHolds(
            propertyRelatedTo(self, r, [source, t], prop, given => chosen, targetProp, targetMapper, state, skipOptional, false),
          )
        )
          continue outer2;
      }
      if (!matchingTypes.all().includes(t)) matchingTypes.push(t);
      hasMatch = true;
    }
    if (!hasMatch) return TERNARY_FALSE;
  }
  // The remaining properties must be related to each of the matched members.
  let ternary: Ternary = TERNARY_TRUE;
  for (const t of matchingTypes.all()) {
    ternary = ternaryBitandAssign(ternary, propertiesRelatedTo(self, r, source, t, excluded.all(), false, state, false));
    if (ternaryHolds(ternary)) {
      ternary = ternaryBitandAssign(ternary, signaturesRelatedTo(self, r, source, t, false));
      if (ternaryHolds(ternary)) {
        ternary = ternaryBitandAssign(ternary, signaturesRelatedTo(self, r, source, t, true));
        if (ternaryHolds(ternary) && !(isTuple(self, source) && isTuple(self, t))) {
          ternary = ternaryBitandAssign(ternary, indexSignaturesRelatedTo(self, r, source, t, state, false));
        }
      }
    }
    if (!ternaryHolds(ternary)) return ternary;
  }
  return ternary;
}

/** `propertiesRelatedTo` */
function propertiesRelatedTo<REPORT extends Exact<boolean>>(
  self: Checker,
  r: Pinned<Relater>,
  source: TypeId,
  target: TypeId,
  excluded: Lasting<SemaAtom[]>,
  optionalsOnly: boolean,
  state: u8,
  report: REPORT,
): Ternary {
  "use inline";
  return propertiesRelatedToEx(
    self,
    r,
    source,
    null,
    target,
    excluded,
    optionalsOnly,
    state,
    new Ref<[Members, Members] | null>(null),
    report,
  );
}

/**
 * `propertiesRelatedTo`. `properties` is an object type with the properties that `getPropertiesOfType(source)`
 * returns, for when `members(source)` lacks them, or a union in which each property is looked up by name.
 * `both` is set to the `members` of `source` and `target`, if they were requested and are final.
 */
function propertiesRelatedToEx<REPORT extends Exact<boolean>>(
  self: Checker,
  r: Pinned<Relater>,
  source: TypeId,
  properties: TypeId | null,
  target: TypeId,
  excluded: Lasting<SemaAtom[]>,
  optionalsOnly: boolean,
  state: u8,
  both: Ref<[Members, Members] | null>,
  report: REPORT,
): Ternary {
  let reportsBroughtMembersLast: boolean = report;
  if (reportsBroughtMembersLast) {
    const old = r.reportsBroughtMembersLast;
    r.reportsBroughtMembersLast = false;
    reportsBroughtMembersLast = old;
  }
  if (r.relation === Relation.Identity) return propertiesIdenticalTo(self, r, source, target);
  let result: Ternary = TERNARY_TRUE;
  const td = check_Data(self, target);
  if (td.it.kind === TypeDataKind.Tuple) {
    const targetFlags = td.it.flags;
    const targetReadonly = td.it.readonly;
    const targetElems = typeArguments(self, target);
    const variable = ELEM_FLAGS_REST.or(ELEM_FLAGS_VARIADIC);
    const targetHasRestElement = targetFlags.some(x => !x.and(variable).equals(new Wide(0n, 0n)));
    if (isArrayOrTuple(self, source)) {
      const sourceData = check_Data(self, source);
      let oneElement: [u32];
      let sourceElems: Lasting<u32[]>;
      let sourceFlags: Lasting<Wide[]>;
      let sourceReadonly: boolean;
      if (sourceData.it.kind === TypeDataKind.Tuple) {
        const flags = sourceData.it.flags;
        const readonly = sourceData.it.readonly;
        sourceElems = typeArguments(self, source);
        sourceFlags = flags;
        sourceReadonly = readonly;
      } else {
        oneElement = [arrayElement(self, source) ?? TYPE_ID_ANY];
        sourceElems = [oneElement[0]];
        sourceFlags = [ELEM_FLAGS_REST];
        sourceReadonly = isReferenceToGlobal(self, source, ReadonlyArray, 1);
      }
      if (!targetReadonly && sourceReadonly) return TERNARY_FALSE;
      const sourceArity = sourceElems.length;
      const targetArity = targetElems.length;
      const sourceRest = sourceFlags.some(x => x.and(ELEM_FLAGS_REST).equals(ELEM_FLAGS_REST));
      const sourceMinLength = minLength(sourceFlags);
      const targetMinLength = minLength(targetFlags);
      if (!sourceRest && sourceArity < targetMinLength) {
        if (report) {
          const args: Arg = { kind: ArgKind.Number, value: sourceArity };
          const args2: Arg = { kind: ArgKind.Number, value: targetMinLength };
          reportError(self, r, 2618, [args, args2]);
        }
        return TERNARY_FALSE;
      }
      if (!targetHasRestElement && targetArity < sourceMinLength) {
        if (report) {
          const args: Arg = { kind: ArgKind.Number, value: sourceMinLength };
          const args2: Arg = { kind: ArgKind.Number, value: targetArity };
          reportError(self, r, 2619, [args, args2]);
        }
        return TERNARY_FALSE;
      }
      if (!targetHasRestElement && (sourceRest || targetArity < sourceArity)) {
        if (report) {
          if (sourceMinLength < targetMinLength) reportError(self, r, 2620, [{ kind: ArgKind.Number, value: targetMinLength }]);
          else reportError(self, r, 2621, [{ kind: ArgKind.Number, value: targetArity }]);
        }
        return TERNARY_FALSE;
      }
      const targetStartCount = nonRestStartElementCount(targetFlags, targetArity);
      const targetEndCount = nonRestEndElementCount(targetFlags, targetArity);
      let canExcludeDiscriminants: boolean = excluded.length !== 0;
      for (let sourcePosition = 0; sourcePosition < sourceArity; sourcePosition++) {
        const sourceFlag = sourceFlags[sourcePosition];
        const sourcePositionFromEnd = sourceArity - 1 - sourcePosition;
        let targetPosition: usize | null;
        if (targetHasRestElement && sourcePosition >= targetStartCount) {
          const x = targetArity - 1;
          const y = Math.min(sourcePositionFromEnd, targetEndCount);
          targetPosition = x >= y ? x - y : null;
        } else {
          targetPosition = sourcePosition;
        }
        if (!(targetPosition !== null && targetPosition < targetArity)) return TERNARY_FALSE;
        const targetFlag = targetFlags[targetPosition];
        if (
          targetFlag.and(ELEM_FLAGS_VARIADIC).equals(ELEM_FLAGS_VARIADIC) &&
          !sourceFlag.and(ELEM_FLAGS_VARIADIC).equals(ELEM_FLAGS_VARIADIC)
        ) {
          if (report) reportError(self, r, 2624, [{ kind: ArgKind.Number, value: targetPosition }]);
          return TERNARY_FALSE;
        }
        if (sourceFlag.and(ELEM_FLAGS_VARIADIC).equals(ELEM_FLAGS_VARIADIC) && !!targetFlag.and(variable).equals(new Wide(0n, 0n))) {
          if (report) {
            const args: Arg = { kind: ArgKind.Number, value: sourcePosition };
            const args2: Arg = { kind: ArgKind.Number, value: targetPosition };
            reportError(self, r, 2625, [args, args2]);
          }
          return TERNARY_FALSE;
        }
        if (
          targetFlag.and(ELEM_FLAGS_REQUIRED).equals(ELEM_FLAGS_REQUIRED) &&
          !sourceFlag.and(ELEM_FLAGS_REQUIRED).equals(ELEM_FLAGS_REQUIRED)
        ) {
          if (report) reportError(self, r, 2623, [{ kind: ArgKind.Number, value: targetPosition }]);
          return TERNARY_FALSE;
        }
        // "We can only exclude discriminant properties if we have not yet encountered a
        // variable-length element."
        if (canExcludeDiscriminants) {
          if (!sourceFlag.and(variable).equals(new Wide(0n, 0n)) || !targetFlag.and(variable).equals(new Wide(0n, 0n)))
            canExcludeDiscriminants = false;
          if (canExcludeDiscriminants && excluded.includes(numberName(self, sourcePosition as number))) continue;
        }
        // An optional element includes the missing type (`tuple`).
        const sourceType = removeMissingType(
          self,
          sourceElems[sourcePosition],
          sourceFlag.and(targetFlag).and(ELEM_FLAGS_OPTIONAL).equals(ELEM_FLAGS_OPTIONAL),
        );
        const targetType = targetElems[targetPosition];
        const targetCheckType =
          sourceFlag.and(ELEM_FLAGS_VARIADIC).equals(ELEM_FLAGS_VARIADIC) && targetFlag.and(ELEM_FLAGS_REST).equals(ELEM_FLAGS_REST)
            ? arrayOf(self, targetType)
            : removeMissingType(self, targetType, targetFlag.and(ELEM_FLAGS_OPTIONAL).equals(ELEM_FLAGS_OPTIONAL));
        const related = isRelatedToEx(self, r, sourceType, targetCheckType, REC_BOTH, state, report);
        if (!ternaryHolds(related)) {
          if (report && (targetArity > 1 || sourceArity > 1)) {
            if (
              targetHasRestElement &&
              sourcePosition >= targetStartCount &&
              sourcePositionFromEnd >= targetEndCount &&
              targetStartCount !== sourceArity - targetEndCount - 1
            ) {
              const args: Arg = { kind: ArgKind.Number, value: targetStartCount };
              const args2: Arg = { kind: ArgKind.Number, value: sourceArity - targetEndCount - 1 };
              const args3: Arg = { kind: ArgKind.Number, value: targetPosition };
              reportError(self, r, 2627, [args, args2, args3]);
            } else {
              const args: Arg = { kind: ArgKind.Number, value: sourcePosition };
              const args2: Arg = { kind: ArgKind.Number, value: targetPosition };
              reportError(self, r, 2626, [args, args2]);
            }
          }
          return TERNARY_FALSE;
        }
        const ref = new Ref<u8>(result);
        ref.value = ternaryBitandAssign(ref.value, related);
        result = ref.value;
      }
      return result;
    }
    if (targetHasRestElement) return TERNARY_FALSE;
  }
  const provisional = self.provisionalShapes;
  const byName = properties !== null && isUnion(self, properties) ? properties : null;
  const hasProperties = byName !== null ? synth(self, Shape.newIn()) : (properties ?? source);
  // The members of an intersection are its properties alone, and they are not handed back in `both`.
  const unlisted = properties === null && !isObjectLiteralKind(td) ? declaredByUnlistedClass(self, source) : null;
  const tm2 = unlisted !== null ? checkerMembers(self, target) : null;
  let byName2: u32 | null;
  let sm: Members | null;
  let tm: Members | null;
  if (
    unlisted !== null &&
    tm2 !== null &&
    (tm2.resolved.shape.getPropertiesOf() !== null ? td.it.kind === TypeDataKind.Intersection : tm2.indexInfos().length === 0)
  ) {
    byName2 = source;
    sm = unlisted;
    tm = tm2;
  } else if (unlisted !== null) {
    byName2 = byName;
    sm = checkerMembers(self, hasProperties);
    tm = tm2;
  } else {
    byName2 = byName;
    sm = checkerMembers(self, hasProperties);
    tm = checkerMembers(self, target);
  }
  if (!(sm !== null && tm !== null)) return TERNARY_FALSE;
  // A cached shape doesn't change. An intersection has its signatures elsewhere.
  if (self.provisionalShapes === provisional && !isIntersection(self, hasProperties)) {
    const again = td;
    if (again.it.kind !== TypeDataKind.Intersection && tm.resolved.shape.getPropertiesOf() === null) both.value = [sm, tm];
  }
  // `getPropertyOfType(source, name)`
  if (self.neverInProgress.length !== 0 && tm.resolved.shape.props.length !== 0) reduceApparentTypeOfIntersectionInProgress(self, source);
  // `anyFunctionType` has no `ObjectFlagsObjectLiteral`.
  const requireOptionalProperties =
    relationIsSubtype(r.relation) &&
    (!isObjectLiteralType(self, source) || isAnyFunctionType(self, source)) &&
    !isEmptyArrayLiteralType(self, source) &&
    !isTuple(self, source);
  const inherited = pinned(inheritedOf(self, sm.resolved.shape));
  let lacksBroughtMembers: boolean = false;
  // `getUnmatchedProperty`
  for (const tp of tm.resolved.shape.props) {
    // `isStaticPrivateIdentifierProperty`
    if (
      !(requireOptionalProperties || (tp.flags & PROP_FLAGS_OPTIONAL) === 0) ||
      propertyOfSource(self, [byName2, hasProperties, sm], inherited, tp.name) !== null ||
      isStaticPrivateName(self, tp)
    )
      continue;
    // `shouldReportUnmatchedPropertyError`: a function type that lacks the properties of an
    // object type is a mismatch of kind, not a missing property.
    if (
      report &&
      (!sm.hasSignatures() ||
        (sm.resolved.shape.props.length !== 0 && isObjectType(self, source)) ||
        (tm.hasSignaturesOfKind(false) && sm.hasSignaturesOfKind(false)) ||
        (tm.hasSignaturesOfKind(true) && sm.hasSignaturesOfKind(true)))
    ) {
      // `getUnmatchedProperties`
      const unmatched = pinned(new Vec<Pinned<Prop>>());
      for (const tp of tm.resolved.shape.props) {
        if (
          !isStaticPrivateName(self, tp) &&
          (requireOptionalProperties || (tp.flags & PROP_FLAGS_OPTIONAL) === 0) &&
          propertyOfSource(self, [byName2, hasProperties, sm], inherited, tp.name) === null
        )
          unmatched.push(tp);
      }
      if (reportsBroughtMembersLast && unmatched.all().every(x => isPropBrought(self, x))) {
        lacksBroughtMembers = true;
        break;
      }
      const printed = printedSource(self, source);
      reportUnmatchedProperty(self, r, printed, target, sm, unmatched.all());
    }
    return TERNARY_FALSE;
  }
  if (isObjectLiteralKind(td)) {
    for (const sp of sm.resolved.shape.props) {
      if (!excluded.includes(sp.name) && tm.resolved.prop(sp.name) === null) {
        if (report) {
          reportError(self, r, 2339, [
            { kind: ArgKind.Prop, value: sp },
            { kind: ArgKind.Type, value: target },
          ]);
        }
        return TERNARY_FALSE;
      }
    }
  }
  const again = td;
  const targetIsClass = again.it.kind === TypeDataKind.Anon && again.it.origin.kind === OriginKind.ClassStatic;
  // `SymbolFlagsPrototype`: the instance type of a class is compared through its construct
  // signatures.
  const printed = report ? printedSource(self, source) : source;
  for (const tp of tm.resolved.shape.props) {
    if (
      (excluded.length !== 0 && excluded.includes(tp.name)) ||
      (optionalsOnly && (tp.flags & PROP_FLAGS_OPTIONAL) === 0) ||
      (targetIsClass && tp.name === prototype)
    )
      continue;
    const property = propertyOfSource(self, [byName2, hasProperties, sm], inherited, tp.name);
    if (property === null) continue;
    const [sp, sourceMapper] = property;
    // `getWidenedProperty` creates a symbol if the widened type is another one. Only a subtype relation tells them apart:
    // of the members of a union with `{}` that leaves `{}`, to which no object literal is a subtype.
    const isWidened = ((sp.flags ^ tp.flags) & PROP_FLAGS_WIDEN) !== 0;
    if ((!isWidened || relationIsLenient(r.relation)) && isSamePropertySymbol(self, [sp, sourceMapper], [tp, tm.mapper])) continue;
    const related = propertyRelatedTo(
      self,
      r,
      [printed, target],
      sp,
      c => typeOfPropAsRead(c, sp, sourceMapper),
      tp,
      tm.mapper,
      state,
      (r.relation as Relation) === Relation.Comparable,
      report,
    );
    if (!ternaryHolds(related)) return TERNARY_FALSE;
    const ref = new Ref<u8>(result);
    ref.value = ternaryBitandAssign(ref.value, related);
    result = ref.value;
  }
  if (report) r.lacksBroughtMembers = lacksBroughtMembers;
  return result;
}

/**
 * True if `instantiateSymbol` returns `sym`, the source of `prop`, itself. Then the class or interface that declares
 * it and every type that inherits it have the same symbol.
 */
export function isUninstantiatedMember(self: Checker, prop: Pinned<Prop>, sym: Sym): boolean {
  "use inline";
  return (prop.flags & PROP_FLAGS_THISLESS) !== 0 || isThislessForThisMapper(self, sym);
}

/** True if `a` and `b` are the same member of a class or an interface, uninstantiated. */
function haveSameUninstantiatedSymbol(self: Checker, a: Pinned<Prop>, b: Pinned<Prop>): boolean {
  const source = a.source;
  const source2 = b.source;
  if (source.kind === PropSourceKind.Symbol && source2.kind === PropSourceKind.Symbol) {
    const sym = source.value;
    if (sym.equals(source2.value) && ((b.flags & PROP_FLAGS_THISLESS) !== 0 || isUninstantiatedMember(self, a, sym))) return true;
  }
  return false;
}

/**
 * Same, for two properties that may be copies of a member. A spread copies a member with other modifiers, and the
 * copy is another symbol.
 */
export function isSameUninstantiatedMember(self: Checker, a: Pinned<Prop>, b: Pinned<Prop>): boolean {
  "use inline";
  const differing = ((a.flags ^ b.flags) & ~PROP_FLAGS_OF_INHERITANCE) >>> 0;
  return differing === 0 && haveSameUninstantiatedSymbol(self, a, b);
}

/** `a == b` for two property symbols, each with the mapper of the type that has it. */
function isSamePropertySymbol(self: Checker, a: [Pinned<Prop>, MapperId], b: [Pinned<Prop>, MapperId]): boolean {
  if (!equalsPropSource(a[0].source, b[0].source)) return false;
  if (a[0].mapper === b[0].mapper && a[1] === b[1] && checkerTypes(self).separateKey(a[0]) === checkerTypes(self).separateKey(b[0]))
    return true;
  if (haveSameUninstantiatedSymbol(self, a[0], b[0])) return true;
  const ownA = mapperOfProp(self, a[0]);
  const ownB = mapperOfProp(self, b[0]);
  const mapperA = composeForMember(self, a[0], ownA, a[1]);
  const mapperB = composeForMember(self, b[0], ownB, b[1]);
  // A mapper stores `H.this -> H.this`, which maps nothing.
  const types = checkerTypes(self);
  let holds: boolean = mapperA === mapperB;
  if (!holds) {
    const all = types.mapping(mapperA);
    const mapping = types.mapping(mapperB);
    const vec: Pinned<Vec<[TypeId, TypeId]>> = new Vec<[u32, u32]>();
    for (const item of all) {
      if (item[0] === item[1]) continue;
      vec.push(item);
    }
    const vec2: Pinned<Vec<[TypeId, TypeId]>> = new Vec<[u32, u32]>();
    for (const item of mapping) {
      if (item[0] === item[1]) continue;
      vec2.push(item);
    }
    holds = isSameList<[u32, u32]>(vec.all(), vec2.all(), (x, y) => x[0] === y[0] && x[1] === y[1]);
  }
  return holds || isSameInheritedMember(self, a[0], mapperA, mapperB);
}

/** `propertyRelatedTo`. `of` is `source` and `target`, the two types that own the properties. */
function propertyRelatedTo<REPORT extends Exact<boolean>>(
  self: Checker,
  r: Pinned<Relater>,
  of: [TypeId, TypeId],
  sourceProp: Pinned<Prop>,
  getTypeOfSourceProperty: (a: Checker) => TypeId,
  targetProp: Pinned<Prop>,
  targetMapper: MapperId,
  state: u8,
  skipOptional: boolean,
  report: REPORT,
): Ternary {
  const [source, target] = of;
  const sf = sourceProp.flags;
  const tf = targetProp.flags;
  if ((sf & PROP_FLAGS_PRIVATE) !== 0 || (tf & PROP_FLAGS_PRIVATE) !== 0) {
    const declaration = valueDeclaration(sourceProp);
    const propSource = valueDeclaration(targetProp);
    if (
      !(declaration === null || propSource === null
        ? declaration === null && propSource === null
        : equalsPropSource(declaration, propSource))
    ) {
      if (report) {
        const name: Arg = { kind: ArgKind.Prop, value: targetProp };
        if ((sf & PROP_FLAGS_PRIVATE) !== 0 && (tf & PROP_FLAGS_PRIVATE) !== 0) {
          reportError(self, r, 2442, [name]);
        } else {
          let privateIn: u32;
          let other: u32;
          if ((sf & PROP_FLAGS_PRIVATE) !== 0) {
            privateIn = source;
            other = target;
          } else {
            privateIn = target;
            other = source;
          }
          const args: Arg = { kind: ArgKind.Type, value: privateIn };
          const args2: Arg = { kind: ArgKind.Type, value: other };
          reportError(self, r, 2325, [name, args, args2]);
        }
      }
      return TERNARY_FALSE;
    }
  } else if ((tf & PROP_FLAGS_PROTECTED) !== 0) {
    if (!isValidOverrideOf(self, sourceProp, targetProp)) {
      if (report) {
        // `getDeclaringClass`
        const class_ = declaringClass(self, sourceProp);
        const sourceType = class_ !== null ? declaredType(self, class_) : source;
        const sym = declaringClass(self, targetProp);
        const targetType = sym !== null ? declaredType(self, sym) : target;
        const types: Arg = { kind: ArgKind.Type, value: sourceType };
        const types2: Arg = { kind: ArgKind.Type, value: targetType };
        reportError(self, r, 2443, [{ kind: ArgKind.Prop, value: targetProp }, types, types2]);
      }
      return TERNARY_FALSE;
    }
  } else if ((sf & PROP_FLAGS_PROTECTED) !== 0) {
    if (report) {
      const args: Arg = { kind: ArgKind.Prop, value: targetProp };
      const args2: Arg = { kind: ArgKind.Type, value: source };
      const args3: Arg = { kind: ArgKind.Type, value: target };
      reportError(self, r, 2444, [args, args2, args3]);
    }
    return TERNARY_FALSE;
  }
  // This way, which of `{ readonly a }` and `{ a }` survives in a union doesn't depend on their source order.
  if (r.relation === Relation.StrictSubtype && (sf & PROP_FLAGS_READONLY) !== 0 && (tf & PROP_FLAGS_READONLY) === 0) return TERNARY_FALSE;
  // `isPropertySymbolTypeRelated`
  let expected: TypeId = typeOfPropAsRead(self, targetProp, targetMapper);
  // `targetIsOptional`: `CheckFlagsPartial`
  if ((tf & (PROP_FLAGS_READ_PARTIAL | PROP_FLAGS_WRITE_PARTIAL)) !== 0) expected = optional(self, expected);
  let related: Ternary;
  if (
    hasAnyFlag(self, expected) ||
    expected === TYPE_ID_BLANK ||
    (expected === TYPE_ID_UNKNOWN && (r.relation as Relation) !== Relation.StrictSubtype)
  ) {
    related = TERNARY_TRUE;
  } else {
    const actual = getTypeOfSourceProperty(self);
    related = isRelatedToEx(self, r, actual, expected, REC_BOTH, state, report);
  }
  if (!ternaryHolds(related)) {
    if (report) reportError(self, r, 2326, [{ kind: ArgKind.Prop, value: targetProp }]);
    return TERNARY_FALSE;
  }
  // `SymbolFlagsClassMember`: an export of a module, a namespace or an enum isn't a member.
  const holds2 =
    !skipOptional &&
    (sf & PROP_FLAGS_OPTIONAL) !== 0 &&
    (tf & PROP_FLAGS_OPTIONAL) === 0 &&
    !(targetProp.source.kind === PropSourceKind.Symbol && !isMemberSymbol(self, targetProp.source.value));
  if (holds2) {
    if (report) {
      const args: Arg = { kind: ArgKind.Prop, value: targetProp };
      const args2: Arg = { kind: ArgKind.Type, value: source };
      const args3: Arg = { kind: ArgKind.Type, value: target };
      reportError(self, r, 2327, [args, args2, args3]);
    }
    return TERNARY_FALSE;
  }
  return related;
}

/** `getDeclaringClass` */
export function declaringClass(self: Checker, prop: Pinned<Prop>): Sym | null {
  "use inline";
  const declaration = valueDeclaration(prop);
  if (declaration === null) return null;
  if (declaration.kind === PropSourceKind.Symbol) {
    const sym = declaration.value;
    return declaringClassOfSymbol(self, sym);
  }
  return null;
}

/**
 * Returns the parent of `sym` if it's a class: `s.Parent != nil && s.Parent.Flags&SymbolFlagsClass != 0`. `s.Parent`
 * isn't merged: an interface that another file adds to a class is no class.
 */
export function declaringClassOfSymbol(self: Checker, sym: Sym): Sym | null {
  const files = self.files;
  const parent = files.symbolParent(sym);
  if (parent === null) return null;
  return (files.flags(parent) & SYM_FLAGS_CLASS) !== 0 ? files.canonical(parent) : null;
}

/** `isValidOverrideOf` */
function isValidOverrideOf(self: Checker, sourceProp: Pinned<Prop>, targetProp: Pinned<Prop>): boolean {
  if (equalsPropSource(sourceProp.source, targetProp.source)) return true;
  const sources = pinned(new Vec<Pinned<Prop>>());
  const targets = pinned(new Vec<Pinned<Prop>>());
  forEachProperty(sourceProp, p => {
    sources.push(p);
  });
  forEachProperty(targetProp, p => {
    targets.push(p);
  });
  for (const target of targets.all()) {
    if ((target.flags & PROP_FLAGS_PROTECTED) === 0) continue;
    const baseClass = declaringClass(self, target);
    if (baseClass === null) return false;
    // `isPropertyInClassDerivedFrom`
    let isDerived: boolean = false;
    for (const source of sources.all()) {
      const sourceClass = declaringClass(self, source);
      if (sourceClass === null) continue;
      const declared = declaredType(self, sourceClass);
      if (sourceClass.equals(baseClass) || hasBase(self, declared, baseClass)) {
        isDerived = true;
        break;
      }
    }
    if (!isDerived) return false;
  }
  return true;
}

/** `propertiesIdenticalTo` */
function propertiesIdenticalTo(self: Checker, r: Pinned<Relater>, source: TypeId, target: TypeId): Ternary {
  if (!isObjectType(self, source) || !isObjectType(self, target)) return TERNARY_FALSE;
  const sm = checkerMembers(self, source);
  const tm = checkerMembers(self, target);
  if (!(sm !== null && tm !== null)) return TERNARY_FALSE;
  if (sm.resolved.shape.props.length !== tm.resolved.shape.props.length) return TERNARY_FALSE;
  let ternary: Ternary = TERNARY_TRUE;
  for (const sp of sm.resolved.shape.props) {
    const tp = tm.resolved.prop(sp.name);
    if (tp === null) return TERNARY_FALSE;
    // `compareProperties`
    const same = PROP_FLAGS_PRIVATE | PROP_FLAGS_PROTECTED | PROP_FLAGS_OPTIONAL | PROP_FLAGS_READONLY;
    if ((sp.flags & same) >>> 0 !== (tp.flags & same) >>> 0) return TERNARY_FALSE;
    if ((sp.flags & (PROP_FLAGS_PRIVATE | PROP_FLAGS_PROTECTED)) !== 0) {
      const declaration = valueDeclaration(sp);
      const propSource = valueDeclaration(tp);
      if (
        !(declaration === null || propSource === null
          ? declaration === null && propSource === null
          : equalsPropSource(declaration, propSource))
      )
        return TERNARY_FALSE;
    }
    const st = typeOfPropAsRead(self, sp, sm.mapper);
    const tt = typeOfPropAsRead(self, tp, tm.mapper);
    const related = checkerIsRelatedTo(self, r, st, tt, REC_BOTH);
    if (!ternaryHolds(related)) return TERNARY_FALSE;
    ternary = ternaryBitandAssign(ternary, related);
  }
  return ternary;
}

/** `SignatureFlagsAbstract` */
export function isAbstractSignature(self: Checker, sig: SigId): boolean {
  const sig2 = checkerTypes(self).sig(sig);
  let class_: Sym;
  switch (sig2.kind) {
    case SigDataKind.Construct:
      class_ = sig2.class_;
      break;
    case SigDataKind.DefaultConstruct:
      class_ = sig2.class_;
      break;
    case SigDataKind.Decl: {
      const { file, func } = sig2;
      return (checkerHir(self, file).fns[func].flags & FLAGS_ABSTRACT) !== 0;
    }
    case SigDataKind.Synth: {
      const of = sig2.value.of;
      // `someSignature`: a union signature is abstract if the signature of some member is.
      return of.some(x => isAbstractSignature(self, x));
    }
    case SigDataKind.WithReturn:
      // `cloneSignature` preserves the flags.
      return isAbstractSignature(self, sig2.sig);
  }
  // `getDefaultConstructSignatures`, `getSignatureFromDeclaration`: of several class
  // declarations with the same name, the first is used.
  const all = listDeref<[FileId, Decl]>(self.files.declsOf(class_));
  let found: boolean | null = null;
  for (const [file, decl] of all) {
    const x = decl.kind === DeclKind.Class ? (checkerHir(self, file).classes[decl.value].flags & FLAGS_ABSTRACT) !== 0 : null;
    if (x !== null) {
      found = x;
      break;
    }
  }
  return found ?? false;
}

/**
 * True if `a` and `b` map a member of a class in the same way. A class that inherits the member and passes it on adds its own
 * `this`, which is the same type as the `this` of the class that declares the member.
 */
function isSameInheritedMember(self: Checker, member: Pinned<Prop>, a: MapperId, b: MapperId): boolean {
  "use cold";
  const source = member.source;
  if (source.kind !== PropSourceKind.Symbol) return false;
  const sym = source.value;
  const class_: Sym | null = declaringClassOfSymbol(self, sym);
  if (class_ === null) return false;
  const this_ = intern(self, new Held({ kind: TypeDataKind.ThisParam, value: class_ }));
  const types = checkerTypes(self);
  const to: TypeId | null = types.map(a, this_);
  if (to === null) return false;
  if (types.map(b, this_) !== to) return false;
  const all = types.mapping(a);
  const mapping = types.mapping(b);
  const vec: Pinned<Vec<[TypeId, TypeId]>> = new Vec<[u32, u32]>();
  for (const item of all) {
    const isThisOfSubclass = item[0] !== this_ && item[1] === to && check_Data(self, item[0]).it.kind === TypeDataKind.ThisParam;
    if (!(item[0] !== item[1] && !isThisOfSubclass)) continue;
    vec.push(item);
  }
  const vec2: Pinned<Vec<[TypeId, TypeId]>> = new Vec<[u32, u32]>();
  for (const item of mapping) {
    let isThisOfSubclass: boolean = item[0] !== this_ && item[1] === to;
    if (isThisOfSubclass) {
      const again2 = check_Data(self, item[0]);
      isThisOfSubclass = again2.it.kind === TypeDataKind.ThisParam;
    }
    if (!(item[0] !== item[1] && !isThisOfSubclass)) continue;
    vec2.push(item);
  }
  return isSameList<[u32, u32]>(vec.all(), vec2.all(), (x, y) => x[0] === y[0] && x[1] === y[1]);
}

/**
 * Returns the `private` or `protected` modifier, or neither, of the constructor declaration of
 * `sig`. Returns `null` if it has no declaration.
 */
function constructorAccessibility(self: Checker, sig: SigId): Flags | null {
  const declared = declaredSig(self, sig);
  const decl = sigDecl(self, declared);
  if (decl === null) return null;
  const [file, func] = decl;
  return (checkerHir(self, file).fns[func].flags & (FLAGS_PRIVATE | FLAGS_PROTECTED)) >>> 0;
}

/** `signaturesRelatedTo` */
function signaturesRelatedTo(self: Checker, r: Pinned<Relater>, source: TypeId, target: TypeId, construct: boolean): Ternary {
  "use inline";
  const sd = check_Data(self, source);
  const td = check_Data(self, target);
  return signaturesRelatedToAmong(self, r, source, sd, target, td, construct, STATE_NONE, null, false);
}

/**
 * `signaturesRelatedTo`. `sd` and `td` are the `TypeData` of `source` and `target`. `both` is
 * their `members`, if known.
 */
function signaturesRelatedToAmong<REPORT extends Exact<boolean>>(
  self: Checker,
  r: Pinned<Relater>,
  source: TypeId,
  sd: Pinned<Held>,
  target: TypeId,
  td: Pinned<Held>,
  construct: boolean,
  state: u8,
  both: [Members, Members] | null,
  report: REPORT,
): Ternary {
  // With respect to signatures, `anyFunctionType` is a subtype of every other function type.
  if (r.relation !== Relation.Identity) {
    const it = sd.it;
    if (it.kind === TypeDataKind.Synth && isAnyFunctionShape(it.value)) return TERNARY_TRUE;
    const tdIt = td.it;
    if (tdIt.kind === TypeDataKind.Synth && isAnyFunctionShape(tdIt.value)) return TERNARY_FALSE;
  }
  let sm: Members;
  let tm: Members;
  if (both !== null) {
    sm = both[0];
    tm = both[1];
  } else {
    const sm2 = structuredMembers(self, source);
    const tm2 = structuredMembers(self, target);
    if (sm2 !== null && tm2 !== null) {
      sm = sm2;
      tm = tm2;
    } else {
      return TERNARY_FALSE;
    }
  }
  if (
    r.relation === Relation.Identity &&
    (construct ? sm.constructSignatures() : sm.callSignatures()).length !==
      (construct ? tm.constructSignatures() : tm.callSignatures()).length
  )
    return TERNARY_FALSE;
  if ((construct ? tm.constructSignatures() : tm.callSignatures()).length === 0) return TERNARY_TRUE;
  const sigs = construct ? sm.constructSignatures() : sm.callSignatures();
  let sourceSigs: List<SigId>;
  if (sigs.length === 0 || sm.mapper === MAPPER_ID_IDENTITY) {
    sourceSigs = { kind: ListKind.Permanent, value: sigs };
  } else if (isObjectKind(sd) && !isMappedKind(sd)) {
    sourceSigs = signatures(self, source, construct);
  } else if (sigs.length === 1) {
    const sig = sigs[0];
    sourceSigs = { kind: ListKind.One, value: instantiateSig(self, sig, sm.mapper) };
  } else {
    const all = pinned(new Vec<u32>());
    all.reserve(sigs.length);
    for (const sig of sigs) all.push(instantiateSig(self, sig, sm.mapper));
    sourceSigs = { kind: ListKind.Own, value: all.all() };
  }
  // Anything callable is a `Function`.
  const sigs2 = construct ? tm.constructSignatures() : tm.callSignatures();
  let targetSigs: List<SigId>;
  if (sigs2.length === 0 || tm.mapper === MAPPER_ID_IDENTITY) {
    targetSigs = { kind: ListKind.Permanent, value: sigs2 };
  } else if (isObjectKind(td) && !isMappedKind(td)) {
    // An object type other than a mapped one is its own reduced apparent type.
    targetSigs = signatures(self, target, construct);
  } else if (sigs2.length === 1) {
    const sig = sigs2[0];
    targetSigs = { kind: ListKind.One, value: instantiateSig(self, sig, tm.mapper) };
  } else {
    const all = pinned(new Vec<u32>());
    all.reserve(sigs2.length);
    for (const item of sigs2) all.push(instantiateSig(self, item, tm.mapper));
    targetSigs = { kind: ListKind.Own, value: all.all() };
  }
  if (r.relation === Relation.Identity) {
    let result: Ternary = TERNARY_TRUE;
    const all = listDeref<SigId>(sourceSigs);
    const all2 = listDeref<SigId>(targetSigs);
    const count = Math.min(all.length, all2.length);
    for (let i = 0; i < count; i++) {
      const s = all[i];
      const t = all2[i];
      const isRelatedTo = (c: Checker, s: TypeId, t: TypeId): Ternary => checkerIsRelatedTo(c, r, s, t, REC_BOTH);
      const related = compareSignaturesIdentical(self, s, t, PartialMatch.No, IgnoreThisTypes.No, IgnoreReturnTypes.No, isRelatedTo);
      if (!ternaryHolds(related)) return TERNARY_FALSE;
      const ref = new Ref<u8>(result);
      ref.value = ternaryBitandAssign(ref.value, related);
      result = ref.value;
    }
    return result;
  }
  if (construct && listDeref<SigId>(sourceSigs).length !== 0) {
    // Otherwise an abstract class could be instantiated.
    if (isAbstractSignature(self, listDeref<SigId>(sourceSigs)[0]) && !isAbstractSignature(self, listDeref<SigId>(targetSigs)[0])) {
      if (report) reportError(self, r, 2517, []);
      return TERNARY_FALSE;
    }
    // `constructorVisibilitiesAreCompatible`
    const s = constructorAccessibility(self, listDeref<SigId>(sourceSigs)[0]);
    const t = constructorAccessibility(self, listDeref<SigId>(targetSigs)[0]);
    if (s !== null && t !== null && !areAccessibilitiesCompatible(s, t)) {
      if (report) {
        const args: Arg = { kind: ArgKind.Bytes, value: visibilityToString(s) };
        const args2: Arg = { kind: ArgKind.Bytes, value: visibilityToString(t) };
        reportError(self, r, 2672, [args, args2]);
      }
      return TERNARY_FALSE;
    }
  }
  let result: Ternary = TERNARY_TRUE;
  // `ObjectFlagsInstantiated`: not the declared type.
  let sameOrigin2: boolean;
  if (sd.it.kind === TypeDataKind.Anon && td.it.kind === TypeDataKind.Anon) {
    const { origin: a, mapper: s } = sd.it;
    const { origin: b, mapper: t } = td.it;
    sameOrigin2 =
      equalsOrigin(a, b) &&
      checkerTypes(self)
        .mapping(s)
        .some(x => x[0] !== x[1]) &&
      checkerTypes(self)
        .mapping(t)
        .some(x => x[0] !== x[1]);
  } else if (sd.it.kind === TypeDataKind.Fns && td.it.kind === TypeDataKind.Fns) {
    const { decls: a, mapper: s } = sd.it;
    const { decls: b, mapper: t } = td.it;
    const holds2 =
      isSameList<[u32, u32]>(a, b, (x, y) => x[0] === y[0] && x[1] === y[1]) &&
      checkerTypes(self)
        .mapping(s)
        .some(x => x[0] !== x[1]);
    sameOrigin2 =
      holds2 &&
      checkerTypes(self)
        .mapping(t)
        .some(x => x[0] !== x[1]);
  } else if (sd.it.kind === TypeDataKind.Ref && td.it.kind === TypeDataKind.Ref) {
    sameOrigin2 = sd.it.target.equals(td.it.target);
  } else {
    sameOrigin2 = false;
  }
  if (sameOrigin2 && listDeref<SigId>(sourceSigs).length === listDeref<SigId>(targetSigs).length) {
    // Instantiations of the same type are compared signature by signature. Their type parameters are the same.
    const all = listDeref<SigId>(sourceSigs);
    const all2 = listDeref<SigId>(targetSigs);
    const count = Math.min(all.length, all2.length);
    for (let i = 0; i < count; i++) {
      const s = all[i];
      const t = all2[i];
      const related = signatureRelatedTo(self, r, s, t, true, construct, state, report);
      if (!ternaryHolds(related)) return TERNARY_FALSE;
      const ref = new Ref<u8>(result);
      ref.value = ternaryBitandAssign(ref.value, related);
      result = ref.value;
    }
  } else if (listDeref<SigId>(sourceSigs).length === 1 && listDeref<SigId>(targetSigs).length === 1) {
    // A generic source is instantiated in the context of the target. With more signatures
    // that would cost too much.
    result = signatureRelatedTo(
      self,
      r,
      listDeref<SigId>(sourceSigs)[0],
      listDeref<SigId>(targetSigs)[0],
      r.relation === Relation.Comparable,
      construct,
      state,
      report,
    );
  } else {
    outer: for (const t of listDeref<SigId>(targetSigs)) {
      const saved: ErrorState | null = report ? r.getErrorState() : null;
      // Only the first failure is elaborated.
      let shouldElaborate: boolean = report;
      for (const s of listDeref<SigId>(sourceSigs)) {
        const related =
          report && shouldElaborate
            ? signatureRelatedTo(self, r, s, t, true, construct, state, true)
            : signatureRelatedTo(self, r, s, t, true, construct, state, false);
        if (ternaryHolds(related)) {
          const ref = new Ref<u8>(result);
          ref.value = ternaryBitandAssign(ref.value, related);
          result = ref.value;
          if (saved !== null) r.restoreErrorState(saved);
          continue outer;
        }
        shouldElaborate = false;
      }
      if (report && shouldElaborate) {
        const printed = printedSource(self, source);
        reportError(self, r, 2658, [
          { kind: ArgKind.Type, value: printed },
          { kind: ArgKind.Sig, value: t },
        ]);
      }
      return TERNARY_FALSE;
    }
  }
  return result;
}

/** `signatureRelatedTo`. `construct` selects the `incompatibleReporter` passed to it. */
function signatureRelatedTo<REPORT extends Exact<boolean>>(
  self: Checker,
  r: Pinned<Relater>,
  source: SigId,
  target: SigId,
  erase: boolean,
  construct: boolean,
  state: u8,
  report: REPORT,
): Ternary {
  const relation = r.relation;
  const checkMode =
    relation === Relation.Subtype ? STRICT_TOP_SIGNATURE : relation === Relation.StrictSubtype ? STRICT_TOP_SIGNATURE | STRICT_ARITY : 0;
  const checkMode2 = report && construct ? checkMode | CONSTRUCT_SIGNATURE : checkMode;
  let source2: u32;
  let target2: u32;
  if (erase) {
    source2 = erasedSig(self, source);
    target2 = erasedSig(self, target);
  } else {
    source2 = source;
    target2 = target;
  }
  return compareSignaturesRelated(self, r, source2, target2, [source, target], checkMode2, state, report);
}

/** `getErasedSignature`: `sig` with each of its own type parameters replaced by `any`. */
export function erasedSig(self: Checker, sig: SigId): SigId {
  return derivedSig(self, sig, DerivedSig.Erased, c => {
    const params = sigTypeParams(c, sig);
    if (listDeref<TypeId>(params).length === 0) return sig;
    const anys = pinned(vecOf<u32>(filled<u32>(listDeref<TypeId>(params).length, TYPE_ID_ANY)));
    return withOwnTypeParams(c, sig, listDeref(params), anys.all());
  });
}

/** `erasedSignatureCache`, `baseSignatureCache`. Returns what `derive` makes of `sig`. */
export function derivedSig(self: Checker, sig: SigId, which: DerivedSig, derive: (a: Checker) => SigId): SigId {
  const cachedValue = self.recentDerivedSigs.get(sig, which);
  if (cachedValue !== null) return cachedValue;
  const mark = nonCacheableMark(self);
  const derived = derive(self);
  if (derived !== sig) {
    const cacheableMark = nonCacheableMark(self);
    if (cacheableMark[0] === mark[0] && cacheableMark[1] === mark[1]) self.recentDerivedSigs.put(sig, which, derived);
  }
  return derived;
}

/**
 * Returns `sig` with its own type parameters `params` replaced by `values`, and nothing else.
 * The type arguments already substituted for its outer type parameters may mention the same
 * declarations (`then` of the return type of `then`), but they refer to other instances.
 */
export function withOwnTypeParams(self: Checker, sig: SigId, params: Lasting<TypeId[]>, values: Lasting<TypeId[]>): SigId {
  const sig2 = checkerTypes(self).sig(sig);
  let data: SigData;
  switch (sig2.kind) {
    case SigDataKind.Decl: {
      const { file, func, mapper } = sig2;
      const pairs = pinned(vecCopied(checkerTypes(self).mapping(mapper), 64));
      const count = Math.min(params.length, values.length);
      for (let i = 0; i < count; i++) {
        const param = params[i];
        const value = values[i];
        // In an instantiation it's a clone, represented by the declared one (`cloneTypeParameter`).
        // A mapper has one pair per parameter, so the order of the pairs doesn't matter.
        const it = check_Data(self, param).it;
        let declared: usize | null;
        if (it.kind === TypeDataKind.TypeParam && it.third !== MAPPER_ID_IDENTITY) {
          const file = it.first;
          const declared2 = typeParam(self, file, it.second);
          const all = pairs.all();
          declared = positionFrom(0, all.length, i2 => {
            const item = all[i2];
            return item[0] === declared2 && item[1] === param;
          });
        } else {
          declared = null;
        }
        if (declared !== null) pairs.room[declared] = [pairs.room[declared][0], value];
        else pairs.push([param, value]);
      }
      data = { kind: SigDataKind.Decl, file, func, mapper: checkerTypes(self).mapperOf(pairs.all()) };
      break;
    }
    case SigDataKind.Construct: {
      const { class_, file, func, mapper } = sig2;
      const pairs = pinned(vecCopied(checkerTypes(self).mapping(mapper), 64));
      const count = Math.min(params.length, values.length);
      for (let i = 0; i < count; i++) {
        const param = params[i];
        const value = values[i];
        const again2 = check_Data(self, param);
        const it = again2.it;
        let declared: usize | null;
        if (it.kind === TypeDataKind.TypeParam && it.third !== MAPPER_ID_IDENTITY) {
          const file = it.first;
          const declared2 = typeParam(self, file, it.second);
          const all = pairs.all();
          declared = positionFrom(0, all.length, i2 => {
            const item = all[i2];
            return item[0] === declared2 && item[1] === param;
          });
        } else {
          declared = null;
        }
        if (declared !== null) pairs.room[declared] = [pairs.room[declared][0], value];
        else pairs.push([param, value]);
      }
      data = { kind: SigDataKind.Construct, class_, file, func, mapper: checkerTypes(self).mapperOf(pairs.all()) };
      break;
    }
    case SigDataKind.WithReturn: {
      const { sig: inner, ret } = sig2;
      // `cloneSignature`: the same signature, with its return type carried over.
      const inner2 = withOwnTypeParams(self, inner, params, values);
      const mapper = mapperFrom(self, params, values);
      data = { kind: SigDataKind.WithReturn, sig: inner2, ret: instantiate(self, ret, mapper) };
      break;
    }
    default: {
      const mapper = mapperFrom(self, params, values);
      return instantiateSig(self, sig, mapper);
    }
  }
  return checkerTypes(self).internSig(data);
}

/**
 * `isTopSignature`: `(...args: any[]) => any` and `(...args: never) => unknown`, the
 * signatures that every function matches.
 */
function isTopSignature(self: Checker, sig: SigId): boolean {
  if (listDeref<TypeId>(sigTypeParams(self, sig)).length !== 0) return false;
  const ty = sigThisType(self, sig);
  if (ty !== null && !isAny(self, ty)) return false;
  const params = sigParams(self, sig);
  const all = listDeref<SigParam>(params);
  if (all.length !== 1) return false;
  const only = all[0];
  if (!only.rest) return false;
  const rest = arrayElement(self, only.ty) ?? only.ty;
  if (!hasAnyFlag(self, rest) && !typeIdIsNever(rest)) return false;
  const ret = sigReturn(self, sig);
  return hasAnyFlag(self, ret) || ret === TYPE_ID_UNKNOWN;
}

/** `getCanonicalSignature` */
function canonicalSig(self: Checker, sig: SigId): SigId {
  const params = sigTypeParams(self, sig);
  if (listDeref<TypeId>(params).length === 0) return sig;
  const typeArguments = pinned(vecCopied<u32>(listDeref<TypeId>(params), 64));
  const all = typeArguments.all();
  for (let i = 0; i < all.length; i++) {
    const data2 = check_Data(self, all[i]);
    if (data2.it.kind === TypeDataKind.TypeParam) {
      const { first: file, second: tp, third: outerMapper } = data2.it;
      if (outerMapper !== MAPPER_ID_IDENTITY) {
        const declared = typeParam(self, file, tp);
        if (constraintOfTypeParam(self, declared) === null) all[i] = declared;
      }
    }
  }
  return withOwnTypeParams(self, sig, listDeref<TypeId>(params), typeArguments.all());
}

/** `isInstantiatedGenericParameter`. `target` caches `Signature.target` of `sig` once it's known. */
function isInstantiatedGenericParameter(self: Checker, target: Ref<SigId | null | undefined>, sig: SigId, index: usize): boolean {
  if (target.value === undefined) target.value = sigTarget(self, sig);
  const target2 = defined(target.value);
  if (target2 === null) return false;
  const params = sigParams(self, target2);
  const ty = paramTypeAt(self, listDeref(params), index);
  return ty !== null && isGeneric(self, ty);
}

/**
 * `Signature.target`: the signature that `sig` was instantiated from, one step back. A
 * signature is stored as a declaration with a single mapper. Type arguments for its own type
 * parameters are the last step, because `getErasedSignature`, `getCanonicalSignature` and
 * `getSignatureInstantiation` apply them to a signature that already has its outer mapping.
 */
function sigTarget(self: Checker, sig: SigId): SigId | null {
  const sig2 = checkerTypes(self).sig(sig);
  switch (sig2.kind) {
    case SigDataKind.WithReturn: {
      const inner = sig2.sig;
      // `cloneSignature` preserves the target.
      return sigTarget(self, inner);
    }
    case SigDataKind.Synth: {
      const of = sig2.value.of;
      if (of.length === 1) {
        const sig = of[0];
        return sigTarget(self, sig);
      }
      // `createUnionSignature`, `combineUnionOrIntersectionMemberSignatures`
      return null;
    }
    case SigDataKind.Decl: {
      const { file, func, mapper } = sig2;
      const declared = sigOfFn(self, file, func);
      const own = checkerHir(self, file).fns[func].typeParams;
      const from = own.start;
      const end = (own.start + own.len) >>> 0;
      if (allFrom(from, end, i => openTypeParam(self, file, func, typeParamIdFrom(i), mapper) !== null))
        return declared !== sig ? declared : null;
      const all = checkerTypes(self).mapping(mapper);
      const outer2 = pinned(new Vec<[u32, u32]>());
      for (const item of all) {
        if (isDeclaredAmong(self, item[0], file, own)) continue;
        outer2.push(item);
      }
      const outer = checkerTypes(self).mapper(outer2);
      return instantiateSig(self, declared, outer);
    }
    case SigDataKind.Construct: {
      const { class_, file, func } = sig2;
      const mapper = withoutTypeArgumentsOfClass(self, class_, sig2.mapper);
      if (mapper !== null) return checkerTypes(self).internSig({ kind: SigDataKind.Construct, class_, file, func, mapper });
      const declared = sigOfFn(self, file, func);
      return declared !== sig ? declared : null;
    }
    case SigDataKind.DefaultConstruct: {
      const { class_, base, mapper } = sig2;
      const mapper2 = withoutTypeArgumentsOfClass(self, class_, mapper);
      let mapper3: MapperId;
      if (mapper2 !== null) {
        mapper3 = mapper2;
      } else if (mapper2 === null && isInstantiating(self, mapper)) {
        const all = checkerTypes(self).mapping(mapper);
        const outer = pinned(new Vec<[u32, u32]>());
        outer.reserve(all.length);
        for (const item of all) outer.push([item[0], item[0]]);
        mapper3 = checkerTypes(self).mapper(outer);
      } else {
        // `getDefaultConstructSignatures`: an instantiation of a generic signature of
        // the base constructor type, a clone of any other.
        if (base === null) return null;
        return sigTarget(self, base);
      }
      return checkerTypes(self).internSig({ kind: SigDataKind.DefaultConstruct, class_, base, mapper: mapper3 });
    }
  }
}

/**
 * Returns the mapper of a construct signature of `class` before its type parameters, which are those of
 * the class, got the type arguments that `mapper` has for them. Returns `null` if `mapper` has none.
 */
export function withoutTypeArgumentsOfClass(self: Checker, class_: Sym, mapper: MapperId): MapperId | null {
  const own = pinned(localTypeParamsOfSymbol(self, class_));
  const mapping = checkerTypes(self).mapping(mapper);
  if (
    !mapping.some(([x2]) => {
      return own.all().includes(x2);
    })
  ) {
    return null;
  }
  const outer = pinned(new Vec<[u32, u32]>());
  for (const item of mapping) {
    const x = item[0];
    if (!!own.all().includes(x)) continue;
    outer.push(item);
  }
  return checkerTypes(self).mapper(outer);
}

/** `elementInfos` of the tuple type of the rest parameter, if it has one. */
function restTuple(self: Checker, params: Lasting<SigParam[]>): Lasting<Wide[]> | null {
  if (!(params.length > 0 && params[params.length - 1].rest)) return null;
  const last = params[params.length - 1];
  const data2 = check_Data(self, last.ty);
  if (data2.it.kind === TypeDataKind.Tuple) {
    const flags = data2.it.flags;
    return flags;
  }
  return null;
}

/** `TupleType.minLength` */
export function minLength(flags: Lasting<Wide[]>): usize {
  "use inline";
  let count = 0;
  for (const flag of flags) {
    if (!!flag.and(ELEM_FLAGS_REQUIRED.or(ELEM_FLAGS_VARIADIC)).equals(new Wide(0n, 0n))) continue;
    count++;
  }
  return count;
}

export function fixedLength(flags: Lasting<Wide[]>): usize {
  "use inline";
  return (
    positionFrom(0, flags.length, i => !flags[i].and(ELEM_FLAGS_REST.or(ELEM_FLAGS_VARIADIC)).equals(new Wide(0n, 0n))) ?? flags.length
  );
}

/**
 * `getParameterCount`: a rest parameter counts as one, and a rest parameter of tuple type
 * counts as its number of elements.
 */
export function parameterCount(self: Checker, params: Lasting<SigParam[]>): usize {
  const flags = restTuple(self, params);
  if (flags !== null) {
    const fixed = fixedLength(flags);
    return params.length + fixed - bitOf(fixed === flags.length);
  }
  return params.length;
}

/** `hasEffectiveRestParameter` */
export function hasEffectiveRestParameter(self: Checker, params: Lasting<SigParam[]>): boolean {
  if (params.length > 0) {
    const last = params[params.length - 1];
    if (last.rest) {
      const flags = restTuple(self, params);
      return flags === null || fixedLength(flags) !== flags.length || isRestParameterCircular(self, params);
    }
  }
  return false;
}

/**
 * `sigParams` of a signature that's compared. `getParameterCount` and `getMinArgumentCount` resolve the type of a
 * rest parameter, so a cycle through it is found here.
 */
export function sigParamsForComparison(self: Checker, sig: SigId): List<SigParam> {
  let params: List<SigParam> = sigParamsEarly(self, sig);
  if (params.kind === ListKind.Own) {
    const all = listDeref<SigParam>(params);
    if (all.length > 0 && all[all.length - 1].rest) {
      const last = listDeref<SigParam>(params).length - 1;
      const ref = new Ref<List<SigParam>>(params);
      requestComparedParameters(self, sig, ref, [last, last + 1]);
      params = ref.value;
    }
  }
  return params;
}

/**
 * `getMinArgumentCount` of a signature that's compared. `params` is `sigParamsForComparison(sig)`. `getTypeAtPosition`
 * is called for the last required parameter, and for the one before it if that accepts `void`, and so on. So a cycle
 * through the type of one of them is found here.
 */
export function minArgumentCountForComparison(self: Checker, sig: SigId, params: Ref<List<SigParam>>): usize {
  const known: usize | null = knownMinArgumentCount(self, sig);
  if (known !== null) return known;
  let least: usize = minArgumentCountFor(self, sig, listDeref<SigParam>(params.value));
  if (params.value.kind === ListKind.Own) {
    let required: usize = minArgs(listDeref<SigParam>(params.value));
    while (required > 0 && least <= required) {
      requestComparedParameters(self, sig, params, [required - 1, required]);
      least = minArgumentCount(self, listDeref<SigParam>(params.value));
      if (least === required) break;
      required--;
    }
  }
  return least;
}

/** `getMinArgumentCount` */
export function minArgumentCount(self: Checker, params: Lasting<SigParam[]>): usize {
  return minArgumentCountFor(self, null, params);
}

/** `getMinArgumentCount`. If `sig` is given, `params` is its list from `sigParamsWithFirst`. */
export function minArgumentCountFor(self: Checker, sig: SigId | null, params: Lasting<SigParam[]>): usize {
  const known: usize | null = sig !== null ? knownMinArgumentCount(self, sig) : null;
  if (known !== null) return known;
  let count: usize | null = null;
  let isRequested: boolean = false;
  if (params.length > 0 && params[params.length - 1].rest) {
    const rest = params[params.length - 1];
    getTypeOfParameter(self, rest);
  }
  let flags: Lasting<Wide[]> | null = restTuple(self, params);
  if (flags !== null && isRestParameterCircular(self, params)) {
    flags = null;
    isRequested = true;
  }
  if (flags !== null) {
    const required =
      positionFrom(0, flags.length, i => !flags[i].and(ELEM_FLAGS_REQUIRED).equals(ELEM_FLAGS_REQUIRED)) ?? fixedLength(flags);
    if (required > 0) count = params.length - 1 + required;
  }
  let count2: usize = count ?? minArgs(params);
  // Trailing parameters that accept `void` are optional.
  while (count2 > 0) {
    let ty: TypeId | null = paramTypeAt(self, params, count2 - 1);
    if (ty === TYPE_ID_BLANK && sig !== null) {
      const at = count2 - 1;
      if (at < params.length) {
        const param = params[at];
        const sigParam: SigParam | null = param.ty === TYPE_ID_BLANK && !param.rest ? params[at] : null;
        if (sigParam !== null) {
          const param = sigParam as SigParam;
          const declaration: [FileId, ParamId] | null = param.declaration;
          const more = declaration !== null && typeNodeIdIsNone(checkerHir(self, declaration[0]).params[declaration[1]].ty);
          isRequested ||= more;
          ty = paramTypeAskedAt(self, sig, params, count2 - 1);
        }
      }
    }
    const ty2 = ty ?? TYPE_ID_ANY;
    if (!isSomeTypeOfKind(self, ty2, VOID)) break;
    count2--;
  }
  if (isRequested && sig !== null && self.frames.length > 0) {
    const outermost = self.frames.room[0];
    self.minArgumentCounts.insert(sig, [outermost.serial, count2]);
  }
  return count2;
}

/** `signature.resolvedMinArgumentCount`, if a query in progress has assigned it. */
export function knownMinArgumentCount(self: Checker, sig: SigId): usize | null {
  if (self.minArgumentCounts.rows.keys.length === 0) return null;
  const finish = self.minArgumentCounts.lookUp(sig);
  if (finish === undefined) return null;
  const [serial, count] = finish;
  if (!(self.frames.length > 0)) return null;
  const outermost = self.frames.room[0];
  return outermost.serial === serial ? count : null;
}

/** `getEffectiveRestType` */
export function effectiveRestType(self: Checker, params: Lasting<SigParam[]>): TypeId | null {
  "use inline";
  if (!(params.length > 0 && params[params.length - 1].rest)) return null;
  const last = params[params.length - 1];
  return effectiveTypeOfRestParameter(self, last);
}

function effectiveTypeOfRestParameter(self: Checker, last: SigParam): TypeId | null {
  const rest = getTypeOfParameter(self, last);
  const it = check_Data(self, rest).it;
  if (it.kind === TypeDataKind.Tuple) {
    const flags = it.flags;
    const elems = typeArguments(self, rest);
    const fixed = fixedLength(flags);
    return fixed !== flags.length ? tuple(self, subarray(elems, fixed), subarray(flags, fixed), false) : null;
  }
  if (isAny(self, rest)) return arrayOf(self, TYPE_ID_ANY);
  return rest;
}

/** `getNonArrayRestType` */
export function nonArrayRestType(self: Checker, params: Lasting<SigParam[]>): TypeId | null {
  const rest = effectiveRestType(self, params);
  return rest !== null && !isArray(self, rest) && !isAny(self, rest) ? rest : null;
}

/** `getRestOrAnyTypeAtPosition` */
function restOrAnyTypeAtPosition(self: Checker, params: Lasting<SigParam[]>, pos: usize): TypeId {
  const rest = restTypeAtPosition(self, params, pos, false);
  const element = arrayElement(self, rest);
  if (element !== null && isAny(self, element)) return TYPE_ID_ANY;
  return rest;
}

/**
 * `compareTypes` of `compareSignaturesRelated`: `isRelatedToEx` of `r`, as `signatureRelatedTo`
 * passes it, or `compareTypesAssignable`.
 */
function compareTypesRelated<REPORT extends Exact<boolean>>(
  self: Checker,
  r: Pinned<Relater>,
  source: TypeId,
  target: TypeId,
  state: u8,
  report: REPORT,
): Ternary {
  "use inline";
  if (r.comparesTypesAssignable) return ternaryOf(isAssignable(self, source, target));
  return isRelatedToEx(self, r, source, target, REC_BOTH, state, report);
}

/**
 * True if the type of the last of `params` is the error of a cycle for a request after the one that found its type in
 * `params`.
 */
function isRestParameterCircular(self: Checker, params: Lasting<SigParam[]>): boolean {
  "use noinline";
  const fileId: [FileId, ParamId] | null = params.length > 0 ? params[params.length - 1].declaration : null;
  return fileId !== null && isCircularParameter(self, fileId[0], checkerHir(self, fileId[0]).params[fileId[1]].pat);
}

/** `compareSignaturesRelated`. `asPassed` is the two signatures before type parameter erasure. */
function compareSignaturesRelated<REPORT extends Exact<boolean>>(
  self: Checker,
  r: Pinned<Relater>,
  source: SigId,
  target: SigId,
  asPassed: [SigId, SigId],
  checkMode: u8,
  state: u8,
  report: REPORT,
): Ternary {
  if (source === target) return TERNARY_TRUE;
  const strictTop = (checkMode & STRICT_TOP_SIGNATURE) !== 0;
  const sourceIsTop = strictTop && isTopSignature(self, source);
  const targetIsTop = isTopSignature(self, target);
  if (!sourceIsTop && targetIsTop) return TERNARY_TRUE;
  if (sourceIsTop && !targetIsTop) return TERNARY_FALSE;
  let source2: SigId = source;
  let target2: SigId = target;
  let tp: List<SigParam> = sigParamsForComparison(self, target2);
  const targetCount = parameterCount(self, listDeref<SigParam>(tp));
  let sp: List<SigParam> = sigParamsForComparison(self, source2);
  let sourceHasMoreParameters: boolean = !hasEffectiveRestParameter(self, listDeref<SigParam>(tp));
  if (sourceHasMoreParameters) {
    if ((checkMode & STRICT_ARITY) !== 0) {
      sourceHasMoreParameters =
        hasEffectiveRestParameter(self, listDeref<SigParam>(sp)) || parameterCount(self, listDeref<SigParam>(sp)) > targetCount;
    } else {
      const ref = new Ref<List<SigParam>>(sp);
      const result = minArgumentCountForComparison(self, source2, ref);
      sp = ref.value;
      sourceHasMoreParameters = result > targetCount;
    }
  }
  if (sourceHasMoreParameters) {
    if (report && (checkMode & STRICT_ARITY) === 0) {
      const least = minArgumentCount(self, listDeref<SigParam>(sp));
      reportError(self, r, 2849, [
        { kind: ArgKind.Number, value: least },
        { kind: ArgKind.Number, value: targetCount },
      ]);
    }
    return TERNARY_FALSE;
  }
  // `instantiateSignatureEx`: `result.target = sig`
  let signatureTargets: [SigId | null | undefined, SigId | null | undefined] = [
    source2 !== asPassed[0] ? asPassed[0] : undefined,
    target2 !== asPassed[1] ? asPassed[1] : undefined,
  ];
  const sourceTypeParams = sigTypeParams(self, source2);
  if (listDeref<TypeId>(sourceTypeParams).length !== 0) {
    let eq2: boolean = !listEq(sourceTypeParams, sigTypeParams(self, target2));
    if (!eq2) {
      const fileId = functionWithTypeParametersClonedForIt(self, source2);
      const functionWithTypeParametersClonedForIt2 = functionWithTypeParametersClonedForIt(self, target2);
      eq2 = !(fileId === null || functionWithTypeParametersClonedForIt2 === null
        ? fileId === null && functionWithTypeParametersClonedForIt2 === null
        : fileId[0] === functionWithTypeParametersClonedForIt2[0] && fileId[1] === functionWithTypeParametersClonedForIt2[1]);
    }
    if (eq2) {
      const canonical = canonicalSig(self, target2);
      if (canonical !== target2) {
        signatureTargets = [signatureTargets[0], target2];
        target2 = canonical;
        tp = sigParamsEarly(self, target2);
      }
      signatureTargets = [source2, signatureTargets[1]];
      source2 = instantiateSigInContext(
        self,
        source2,
        target2,
        true,
        (c: Checker, s: TypeId, t: TypeId): boolean => compareTypesRelated(c, r, s, t, state, false) !== TERNARY_FALSE,
      );
      sp = sigParamsEarly(self, source2);
    }
  }
  const sourceCount = parameterCount(self, listDeref<SigParam>(sp));
  const sourceRest = nonArrayRestType(self, listDeref<SigParam>(sp));
  const targetRest = nonArrayRestType(self, listDeref<SigParam>(tp));
  const rest = sourceRest ?? targetRest;
  if (rest !== null) reportUnreliable(self, rest);
  // Method parameters are compared bivariantly, all other parameters contravariantly.
  const declared = declaredSig(self, target2);
  const decl = sigDecl(self, declared);
  let isMethod: boolean;
  if (decl !== null) {
    const file = decl[0];
    const func = decl[1];
    const kind = checkerHir(self, file).fns[func].kind;
    if (kind === FnKind.Method || kind === FnKind.Constructor) {
      isMethod = true;
    } else {
      isMethod = false;
    }
  } else {
    isMethod = false;
  }
  const strictVariance =
    (checkMode & CALLBACK) === 0 && !isMethod && isUnderStrictFunctionTypes(self, source2) && isUnderStrictFunctionTypes(self, target2);
  let ternary: Ternary = TERNARY_TRUE;
  const sourceThis = sigThisType(self, source2);
  if (sourceThis !== null && sourceThis !== TYPE_ID_VOID) {
    const targetThis = sigThisType(self, target2);
    if (targetThis !== null) {
      let related: Ternary = strictVariance ? TERNARY_FALSE : compareTypesRelated(self, r, sourceThis, targetThis, state, false);
      if (!ternaryHolds(related)) related = compareTypesRelated(self, r, targetThis, sourceThis, state, report);
      if (!ternaryHolds(related)) {
        if (report) reportError(self, r, 2685, []);
        return TERNARY_FALSE;
      }
      const ref = new Ref<u8>(ternary);
      ref.value = ternaryBitandAssign(ref.value, related);
      ternary = ref.value;
    }
  }
  const hasRest = sourceRest !== null || targetRest !== null;
  const paramCount = hasRest ? Math.min(sourceCount, targetCount) : Math.max(sourceCount, targetCount);
  const restIndex: usize | null = hasRest ? (paramCount >= 1 ? paramCount - 1 : null) : null;
  const params = sp as List<SigParam>;
  const x = params.kind === ListKind.Own;
  const params2 = tp as List<SigParam>;
  const x2 = params2.kind === ListKind.Own;
  for (let i = 0; i < paramCount; i++) {
    // `tryGetTypeAtPosition`: a cycle through the type of a parameter is found here, unless the parameters
    // before it aren't related.
    const end = restIndex === i ? USIZE_MAX : i + 1;
    if (x) {
      const ref = new Ref<List<SigParam>>(sp);
      requestComparedParameters(self, source2, ref, [i, end]);
      sp = ref.value;
    }
    if (x2) {
      const ref = new Ref<List<SigParam>>(tp);
      requestComparedParameters(self, target2, ref, [i, end]);
      tp = ref.value;
    }
    let sourceType: u32 | null;
    let targetType: u32 | null;
    if (restIndex === i) {
      sourceType = restOrAnyTypeAtPosition(self, listDeref<SigParam>(sp), i);
      targetType = restOrAnyTypeAtPosition(self, listDeref<SigParam>(tp), i);
    } else {
      sourceType = paramTypeAt(self, listDeref<SigParam>(sp), i);
      targetType = paramTypeAt(self, listDeref<SigParam>(tp), i);
    }
    if (!(sourceType !== null && targetType !== null)) continue;
    if (sourceType === targetType && (checkMode & STRICT_ARITY) === 0) continue;
    // Parameters are compared bivariantly, so that `Foo<T>` is at least covariant in `T` no
    // matter how it uses it. Two callback parameters are compared signature to signature in
    // the reverse direction, because the parameters of a callback are outputs, like a
    // return value. That keeps `Promise<T>` covariant and not bivariant.
    let sourceSig: SigId | null = null;
    let targetSig: SigId | null = null;
    if ((checkMode & CALLBACK) === 0) {
      const ref = new Ref<u32 | null | undefined>(signatureTargets[0]);
      const instantiatedGenericParameter = isInstantiatedGenericParameter(self, ref, source2, i);
      signatureTargets = [ref.value, signatureTargets[1]];
      if (!instantiatedGenericParameter) {
        const nonNullable = self.nonNullable(sourceType);
        sourceSig = singleCallSignature(self, nonNullable);
      }
      const ref2 = new Ref<u32 | null | undefined>(signatureTargets[1]);
      const isInstantiatedGenericParameter2 = isInstantiatedGenericParameter(self, ref2, target2, i);
      signatureTargets = [signatureTargets[0], ref2.value];
      if (!isInstantiatedGenericParameter2) {
        const nonNullable = self.nonNullable(targetType);
        targetSig = singleCallSignature(self, nonNullable);
      }
    }
    // `TypeFactsIsUndefinedOrNull` of a function type, or a union of one with others that
    // `GetNonNullableType` removes.
    const sourceSig2 = sourceSig;
    const targetSig2 = targetSig;
    const callbacks: [SigId, SigId] | null =
      sourceSig2 !== null &&
      targetSig2 !== null &&
      sigPredicate(self, sourceSig2) === null &&
      sigPredicate(self, targetSig2) === null &&
      isSomeTypeOfKind(self, sourceType, UNDEFINED) === isSomeTypeOfKind(self, targetType, UNDEFINED) &&
      isSomeTypeOfKind(self, sourceType, NULL) === isSomeTypeOfKind(self, targetType, NULL)
        ? [sourceSig2, targetSig2]
        : null;
    let ternary2: Ternary;
    if (callbacks !== null) {
      const sourceSig = callbacks[0];
      const targetSig = callbacks[1];
      const mode = (checkMode & STRICT_ARITY) | (strictVariance ? STRICT_CALLBACK : BIVARIANT_CALLBACK);
      ternary2 = compareSignaturesRelated(self, r, targetSig, sourceSig, [targetSig, sourceSig], mode, state, report);
    } else {
      let related: Ternary =
        (checkMode & CALLBACK) === 0 && !strictVariance
          ? compareTypesRelated(self, r, sourceType, targetType, state, false)
          : TERNARY_FALSE;
      if (!ternaryHolds(related)) related = compareTypesRelated(self, r, targetType, sourceType, state, report);
      ternary2 = related;
    }
    let related: Ternary = ternary2;
    // `(x: number | undefined) => void` is a subtype of `(x?: number | undefined) => void`,
    // and not the other way around.
    if (
      ternaryHolds(related) &&
      (checkMode & STRICT_ARITY) !== 0 &&
      i >= minArgumentCount(self, listDeref<SigParam>(sp)) &&
      i < minArgumentCount(self, listDeref<SigParam>(tp)) &&
      ternaryHolds(compareTypesRelated(self, r, sourceType, targetType, state, false))
    )
      related = TERNARY_FALSE;
    if (!ternaryHolds(related)) {
      if (report) {
        const names: Arg = { kind: ArgKind.Atom, value: labeledParameterNameAtPosition(self, source2, listDeref<SigParam>(sp), i) } as Arg;
        const names2: Arg = { kind: ArgKind.Atom, value: labeledParameterNameAtPosition(self, target2, listDeref<SigParam>(tp), i) } as Arg;
        reportError(self, r, 2328, [names, names2]);
      }
      return TERNARY_FALSE;
    }
    const ref = new Ref<u8>(ternary);
    ref.value = ternaryBitandAssign(ref.value, related);
    ternary = ref.value;
  }
  if ((checkMode & IGNORE_RETURN_TYPES) !== 0) return ternary;
  const targetReturn = returnTypeToCompare(self, r, target2);
  if (targetReturn === TYPE_ID_VOID || targetReturn === TYPE_ID_ANY) return ternary;
  const sourceReturn = returnTypeToCompare(self, r, source2);
  const expected = sigPredicate(self, target2);
  if (expected !== null) {
    const actual = sigPredicate(self, source2);
    if (actual !== null) {
      const ref = new Ref<u8>(ternary);
      ref.value = ternaryBitandAssign(ref.value, compareTypePredicateRelatedTo(self, r, actual, expected, state, report));
      ternary = ref.value;
    } else if (actual === null && !expected.asserts) {
      // Only a type predicate is related to a target that has a type predicate.
      if (report) {
        reportError(self, r, 1224, [{ kind: ArgKind.Sig, value: source2 }]);
      }
      return TERNARY_FALSE;
    }
  } else {
    // The return types of callbacks are compared bivariantly too, or
    // `interface Foo<T> { add(cb: () => T): void }` wouldn't be covariant in `T`.
    let related: Ternary =
      (checkMode & BIVARIANT_CALLBACK) !== 0 ? compareTypesRelated(self, r, targetReturn, sourceReturn, state, false) : TERNARY_FALSE;
    if (!ternaryHolds(related)) related = compareTypesRelated(self, r, sourceReturn, targetReturn, state, report);
    const ref = new Ref<u8>(ternary);
    ref.value = ternaryBitandAssign(ref.value, related);
    ternary = ref.value;
    // `incompatibleErrorReporter`
    if (report && !ternaryHolds(ternary)) {
      const construct = (checkMode & CONSTRUCT_SIGNATURE) !== 0;
      const x = listDeref<SigParam>(sp).length === 0 && listDeref<SigParam>(tp).length === 0;
      const marker = x && construct ? 2205 : x && !construct ? 2204 : !x && construct ? 2203 : 2202;
      reportError(self, r, marker, []);
    }
  }
  return ternary;
}

/** `compareTypePredicateRelatedTo` */
function compareTypePredicateRelatedTo<REPORT extends Exact<boolean>>(
  self: Checker,
  r: Pinned<Relater>,
  actual: Predicate,
  expected: Predicate,
  state: u8,
  report: REPORT,
): Ternary {
  let related: Ternary = TERNARY_FALSE;
  if (!(actual.asserts === expected.asserts && (actual.param === null) === (expected.param === null))) {
    if (report) reportError(self, r, 2518, []);
  } else if (actual.param !== expected.param) {
    if (report) {
      const names: Arg = { kind: ArgKind.Atom, value: actual.name };
      const names2: Arg = { kind: ArgKind.Atom, value: expected.name };
      reportError(self, r, 1227, [names, names2]);
    }
  } else {
    const a = actual.ty;
    const b = expected.ty;
    related = a === b ? TERNARY_TRUE : a !== null && b !== null ? compareTypesRelated(self, r, a, b, state, report) : TERNARY_FALSE;
  }
  if (report && !ternaryHolds(related)) {
    const actual2 = pinned(typePredicateText(self, actual));
    const expected2 = pinned(typePredicateText(self, expected));
    reportError(self, r, 1226, [
      { kind: ArgKind.Bytes, value: actual2.bytes() },
      { kind: ArgKind.Bytes, value: expected2.bytes() },
    ]);
  }
  return related;
}

/** `indexSignaturesRelatedTo` */
function indexSignaturesRelatedTo<REPORT extends Exact<boolean>>(
  self: Checker,
  r: Pinned<Relater>,
  source: TypeId,
  target: TypeId,
  state: u8,
  report: REPORT,
): Ternary {
  "use inline";
  return indexSignaturesRelatedToAmong(self, r, source, target, false, state, null, report);
}

/** `indexSignaturesRelatedTo`. `both` is the `members` of `source` and `target`, if known. */
function indexSignaturesRelatedToAmong<REPORT extends Exact<boolean>>(
  self: Checker,
  r: Pinned<Relater>,
  source: TypeId,
  target: TypeId,
  sourceIsPrimitive: boolean,
  state: u8,
  both: [Members, Members] | null,
  report: REPORT,
): Ternary {
  let tm: Members;
  if (both !== null) {
    const bothTm = both[1];
    tm = bothTm;
  } else {
    const tm2 = structuredMembers(self, target);
    if (tm2 !== null) tm = tm2;
    else return TERNARY_FALSE;
  }
  if (r.relation === Relation.Identity) {
    // `indexSignaturesIdenticalTo`
    const sm = structuredMembers(self, source);
    if (sm === null) return TERNARY_FALSE;
    if (sm.indexInfos().length !== tm.indexInfos().length) return TERNARY_FALSE;
    for (const info of tm.indexInfos()) {
      const other = sm.indexInfos().find(item => item.key === info.key) ?? null;
      if (other === null) return TERNARY_FALSE;
      const s = instantiate(self, other.value, sm.mapper);
      const t = instantiate(self, info.value, tm.mapper);
      if (other.readonly !== info.readonly || !ternaryHolds(checkerIsRelatedTo(self, r, s, t, REC_BOTH))) return TERNARY_FALSE;
    }
    return TERNARY_TRUE;
  }
  if (tm.indexInfos().length === 0) return TERNARY_TRUE;
  const targetHasStringIndex = tm.indexInfos().some(x => x.key === TYPE_ID_STRING);
  let ternary: Ternary = TERNARY_TRUE;
  for (const info of tm.indexInfos()) {
    const expected = instantiate(self, info.value, tm.mapper);
    let related: Ternary;
    if ((r.relation as Relation) !== Relation.StrictSubtype && !sourceIsPrimitive && targetHasStringIndex && isAny(self, expected)) {
      related = TERNARY_TRUE;
    } else if (targetHasStringIndex && isGenericMappedType(self, source)) {
      const template = mappedTemplate(self, source);
      related = isRelatedToEx(self, r, template, expected, REC_BOTH, STATE_NONE, report);
    } else {
      related = typeRelatedToIndexInfo(self, r, source, info.key, expected, state, report);
    }
    if (!ternaryHolds(related)) return TERNARY_FALSE;
    ternary = ternaryBitandAssign(ternary, related);
  }
  return ternary;
}

/** `typeRelatedToIndexInfo` */
function typeRelatedToIndexInfo<REPORT extends Exact<boolean>>(
  self: Checker,
  r: Pinned<Relater>,
  source: TypeId,
  key: TypeId,
  expected: TypeId,
  state: u8,
  report: REPORT,
): Ternary {
  const sm = checkerMembers(self, source);
  if (sm === null) return TERNARY_FALSE;
  const indexed = structured(self, sm);
  const info = applicableIndexInfo(self, indexed, key);
  if (info !== null) {
    const { key: source, value: source2 } = info;
    return indexInfoRelatedTo(self, r, [source, source2], [key, expected], state, report);
  }
  // A constituent of an intersection never gets an implicit index signature from its
  // properties. Under the strict subtype relation only a fresh object literal does, so that
  // `{ [x: string]: X }` is a strict subtype of `{}` and not also the reverse.
  if (
    (state & STATE_SOURCE) === 0 &&
    (r.relation !== Relation.StrictSubtype || ((state & STATE_REGULAR) === 0 && isFreshObjectLiteralType(self, source)))
  ) {
    const apparentSource = apparentTypeOfIntersection(self, source);
    if (isObjectTypeWithInferableIndex(self, apparentSource))
      return membersRelatedToIndexInfo(self, r, source, sm, key, expected, state, report);
  }
  if (report) {
    const printed = printedSource(self, source);
    reportError(self, r, 2329, [
      { kind: ArgKind.Type, value: key },
      { kind: ArgKind.Type, value: printed },
    ]);
  }
  return TERNARY_FALSE;
}

/** `indexInfoRelatedTo`. Each index signature is its key type and its value type. */
function indexInfoRelatedTo<REPORT extends Exact<boolean>>(
  self: Checker,
  r: Pinned<Relater>,
  source: [TypeId, TypeId],
  target: [TypeId, TypeId],
  state: u8,
  report: REPORT,
): Ternary {
  // `getRegularTypeOfObjectLiteral` leaves the index signatures unchanged.
  const state2 = state & (~STATE_REGULAR & 255);
  const related = isRelatedToEx(self, r, source[1], target[1], REC_BOTH, state2, report);
  if (report && !ternaryHolds(related)) {
    if (source[0] === target[0]) {
      reportError(self, r, 2634, [{ kind: ArgKind.Type, value: source[0] }]);
    } else {
      reportError(self, r, 2330, [
        { kind: ArgKind.Type, value: source[0] },
        { kind: ArgKind.Type, value: target[0] },
      ]);
    }
  }
  return related;
}

/**
 * `getApparentTypeOfIntersectionType`: the intersection of the apparent types of the members of
 * `intersection`. `apparentType` returns an intersection unchanged if its members are all their own
 * apparent types. `getTypeWithThisArgument` also replaces a member that's a reference with a
 * `this` type. Neither the new reference nor the new intersection has an alias.
 */
export function apparentTypeOfIntersection(self: Checker, intersection: TypeId): TypeId {
  const intersectionData = check_Data(self, intersection);
  if (intersectionData.it.kind !== TypeDataKind.Intersection) return intersection;
  const parts = intersectionData.it.value;
  if (!parts.some(x => intersectionMemberHasOtherApparentType(self, x) || takesThisArgument(self, x))) return intersection;
  // `this` in the members stays `intersection`, with its aliases, not the type returned here.
  const all = parts;
  const apparentParts = mappedList<u32, u32>(all, item =>
    intersectionMemberHasOtherApparentType(self, item)
      ? apparentType(self, item)
      : takesThisArgument(self, item)
        ? typeWithThisArgument(self, item, intersection)
        : item,
  );
  return unionsIntersection(self, apparentParts.all());
}

/**
 * The type that a diagnostic prints for the source of a structural comparison. The comparison
 * goes on with the intersection that `apparentType` has left unchanged, so that `this` in its
 * members is that intersection, with its aliases. A tuple has no slot for `this`.
 */
function printedSource(self: Checker, source: TypeId): TypeId {
  "use inline";
  if (isIntersection(self, source) && apparentType(self, source) === source) return apparentTypeOfIntersection(self, source);
  return source;
}

/**
 * `apparentTypeOfIntersection(ty).isNever()`. FOR SPEED: an intersection whose members are
 * their own apparent types isn't rebuilt.
 */
export function isApparentTypeOfIntersectionNever(self: Checker, ty: TypeId): boolean {
  const tyData = check_Data(self, ty);
  if (tyData.it.kind !== TypeDataKind.Intersection) return false;
  const parts = tyData.it.value;
  const all = parts;
  return all.some(x => intersectionMemberHasOtherApparentType(self, x)) && typeIdIsNever(apparentTypeOfIntersection(self, ty));
}

/** True if `apparentTypeOfIntersection` replaces the member `p` with another type. */
export function intersectionMemberHasOtherApparentType(self: Checker, p: TypeId): boolean {
  return p === TYPE_ID_OBJECT || isDeferred(self, p) || hasPrimitiveFlag(self, p);
}

/** `isObjectTypeWithInferableIndex`: the type is known to have no properties other than the visible ones. */
export function isObjectTypeWithInferableIndex(self: Checker, t: TypeId): boolean {
  // `t.symbol.Flags`
  const it = check_Data(self, t).it;
  let flags: SymFlags;
  matched: {
    let symbol: Sym;
    arm: {
      switch (it.kind) {
        case TypeDataKind.Intersection: {
          const parts = it.value;
          return parts.every(x => isObjectTypeWithInferableIndex(self, x));
        }
        case TypeDataKind.ReverseMapped:
          // A reverse mapped type has no symbol.
          return isObjectTypeWithInferableIndex(self, it.source);
        case TypeDataKind.Synth: {
          const shape = it.value;
          if (!shapeHasSymbol(shape) || shape.instantiationExpression !== null) return false;
          // Or it has `ObjectFlagsObjectRestType`.
          flags = SYM_FLAGS_OBJECT_LITERAL;
          break matched;
        }
        case TypeDataKind.Anon: {
          const origin = it.origin;
          switch (origin.kind) {
            case OriginKind.ObjectLiteral:
            case OriginKind.WidenedLiteral:
              flags = SYM_FLAGS_OBJECT_LITERAL;
              break matched;
            case OriginKind.TypeLiteral:
            case OriginKind.Mapped:
              flags = SYM_FLAGS_TYPE_LITERAL;
              break matched;
            case OriginKind.GlobalThis:
              flags = SYM_FLAGS_VALUE_MODULE;
              break matched;
            case OriginKind.ClassStatic:
              symbol = origin.value;
              break arm;
            case OriginKind.Function:
              symbol = origin.value;
              break arm;
            case OriginKind.EnumObject:
              symbol = origin.value;
              break arm;
            case OriginKind.Module:
              symbol = origin.value;
              break arm;
            case OriginKind.Namespace:
              symbol = origin.module;
              break arm;
          }
          break;
        }
        case TypeDataKind.Ref:
          symbol = it.target;
          break arm;
        case TypeDataKind.Enum:
          symbol = it.symbol;
          break arm;
      }
      // The symbol of an instantiation expression type has no flags.
      return false;
    }
    // `cloneTypeAsModuleType`: its symbol has the flags of the imported symbol.
    flags = self.files.flags(symbol);
  }
  return (
    (flags & (SYM_FLAGS_OBJECT_LITERAL | SYM_FLAGS_TYPE_LITERAL | SYM_FLAGS_ENUM | SYM_FLAGS_VALUE_MODULE)) !== 0 &&
    (flags & SYM_FLAGS_CLASS) === 0 &&
    !hasCallOrConstructSignatures(self, t)
  );
}

/** `isApplicableIndexType(getLiteralTypeFromProperty(prop, ..), key)`. `owner` is the type that has `prop`. */
export function isPropertyApplicableToIndex(self: Checker, owner: TypeId, prop: Pinned<Prop>, key: TypeId): boolean {
  const name = prop.name;
  const isSymbol = check_Atoms(self).isSymbolName(name);
  if (key === TYPE_ID_SYMBOL) return isSymbol;
  if (key === TYPE_ID_STRING) return !isSymbol;
  if (key === TYPE_ID_NUMBER) return !isSymbol && isNumericName(self, name);
  // A name that's a numeric literal in the source is a number, which no template literal type
  // accepts. `neverType`, for a private name, is assignable to every type.
  const literal = keyTypeOfProp(self, owner, prop);
  if (literal !== null) return isAssignable(self, literal, key);
  return true;
}

/** `membersRelatedToIndexInfo` */
function membersRelatedToIndexInfo<REPORT extends Exact<boolean>>(
  self: Checker,
  r: Pinned<Relater>,
  source: TypeId,
  sm: Members,
  key: TypeId,
  expected: TypeId,
  state: u8,
  report: REPORT,
): Ternary {
  let result: Ternary = TERNARY_TRUE;
  const isJsx = sm.resolved.shape.literal === Literalness.JsxAttributes;
  for (const prop of sm.resolved.shape.props) {
    // `isIgnoredJsxProperty`
    if (isJsx && containsChar(check_Atoms(self).bytes(prop.name), ch("-"))) continue;
    if (!isPropertyApplicableToIndex(self, source, prop, key)) continue;
    // An optional property is compared with the index signature by its type when present.
    const declared = typeOfPropAsRead(self, prop, sm.mapper);
    const actual =
      self.p.files.options.exactOptionalPropertyTypes ||
      typeIdIsUndefined(declared) ||
      key === TYPE_ID_NUMBER ||
      (prop.flags & PROP_FLAGS_OPTIONAL) === 0
        ? declared
        : self.typeWithNeUndefined(declared);
    const related = isRelatedToEx(self, r, actual, expected, REC_BOTH, state, report);
    if (!ternaryHolds(related)) {
      if (report) reportError(self, r, 2530, [{ kind: ArgKind.Prop, value: prop }]);
      return TERNARY_FALSE;
    }
    const ref = new Ref<u8>(result);
    ref.value = ternaryBitandAssign(ref.value, related);
    result = ref.value;
  }
  for (const info of structured(self, sm).indexInfos()) {
    if (info.key === key || isApplicableIndexType(self, info.key, key)) {
      const actual = instantiate(self, info.value, sm.mapper);
      const source = info.key;
      const related = indexInfoRelatedTo(self, r, [source, actual], [key, expected], state, report);
      if (!ternaryHolds(related)) return TERNARY_FALSE;
      const ref = new Ref<u8>(result);
      ref.value = ternaryBitandAssign(ref.value, related);
      result = ref.value;
    }
  }
  return result;
}

/** `templateLiteralTypesDefinitelyUnrelated`: they start or end differently. */
function templatesDefinitelyUnrelated(self: Checker, source: Lasting<SemaAtom[]>, target: Lasting<SemaAtom[]>): boolean {
  const atoms = check_Atoms(self);
  const ss = atoms.bytes(source[0]);
  const ts = atoms.bytes(target[0]);
  const se = atoms.bytes(source[source.length - 1]);
  const te = atoms.bytes(target[target.length - 1]);
  const start = Math.min(ss.length, ts.length);
  const end = Math.min(se.length, te.length);
  return !isSame(cut(ss, 0, start), cut(ts, 0, start)) || !isSame(cut(se, se.length - end), cut(te, te.length - end));
}

/** `isTypeMatchedByTemplateLiteralType`. `compare` is `compareTypes`, reduced to "isn't `TernaryFalse`". */
export function isTypeMatchedByTemplateLiteralType(
  self: Checker,
  source: TypeId,
  texts: Lasting<SemaAtom[]>,
  types: Lasting<TypeId[]>,
  compare: (a: Checker, b: TypeId, c: TypeId) => boolean,
): boolean {
  const inferences = inferTypesFromTemplateLiteralType(self, source, texts, types);
  if (inferences === null) return false;
  const all = inferences.all();
  const count = Math.min(all.length, types.length);
  return allFrom(0, count, i => {
    const inference = all[i];
    const t = types[i];
    return isValidTypeForTemplateLiteralPlaceholder(self, inference, t, compare);
  });
}

/** `inferTypesFromTemplateLiteralType` */
export function inferTypesFromTemplateLiteralType(
  self: Checker,
  source: TypeId,
  texts: Lasting<SemaAtom[]>,
  types: Lasting<TypeId[]>,
): Pinned<Vec<TypeId>> | null {
  const it = check_Data(self, source).it;
  let value: SemaAtom;
  switch (it.kind) {
    case TypeDataKind.StringLit:
      value = it.value;
      break;
    case TypeDataKind.EnumLit:
      if (it.value.kind === EnumValueKind.String) {
        value = it.value.value;
        break;
      }
      return null;
    case TypeDataKind.Template: {
      const st = it.texts;
      const sy = it.types;
      if (isSameList(st, texts, (x, y) => x === y)) {
        const pieces = pinned(roomy<u32>(sy.length));
        const count = Math.min(sy.length, types.length);
        for (let i = 0; i < count; i++) {
          const s = sy[i];
          const t = types[i];
          const sb = constraintOrSelf(self, s);
          const tb = constraintOrSelf(self, t);
          // An `infer` in a template represents a substring, even though it doesn't
          // declare such a constraint.
          const tb2 = tb === TYPE_ID_UNKNOWN ? TYPE_ID_STRING : tb;
          let typeId: TypeId;
          if (isAssignable(self, sb, tb2) || isAny(self, s) || isEveryTypeOfKind(self, s, STRING_LIKE)) {
            typeId = s;
          } else {
            const empty = check_Atoms(self).intern(NOTHING);
            typeId = templateType(self, [empty, empty], [s]);
          }
          pieces.push(typeId);
        }
        return pieces;
      }
      const st2 = it.texts;
      const sy2 = it.types;
      // `TypeFlagsStringLiteral`, which a string enum member has too.
      return inferFromLiteralPartsToTemplateLiteral(self, st2, sy2, texts);
    }
    default:
      return null;
  }
  return inferFromLiteralPartsToTemplateLiteral(self, [value], [], texts);
}

/** `isMemberOfStringMapping` */
function isMemberOfStringMapping(self: Checker, source: TypeId, target: TypeId): boolean {
  const it = check_Data(self, target).it;
  if (isAny(self, target)) return true;
  if ((it.kind === TypeDataKind.Intrinsic && it.value === Intrinsic.String) || it.kind === TypeDataKind.Template)
    return isAssignable(self, source, target);
  if (it.kind === TypeDataKind.StringMapping) {
    // Applying the same string mappings leaves it unchanged, and it's related to the type that's mapped.
    const [mapped, inner]: [TypeId, TypeId] = applyTargetStringMappingToSource(self, source, target);
    return mapped === source && isMemberOfStringMapping(self, source, inner);
  }
  return false;
}

function applyTargetStringMappingToSource(self: Checker, source: TypeId, target: TypeId): [TypeId, TypeId] {
  const targetData = check_Data(self, target);
  if (targetData.it.kind !== TypeDataKind.StringMapping) return [source, target];
  const kind = targetData.it.what;
  const [source2, inner]: [TypeId, TypeId] = applyTargetStringMappingToSource(self, source, targetData.it.ty);
  return [stringMapping(self, kind, source2), inner];
}

/** `inferFromLiteralPartsToTemplateLiteral` */
function inferFromLiteralPartsToTemplateLiteral(
  self: Checker,
  texts: Lasting<SemaAtom[]>,
  types: Lasting<TypeId[]>,
  targetTexts: Lasting<SemaAtom[]>,
): Pinned<Vec<TypeId>> | null {
  const atoms = check_Atoms(self);
  const lastSource = texts.length - 1;
  const lastTarget = targetTexts.length - 1;
  const start = atoms.bytes(texts[0]);
  const end = atoms.bytes(texts[lastSource]);
  const targetStart = atoms.bytes(targetTexts[0]);
  const targetEnd = atoms.bytes(targetTexts[lastTarget]);
  if (
    (lastSource === 0 && start.length < targetStart.length + targetEnd.length) ||
    !startsWith(start, targetStart) ||
    !endsWith(end, targetEnd)
  )
    return null;
  const remainingEnd = cut(end, 0, end.length - targetEnd.length);
  // (from segment, from position, to segment, to position)
  const spans = pinned(roomy<[usize, usize, usize, usize]>(lastTarget));
  const pos = targetStart.length;
  let seg: usize = 0;
  let pos2: usize = pos;
  const to = Math.max(lastTarget, 1);
  for (let i = 1; i < to; i++) {
    const delimiter = targetTexts[i];
    const atomsDelimiter = atoms.bytes(delimiter);
    let s: usize;
    let p: usize;
    if (atomsDelimiter.length !== 0) {
      let s2: usize = seg;
      let p2: usize = pos2;
      for (;;) {
        const index = s2;
        const text = index < lastSource ? atoms.bytes(texts[index]) : remainingEnd;
        if (p2 <= text.length) {
          const rest = cut(text, p2);
          const index = indexOf(rest, atomsDelimiter);
          if (index !== null) {
            p2 += index;
            break;
          }
        }
        s2++;
        if (s2 === texts.length) return null;
        p2 = 0;
      }
      s = s2;
      p = p2;
    } else {
      if (pos2 < (seg < lastSource ? atoms.bytes(texts[seg]) : remainingEnd).length) {
        const firstByte = (seg < lastSource ? atoms.bytes(texts[seg]) : remainingEnd)[pos2];
        s = seg;
        p = pos2 + wtf8ByteSequenceLength(firstByte);
      } else if (seg < lastSource) {
        s = seg + 1;
        p = 0;
      } else {
        return null;
      }
    }
    spans.push([seg, pos2, s, p]);
    seg = s;
    pos2 = p + atomsDelimiter.length;
  }
  spans.push([seg, pos2, lastSource, (lastSource < lastSource ? atoms.bytes(texts[lastSource]) : remainingEnd).length]);
  const pieces = pinned(roomy<u32>(spans.length));
  const all = spans.all();
  for (const [from, at, to, until] of all) {
    if (from === to) {
      const all = from < lastSource ? atoms.bytes(texts[from]) : remainingEnd;
      if (!(at <= until && until <= all.length)) return null;
      const text = cut(all, at, until);
      let literal: SemaAtom;
      if (indexOfChar(text, 237) !== null) {
        const combined = pinned(Buf.of(text));
        combineSurrogatePairs(combined);
        literal = atoms.intern(combined.bytes());
      } else {
        literal = atoms.intern(text);
      }
      pieces.push(stringLiteral(self, literal, false));
      continue;
    }
    const pieceTexts = pinned(roomy<u32>(to - from + 1));
    const atomsAll = atoms.bytes(texts[from]);
    if (at > atomsAll.length) return null;
    pieceTexts.push(atoms.intern(cut(atomsAll, at)));
    pieceTexts.add(subarray(texts, from + 1, to));
    const all2 = to < lastSource ? atoms.bytes(texts[to]) : remainingEnd;
    if (until > all2.length) return null;
    pieceTexts.push(atoms.intern(cut(all2, 0, until)));
    pieces.push(templateType(self, pieceTexts.all(), subarray(types, from, to)));
  }
  return pieces;
}

function constraintOrSelf(self: Checker, ty: TypeId): TypeId {
  "use inline";
  if (isDeferred(self, ty)) return baseConstraint(self, ty);
  return baseConstraintOrType(self, ty);
}

/** `isValidTypeForTemplateLiteralPlaceholder` */
function isValidTypeForTemplateLiteralPlaceholder(
  self: Checker,
  piece: TypeId,
  hole: TypeId,
  compare: (a: Checker, b: TypeId, c: TypeId) => boolean,
): boolean {
  const holeData = check_Data(self, hole);
  if (holeData.it.kind === TypeDataKind.Intersection) {
    const parts = holeData.it.value;
    return parts.every(x => x === TYPE_ID_EMPTY_TYPE_LITERAL || isValidTypeForTemplateLiteralPlaceholder(self, piece, x, compare));
  }
  if (hole === TYPE_ID_STRING || compare(self, piece, hole)) return true;
  const pieceData = check_Data(self, piece);
  if (pieceData.it.kind === TypeDataKind.StringLit) {
    const value = pieceData.it.value;
    const text = check_Atoms(self).bytes(value);
    const it = check_Data(self, hole).it;
    switch (it.kind) {
      case TypeDataKind.Intrinsic:
        if (it.value === Intrinsic.Number) return isValidNumberString(text);
        if (it.value === Intrinsic.BigInt) return isValidBigintString(text);
        break;
      case TypeDataKind.BoolLit:
        return isSame(text, it.value ? letters("true") : letters("false"));
    }
    if (typeIdIsUndefined(hole)) return isText(text, "undefined");
    if (typeIdIsNull(hole)) return isText(text, "null");
    // A string mapping or a template literal type that it's a member of accepts it
    // as is, which was checked above.
    return false;
  }
  if (pieceData.it.kind === TypeDataKind.Template) {
    const texts = pieceData.it.texts;
    const types = pieceData.it.types;
    return texts.length === 2 && texts.every(x => check_Atoms(self).bytes(x).length === 0) && compare(self, types[0], hole);
  }
  return false;
}

/**
 * The test in `constructorVisibilitiesAreCompatible`. `source` and `target` are
 * `sourceAccessibility` and `targetAccessibility`.
 */
function areAccessibilitiesCompatible(source: Flags, target: Flags): boolean {
  "use inline";
  return (
    target === FLAGS_PRIVATE || (target === FLAGS_PROTECTED && source !== FLAGS_PRIVATE) || (target !== FLAGS_PROTECTED && source === 0)
  );
}

/**
 * `getStartElementCount(t, ElementFlagsNonRest)`. `flags` are those of the elements of `t`.
 * `arity` is the result if none of them is a rest element.
 */
function nonRestStartElementCount(flags: Lasting<Wide[]>, arity: usize): usize {
  "use inline";
  return positionFrom(0, flags.length, i => flags[i].and(ELEM_FLAGS_REST).equals(ELEM_FLAGS_REST)) ?? arity;
}

/** `getEndElementCount(t, ElementFlagsNonRest)`. See `nonRestStartElementCount`. */
function nonRestEndElementCount(flags: Lasting<Wide[]>, arity: usize): usize {
  let found: usize | null = null;
  let count = 0;
  for (let i = flags.length - 1; i >= 0; i--) {
    if (flags[i].and(ELEM_FLAGS_REST).equals(ELEM_FLAGS_REST)) {
      found = count;
      break;
    }
    count++;
  }
  return found ?? arity;
}

/**
 * `forEachProperty`: a property of an intersection represents the constituents' properties, and
 * any other property represents itself.
 */
export function forEachProperty(prop: Pinned<Prop>, callback: (a: Pinned<Prop>) => void): void {
  "use inline";
  const source = prop.source;
  if (source.kind === PropSourceKind.Intersected) {
    const parts = source.second;
    for (const part of parts) forEachProperty(part, callback);
    return;
  }
  callback(prop);
}

/** `isValidNumberString(s, false)`: `Number(s)` is a finite number. */
function isValidNumberString(s: Bytes): boolean {
  "use inline";
  return s.length !== 0 && numberIsFinite(+numberFromString(s));
}

/** `jsnum.FromString`: `Number(s)`. */
export function numberFromString(s: Bytes): number {
  if (!isUtf8(s)) return floatOf(0x7ff8000000000000n);
  const s2 = latin1(s);
  // `isStrWhiteSpace`: NEL is white space to Rust but not to JavaScript, and the byte order mark
  // is the other way around.
  const holds = (c: u32): boolean => (isWhitespaceChar(c) && c !== 133) || c === 65279;
  const s3 = withoutTrailingThat(withoutLeadingThat(s2, holds), holds);
  if (s3 === "") return 0;
  if (s3 === "Infinity" || s3 === "+Infinity") return floatOf(0x7ff0000000000000n);
  if (s3 === "-Infinity") return floatOf(0xfff0000000000000n);
  const to = s3.length;
  if (2 <= to && isCharBoundary(s3, 2) && isCharBoundary(s3, to)) {
    const digits = s3.slice(2, to);
    if (s3.charCodeAt(0) === ch("0")) {
      const charCodeAt = s3.charCodeAt(1) | 32;
      let radix: u32;
      switch (charCodeAt) {
        case ch("x"):
          radix = 16;
          break;
        case ch("o"):
          radix = 8;
          break;
        case ch("b"):
          radix = 2;
          break;
        default:
          radix = 0;
      }
      if (radix !== 0) {
        let sum: number | null = 0;
        for (let next: usize = 0; next < digits.length;) {
          const found = charIn(digits, next);
          next = next + found[1];
          if (sum === null) break;
          const c = found[0];
          const digit = toDigit(c, radix);
          sum = digit !== null ? sum * radix + digit : null;
        }
        return sum !== null && digits !== "" ? sum : floatOf(0x7ff8000000000000n);
      }
    }
  }
  // `parse_f64` accepts other spellings of infinity and of NaN.
  const unsigned = stripPrefixOfText(s3, firstIf(s3, [ch("-"), ch("+")])) ?? s3;
  if (
    !chars(unsigned.slice(0, 4))
      .slice(0, 1)
      .some(c => isAsciiDigit(c) || c === ch("."))
  )
    return floatOf(0x7ff8000000000000n);
  return fmtParseF64(bytesNear(s3)) ?? floatOf(0x7ff8000000000000n);
}

/**
 * `isValidBigIntString(s, false)`: with an `n` appended, `s` scans as a bigint literal without
 * separators, optionally after a `-`.
 */
function isValidBigintString(s: Bytes): boolean {
  // `Scan` continues to the next token after U+0085, U+2028 and U+2029 even with `skipTrivia` off.
  const s2 = nextToken(s);
  const rest = stripPrefix(s2, "-");
  const digits = rest !== null ? nextToken(rest) : s2;
  if (digits.length === 0) return false;
  if (digits.length === 1 && digits[0] === ch("0")) return true;
  if (digits.length >= 2 && digits[0] === ch("0")) {
    const prefix = digits[1];
    const digits2 = cut(digits, 2);
    const x = prefix | 32;
    let radix: u32;
    switch (x) {
      case ch("x"):
        radix = 16;
        break;
      case ch("o"):
        radix = 8;
        break;
      case ch("b"):
        radix = 2;
        break;
      default:
        // A decimal literal doesn't start with a zero.
        return false;
    }
    return digits2.length !== 0 && digits2.every(x => isDigit(x, radix));
  }
  return digits.every(x => isAsciiDigit(x));
}

function nextToken(s: Bytes): Bytes {
  for (;;) {
    if (!(
      (s.length >= 2 && s[0] === 194 && s[1] === 133) ||
      (s.length >= 3 && s[0] === 226 && s[1] === 128 && (s[2] === 168 || s[2] === 169))
    ))
      break;
    const rest =
      s.length >= 2 && s[0] === 194 && s[1] === 133
        ? cut(s, 2)
        : s.length >= 3 && s[0] === 226 && s[1] === 128 && (s[2] === 168 || s[2] === 169)
          ? cut(s, 3)
          : unreachable();
    s = rest;
  }
  return s;
}

export class OfRelateKey {
  static hashOne(self: Key): u64 {
    "use inline";
    return self.hashOne();
  }

  static eq(self: Key, other: Key): boolean {
    "use inline";
    return self.eq(other);
  }

  static isBound(relateKey: Key, own: Pinned<OwnStore>): boolean {
    "use inline";
    return relateKey.isBound(own);
  }

  static isOfVisitedFile(self: Key, own: Pinned<OwnStore>): boolean {
    "use inline";
    return isOfVisitedFile2<Key>(self, own, ownVisit);
  }

  static clone(self: Key): Key {
    "use inline";
    return self.clone();
  }

  static isLocal(relateKey: Key): boolean {
    "use inline";
    return relateKey.isLocal();
  }

  static window(relateKey: Key): UtilWindow {
    "use inline";
    return relateKey.window();
  }

  static hash(relateKey: Key, state: Pinned<FxHasher>): void {
    "use inline";
    return relateKey.hash2(state);
  }
}
