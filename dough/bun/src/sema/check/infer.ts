"use on demand";
"use among threads";
import { stripPrefix } from "../../../rust/buf.ts";
import { type Bytes, isAsciiDigit, isSame, isText, startsWithText } from "../../../rust/bytes.ts";
import { Ref, USIZE_MAX, holdsFor, isSomeAnd, unreachable } from "../../../rust/core.ts";
import { numberIsFinite } from "../../../rust/formatting.ts";
import { saturatingAddU32 } from "../../../rust/integers.ts";
import { allFrom, anyFrom, positionFrom } from "../../../rust/lists.ts";
import { Records, recordsMade, recordsOver } from "../../../rust/records.ts";
import { Vec, filled, isSameList, pinned, roomy, vecCopied, vecOf } from "../../../rust/vec.ts";
import { Wide } from "../../../rust/wide.ts";
import { bitOf, copyOver, floatOf, letters, subarray, u64, wrapU64 } from "dough";
import {
  checkerUnion,
  equalsSymbolAtLocation,
  filter,
  getWidenedType,
  intersection,
  isConstTypeVariable,
  isObjectLiteralType,
  maybeTypeOfKind,
  symbolOfType,
  unionReduced,
  unionUnreduced,
} from "../../ahead.ts";
import { elemFlagssEq, u32Hash } from "../../common/answers.ts";
import { OfTypesTypeIdAndTypesTypeId, OfVecTypesTypeId } from "../../common/manuals.ts";
import { OF_TEXT_TABLE } from "../../common/tables.ts";
import { type Cow, CowKind, cowDeref } from "../../model/alloc/borrow.ts";
import { Held } from "../../model/held.ts";
import { type FxHasher, fxBuildHasherBuildHasher } from "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import { OfU32, ReadonlyArray, type SemaAtom, atomIsSome } from "../atom.ts";
import {
  type Decl,
  DeclKind,
  FnOwnerKind,
  SYM_FLAGS_CLASS,
  SYM_FLAGS_FUNCTION,
  SYM_FLAGS_METHOD,
  SYM_FLAGS_OBJECT_LITERAL,
  SYM_FLAGS_TYPE_LITERAL,
  ScopeKindTag,
} from "../bind/index.ts";
import { aliasOfType, aliasSymbolOfType, checkerOrigin, sameAlias, storedAlias } from "./alias.ts";
import { isUnderStrictFunctionTypes as compiledFileIsUnderStrictFunctionTypes } from "./aot/compiled-file.ts";
import { declaredSig, isContextSensitive } from "./call.ts";
import { assignedContextualSignature, contextualType as contextContextualType, takesContext } from "./context.ts";
import {
  constraintOfTypeParam,
  defaultOfTypeParam,
  hasTypeParameterDefault,
  noteParameterTypesResolved,
  paramTypeAt,
  requestTypeOfRestParameter,
  sigDecl,
  sigParams,
  sigParamsUpTo,
  sigPredicate,
  sigReturn,
  sigThisType,
  sigTypeParams,
} from "./decl.ts";
import { reducedApparentType } from "./errors-access.ts";
import type { SymbolAtLocation } from "./errors-small.ts";
import type { Checker } from "./flow.ts";
import {
  CONTEXT_FLAGS_NO_CONSTRAINTS,
  arrayElement,
  arrayOf,
  atoms,
  baseOfLiteral,
  beginScope,
  checkerBound,
  checkerFlags,
  checkerHir,
  checkerIsBoolean,
  checkerListOf,
  checkerTypes,
  cuts,
  data,
  endScopeByCounters,
  hasTypeVariables,
  intern,
  interruptions,
  isAny,
  isArray,
  isArrayOrTuple,
  isEveryTypeUnit,
  isObjectType,
  isReferenceToGlobal,
  isStackLow,
  isTuple,
  isUnion,
  isUnit,
  numberLiteral,
  parts as check_Parts,
  readonlyArrayOf,
  regular,
  removeMissingOrUndefinedType,
  synth,
  treesOfAnyFile,
  tuple,
  widenLiteral,
  withFreshness,
} from "./index.ts";
import { inferenceDisturbances, marksOfArgumentWalk } from "./infer-traces.ts";
import { instantiate, instantiateSig, mapperFrom, normalizedTuple } from "./instantiate.ts";
import { stringLiteralValue } from "./jsx.ts";
import {
  indexedAccess,
  isGenericMappedType,
  keyTypeOfName,
  keyTypeOfProp,
  keyof,
  mappedDecl,
  nameTypeOfCopy,
  stringMapping,
} from "./mapped.ts";
import { ThrownTaskOpen } from "./records.ts";
import {
  DerivedSig,
  apparentTypeOfIntersection,
  baseConstraintOf,
  checkerNormalized,
  checkerSimplified,
  condFalse,
  condPiece,
  condTrue,
  constraintOf,
  defaultConstraintOfConditional,
  derivedSig,
  distributeIndexOverObjectType,
  effectiveRestType,
  erasedSig,
  fixedLength,
  hasPrimitiveFlag,
  inferTypesFromTemplateLiteralType,
  inheritedOf,
  isAssignable,
  isDeeplyNestedType,
  isIdentical,
  isInstantiable,
  isMutableArrayOrTuple,
  isObjectTypeWithInferableIndex,
  isPropertyApplicableToIndex,
  isStrictSubtype,
  isSubtype,
  isTypeMatchedByTemplateLiteralType,
  mappedKeys,
  mappedNameType,
  mappedOptionalModifier,
  mappedOrigin,
  mappedTemplate,
  mappedTypeParam,
  minArgumentCount as relateMinArgumentCount,
  minLength,
  noteInferredByVariances,
  numberFromString,
  parameterCount,
  propertyAmong,
  propertyInType,
  reducedApparentTypeAsObject,
  typeOfPropAsRead,
  typeOfPropWithMissing,
  variancesOf,
  withOwnTypeParams,
} from "./relate.ts";
import {
  type Members,
  actualTypeVariable,
  apparentType,
  applicableIndexInfo,
  checkerMembers,
  copyOf,
  declaredProperties,
  getNamedMembers,
  getPropertyOfType,
  isApplicableIndexType,
  isNoInfer,
  isStaticPrivateName,
  nameFlagOfCopy,
  numberName,
  outerMapperOfSig,
  reduced,
  signatures,
  structured,
  structuredMembers,
  substitutionIntersection,
  typeArguments,
  typeOfProp,
  typeWithThisArgument,
} from "./shape.ts";
import { isMappedType, isPlainObjectType } from "./shortcuts.ts";
import { type Stored, newStored, storedHeldBack } from "./task.ts";
import { type AliasId, type ExprId, type FnId, FnKind, MappedModifier, type TypeNodeId, exprIdIsSome } from "../hir.ts";
import type { FileId, Sym } from "../program.ts";
import {
  BIGINT,
  BIGINT_LIKE,
  BIGINT_LITERAL,
  BOOLEAN,
  BOOLEAN_LITERAL,
  CONDITIONAL,
  ELEM_FLAGS_OPTIONAL,
  ELEM_FLAGS_REQUIRED,
  ELEM_FLAGS_REST,
  ELEM_FLAGS_VARIADIC,
  ENUM,
  ENUM_LITERAL,
  EnumValueKind,
  INDEX,
  INDEXED_ACCESS,
  INSTANTIABLE,
  IndexInfo,
  LABELED_DECLARATION_NONE,
  LabeledDeclaration,
  Literalness,
  MAPPER_ID_IDENTITY,
  type MapperId,
  NULL,
  NUMBER,
  NUMBER_LIKE,
  NUMBER_LITERAL,
  OBJECT,
  OBJECT_FLAGS_COULD_CONTAIN_TYPE_VARIABLES,
  OBJECT_FLAGS_HAS_OTHER_INSTANTIATION,
  OBJECT_FLAGS_HAS_REVERSE_MAPPED,
  OBJECT_FLAGS_MAY_BE_REDUCED,
  OBJECT_FLAGS_NON_INFERRABLE_BY_ALIAS,
  OBJECT_FLAGS_NON_INFERRABLE_TYPE,
  OfTypesTypeId,
  OriginKind,
  PRIMITIVE,
  PROP_FLAGS_OPTIONAL,
  PROP_FLAGS_READONLY,
  PROP_FLAGS_READ_PARTIAL,
  PROP_FLAGS_STRING_NAME,
  PROP_FLAGS_WRITE_PARTIAL,
  Prop,
  type PropFlags,
  type PropSource,
  PropSourceKind,
  STRING,
  STRING_LITERAL,
  STRING_MAPPING,
  SUBSTITUTION,
  Shape,
  SigDataKind,
  type SigId,
  type SigParam,
  TEMPLATE_LITERAL,
  TYPE_ID_ANY,
  TYPE_ID_BLANK,
  TYPE_ID_BOOLEAN,
  TYPE_ID_EMPTY_OBJECT,
  TYPE_ID_ERROR,
  TYPE_ID_FALSE,
  TYPE_ID_MISSING,
  TYPE_ID_NEVER,
  TYPE_ID_NON_INFERRABLE_ANY,
  TYPE_ID_NUMBER,
  TYPE_ID_SILENT_NEVER,
  TYPE_ID_STRING,
  TYPE_ID_SYMBOL,
  TYPE_ID_TRUE,
  TYPE_ID_UNKNOWN,
  TYPE_ID_WILDCARD,
  type TypeArguments,
  TypeArgumentsKind,
  TypeDataKind,
  type TypeId,
  UNDEFINED,
  UNION_OR_INTERSECTION,
  UnionOriginKind,
  elemFlagsLabeledDeclaration,
  elemFlagsWithLabel,
  getBitsOfTypeData,
  getFileOfTypeData,
  getFirstOfOrigin,
  getNodeOfTypeData,
  getOriginOfTypeData,
  getSecondOfOrigin,
  getValueOfEnumValue_2,
  getValueOfTypeData_2,
  literalnessIsOfPattern,
  typeIdIsNever,
  typeIdIsNull,
  typeIdIsUndefined,
  typeIdPlain,
} from "../types.ts";
import { listDeref, listIntoVec } from "../util.ts";

/** From this many pairs on, `Inference.visited` is searched through `Inference.visitedIndex`. */
const VISITED_INDEX_FROM: usize = 16;

/**
 * A walk that has made this many `inferTypes` calls starts to remember its walks between type arguments. See
 * `Checker.inferFromTypeArgumentsOnce`. The number only decides which walks pay for the bookkeeping, never a
 * result.
 */
const REPEATED_ARGUMENT_WALKS_FROM: u32 = 0x100;

/**
 * A walk between the type arguments of two types, with everything it reads from the `Inference` apart from `visited`
 * and the infos.
 */
class ArgumentWalk implements Value {
  constructor(
    readonly source: TypeId,
    readonly target: TypeId,
    readonly of: ArgumentsOf,
    readonly priority: u32,
    readonly depth: u32,
    readonly propagated: TypeId | null,
    readonly contra: boolean,
    readonly bivariant: boolean,
  ) {}

  eq(other: ArgumentWalk): boolean {
    return this.equals(other);
  }

  hash(other: Pinned<FxHasher>): void {
    this.hash2(other);
  }

  hashOne(): u64 {
    "use inline";
    const state = fxBuildHasherBuildHasher();
    this.hash2(state);
    return state.finish();
  }

  equals(argumentWalk: ArgumentWalk): boolean {
    return (
      this.source === argumentWalk.source &&
      this.target === argumentWalk.target &&
      this.of === argumentWalk.of &&
      this.priority === argumentWalk.priority &&
      this.depth === argumentWalk.depth &&
      this.propagated === argumentWalk.propagated &&
      this.contra === argumentWalk.contra &&
      this.bivariant === argumentWalk.bivariant
    );
  }

  hash2(state: Pinned<FxHasher>): void {
    u32Hash(this.source, state);
    u32Hash(this.target, state);
    argumentsOfHash(this.of, state);
    state.writeU32(this.priority);
    state.writeU32(this.depth);
    const propagated = this.propagated;
    state.writeIsize(bitOf(propagated !== null));
    if (propagated !== null) u32Hash(propagated, state);
    state.writeU8(bitOf(this.contra));
    state.writeU8(bitOf(this.bivariant));
  }
}

function argumentsOfHash(self: ArgumentsOf, state: Pinned<FxHasher>): void {
  state.writeIsize(self);
}

/**
 * Whose type arguments a walk is between. `inferFromTypes` looks for a common alias first, and it may reduce the
 * source and the target before it gets to the other two. So one pair of types can arrive as two of these.
 */
const enum ArgumentsOf {
  Alias,
  Reference,
  Tuple,
}

/** See `Checker.inferFromTypeArgumentsOnce`. */
class RepeatedArgumentWalks implements Value {
  constructor(
    /** The walks that changed nothing, each with the `inferencePriority` it produced. */
    readonly priorities: Inline<Pinned<HashMap<ArgumentWalk, i32, typeof OfArgumentWalk>>>,
    /**
     * `Checker.inferenceDisturbances` when they ran. A lookup that misses without starting an evaluation can get
     * another answer after a cycle or a limit (`infer_traces`).
     */
    readonly disturbances: Inline<Lasting<u64[]>, 9>,
  ) {}

  clone(this: Pinned<RepeatedArgumentWalks>): RepeatedArgumentWalks {
    return new RepeatedArgumentWalks(this.priorities.clone(), this.disturbances.slice());
  }

  static default(): RepeatedArgumentWalks {
    "use inline";
    return new RepeatedArgumentWalks(HashMap.default2(OfArgumentWalk), [0n, 0n, 0n, 0n, 0n, 0n, 0n, 0n, 0n]);
  }
}

/**
 * The priority in `Inference.visited` of a pair whose action hasn't returned. `invokeOnce` reads it as
 * `PRIORITY_CIRCULARITY`.
 */
const PRIORITY_IN_PROGRESS: i32 = -0x80000000;

const PRIORITY_NAKED: u32 = 1;

const PRIORITY_SPECULATIVE_TUPLE: u32 = 1 << 1;

const PRIORITY_SUBSTITUTE_SOURCE: u32 = 1 << 2;

const PRIORITY_HOMOMORPHIC: u32 = 1 << 3;

/** The same, from an incomplete source. */
const PRIORITY_PARTIAL_HOMOMORPHIC: u32 = 1 << 4;

const PRIORITY_MAPPED_CONSTRAINT: u32 = 1 << 5;

const PRIORITY_CONTRAVARIANT_CONDITIONAL: u32 = 1 << 6;

export const PRIORITY_RETURN: u32 = 1 << 7;

const PRIORITY_LITERAL_KEYOF: u32 = 1 << 8;

/** A type parameter's constraint isn't considered. */
export const PRIORITY_NO_CONSTRAINTS: u32 = 1 << 9;

/** As under strictFunctionTypes, regardless of the options. */
export const PRIORITY_ALWAYS_STRICT: u32 = 1 << 10;

const PRIORITY_MAX: i32 = 1 << 11;

const PRIORITY_CIRCULARITY: i32 = -1;

/** Candidates found there are alternatives, not attempts at one answer. */
const PRIORITY_IMPLIES_COMBINATION: u32 = PRIORITY_RETURN | PRIORITY_MAPPED_CONSTRAINT | PRIORITY_LITERAL_KEYOF;

/** `InferenceInfo` */
export class Candidate implements Value {
  constructor(
    readonly covariant: Inline<Pinned<Vec<TypeId>>>,
    /** Type argument nesting depth at which each of `covariant` was found. The deepest come first. */
    readonly depths: Inline<Pinned<Vec<u32>>>,
    readonly contravariant: Inline<Pinned<Vec<TypeId>>>,
    /** Candidates of a worse priority are dropped. */
    public priority: u32,
    /** Every inference so far was to the parameter itself, not to something that contains it. */
    public topLevel: boolean,
    public fixed: TypeId | null,
    /** `...args: T`: the number of arguments for it. */
    public impliedArity: usize | null,
    /**
     * `inferredType`: the result of `getInferredType`, cached until something it depends on
     * changes (`clearCachedInferences`). While that's in progress, it's the type before the
     * parameter's constraint is applied.
     */
    public inferred: TypeId | null,
  ) {}

  moved(): Candidate {
    return new Candidate(
      this.covariant.moved(),
      this.depths.moved(),
      this.contravariant.moved(),
      this.priority,
      this.topLevel,
      this.fixed,
      this.impliedArity,
      this.inferred,
    );
  }

  become(this: Pinned<Candidate>, other: Candidate): void {
    this.covariant.become(other.covariant);
    this.depths.become(other.depths);
    this.contravariant.become(other.contravariant);
    this.priority = other.priority;
    this.topLevel = other.topLevel;
    this.fixed = other.fixed;
    this.impliedArity = other.impliedArity;
    this.inferred = other.inferred;
  }

  clone(this: Pinned<Candidate>): Candidate {
    const copy = pinned(Candidate.new());
    copy.copyFrom(this);
    return copy.moved();
  }

  static new(): Candidate {
    return new Candidate(new Vec<u32>(), new Vec<u32>(), new Vec<u32>(), PRIORITY_MAX, /* topLevel */ true, null, null, null);
  }

  reset(this: Pinned<Candidate>): void {
    this.covariant.length = this.depths.length = this.contravariant.length = 0;
    this.priority = PRIORITY_MAX;
    this.topLevel = true;
    this.fixed = this.inferred = null;
    this.impliedArity = null;
  }

  copyFrom(this: Pinned<Candidate>, other: Pinned<Candidate>): void {
    this.reset();
    this.covariant.add(other.covariant.all());
    this.depths.add(other.depths.all());
    this.contravariant.add(other.contravariant.all());
    this.priority = other.priority;
    this.topLevel = other.topLevel;
    this.fixed = other.fixed;
    this.impliedArity = other.impliedArity;
    this.inferred = other.inferred;
  }
}

/** `InferenceContext` and `InferenceState` in one. */
export class Inference implements Value {
  constructor(
    readonly params: Inline<Pinned<Vec<TypeId>>>,
    readonly candidates: Inline<Pinned<Records<Candidate>>>,
    /** The signature the parameters belong to, used to find their occurrences in its return type. */
    public sig: SigId | null,
    public contra: boolean,
    public bivariant: boolean,
    public priority: u32,
    /** The best priority anything was inferred at since it was last reset. */
    public inferencePriority: i32,
    readonly visited: Inline<Pinned<Vec<[TypeId, TypeId, i32]>>>,
    /** The index of each pair in `visited`, once there are `VISITED_INDEX_FROM` of them. */
    readonly visitedIndex: Inline<Pinned<HashMap<[TypeId, TypeId], u32, typeof OfTypesTypeIdAndTypesTypeId>>>,
    /** Number of `invokeOnce` calls that found their pair in progress. */
    public unfinishedHits: u32,
    /** `null` outside a walk and in a short one. */
    public repeatedArgumentWalks: Pinned<RepeatedArgumentWalks> | null,
    /** Each type with its push number. See `isAtLeastAsNew`. */
    readonly sourceStack: Inline<Pinned<Vec<[TypeId, u32]>>>,
    readonly targetStack: Inline<Pinned<Vec<[TypeId, u32]>>>,
    public expanding: u8,
    public depth: u32,
    /**
     * How many times `inferTypes` was called for the walk. See `REPEATED_ARGUMENT_WALKS_FROM`. It
     * never ends a walk, because tsgo has no such limit.
     */
    public calls: u32,
    /** The walk has reached a signature for which `isSigOfContextSensitiveFunction` is true. */
    public hasReachedContextualFunction: boolean,
    /** The parameter type an inference started from. */
    public originalTarget: TypeId,
    /**
     * `InferenceFlagsAnyDefault`: the call is in a JavaScript file, where a parameter without
     * inferences is `any`.
     */
    public anyDefault: boolean,
    /**
     * The mapper for the outer type parameters of the source signature. Its own type parameters
     * that aren't clones aren't instantiated with it, so their constraints have to be instantiated
     * through this.
     */
    public sourceOuterMapper: MapperId,
    /**
     * Without a signature, for `infer`: the mapper for the outer type parameters of the
     * conditional type. The constraints of the parameters may mention them.
     */
    public conditionalOuterMapper: MapperId,
    /** `propagationType` */
    public propagated: TypeId | null,
    /**
     * `returnMapper`, stored as the context whose `mapper` it is, so nothing is inferred until
     * something is mapped. `null` is nil.
     */
    public returnContext: Pinned<Inference> | null,
    /** The clone that `createOuterReturnMapper` creates, once. */
    public outerReturnContext: Pinned<Inference> | null,
    /** `InferenceFlagsNoDefault` */
    public noDefault: boolean,
    /** `InferenceFlagsSkippedGenericFunction` */
    public skippedGenericFunction: boolean,
    /** `inferredTypeParameters` */
    readonly inferredTypeParams: Inline<Pinned<Vec<TypeId>>>,
    /** `intraExpressionInferenceSites` */
    readonly intraExpressionInferenceSites: Inline<Pinned<Vec<[FileId, ExprId, TypeId]>>>,
  ) {}

  clone(this: Pinned<Inference>): Inference {
    const repeatedArgumentWalks: Pinned<RepeatedArgumentWalks> | null = this.repeatedArgumentWalks;
    const returnContext: Pinned<Inference> | null = this.returnContext;
    const outerReturnContext: Pinned<Inference> | null = this.outerReturnContext;
    return new Inference(
      this.params.clone(),
      recordsOver(recordsMade(this.candidates.length, i => pinned(this.candidates.room[i].clone()))),
      this.sig,
      this.contra,
      this.bivariant,
      this.priority,
      this.inferencePriority,
      this.visited.clone(),
      this.visitedIndex.clone(),
      this.unfinishedHits,
      repeatedArgumentWalks !== null ? repeatedArgumentWalks.clone() : null,
      this.sourceStack.clone(),
      this.targetStack.clone(),
      this.expanding,
      this.depth,
      this.calls,
      this.hasReachedContextualFunction,
      this.originalTarget,
      this.anyDefault,
      this.sourceOuterMapper,
      this.conditionalOuterMapper,
      this.propagated,
      returnContext !== null ? returnContext.clone() : null,
      outerReturnContext !== null ? outerReturnContext.clone() : null,
      this.noDefault,
      this.skippedGenericFunction,
      this.inferredTypeParams.clone(),
      this.intraExpressionInferenceSites.clone(),
    );
  }

  static empty(): Pinned<Inference> {
    return new Inference(
      /* params */ new Vec<u32>(),
      /* candidates */ new Records<Candidate>(),
      /* sig */ null,
      /* contra */ false,
      /* bivariant */ false,
      /* priority */ 0,
      /* inferencePriority */ PRIORITY_MAX,
      /* visited */ new Vec<[u32, u32, i32]>(),
      /* visitedIndex */ HashMap.default2(OfTypesTypeIdAndTypesTypeId),
      /* unfinishedHits */ 0,
      /* repeatedArgumentWalks */ null,
      /* sourceStack */ new Vec<[u32, u32]>(),
      /* targetStack */ new Vec<[u32, u32]>(),
      /* expanding */ 0,
      /* depth */ 0,
      /* calls */ 0,
      /* hasReachedContextualFunction */ false,
      /* originalTarget */ TYPE_ID_NEVER,
      /* anyDefault */ false,
      /* sourceOuterMapper */ MAPPER_ID_IDENTITY,
      /* conditionalOuterMapper */ MAPPER_ID_IDENTITY,
      /* propagated */ null,
      /* returnContext */ null,
      /* outerReturnContext */ null,
      /* noDefault */ false,
      /* skippedGenericFunction */ false,
      /* inferredTypeParams */ new Vec<u32>(),
      /* intraExpressionInferenceSites */ new Vec<[u32, u32, u32]>(),
    );
  }

  addParam(this: Pinned<Inference>, param: TypeId): Pinned<Candidate> {
    this.params.push(param);
    return this.candidates.pushAgain(Candidate.new, it => it.reset());
  }

  /**
   * Resets it to what `empty` returns, but for the room that its lists have.
   */
  resetToEmpty(this: Pinned<Inference>): void {
    const { params, candidates, visited, visitedIndex, sourceStack, targetStack, inferredTypeParams, intraExpressionInferenceSites } = this;
    params.length = 0;
    candidates.length = 0;
    visited.length = 0;
    visitedIndex.clear();
    this.repeatedArgumentWalks = null;
    this.unfinishedHits = 0;
    sourceStack.length = 0;
    targetStack.length = 0;
    inferredTypeParams.length = 0;
    intraExpressionInferenceSites.length = 0;
    this.sig = null;
    this.propagated = null;
    this.returnContext = null;
    this.outerReturnContext = null;
    this.contra = false;
    this.bivariant = false;
    this.hasReachedContextualFunction = false;
    this.anyDefault = false;
    this.noDefault = false;
    this.skippedGenericFunction = false;
    this.priority = 0;
    this.inferencePriority = PRIORITY_MAX;
    this.expanding = 0;
    this.depth = 0;
    this.calls = 0;
    this.originalTarget = TYPE_ID_NEVER;
    this.sourceOuterMapper = MAPPER_ID_IDENTITY;
    this.conditionalOuterMapper = MAPPER_ID_IDENTITY;
  }

  /** `clearCachedInferences` */
  clearCachedInferences(this: Pinned<Inference>): void {
    "use inline";
    for (const candidate of this.candidates.all()) candidate.inferred = null;
  }

  /** `getInferenceInfoForType` */
  indexOf(this: Pinned<Inference>, ty: TypeId): usize | null {
    "use inline";
    const all = this.params.all();
    return positionFrom(0, all.length, i => all[i] === ty);
  }
}

/** A context that has no parameters. */
export function spareInference(self: Checker): Pinned<Inference> {
  "use inline";
  return self.spareInferences.length > 0 ? self.spareInferences.pop() : Inference.empty();
}

/** `newInferenceContext`. Hand it to `recycleInference` when it's done with. */
export function newInference(self: Checker, params: Lasting<TypeId[]>, sig: SigId | null): Pinned<Inference> {
  const n = spareInference(self);
  n.sig = sig;
  for (const param of params) n.addParam(param);
  return n;
}

/** Nothing refers to `n` any more. */
export function recycleInference(self: Checker, n: Pinned<Inference> | null): void {
  if (n === null) return;
  recycleInference(self, n.returnContext);
  recycleInference(self, n.outerReturnContext);
  if (n.visited.room.length > MAX_RECYCLED_VISITS) return;
  n.resetToEmpty();
  self.spareInferences.push(n);
}

const MAX_RECYCLED_VISITS: usize = 0x400;

/** Infers `params` from `source` to `target`. For `infer` in conditional types. */
export function inferFromTypes(
  self: Checker,
  params: Lasting<TypeId[]>,
  source: TypeId,
  target: TypeId,
  conditionalOuterMapper: MapperId,
): Vec<TypeId> {
  "use inline";
  return inferFromTypesComparing(self, params, source, target, conditionalOuterMapper, (c, s, t) => isAssignable(c, s, t));
}

export function inferFromTypesComparing(
  self: Checker,
  params: Lasting<TypeId[]>,
  source: TypeId,
  target: TypeId,
  conditionalOuterMapper: MapperId,
  compare: (a: Checker, b: TypeId, c: TypeId) => boolean,
): Vec<TypeId> {
  const inference = newInference(self, params, null);
  inference.conditionalOuterMapper = conditionalOuterMapper;
  infer(self, inference, source, target, PRIORITY_NO_CONSTRAINTS | PRIORITY_ALWAYS_STRICT);
  const end = params.length;
  const all = pinned(new Vec<u32>());
  all.reserve(end);
  for (let i = 0; i < end; i++) all.push(getInferredTypeComparing(self, inference, i, false, compare));
  recycleInference(self, inference);
  return all.moved();
}

/** `inferTypes` */
export function infer(self: Checker, n: Pinned<Inference>, source: TypeId, target: TypeId, priority: u32): void {
  inferEx(self, n, source, target, priority, false);
}

/** `inferTypes`. `contra` means `target` is in a contravariant position. */
function inferEx(self: Checker, n: Pinned<Inference>, source: TypeId, target: TypeId, priority: u32, contra: boolean): void {
  n.priority = priority;
  n.inferencePriority = PRIORITY_MAX;
  n.contra = contra;
  n.bivariant = false;
  n.visited.length = 0;
  if (n.visitedIndex.rows.keys.length !== 0) n.visitedIndex.clear();
  n.unfinishedHits = 0;
  n.repeatedArgumentWalks = null as Pinned<RepeatedArgumentWalks> | null;
  n.sourceStack.length = 0;
  n.targetStack.length = 0;
  n.expanding = 0;
  n.depth = 0;
  n.calls = 0;
  n.hasReachedContextualFunction = false;
  n.originalTarget = target;
  // Fast path: `n.priority` only grows during inference and a candidate with a worse priority than the existing inference is
  // discarded, so nothing can be recorded. Limited to `InferencePriorityReturnType`: at other priorities inference can still
  // clear `topLevel`.
  if ((priority & PRIORITY_RETURN) !== 0 && n.candidates.all().every(x => x.fixed !== null || x.priority < priority)) return;
  inferTypes(self, n, source, target);
  // Otherwise every clone of the context would copy it.
  n.repeatedArgumentWalks = null;
}

/** `inferFromTypes` */
function inferTypes(self: Checker, n: Pinned<Inference>, source: TypeId, target: TypeId): void {
  if (!couldContainTypeVariablesInlined(self, target) || isNoInfer(self, target)) return;
  let targetData = data(self, target);
  const storesTargetAlias = storedAlias(self, target) !== null;
  // The wildcard is inferred for every type parameter in `target`.
  if (source === TYPE_ID_WILDCARD) {
    const saved = n.propagated;
    n.propagated = source;
    inferTypes(self, n, target, target);
    n.propagated = saved;
    return;
  }
  let source2: TypeId = source;
  let target2: TypeId = target;
  // The contextual return type may contain unresolved parts where the enclosing calls have no
  // inferences yet.
  if (source2 === TYPE_ID_BLANK && (n.priority & PRIORITY_RETURN) !== 0) return;
  n.calls = saturatingAddU32(n.calls, 1);
  if (isStackLow(self)) return;
  let sourceData: Pinned<Held> = data(self, source2);
  let mayHaveSameAlias: boolean = storesTargetAlias || storedAlias(self, source2) !== null;
  if (!mayHaveSameAlias) {
    const typeNode = typeNodeOfData(self, sourceData);
    mayHaveSameAlias =
      typeNode !== null &&
      isSomeAnd(
        typeNodeOfData(self, targetData),
        typeNodeOfData2 => typeNodeOfData2[0] === typeNode[0] && typeNodeOfData2[1] === typeNode[1],
      );
  }
  // Two instantiations of one alias: infer between the type arguments only. Without type arguments there is nothing to infer.
  if (mayHaveSameAlias) {
    const alias = sameAlias(self, source2, target2);
    if (alias !== null) {
      const [alias2, sources, targets] = alias;
      if (sources.length !== 0) {
        inferFromTypeArgumentsOnce(self, n, source2, target2, ArgumentsOf.Alias, (c, n2) => {
          inferFromTypeArgumentsOf(c, n2, alias2, sources.all(), targets.all());
        });
      }
      return;
    }
  }
  if (source2 === target2) {
    if (sourceData.it.kind === TypeDataKind.Union) {
      for (const t of check_Parts(self, source2)) inferTypes(self, n, t, t);
      return;
    }
    if (sourceData.it.kind === TypeDataKind.Intersection) {
      const parts = sourceData.it.value;
      for (const t of parts) inferTypes(self, n, t, t);
      return;
    }
  }
  const it = targetData.it;
  if (it.kind === TypeDataKind.Union) {
    // `never` is a source like any other, not an empty union.
    const never_ = source2;
    const isNever2 = typeIdIsNever(source2);
    let sources: Cow<Lasting<TypeId[]>, Pinned<Vec<TypeId>>> = {
      kind: CowKind.Borrowed,
      value: isNever2 ? [never_] : check_Parts(self, source2),
    } as Cow<Lasting<TypeId[]>, Pinned<Vec<TypeId>>>;
    let targets: Cow<Lasting<TypeId[]>, Pinned<Vec<TypeId>>> = { kind: CowKind.Borrowed, value: check_Parts(self, target2) } as Cow<
      Lasting<TypeId[]>,
      Pinned<Vec<TypeId>>
    >;
    // Identical members on both sides are matched, then those instantiated from the
    // same generic type or alias.
    const ref = new Ref<Cow<Lasting<TypeId[]>, Pinned<Vec<TypeId>>>>(sources);
    const ref2 = new Ref<Cow<Lasting<TypeId[]>, Pinned<Vec<TypeId>>>>(targets);
    inferFromIdenticalOrBase(self, n, ref, ref2);
    sources = ref.value;
    targets = ref2.value;
    const ref3 = new Ref<Cow<Lasting<TypeId[]>, Pinned<Vec<TypeId>>>>(sources);
    const ref4 = new Ref<Cow<Lasting<TypeId[]>, Pinned<Vec<TypeId>>>>(targets);
    inferFromCloselyMatching(self, n, ref3, ref4);
    sources = ref3.value;
    targets = ref4.value;
    if (cowDeref<u32>(targets).length === 0) return;
    target2 = checkerUnion(self, cowDeref<u32>(targets));
    if (cowDeref<u32>(sources).length === 0) {
      // From `string` to `string | T`: `string` is a better inference for `T` than
      // the constraint of `T`.
      inferWithPriority(self, n, source2, target2, PRIORITY_NAKED);
      return;
    }
    source2 = checkerUnion(self, cowDeref<u32>(sources));
  } else if (it.kind === TypeDataKind.Intersection) {
    const targetParts = it.value;
    const all = targetParts;
    if (
      !all.every(x => isPlainObjectType(self, x) || (isMappedType(self, x) && !isGenericMappedType(self, x))) &&
      !isUnion(self, source2)
    ) {
      // From `string[] & { extra: any }` to `string[] & T`: `{ extra: any }` for `T`. But
      // to `string[] & Iterable<T>` the `string[]` stays, and yields `string` for `T`.
      const sourceOnly = source2;
      const typeIds: Lasting<TypeId[]> = sourceData.it.kind === TypeDataKind.Intersection ? sourceData.it.value : [sourceOnly];
      let sources: Cow<Lasting<TypeId[]>, Pinned<Vec<TypeId>>> = { kind: CowKind.Borrowed, value: typeIds } as Cow<
        Lasting<TypeId[]>,
        Pinned<Vec<TypeId>>
      >;
      let targets: Cow<Lasting<TypeId[]>, Pinned<Vec<TypeId>>> = { kind: CowKind.Borrowed, value: targetParts } as Cow<
        Lasting<TypeId[]>,
        Pinned<Vec<TypeId>>
      >;
      const ref = new Ref<Cow<Lasting<TypeId[]>, Pinned<Vec<TypeId>>>>(sources);
      const ref2 = new Ref<Cow<Lasting<TypeId[]>, Pinned<Vec<TypeId>>>>(targets);
      inferFromIdentical(self, n, ref, ref2);
      sources = ref.value;
      targets = ref2.value;
      if (cowDeref<u32>(sources).length === 0 || cowDeref<u32>(targets).length === 0) return;
      source2 = intersection(self, cowDeref<u32>(sources));
      target2 = intersection(self, cowDeref<u32>(targets));
    }
  }
  if (target2 !== target) {
    // That may be all that's left of the union or intersection.
    if (isNoInfer(self, target2)) return;
    targetData = data(self, target2);
  }
  if (source2 !== source) sourceData = data(self, source2);
  const again = targetData;
  if (again.it.kind === TypeDataKind.Substitution || again.it.kind === TypeDataKind.IndexedAccess) {
    target2 = actualTypeVariable(self, target2);
    targetData = data(self, target2);
  }
  const again2 = targetData;
  if (
    again2.it.kind === TypeDataKind.TypeParam ||
    again2.it.kind === TypeDataKind.ThisParam ||
    again2.it.kind === TypeDataKind.Marker ||
    again2.it.kind === TypeDataKind.IndexedAccess
  ) {
    const index = n.indexOf(target2);
    if (index !== null) {
      // `ObjectFlagsNonInferrableType`: a type with omitted parts isn't a candidate.
      // Neither is `nonInferrableAnyType`. It lacks the flag, so a type that contains it
      // is still a candidate.
      if (isNonInferrable(self, source2) || source2 === TYPE_ID_NON_INFERRABLE_ANY) return;
      const candidate = n.propagated ?? source2;
      addCandidate(self, n, index, candidate, target2);
      return;
    }
    // A simpler form may expose more type parameters.
    const simplified = checkerSimplified(self, target2, false);
    if (simplified !== target2) {
      inferTypes(self, n, source2, simplified);
    } else if (targetData.it.kind === TypeDataKind.IndexedAccess) {
      const obj = targetData.it.obj;
      const index = targetData.it.index;
      const index2 = checkerSimplified(self, index, false);
      if (isInstantiable(self, index2)) {
        const object = checkerSimplified(self, obj, false);
        const distributed = distributeIndexOverObjectType(self, object, index2, false);
        if (distributed !== null && distributed !== target2) inferTypes(self, n, source2, distributed);
      }
    }
  }
  // `source.AsTypeReference().node != nil && target.AsTypeReference().node != nil`
  if (sourceData.it.kind === TypeDataKind.Ref && targetData.it.kind === TypeDataKind.Ref) {
    const st = sourceData.it.target;
    const tt = targetData.it.target;
    if (
      (st.equals(tt) || (isArray(self, source2) && isArray(self, target2))) &&
      !(checkerTypes(self).deferred(source2) !== null && checkerTypes(self).deferred(target2) !== null)
    ) {
      // Two deferred references go through `invokeOnce`; otherwise inference might not
      // terminate.
      inferFromTypeArgumentsOnce(self, n, source2, target2, ArgumentsOf.Reference, (c, n2) => {
        const sa = typeArguments(c, source2);
        const ta = typeArguments(c, target2);
        inferFromTypeArgumentsOf(c, n2, st, sa, ta);
      });
      return;
    }
  }
  if (sourceData.it.kind === TypeDataKind.Tuple && targetData.it.kind === TypeDataKind.Tuple) {
    const sf = sourceData.it.flags;
    const sr = sourceData.it.readonly;
    const tf = targetData.it.flags;
    const tr = targetData.it.readonly;
    if (
      elemFlagssEq(sf, tf) &&
      sr === tr &&
      !(checkerTypes(self).deferred(source2) !== null && checkerTypes(self).deferred(target2) !== null)
    ) {
      inferFromTypeArgumentsOnce(self, n, source2, target2, ArgumentsOf.Tuple, (c, n2) => {
        const se = typeArguments(c, source2);
        const te = typeArguments(c, target2);
        inferFromTypeArguments(c, n2, se, te, OF_TEXT_TABLE);
      });
      return;
    }
  }
  if (sourceData.it.kind === TypeDataKind.Keyof && targetData.it.kind === TypeDataKind.Keyof) {
    const s = sourceData.it.value;
    const t = targetData.it.value;
    inferFromContravariantTypes(self, n, s, t);
    return;
  }
  if (targetData.it.kind === TypeDataKind.Keyof) {
    const t = targetData.it.value;
    if (source2 === TYPE_ID_STRING || checkerIsBoolean(self, source2) || (!typeIdIsNever(source2) && isEveryTypeUnit(self, source2))) {
      const empty = emptyObjectTypeFromStringLiteral(self, source2);
      const saved = n.priority;
      n.priority = (n.priority | PRIORITY_LITERAL_KEYOF) >>> 0;
      inferFromContravariantTypes(self, n, empty, t);
      n.priority = saved;
      return;
    }
  }
  if (sourceData.it.kind === TypeDataKind.IndexedAccess && targetData.it.kind === TypeDataKind.IndexedAccess) {
    const so = sourceData.it.obj;
    const si = sourceData.it.index;
    const to = targetData.it.obj;
    const ti = targetData.it.index;
    inferTypes(self, n, so, to);
    inferTypes(self, n, si, ti);
    return;
  }
  if (sourceData.it.kind === TypeDataKind.StringMapping && targetData.it.kind === TypeDataKind.StringMapping) {
    const sk = sourceData.it.what;
    const s = sourceData.it.ty;
    const tk = targetData.it.what;
    const t = targetData.it.ty;
    if (sk === tk) {
      inferTypes(self, n, s, t);
      return;
    }
    return;
  }
  if (sourceData.it.kind === TypeDataKind.Substitution) {
    const base = sourceData.it.base;
    const constraint = sourceData.it.constraint;
    inferTypes(self, n, base, target2);
    const both = substitutionIntersection(self, base, constraint);
    inferWithPriority(self, n, both, target2, PRIORITY_SUBSTITUTE_SOURCE);
    return;
  }
  if (targetData.it.kind === TypeDataKind.Cond) {
    invokeOnce(self, n, source2, target2, inferToConditionalType);
    return;
  }
  if (targetData.it.kind === TypeDataKind.Union) {
    inferToMultipleTypes(self, n, source2, check_Parts(self, target2), Multiple.Union);
    return;
  }
  if (targetData.it.kind === TypeDataKind.Intersection) {
    const parts = targetData.it.value;
    inferToMultipleTypes(self, n, source2, parts, Multiple.Intersection);
    return;
  }
  if (sourceData.it.kind === TypeDataKind.Union) {
    for (const s of check_Parts(self, source2)) inferTypes(self, n, s, target2);
    return;
  }
  if (targetData.it.kind === TypeDataKind.Template) {
    const texts = targetData.it.texts;
    const types = targetData.it.types;
    inferToTemplateLiteralType(self, n, source2, texts, types);
    return;
  }
  if (isPlainObjectThatCannotBeReduced(self, source2)) {
    invokeOnce(self, n, source2, target2, inferFromObjectTypes);
    return;
  }
  let source3: TypeId = reduced(self, source2);
  if (isGenericMappedType(self, source3) && isGenericMappedType(self, target2))
    invokeOnce(self, n, source3, target2, inferFromGenericMappedTypes);
  if (!(
    (n.priority & PRIORITY_NO_CONSTRAINTS) !== 0 &&
    (data(self, source3).it.kind === TypeDataKind.Intersection || isInstantiable(self, source3))
  )) {
    const apparent = apparentType(self, source3);
    // The constraint of a type parameter can be any type.
    if (apparent !== source3) {
      if (!isObjectType(self, apparent)) {
        const again3 = data(self, apparent);
        if (!(again3.it.kind === TypeDataKind.Intersection)) {
          inferTypes(self, n, apparent, target2);
          return;
        }
      }
    }
    source3 = apparent;
  }
  let objectType: boolean = isObjectType(self, source3);
  if (!objectType) {
    const again3 = data(self, source3);
    objectType = again3.it.kind === TypeDataKind.Intersection;
  }
  if (objectType) invokeOnce(self, n, source3, target2, inferFromObjectTypes);
}

function typeNodeOfData(self: Checker, data: Pinned<Held>): [FileId, TypeNodeId] | null {
  if (
    (data.it.kind === TypeDataKind.Anon && (data.it.origin.kind === OriginKind.TypeLiteral || data.it.origin.kind === OriginKind.Mapped)) ||
    data.it.kind === TypeDataKind.Cond
  ) {
    const file =
      data.it.kind === TypeDataKind.Anon && (data.it.origin.kind === OriginKind.TypeLiteral || data.it.origin.kind === OriginKind.Mapped)
        ? getFirstOfOrigin(getOriginOfTypeData(data.it))
        : data.it.kind === TypeDataKind.Cond
          ? getFileOfTypeData(data.it)
          : unreachable();
    const node =
      data.it.kind === TypeDataKind.Anon && (data.it.origin.kind === OriginKind.TypeLiteral || data.it.origin.kind === OriginKind.Mapped)
        ? getSecondOfOrigin(getOriginOfTypeData(data.it))
        : data.it.kind === TypeDataKind.Cond
          ? getNodeOfTypeData(data.it)
          : unreachable();
    return [file, node];
  }
  if (data.it.kind === TypeDataKind.Fns) {
    const all = data.it.decls;
    if (all.length !== 1) return null;
    const file = all[0][0];
    const func = all[0][1];
    const owner = treesOfAnyFile(self, file).bound.fns[func].owner;
    if (owner.kind === FnOwnerKind.Type) {
      const node = owner.value;
      return [file, node];
    }
    return null;
  }
  return null;
}

/** The part of `inferFromTypes` that runs once it has found which type parameter `target` is. */
function addCandidate(self: Checker, n: Pinned<Inference>, index: usize, candidate: TypeId, target: TypeId): void {
  const originalTarget = n.originalTarget;
  const contra = n.contra && !n.bivariant;
  const { priority, depth } = n;
  const candidates = n.candidates.all();
  const c = candidates[index];
  if (c.fixed === null) {
    let hasChanged: boolean = false;
    if (priority < c.priority) {
      c.covariant.length = 0;
      c.depths.length = 0;
      c.contravariant.length = 0;
      c.topLevel = true;
      c.priority = priority;
    }
    if (priority === c.priority) {
      // Contravariant only if no bivariant position was crossed on the way.
      if (contra) {
        if (!c.contravariant.all().includes(candidate)) {
          c.contravariant.push(candidate);
          hasChanged = true;
        }
      } else {
        const all = c.covariant.all();
        const found = positionFrom(0, all.length, i => all[i] === candidate);
        const depths = c.depths.all();
        if (found === null || depths[found] < depth) {
          if (found !== null) {
            c.covariant.remove(found);
            c.depths.remove(found);
          }
          const all = c.depths.all();
          const at = positionFrom(0, all.length, i => all[i] < depth) ?? c.depths.length;
          c.covariant.insert(at, candidate);
          c.depths.insert(at, depth);
          hasChanged = true;
        }
      }
    }
    const holds =
      (priority & PRIORITY_RETURN) === 0 &&
      holdsFor(
        data(self, target),
        data2 =>
          data2.it.kind === TypeDataKind.TypeParam || data2.it.kind === TypeDataKind.ThisParam || data2.it.kind === TypeDataKind.Marker,
      );
    if (holds && c.topLevel && !isTypeParameterAtTopLevel(self, originalTarget, target, 0)) {
      c.topLevel = false;
      hasChanged = true;
    }
    if (hasChanged) n.clearCachedInferences();
  }
  n.inferencePriority = Math.min(n.inferencePriority, n.priority | 0);
}

/**
 * Runs `walk`, which infers between the type arguments of `source` and `target`, unless it would only repeat an
 * earlier walk of this `inferTypes` call.
 *
 * `invokeOnce` stops a second walk between the members of two object types, but nothing stops a second walk between
 * the type arguments of two references or aliases. In `B<[...S, E<Id, C<X<S>, Y<S>>>]>` each level mentions the
 * level below it several times, so tsgo walks every path: 2.7 times as many for each call added to a chain of calls
 * on such a builder.
 *
 * A walk is remembered if it added no pair to `visited`, found none in progress and left no trace in the checker
 * (`marksOfArgumentWalk`). Such a walk only read types, read the stored priority of each pair, and offered
 * candidates. Run again, it reads the same types and the same priorities, so it follows the same path. Offering a
 * candidate again changes nothing: either it's in the list at that depth or a greater one, or a better priority
 * has replaced the list and the offer is dropped. `topLevel` depends only on the type parameter. So the walk's
 * only other effect is on `inferencePriority`, and that's stored and applied again.
 */
function inferFromTypeArgumentsOnce(
  self: Checker,
  n: Pinned<Inference>,
  source: TypeId,
  target: TypeId,
  of: ArgumentsOf,
  walk: (a: Checker, b: Pinned<Inference>) => void,
): void {
  "use inline";
  if (n.calls < REPEATED_ARGUMENT_WALKS_FROM) {
    walk(self, n);
    return;
  }
  inferFromTypeArgumentsInLongWalk(self, n, source, target, of, walk);
}

/**
 * Returns the walk's key, or `null` if an identical walk is remembered. Its priority has been applied in that
 * case.
 */
function beginArgumentWalk(self: Checker, n: Pinned<Inference>, source: TypeId, target: TypeId, of: ArgumentsOf): ArgumentWalk | null {
  const key = new ArgumentWalk(source, target, of, n.priority, n.depth, n.propagated, n.contra, n.bivariant);
  const disturbances = inferenceDisturbances(self);
  if (n.repeatedArgumentWalks === null) n.repeatedArgumentWalks = RepeatedArgumentWalks.default();
  const repeated = n.repeatedArgumentWalks;
  if (!isSameList(repeated.disturbances, disturbances, (x, y) => x === y)) {
    repeated.priorities.clear();
    copyOver(repeated.disturbances, 0, disturbances);
  }
  const priority = repeated.priorities.lookUp(key);
  if (priority !== undefined) {
    n.inferencePriority = Math.min(n.inferencePriority, priority);
    return null;
  }
  return key;
}

function inferFromTypeArgumentsInLongWalk(
  self: Checker,
  n: Pinned<Inference>,
  source: TypeId,
  target: TypeId,
  of: ArgumentsOf,
  walk: (a: Checker, b: Pinned<Inference>) => void,
): void {
  "use noinline";
  const key = beginArgumentWalk(self, n, source, target, of);
  if (key === null) return;
  const before = marksOfArgumentWalk(self, n);
  const outer = n.inferencePriority;
  n.inferencePriority = PRIORITY_MAX;
  walk(self, n);
  const priority = n.inferencePriority;
  n.inferencePriority = Math.min(priority, outer);
  // The marks include the disturbances, so `repeated.disturbances` is still current.
  const marks = marksOfArgumentWalk(self, n);
  const pair = marks[4];
  const beforePair = before[4];
  if (
    isSameList(marks[0], before[0], (x, y) => x === y) &&
    isSameList(marks[1], before[1], (x, y) => x === y) &&
    marks[2] === before[2] &&
    marks[3] === before[3] &&
    pair[0] === beforePair[0] &&
    pair[1] === beforePair[1] &&
    pair[2] === beforePair[2]
  ) {
    const repeated = n.repeatedArgumentWalks;
    if (repeated !== null) repeated.priorities.insertVec(key, priority);
  }
}

/**
 * `inferFromTypeArguments` between two instantiations of `genericSymbol`. Cached variances are
 * read in place. All threads share them, so bumping a reference count for every pair of
 * references would slow down every thread.
 */
function inferFromTypeArgumentsOf(
  self: Checker,
  n: Pinned<Inference>,
  genericSymbol: Sym,
  sources: Lasting<TypeId[]>,
  targets: Lasting<TypeId[]>,
): void {
  const known = self.p.variances.get(self.task, genericSymbol);
  if (known !== null) {
    noteInferredByVariances(self, genericSymbol, Math.min(sources.length, targets.length));
    inferFromTypeArguments(self, n, sources, targets, known);
    return;
  }
  const variances = variancesOf(self, genericSymbol);
  noteInferredByVariances(self, genericSymbol, Math.min(sources.length, targets.length));
  inferFromTypeArguments(self, n, sources, targets, variances);
}

/** `inferFromTypeArguments` */
function inferFromTypeArguments(
  self: Checker,
  n: Pinned<Inference>,
  sources: Lasting<TypeId[]>,
  targets: Lasting<TypeId[]>,
  variances: Bytes,
): void {
  n.depth = (n.depth + 1) >>> 0;
  const end = Math.min(sources.length, targets.length);
  for (let i = 0; i < end; i++) {
    if (i < variances.length && (variances[i] & 7) === 2) inferFromContravariantTypes(self, n, sources[i], targets[i]);
    else inferTypes(self, n, sources[i], targets[i]);
  }
  n.depth = (n.depth - 1) >>> 0;
}

/** `inferWithPriority` */
function inferWithPriority(self: Checker, n: Pinned<Inference>, source: TypeId, target: TypeId, priority: u32): void {
  "use inline";
  const saved = n.priority;
  n.priority = (n.priority | priority) >>> 0;
  inferTypes(self, n, source, target);
  n.priority = saved;
}

/** `inferFromContravariantTypes` */
function inferFromContravariantTypes(self: Checker, n: Pinned<Inference>, source: TypeId, target: TypeId): void {
  "use inline";
  n.contra = !n.contra;
  inferTypes(self, n, source, target);
  n.contra = !n.contra;
}

/**
 * `invokeOnce`. Doesn't run twice for the same pair of types, or indefinitely between
 * instantiations of the same two.
 */
function invokeOnce(
  self: Checker,
  n: Pinned<Inference>,
  source: TypeId,
  target: TypeId,
  action: (a: Checker, b: Pinned<Inference>, c: TypeId, d: TypeId) => void,
): void {
  let seen: usize | null;
  if (n.visited.length < VISITED_INDEX_FROM) {
    const all = n.visited.all();
    seen = positionFrom(0, all.length, i => {
      const v = all[i];
      return v[0] === source && v[1] === target;
    });
  } else {
    seen = n.visitedIndex.get([source, target]);
  }
  if (seen !== null) {
    const visited = n.visited.all();
    let priority: i32 = visited[seen][2];
    if (priority === PRIORITY_IN_PROGRESS) {
      n.unfinishedHits = (n.unfinishedHits + 1) >>> 0;
      priority = PRIORITY_CIRCULARITY;
    }
    n.inferencePriority = Math.min(n.inferencePriority, priority);
    return;
  }
  const slot = n.visited.length;
  n.visited.push([source, target, PRIORITY_IN_PROGRESS]);
  if (n.visited.length === VISITED_INDEX_FROM) {
    const all = n.visited.all();
    for (let i = 0; i < all.length; i++) {
      const v = all[i];
      const v2 = i >>> 0;
      const [k, k2] = v;
      n.visitedIndex.insert([k, k2], v2);
    }
  } else if (n.visited.length > VISITED_INDEX_FROM) {
    n.visitedIndex.insert([source, target], slot);
  }
  const savedPriority = n.inferencePriority;
  n.inferencePriority = PRIORITY_MAX;
  const savedExpanding = n.expanding;
  const push = 2 * n.sourceStack.length;
  n.sourceStack.push([source, push + 1]);
  n.targetStack.push([target, push]);
  if (push !== 0) {
    if (isDeeplyNestedType(self, source, [n.sourceStack.all(), n.targetStack.all()], true, 2)) n.expanding |= 1;
    if (isDeeplyNestedType(self, target, [n.sourceStack.all(), n.targetStack.all()], false, 2)) n.expanding |= 2;
  }
  if (n.expanding !== 3) action(self, n, source, target);
  else n.inferencePriority = PRIORITY_CIRCULARITY;
  if (n.targetStack.length > 0) n.targetStack.pop();
  if (n.sourceStack.length > 0) n.sourceStack.pop();
  n.expanding = savedExpanding;
  const visited = n.visited.all();
  visited[slot] = [visited[slot][0], visited[slot][1], n.inferencePriority];
  n.inferencePriority = Math.min(n.inferencePriority, savedPriority);
}

/**
 * `inferFromMatchingTypes` with `isTypeIdenticalTo`. Infers between the pairs that match, and
 * leaves the unmatched members in `sources` and `targets`.
 */
function inferFromIdentical(
  self: Checker,
  n: Pinned<Inference>,
  sources: Ref<Cow<Lasting<TypeId[]>, Pinned<Vec<TypeId>>>>,
  targets: Ref<Cow<Lasting<TypeId[]>, Pinned<Vec<TypeId>>>>,
): void {
  const matched = pinned(Matched.default());
  const all = cowDeref<u32>(targets.value);
  for (let j = 0; j < all.length; j++) {
    const t = all[j];
    const all2 = cowDeref<u32>(sources.value);
    for (let i = 0; i < all2.length; i++) {
      const s = all2[i];
      if (s === t || isIdentical(self, s, t)) {
        inferTypes(self, n, s, t);
        matched.add(i, j, [cowDeref<u32>(sources.value).length, cowDeref<u32>(targets.value).length]);
      }
    }
  }
  matched.removeFrom(sources, targets);
}

/**
 * `inferFromMatchingTypes` with `isTypeOrBaseIdenticalTo`.
 *
 * FOR SPEED: if one of two types may simplify, `isTypeRelatedTo` can't tell them apart by their flags. It calls
 * `checkTypeRelatedTo`, where `isRelatedToEx` normalizes both and then compares the flags. Between a union of
 * object types and a union of conditional or indexed access types that's every pair, and nearly all end there.
 * Here each member is normalized once, at the pair where `isRelatedToEx` would normalize it first, and a pair
 * whose normalized flags differ is skipped. Such a comparison stores nothing. `related` still gets the pairs for
 * which it does more than that: a primitive on either side, a limit reached earlier in the file
 * (`relationsCutShort`), no query in progress (`beginComparison` resets the instantiation count), a low stack.
 */
function inferFromIdenticalOrBase(
  self: Checker,
  n: Pinned<Inference>,
  sources: Ref<Cow<Lasting<TypeId[]>, Pinned<Vec<TypeId>>>>,
  targets: Ref<Cow<Lasting<TypeId[]>, Pinned<Vec<TypeId>>>>,
): void {
  const maySimplify = UNION_OR_INTERSECTION | INDEXED_ACCESS | CONDITIONAL | SUBSTITUTION;
  const isInQuery = self.stack.length !== 0;
  const matched = pinned(Matched.default());
  const normalizedSources = pinned(vecOf<u32 | null>(filled<u32 | null>(cowDeref<u32>(sources.value).length, null)));
  const normalizedSources2 = normalizedSources.all();
  const all = cowDeref<u32>(targets.value);
  for (let j = 0; j < all.length; j++) {
    const t = all[j];
    let normalizedTarget: TypeId | null = null;
    const targetFlags = checkerFlags(self, t);
    const isTargetPrimitive = hasPrimitiveFlag(self, t);
    const all2 = cowDeref<u32>(sources.value);
    for (let i = 0; i < all2.length; i++) {
      const s = all2[i];
      let differsByFlags: boolean =
        isInQuery &&
        cuts(self) === 0n &&
        s !== t &&
        t !== TYPE_ID_MISSING &&
        ((checkerFlags(self, s) | targetFlags) & maySimplify) !== 0 &&
        !hasPrimitiveFlag(self, s) &&
        !isTargetPrimitive &&
        !isStackLow(self);
      if (differsByFlags) {
        const known = normalizedSources2[i];
        let source: TypeId;
        if (known !== null) {
          source = known;
        } else {
          normalizedSources2[i] = checkerNormalized(self, s, false);
          source = normalizedSources2[i]!;
        }
        let target: TypeId;
        if (normalizedTarget !== null) {
          target = normalizedTarget;
        } else {
          normalizedTarget = checkerNormalized(self, t, true);
          target = normalizedTarget!;
        }
        differsByFlags = cuts(self) === 0n && source !== target && checkerFlags(self, source) !== checkerFlags(self, target);
      }
      if (!differsByFlags && isTypeOrBaseIdenticalTo(self, s, t)) {
        inferTypes(self, n, s, t);
        matched.add(i, j, [cowDeref<u32>(sources.value).length, cowDeref<u32>(targets.value).length]);
      }
    }
  }
  matched.removeFrom(sources, targets);
}

/** `inferFromMatchingTypes` with `isTypeCloselyMatchedBy`. */
function inferFromCloselyMatching(
  self: Checker,
  n: Pinned<Inference>,
  sources: Ref<Cow<Lasting<TypeId[]>, Pinned<Vec<TypeId>>>>,
  targets: Ref<Cow<Lasting<TypeId[]>, Pinned<Vec<TypeId>>>>,
): void {
  const sourceSymbols = pinned(new Vec<[SymbolAtLocation | null, Sym | null]>(448));
  const matched = pinned(Matched.default());
  const all = cowDeref<u32>(targets.value);
  for (let j = 0; j < all.length; j++) {
    const t = all[j];
    const symbol = isObjectType(self, t) ? symbolOfType(self, t) : undefined;
    const symbol2 = symbol !== undefined ? symbol : null;
    const alias = aliasSymbolOfType(self, t);
    if (symbol2 === null && alias === null) continue;
    if (sourceSymbols.length === 0) {
      for (const item of cowDeref<u32>(sources.value)) {
        // `t.symbol` of an object type, and `t.alias.symbol`. Both only read the type and the
        // binder's output.
        const symbol2 = isObjectType(self, item) ? symbolOfType(self, item) : undefined;
        sourceSymbols.push([symbol2 !== undefined ? symbol2 : null, aliasSymbolOfType(self, item)]);
      }
    }
    const all2 = cowDeref<u32>(sources.value);
    for (let i = 0; i < all2.length; i++) {
      const s = all2[i];
      let hasSymbol = symbol2 !== null;
      if (hasSymbol) {
        const symbolAtLocation = sourceSymbols.room[i][0];
        hasSymbol =
          symbolAtLocation === null || symbol2 === null
            ? symbolAtLocation === null && symbol2 === null
            : equalsSymbolAtLocation(symbolAtLocation, symbol2);
      }
      // `sameAlias` returns `null` unless `aliasSymbolOfType` is the same `Some` for
      // both types, and up to that test it only calls `&self` methods. So the call can be
      // skipped when the test fails.
      let mayHaveAlias = alias !== null;
      if (mayHaveAlias) {
        const sym = sourceSymbols.room[i][1];
        mayHaveAlias = sym === null || alias === null ? sym === null && alias === null : sym.equals(alias);
      }
      if (hasSymbol || (mayHaveAlias && isSomeAnd(sameAlias(self, s, t), sameAlias2 => sameAlias2[3]))) {
        inferTypes(self, n, s, t);
        matched.add(i, j, [cowDeref<u32>(sources.value).length, cowDeref<u32>(targets.value).length]);
      }
    }
  }
  matched.removeFrom(sources, targets);
}

/** `inferToMultipleTypes` */
function inferToMultipleTypes(self: Checker, n: Pinned<Inference>, source: TypeId, targets: Lasting<TypeId[]>, kind: Multiple): void {
  let typeVariableCount: i32 = 0;
  if (kind === Multiple.Union) {
    let naked: TypeId = TYPE_ID_NEVER;
    const sources: Lasting<TypeId[]> = isUnion(self, source) ? check_Parts(self, source) : [source];
    const matched = pinned(vecOf(filled(sources.length, false)));
    const matched2 = matched.all();
    let circularity: boolean = false;
    // `Extract<A | B | .., { kind: T }>` is a union of conditional types that differ only
    // where there is no type parameter. Inferring from one source to one target a second
    // time changes nothing: the candidates are a set, `invokeOnce` returns the priority
    // it has stored, and `matched`, `circularity` and the priority only accumulate.
    const hasManyPairs = sources.length >= 4 && targets.length >= 4;
    const inferredTo = pinned(HashSet.default2<Pinned<Vec<TypeId>>, typeof OfVecTypesTypeId>(OfVecTypesTypeId));
    // By source: `null` if what is inferred from it depends on more than the branches.
    const sourceAliases = pinned(new Vec<Sym | null | undefined>(128));
    // First infer to the targets that aren't naked type parameters, tracking the sources
    // from which an inference was made at a priority as good as a naked type parameter
    // would get.
    for (const t of targets) {
      if (n.indexOf(t) !== null) {
        naked = t;
        typeVariableCount = (typeVariableCount + 1) | 0;
        continue;
      }
      const isRepeated = hasManyPairs && isSomeAnd(genericPartsOfBranches(self, t), parts2 => !inferredTo.insert(parts2));
      const targetAlias = isRepeated ? aliasSymbolOfType(self, t) : undefined;
      if (isRepeated && sourceAliases.length === 0) {
        for (const source of sources) {
          const dependsOnMore =
            source === TYPE_ID_WILDCARD ||
            holdsFor(data(self, source), data2 => data2.it.kind === TypeDataKind.Cond || data2.it.kind === TypeDataKind.Substitution);
          sourceAliases.push(!dependsOnMore ? aliasSymbolOfType(self, source) : undefined);
        }
      }
      for (let i = 0; i < sources.length; i++) {
        const s = sources[i];
        // `sameAlias` is the other thing `inferTypes` reads from the target.
        if (targetAlias !== undefined) {
          const sourceAlias = sourceAliases.room[i];
          if (
            sourceAlias !== undefined &&
            (sourceAlias === null ||
              !(sourceAlias === null || targetAlias === null
                ? sourceAlias === null && targetAlias === null
                : sourceAlias.equals(targetAlias)))
          )
            continue;
        }
        const saved = n.inferencePriority;
        n.inferencePriority = PRIORITY_MAX;
        inferTypes(self, n, s, t);
        if (n.inferencePriority === (n.priority | 0)) matched2[i] = true;
        circularity ||= n.inferencePriority === PRIORITY_CIRCULARITY;
        n.inferencePriority = Math.min(n.inferencePriority, saved);
      }
    }
    if (typeVariableCount === 0) {
      // From `A | B` to `T & (X | Y)`, which has been distributed to `T & X | T & Y`,
      // infer `A | B` for `T`.
      let variable: TypeId | null = null;
      for (const t of targets) {
        const data2 = data(self, t);
        if (data2.it.kind !== TypeDataKind.Intersection) return;
        const parts = data2.it.value;
        const result = parts.find(item => n.indexOf(item) !== null) ?? null;
        if (result === null) return;
        if (variable !== null && variable !== result) return;
        variable = result as u32 | null;
      }
      if (variable !== null) inferWithPriority(self, n, source, variable, PRIORITY_NAKED);
      return;
    }
    // With a single naked type parameter and every inference completed, infer it from the
    // sources that nothing was inferred from.
    if (typeVariableCount === 1 && !circularity) {
      const count = Math.min(sources.length, matched2.length);
      const unmatched = pinned(new Vec<u32>(64));
      for (let i = 0; i < count; i++) {
        const source = sources[i];
        const m = matched2[i];
        if (m) continue;
        unmatched.push(source);
      }
      if (unmatched.length !== 0) {
        const rest = checkerUnion(self, unmatched.all());
        inferTypes(self, n, rest, naked);
        return;
      }
    }
  } else {
    for (const t of targets) {
      if (n.indexOf(t) !== null) typeVariableCount = (typeVariableCount + 1) | 0;
      else inferTypes(self, n, source, t);
    }
  }
  // Infer to naked type parameters last, at a lower priority: from `Promise<string>` to
  // `T | Promise<T>` the desired inference for `T` is `string`. In an intersection, only if
  // there's exactly one.
  if (kind === Multiple.Intersection ? typeVariableCount === 1 : typeVariableCount > 0) {
    for (const t of targets) if (n.indexOf(t) !== null) inferWithPriority(self, n, source, t, PRIORITY_NAKED);
  }
}

/**
 * Returns what `inferToConditionalType` infers to, in order, from a source that isn't a
 * conditional type: `target`'s branches, minus the parts for which `inferTypes` returns
 * immediately. Returns `null` if `target` isn't a conditional type.
 */
function genericPartsOfBranches(self: Checker, target: TypeId): Pinned<Vec<TypeId>> | null {
  if (data(self, target).it.kind !== TypeDataKind.Cond) return null;
  const generic = pinned(new Vec<u32>(64));
  const all: Lasting<u32[]> = [condTrue(self, target), condFalse(self, target)];
  for (const branch of all) {
    if (!couldContainTypeVariables(self, branch)) continue;
    // `inferTypes` continues to each part of such an intersection, and none is a naked
    // type parameter.
    const branchData = data(self, branch);
    const parts: Lasting<TypeId[]> = branchData.it.kind === TypeDataKind.Intersection ? branchData.it.value : [];
    if (
      parts.length !== 0 &&
      aliasSymbolOfType(self, branch) === null &&
      !isNoInfer(self, branch) &&
      parts.every(x => isObjectType(self, x) && !isGenericMappedType(self, x))
    ) {
      for (const part of parts) {
        if (!couldContainTypeVariables(self, part)) continue;
        generic.push(part);
      }
    } else {
      generic.push(branch);
    }
  }
  return generic;
}

/** `inferToConditionalType` */
function inferToConditionalType(self: Checker, n: Pinned<Inference>, source: TypeId, target: TypeId): void {
  if (data(self, source).it.kind === TypeDataKind.Cond) {
    for (let which = 0; which < 4; which++) {
      const s = condPiece(self, source, which);
      const t = condPiece(self, target, which);
      inferTypes(self, n, s, t);
    }
    return;
  }
  const targets = condTrue(self, target);
  const targets2 = condFalse(self, target);
  const saved = n.priority;
  if (n.contra) n.priority = (n.priority | PRIORITY_CONTRAVARIANT_CONDITIONAL) >>> 0;
  inferToMultipleTypes(self, n, source, [targets, targets2], Multiple.Branches);
  n.priority = saved;
}

/** `inferToTemplateLiteralType` */
function inferToTemplateLiteralType(
  self: Checker,
  n: Pinned<Inference>,
  source: TypeId,
  texts: Lasting<SemaAtom[]>,
  types: Lasting<TypeId[]>,
): void {
  const matches = inferTypesFromTemplateLiteralType(self, source, texts, types);
  // With only placeholders and no match, infer `never` for each so that the result matches
  // nothing. Their constraint, `string`, would match.
  if (matches === null && !texts.every(x => atoms(self).bytes(x).length === 0)) return;
  for (let i = 0; i < types.length; i++) {
    const target = types[i];
    const source = matches !== null ? matches.room[i] : TYPE_ID_NEVER;
    // A substring inferred for a type parameter constrained to, say, `number` becomes the
    // number it spells.
    const value = stringLiteralValue(self, source);
    if (value !== null) {
      const index = n.indexOf(target);
      if (index !== null) {
        const constraint = baseConstraintOf(self, n.params.room[index]);
        if (constraint !== null && !isAny(self, constraint)) {
          const matchingType = literalMatchingText(self, value, source, constraint);
          if (matchingType !== null) {
            inferTypes(self, n, matchingType, target);
            continue;
          }
        }
      }
    }
    inferTypes(self, n, source, target);
  }
}

/**
 * `inferToTemplateLiteralType`'s `matchingType`. Returns the member of `constraint` that best
 * represents `source`, a string literal type with the text `value`. `null` is `never`.
 */
function literalMatchingText(self: Checker, value: SemaAtom, source: TypeId, constraint: TypeId): TypeId | null {
  const all = check_Parts(self, constraint);
  let sum: u32 = 0;
  for (const item of all) sum = (sum | checkerFlags(self, item)) >>> 0;
  let allTypeFlags: u32 = sum;
  // Nothing is preferred to `string`.
  if ((allTypeFlags & STRING) !== 0) return null;
  const text = atoms(self).bytes(value);
  const number = numberFromString(text);
  // `isValidNumberString(text, roundTripOnly)`. An enum member keeps `TypeFlagsEnumLiteral`.
  if ((allTypeFlags & NUMBER_LIKE) !== 0 && (text.length === 0 || !numberIsFinite(+number) || numberName(self, number) !== value))
    allTypeFlags = (allTypeFlags & ~NUMBER_LIKE) >>> 0;
  // `isValidBigIntString(text, roundTripOnly)`: exactly what a bigint prints as.
  const negative = startsWithText(text, "-");
  const digits = stripPrefix(text, "-") ?? text;
  const isBigint =
    digits.length !== 0 && digits.every(x => isAsciiDigit(x)) && (isText(digits, "0") ? !negative : !startsWithText(digits, "0"));
  if (!isBigint) allTypeFlags = (allTypeFlags & ~BIGINT_LIKE) >>> 0;
  let matchingType: TypeId = TYPE_ID_NEVER;
  for (const t of check_Parts(self, constraint)) {
    let typeId: TypeId;
    block: {
      const leftFlags = checkerFlags(self, matchingType);
      const rightFlags = checkerFlags(self, t);
      if ((rightFlags & allTypeFlags) === 0 || (leftFlags & STRING) !== 0) {
        typeId = matchingType;
        break block;
      }
      if ((rightFlags & STRING) !== 0) {
        typeId = source;
        break block;
      }
      if ((leftFlags & TEMPLATE_LITERAL) !== 0) {
        typeId = matchingType;
        break block;
      }
      const data2 = data(self, t);
      if (data2.it.kind === TypeDataKind.Template) {
        const texts = data2.it.texts;
        const types = data2.it.types;
        if (isTypeMatchedByTemplateLiteralType(self, source, texts, types, (c, s, t) => isAssignable(c, s, t))) {
          typeId = source;
          break block;
        }
      }
      if ((leftFlags & STRING_MAPPING) !== 0) {
        typeId = matchingType;
        break block;
      }
      const data3 = data(self, t);
      if (data3.it.kind === TypeDataKind.StringMapping) {
        const kind = data3.it.what;
        if (stringMapping(self, kind, source) === source) {
          typeId = source;
          break block;
        }
      }
      if ((leftFlags & STRING_LITERAL) !== 0) {
        typeId = matchingType;
        break block;
      }
      if (stringLiteralValue(self, t) === value) {
        typeId = t;
        break block;
      }
      if ((leftFlags & NUMBER) !== 0) {
        typeId = matchingType;
        break block;
      }
      if ((rightFlags & NUMBER) !== 0) {
        typeId = numberLiteral(self, number, false);
        break block;
      }
      if ((leftFlags & ENUM) !== 0) {
        typeId = matchingType;
        break block;
      }
      if ((rightFlags & ENUM) !== 0) {
        typeId = numberLiteral(self, number, false);
        break block;
      }
      if ((leftFlags & NUMBER_LITERAL) !== 0) {
        typeId = matchingType;
        break block;
      }
      const data4 = data(self, t);
      if (
        data4.it.kind === TypeDataKind.NumberLit ||
        (data4.it.kind === TypeDataKind.EnumLit && data4.it.value.kind === EnumValueKind.Number)
      ) {
        const bits =
          data4.it.kind === TypeDataKind.NumberLit
            ? getBitsOfTypeData(data4.it)
            : data4.it.kind === TypeDataKind.EnumLit && data4.it.value.kind === EnumValueKind.Number
              ? getValueOfEnumValue_2(getValueOfTypeData_2(data4.it))
              : unreachable();
        if (floatOf(bits) === number) {
          typeId = t;
          break block;
        }
      }
      if ((leftFlags & BIGINT) !== 0) {
        typeId = matchingType;
        break block;
      }
      // `parseBigIntLiteralType`
      if ((rightFlags & BIGINT) !== 0) {
        const digitsAtom = atoms(self).intern(digits);
        typeId = intern(self, new Held({ kind: TypeDataKind.BigIntLit, text: digitsAtom, negative, fresh: false }));
        break block;
      }
      if ((leftFlags & BIGINT_LITERAL) !== 0) {
        typeId = matchingType;
        break block;
      }
      const data5 = data(self, t);
      if (data5.it.kind === TypeDataKind.BigIntLit) {
        const { text: literalText, negative: minus } = data5.it;
        if (minus === negative) {
          if (isSame(atoms(self).bytes(literalText), digits)) {
            typeId = t;
            break block;
          }
        }
      }
      if ((leftFlags & BOOLEAN) !== 0) {
        typeId = matchingType;
        break block;
      }
      if ((rightFlags & BOOLEAN) !== 0) {
        if (isText(text, "true")) typeId = TYPE_ID_TRUE;
        else if (isText(text, "false")) typeId = TYPE_ID_FALSE;
        else typeId = TYPE_ID_BOOLEAN;
        break block;
      }
      if ((leftFlags & BOOLEAN_LITERAL) !== 0) {
        typeId = matchingType;
        break block;
      }
      const data6 = data(self, t);
      if (data6.it.kind === TypeDataKind.BoolLit) {
        const isTrue = data6.it.value;
        const name = isTrue ? letters("true") : letters("false");
        if (isSame(text, name)) {
          typeId = t;
          break block;
        }
      }
      if ((leftFlags & UNDEFINED) !== 0) {
        typeId = matchingType;
        break block;
      }
      if ((rightFlags & UNDEFINED) !== 0 && isText(text, "undefined")) {
        typeId = t;
        break block;
      }
      if ((leftFlags & NULL) !== 0) {
        typeId = matchingType;
        break block;
      }
      if ((rightFlags & NULL) !== 0 && isText(text, "null")) {
        typeId = t;
        break block;
      }
      typeId = matchingType;
    }
    matchingType = typeId;
  }
  return !typeIdIsNever(matchingType) ? matchingType : null;
}

/**
 * `inferFromGenericMappedTypes`. For `{ [P in S]: X }` and `{ [P in T]: Y }`, infers from `S`
 * to `T` and from `X` to `Y`.
 */
function inferFromGenericMappedTypes(self: Checker, n: Pinned<Inference>, source: TypeId, target: TypeId): void {
  const s = mappedKeys(self, source);
  const t = mappedKeys(self, target);
  inferTypes(self, n, s, t);
  const s2 = mappedTemplate(self, source);
  const t2 = mappedTemplate(self, target);
  inferTypes(self, n, s2, t2);
  const s3 = mappedNameType(self, source);
  const t3 = mappedNameType(self, target);
  if (s3 !== null && t3 !== null) inferTypes(self, n, s3, t3);
}

/**
 * `createEmptyObjectTypeFromStringLiteral`. Returns an object type with the named properties,
 * each of type `any`.
 */
function emptyObjectTypeFromStringLiteral(self: Checker, ty: TypeId): TypeId {
  const shape = pinned(Shape.newIn());
  // `members[name] = literalProp`: a string enum member can have the value of a member of
  // another enum or of a string literal. The last one replaces the others.
  const indexOfName = pinned(HashMap.default2<SemaAtom, usize, typeof OfU32>(OfU32));
  for (const t of check_Parts(self, ty)) {
    const value = stringLiteralValue(self, t);
    if (value === null) continue;
    // `literalProp.Declarations = t.symbol.Declarations`: `getLiteralTypeFromProperty` reads
    // the name of an enum member in its declaration. Without one the name is a string.
    let flags: u32;
    const data2 = data(self, t);
    let source: PropSource;
    if (data2.it.kind === TypeDataKind.EnumLit) {
      const member = data2.it.member;
      const declared = pinned(
        new Prop(
          self.files.symbol(member).name,
          /* flags */ 0,
          { kind: PropSourceKind.Symbol, value: member },
          MAPPER_ID_IDENTITY,
          /* nameType */ TYPE_ID_BLANK,
        ),
      );
      const source2 = copyOf(TYPE_ID_ANY, [declared], true);
      flags = 0;
      source = source2;
    } else {
      flags = PROP_FLAGS_STRING_NAME;
      source = { kind: PropSourceKind.Type, value: TYPE_ID_ANY };
    }
    const literalProp = pinned(new Prop(/* name */ value, flags, source, MAPPER_ID_IDENTITY, /* nameType */ TYPE_ID_BLANK));
    const earlier = indexOfName.lookUp(value);
    if (earlier !== undefined) {
      shape.props.room[earlier].become(literalProp);
    } else {
      indexOfName.insert(value, shape.props.length);
      shape.props.push(literalProp);
    }
  }
  getNamedMembers(self, shape.props, given => true, []);
  if (ty === TYPE_ID_STRING) shape.index.push(IndexInfo.new(TYPE_ID_STRING, TYPE_ID_EMPTY_OBJECT, false));
  shape.literal = Literalness.OfLiteralKeyof;
  // A conditional type that distributes over literals creates one of these after another.
  shape.createdFrom = [ty, TYPE_ID_NEVER];
  return synth(self, shape);
}

/** `inferFromObjectTypes` */
function inferFromObjectTypes(self: Checker, n: Pinned<Inference>, source: TypeId, target: TypeId): void {
  const sourceData = data(self, source);
  const targetData = data(self, target);
  if (sourceData.it.kind === TypeDataKind.Ref && targetData.it.kind === TypeDataKind.Ref) {
    const st = sourceData.it.target;
    if (st.equals(targetData.it.target) || (isArray(self, source) && isArray(self, target))) {
      const sa = typeArguments(self, source);
      const ta = typeArguments(self, target);
      inferFromTypeArgumentsOf(self, n, st, sa, ta);
      return;
    }
  }
  // Tuples of the same shape are also references to the same generic type.
  const data2 = data(self, source);
  const data3 = data(self, target);
  if (data2.it.kind === TypeDataKind.Tuple && data3.it.kind === TypeDataKind.Tuple) {
    const sf = data2.it.flags;
    const sr = data2.it.readonly;
    const tf = data3.it.flags;
    const tr = data3.it.readonly;
    if (elemFlagssEq(sf, tf) && sr === tr) {
      const se = typeArguments(self, source);
      const te = typeArguments(self, target);
      inferFromTypeArguments(self, n, se, te, OF_TEXT_TABLE);
      return;
    }
  }
  if (isGenericMappedType(self, source) && isGenericMappedType(self, target)) inferFromGenericMappedTypes(self, n, source, target);
  const data4 = data(self, target);
  if (data4.it.kind === TypeDataKind.Anon && data4.it.origin.kind === OriginKind.Mapped && mappedNameType(self, target) === null) {
    const constraint = mappedKeys(self, target);
    if (inferToMappedType(self, n, source, target, constraint)) return;
  }
  // FOR SPEED: a target that isn't an object type has no properties to infer to
  // (`getPropertiesOfObjectType`), and its signatures and index signatures are its
  // constraint's. If the constraint has no type variables, `inferFromTypes` returns
  // immediately for each of them, whatever `typesDefinitelyUnrelated` returns. That function
  // would list every property of the 509 tuples that devtools-protocol's
  // `Commands[Method]["paramsType"]` is constrained to.
  if (!isObjectType(self, target)) {
    const apparent = reducedApparentType(self, target);
    if (!hasTypeVariables(self, apparent)) return;
  }
  // Only if the two types may be related.
  if (typesDefinitelyUnrelated(self, source, target)) return;
  if (isArrayOrTuple(self, source)) {
    const targetData = data(self, target);
    if (targetData.it.kind === TypeDataKind.Tuple) {
      const flags = targetData.it.flags;
      const elems = typeArguments(self, target);
      inferToTuple(self, n, source, elems, flags);
      return;
    }
    if (isArray(self, target)) {
      inferFromIndexTypes(self, n, source, target);
      return;
    }
  }
  inferFromProperties(self, n, source, target);
  inferFromSignatures(self, n, source, target, false);
  inferFromSignatures(self, n, source, target, true);
  inferFromIndexTypes(self, n, source, target);
}

/** The part of `inferFromObjectTypes` for an array or a tuple against a tuple. */
function inferToTuple(
  self: Checker,
  n: Pinned<Inference>,
  source: TypeId,
  elementTypes: Lasting<TypeId[]>,
  elementFlags: Lasting<Wide[]>,
): void {
  const variable = ELEM_FLAGS_REST.or(ELEM_FLAGS_VARIADIC);
  const sourceData = data(self, source);
  let oneElement: [u32];
  let sourceElems: Lasting<u32[]>;
  let sourceFlags: Lasting<Wide[]>;
  let sourceIsTuple: boolean;
  if (sourceData.it.kind === TypeDataKind.Tuple) {
    const flags = sourceData.it.flags;
    sourceElems = typeArguments(self, source);
    sourceFlags = flags;
    sourceIsTuple = true;
  } else {
    oneElement = [arrayElement(self, source) ?? TYPE_ID_ANY];
    sourceElems = [oneElement[0]];
    sourceFlags = [ELEM_FLAGS_REST];
    sourceIsTuple = false;
  }
  const sourceArity = sourceElems.length;
  const targetArity = elementTypes.length;
  // Same structure, so infer element by element.
  let holds: boolean = sourceIsTuple && sourceArity === targetArity;
  if (holds) {
    const count = Math.min(sourceFlags.length, elementFlags.length);
    holds = allFrom(0, count, i => {
      const s = sourceFlags[i];
      const t = elementFlags[i];
      return (
        s.and(variable).equals(new Wide(0n, 0n)) === t.and(variable).equals(new Wide(0n, 0n)) && s.and(variable).equals(t.and(variable))
      );
    });
  }
  if (holds) {
    for (let i = 0; i < targetArity; i++) inferTypes(self, n, sourceElems[i], elementTypes[i]);
    return;
  }
  let startLength: usize = 0;
  let endLength: usize = 0;
  if (sourceIsTuple) {
    const flags = sourceFlags;
    const flagsFixedLength = fixedLength(flags);
    const flags2 = elementFlags;
    startLength = Math.min(flagsFixedLength, fixedLength(flags2));
    if (elementFlags.some(x => !x.and(variable).equals(new Wide(0n, 0n)))) {
      const flags = sourceFlags;
      let found: usize | null = null;
      let count = 0;
      for (let i = flags.length - 1; i >= 0; i--) {
        if (!flags[i].and(variable).equals(new Wide(0n, 0n))) {
          found = count;
          break;
        }
        count++;
      }
      const x2 = found ?? flags.length;
      let found2: usize | null = null;
      let count2 = 0;
      for (let i = elementFlags.length - 1; i >= 0; i--) {
        if (!elementFlags[i].and(variable).equals(new Wide(0n, 0n))) {
          found2 = count2;
          break;
        }
        count2++;
      }
      endLength = Math.min(x2, found2 ?? elementFlags.length);
    }
  }
  const end = startLength;
  for (let i = 0; i < end; i++) inferTypes(self, n, sourceElems[i], elementTypes[i]);
  let holds2 = !sourceIsTuple;
  if (!holds2) {
    const y = startLength + endLength;
    holds2 = sourceArity >= y && sourceArity - y === 1 && sourceFlags[startLength].and(ELEM_FLAGS_REST).equals(ELEM_FLAGS_REST);
  }
  if (holds2) {
    // One rest element is left in the source. Infer from it to every remaining element of
    // the target.
    const rest = sourceElems[startLength];
    const end = Math.max(targetArity - endLength, 0);
    for (let i = startLength; i < end; i++) {
      const t = elementFlags[i].and(ELEM_FLAGS_VARIADIC).equals(ELEM_FLAGS_VARIADIC) ? arrayOf(self, rest) : rest;
      inferTypes(self, n, t, elementTypes[i]);
    }
  } else {
    const middleLength = Math.max(targetArity - (startLength + endLength), 0);
    if (middleLength === 2) {
      const a = elementFlags[startLength];
      const b = elementFlags[startLength + 1];
      if (a.and(ELEM_FLAGS_VARIADIC).equals(ELEM_FLAGS_VARIADIC) && b.and(ELEM_FLAGS_VARIADIC).equals(ELEM_FLAGS_VARIADIC)) {
        // `[...T, ...U]`: `T` takes as many source elements as there are arguments for
        // it.
        const indexOf = n.indexOf(elementTypes[startLength]);
        const impliedArity = indexOf !== null ? n.candidates.room[indexOf].impliedArity : null;
        if (impliedArity !== null) {
          const skipped = Math.max(endLength + sourceArity - impliedArity, 0);
          const first = sliceTuple(self, sourceElems, sourceFlags, startLength, skipped);
          inferTypes(self, n, first, elementTypes[startLength]);
          const second = sliceTuple(self, sourceElems, sourceFlags, startLength + impliedArity, endLength);
          inferTypes(self, n, second, elementTypes[startLength + 1]);
        }
      } else if (a.and(ELEM_FLAGS_VARIADIC).equals(ELEM_FLAGS_VARIADIC) && b.and(ELEM_FLAGS_REST).equals(ELEM_FLAGS_REST)) {
        // `[...T, ...rest]`: if the constraint of `T` is a fixed-size tuple, `T` takes
        // that many source elements.
        const f = (c: Checker, n: Pinned<Inference>, t: TypeId): usize | null => {
          const index = n.indexOf(t);
          if (index === null) return null;
          const constraint = baseConstraintOf(c, n.params.room[index]);
          if (constraint === null) return null;
          const it = data(c, constraint).it;
          if (it.kind === TypeDataKind.Tuple) {
            const flags = it.flags;
            if (!flags.some(x => !x.and(variable).equals(new Wide(0n, 0n)))) return flags.length;
          }
          return null;
        };
        const impliedArity = f(self, n, elementTypes[startLength]);
        if (impliedArity !== null) {
          const slice = sliceTuple(self, sourceElems, sourceFlags, startLength, Math.max(sourceArity - (startLength + impliedArity), 0));
          inferTypes(self, n, slice, elementTypes[startLength]);
          const rest = elementTypeOfSlice(self, sourceElems, sourceFlags, startLength + impliedArity, endLength, false);
          if (rest !== null) inferTypes(self, n, rest, elementTypes[startLength + 1]);
        }
      } else if (a.and(ELEM_FLAGS_REST).equals(ELEM_FLAGS_REST) && b.and(ELEM_FLAGS_VARIADIC).equals(ELEM_FLAGS_VARIADIC)) {
        // `[...rest, ...T]`
        const f = (c: Checker, n: Pinned<Inference>, t: TypeId): usize | null => {
          const index = n.indexOf(t);
          if (index === null) return null;
          const constraint = baseConstraintOf(c, n.params.room[index]);
          if (constraint === null) return null;
          const again = data(c, constraint);
          const it = again.it;
          if (it.kind === TypeDataKind.Tuple) {
            const flags = it.flags;
            if (!flags.some(x => !x.and(variable).equals(new Wide(0n, 0n)))) return flags.length;
          }
          return null;
        };
        const impliedArity = f(self, n, elementTypes[startLength + 1]);
        if (impliedArity !== null) {
          let found: usize | null = null;
          let count = 0;
          for (let i = elementFlags.length - 1; i >= 0; i--) {
            if (!elementFlags[i].and(variable).equals(new Wide(0n, 0n))) {
              found = count;
              break;
            }
            count++;
          }
          const endIndex = sourceArity - Math.min(found ?? elementFlags.length, sourceArity);
          if (endIndex >= impliedArity) {
            const s = endIndex - impliedArity;
            const startIndex: usize | null = s >= startLength ? endIndex - impliedArity : null;
            if (startIndex !== null) {
              const trailing = tuple(self, subarray(sourceElems, startIndex, endIndex), subarray(sourceFlags, startIndex, endIndex), false);
              const rest = elementTypeOfSlice(self, sourceElems, sourceFlags, startLength, endLength + impliedArity, false);
              if (rest !== null) inferTypes(self, n, rest, elementTypes[startLength]);
              inferTypes(self, n, trailing, elementTypes[startLength + 1]);
            }
          }
        }
      }
    } else if (middleLength === 1 && elementFlags[startLength].and(ELEM_FLAGS_VARIADIC).equals(ELEM_FLAGS_VARIADIC)) {
      // One variadic element gets the source elements between the fixed parts. The
      // inference is speculative if the target ends in optional elements.
      const priority = elementFlags[targetArity - 1].and(ELEM_FLAGS_OPTIONAL).equals(ELEM_FLAGS_OPTIONAL) ? PRIORITY_SPECULATIVE_TUPLE : 0;
      const slice = sliceTuple(self, sourceElems, sourceFlags, startLength, endLength);
      inferWithPriority(self, n, slice, elementTypes[startLength], priority);
    } else if (middleLength === 1 && elementFlags[startLength].and(ELEM_FLAGS_REST).equals(ELEM_FLAGS_REST)) {
      const rest = elementTypeOfSlice(self, sourceElems, sourceFlags, startLength, endLength, false);
      if (rest !== null) inferTypes(self, n, rest, elementTypes[startLength]);
    }
  }
  for (let i = 0; i < endLength; i++) inferTypes(self, n, sourceElems[sourceArity - i - 1], elementTypes[targetArity - i - 1]);
}

/** `sliceTupleType` */
export function sliceTuple(self: Checker, elems: Lasting<TypeId[]>, flags: Lasting<Wide[]>, index: usize, endSkipCount: usize): TypeId {
  const end = Math.max(elems.length - endSkipCount, 0);
  const fixed = fixedLength(flags);
  if (index > fixed) {
    // `getRestArrayTypeOfTupleType`: an array of all the element types from the first
    // non-fixed element on.
    const rest = elementTypeOfSlice(self, elems, flags, fixed, 0, false);
    if (rest !== null) return arrayOf(self, rest);
    return tuple(self, [], [], false);
  }
  if (index >= end) return tuple(self, [], [], false);
  return normalizedTuple(self, subarray(elems, index, end), subarray(flags, index, end), false);
}

/** `getElementTypeOfSliceOfTupleType`, for reading */
export function elementTypeOfSlice(
  self: Checker,
  elems: Lasting<TypeId[]>,
  flags: Lasting<Wide[]>,
  index: usize,
  endSkipCount: usize,
  noReductions: boolean,
): TypeId | null {
  const length = Math.max(elems.length - endSkipCount, 0);
  if (index >= length) return null;
  const types = pinned(new Vec<u32>(64));
  types.reserve(Math.max(length - index, 0));
  for (let i = index; i < length; i++) {
    types.push(flags[i].and(ELEM_FLAGS_VARIADIC).equals(ELEM_FLAGS_VARIADIC) ? indexedAccess(self, elems[i], TYPE_ID_NUMBER) : elems[i]);
  }
  return noReductions ? unionUnreduced(self, types.all()) : checkerUnion(self, types.all());
}

/** `typesDefinitelyUnrelated` */
function typesDefinitelyUnrelated(self: Checker, source: TypeId, target: TypeId): boolean {
  const sourceData = data(self, source);
  const targetData = data(self, target);
  if (sourceData.it.kind === TypeDataKind.Tuple && targetData.it.kind === TypeDataKind.Tuple) {
    const s = sourceData.it.flags;
    const t = targetData.it.flags;
    const variable = ELEM_FLAGS_REST.or(ELEM_FLAGS_VARIADIC);
    const which = ELEM_FLAGS_VARIADIC;
    const holds = !t.some(x => !x.and(which).equals(new Wide(0n, 0n))) && minLength(t) > minLength(s);
    const holds2 =
      holds ||
      (!t.some(x => !x.and(variable).equals(new Wide(0n, 0n))) &&
        (s.some(x => !x.and(variable).equals(new Wide(0n, 0n))) || fixedLength(t) < fixedLength(s)));
    return holds2;
  }
  // Each has a property the other lacks.
  return hasUnmatchedProperty(self, source, target, true) && hasUnmatchedProperty(self, target, source, false);
}

/** `getUnmatchedProperty(source, target, false, matchDiscriminantProperties) != nil` */
function hasUnmatchedProperty(self: Checker, source: TypeId, target: TypeId, matchDiscriminantProperties: boolean): boolean {
  // `getPropertyOfType(source, name)` creates a union's properties one by one, on request.
  const source2 = isOwnReducedApparentType(self, source) ? source : reducedApparentType(self, source);
  const sm = isUnion(self, source2) ? null : checkerMembers(self, source2);
  const tm = membersOfReducedApparentType(self, target);
  if (tm === null) return false;
  return tm.resolved.shape.props.some(x => {
    const targetProp = tm.mapper;
    return isUnmatchedProperty(self, source2, sm, [x, targetProp], matchDiscriminantProperties);
  });
}

/** The loop body of `getUnmatchedPropertiesWorker`, without `requireOptionalProperties`. */
function isUnmatchedProperty(
  self: Checker,
  source: TypeId,
  sourceMembers: Members | null,
  given: [Pinned<Prop>, MapperId],
  matchDiscriminantProperties: boolean,
): boolean {
  const [tp, targetMapper] = given;
  const partial = PROP_FLAGS_READ_PARTIAL | PROP_FLAGS_WRITE_PARTIAL;
  if ((tp.flags & (PROP_FLAGS_OPTIONAL | partial)) !== 0 || isStaticPrivateName(self, tp)) return false;
  const sourceProp =
    sourceMembers !== null ? propertyInType(self, source, sourceMembers, tp.name) : getPropertyOfType(self, source, tp.name);
  if (sourceProp === null) return true;
  const [sp, sourceMapper] = sourceProp;
  if (!matchDiscriminantProperties) return false;
  const expected = typeOfProp(self, tp, targetMapper);
  if (!isUnit(self, expected)) return false;
  const actual = typeOfProp(self, sp, sourceMapper);
  return !(isAny(self, actual) || withFreshness(self, actual, false) === withFreshness(self, expected, false));
}

/**
 * `resolveStructuredTypeMembers(getReducedApparentType(ty))`, which is where
 * `getPropertiesOfType`, `getPropertyOfType` and `getIndexInfosOfType` look.
 */
function membersOfReducedApparentType(self: Checker, ty: TypeId): Members | null {
  "use inline";
  const apparent = isOwnReducedApparentType(self, ty) ? ty : reducedApparentTypeAsObject(self, ty);
  return checkerMembers(self, apparent);
}

function isPlainObjectThatCannotBeReduced(self: Checker, ty: TypeId): boolean {
  const summary = checkerTypes(self).summary(ty);
  const flags = summary.getObjectFlags();
  return summary.isPlainObject() && (flags & OBJECT_FLAGS_MAY_BE_REDUCED) !== OBJECT_FLAGS_MAY_BE_REDUCED;
}

function isOwnReducedApparentType(self: Checker, ty: TypeId): boolean {
  "use inline";
  return isPlainObjectThatCannotBeReduced(self, ty) && self.neverInProgress.length === 0;
}

/** `isTypeOrBaseIdenticalTo` */
function isTypeOrBaseIdenticalTo(self: Checker, s: TypeId, t: TypeId): boolean {
  if (t === TYPE_ID_MISSING) return s === t;
  return (
    isIdentical(self, s, t) ||
    ((checkerFlags(self, t) & STRING) !== 0 && (checkerFlags(self, s) & STRING_LITERAL) !== 0) ||
    ((checkerFlags(self, t) & NUMBER) !== 0 && (checkerFlags(self, s) & NUMBER_LITERAL) !== 0)
  );
}

/** `inferFromProperties` */
function inferFromProperties(self: Checker, n: Pinned<Inference>, source: TypeId, target: TypeId): void {
  // `getPropertiesOfObjectType`
  if (!isObjectType(self, target)) return;
  const sm = checkerMembers(self, source);
  const tm = checkerMembers(self, target);
  if (!(sm !== null && tm !== null)) return;
  const inherited = pinned(inheritedOf(self, sm.resolved.shape));
  for (const tp of tm.resolved.shape.props) {
    // `getPropertyOfType(source, targetProp.Name)` comes before either `getTypeOfSymbol`: a
    // target property that the source lacks may be the one whose type is being resolved.
    const among = propertyAmong(self, source, sm, inherited, tp.name);
    if (among === null) continue;
    const [sp, sourceMapper] = among;
    const actual = typeOfPropAsRead(self, sp, sourceMapper);
    const expected = typeOfPropAsRead(self, tp, tm.mapper);
    inferTypes(self, n, actual, expected);
  }
}

/** `inferFromSignatures` */
function inferFromSignatures(self: Checker, n: Pinned<Inference>, source: TypeId, target: TypeId, construct: boolean): void {
  // FOR SPEED: few object types have signatures, and `signatures` stores a list for every
  // type it's called with.
  if (isObjectType(self, source)) {
    const sourceMembers = checkerMembers(self, source);
    if (sourceMembers !== null && !sourceMembers.hasSignaturesOfKind(construct)) return;
  }
  const sourceSignatures = signatures(self, source, construct);
  const sourceLen = listDeref<SigId>(sourceSignatures).length;
  if (sourceLen === 0) return;
  const it = data(self, source).it;
  const returnOnly = it.kind === TypeDataKind.Synth && it.value.literal === Literalness.Partial;
  // `returnOnlyType`: a context sensitive function, retained only for its return type.
  // From the last signature to the first. If the source has fewer, its first signature is
  // paired with the remaining target signatures.
  const targetSignatures = signatures(self, target, construct);
  const all = listDeref<SigId>(targetSignatures);
  for (let i = 0; i < all.length; i++) {
    const t = all[i];
    const sourceIndex = Math.max(sourceLen + i - listDeref<SigId>(targetSignatures).length, 0);
    inferFromSignature(self, n, listDeref<SigId>(sourceSignatures)[sourceIndex], t, returnOnly);
  }
}

/**
 * `instantiateSig(sig, mapper)`, where `sig` is the only call (or construct) signature among
 * the members of `ty` and `mapper` is their mapper. `signatures` caches it for an object type
 * that is inspected as is.
 */
export function instantiateOnlySig(self: Checker, ty: TypeId, construct: boolean, sig: SigId, mapper: MapperId): SigId {
  if (mapper === MAPPER_ID_IDENTITY) return sig;
  const tyData = data(self, ty);
  const hasCachedSignatures = tyData.it.kind === TypeDataKind.Anon ? tyData.it.origin.kind !== OriginKind.Mapped : isObjectType(self, ty);
  if (hasCachedSignatures) {
    const cachedSignatures = signatures(self, ty, construct);
    const all = listDeref<SigId>(cachedSignatures);
    if (all.length === 1) {
      const only = all[0];
      return only;
    }
  }
  return instantiateSig(self, sig, mapper);
}

/**
 * The core of `instantiateTypeWithSingleGenericCallSignature`. `generic` is passed where
 * `contextual`, which isn't generic, is expected, by a function that returns a function. If
 * it contributes new inferences for the type parameters being inferred, they are expressed in
 * its own type parameters, which then become those of the returned function.
 */
export function adoptGenericArgument(self: Checker, n: Pinned<Inference>, generic: SigId, contextual: SigId): boolean {
  if (n.candidates.all().every(x => x.covariant.length !== 0 || x.contravariant.length !== 0)) return false;
  const scratch = newInference(self, n.params.all(), n.sig);
  const isAdopted = adoptInferences(self, n, scratch, generic, contextual);
  recycleInference(self, scratch);
  return isAdopted;
}

function adoptInferences(self: Checker, n: Pinned<Inference>, scratch: Pinned<Inference>, generic: SigId, contextual: SigId): boolean {
  const typePairs = parameterTypePairs(self, generic, contextual).all();
  for (const [s, t] of typePairs) inferEx(self, scratch, s, t, 0, true);
  if (!scratch.candidates.all().some(x => x.covariant.length !== 0 || x.contravariant.length !== 0)) return false;
  const typePair = returnTypePair(self, generic, contextual);
  if (typePair !== null) infer(self, scratch, typePair.s, typePair.t, 0);
  // `hasOverlappingInferences`
  const candidates = n.candidates.all();
  const scratchCandidates = scratch.candidates.all();
  const count = Math.min(candidates.length, scratchCandidates.length);
  let found: boolean = false;
  for (let i = 0; i < count; i++) {
    const c = candidates[i];
    if (c.covariant.length !== 0 || c.contravariant.length !== 0) {
      const scratchCandidatesC = scratchCandidates[i];
      if (scratchCandidatesC.covariant.length !== 0 || scratchCandidatesC.contravariant.length !== 0) {
        found = true;
        break;
      }
    }
  }
  if (found) return false;
  // `mergeInferences`
  const candidates2 = n.candidates.all();
  const candidates3 = scratch.candidates.all();
  const count2 = Math.min(candidates2.length, candidates3.length);
  for (let i = 0; i < count2; i++) {
    const target = candidates2[i];
    const source = candidates3[i];
    if (source.covariant.length !== 0 || source.contravariant.length !== 0) target.copyFrom(source);
  }
  return true;
}

/**
 * `inferFromSignature(getBaseSignature(source),
 * getErasedSignature(target))`. `return_only` is `SignatureFlagsIsNonInferrable`.
 */
function inferFromSignature(self: Checker, n: Pinned<Inference>, source: SigId, target: SigId, returnOnly: boolean): void {
  const more = isSigOfContextSensitiveFunction(self, source) || isSigOfContextSensitiveFunction(self, target);
  n.hasReachedContextualFunction ||= more;
  const isUnderStrictFunctionTypes = compiledFileIsUnderStrictFunctionTypes(self, source);
  const source2 = baseSig(self, source);
  const declared = declaredSig(self, target);
  const decl = sigDecl(self, declared);
  let isMethod: boolean;
  if (decl !== null) {
    const [file, func] = decl;
    const kind = treesOfAnyFile(self, file).hir.fns[func].kind;
    if (kind === FnKind.Method || kind === FnKind.Constructor) isMethod = true;
    else isMethod = false;
  } else {
    isMethod = false;
  }
  // The target's own type parameters are irrelevant. They may be the very declarations that
  // are being inferred: the members of the return type of `flat` include `flat`.
  const target2 = erasedSig(self, target);
  if (!returnOnly) {
    // Once a bivariant signature has been crossed, everything nested in it is bivariant.
    const savedBivariant = n.bivariant;
    n.bivariant ||= isMethod;
    const strict = isUnderStrictFunctionTypes || (n.priority & PRIORITY_ALWAYS_STRICT) !== 0;
    const all = parameterTypePairs(self, source2, target2).all();
    for (const [s, t] of all) {
      if (strict) inferFromContravariantTypes(self, n, s, t);
      else inferTypes(self, n, s, t);
    }
    n.bivariant = savedBivariant;
  }
  const typePair = returnTypePair(self, source2, target2);
  if (typePair !== null) inferTypes(self, n, typePair.s, typePair.t);
}

/**
 * True if `sig`'s type parameters, `this` type and parameter types come from a contextual
 * signature. That's `assignedSignature`, which may belong to a check in progress and differs
 * before and after that check.
 */
function isSigOfContextSensitiveFunction(self: Checker, sig: SigId): boolean {
  const decl = sigDecl(self, sig);
  if (decl === null) return false;
  const [file, func] = decl;
  const owner = takesContext(self, file, func);
  return owner !== null && isContextSensitive(self, file, owner);
}

/** Returns the pairs `applyToParameterTypes` visits. */
export function parameterTypePairs(self: Checker, source: SigId, target: SigId): Vec<[TypeId, TypeId]> {
  const tp = sigParams(self, target);
  // `getTypeAtPosition(source, i)`, and `getRestTypeAtPosition(source, ..)` for all remaining
  // positions.
  const all = listDeref<SigParam>(tp);
  let requested: usize;
  done: {
    if (all.length > 0) {
      const last = all[all.length - 1];
      if (last.rest) {
        requested = USIZE_MAX;
        break done;
      }
    }
    requested = listDeref<SigParam>(tp).length;
  }
  // `getParameterCount(source)`, then `getThisTypeOfSignature`, then `getTypeAtPosition`.
  requestTypeOfRestParameter(self, source);
  const s = sigThisType(self, source);
  let thisTypes: [TypeId, TypeId] | null;
  if (s !== null) {
    const thisType = sigThisType(self, target);
    thisTypes = thisType !== null ? [s, thisType] : null;
  } else {
    thisTypes = null;
  }
  const sp = sigParamsUpTo(self, source, requested);
  const sourceCount = parameterCount(self, listDeref<SigParam>(sp));
  const targetCount = parameterCount(self, listDeref<SigParam>(tp));
  const sourceRest = effectiveRestType(self, listDeref<SigParam>(sp));
  const targetRest = effectiveRestType(self, listDeref<SigParam>(tp));
  const targetNonRestCount = targetRest !== null ? targetCount - 1 : targetCount;
  const paramCount = sourceRest !== null ? targetNonRestCount : Math.min(sourceCount, targetNonRestCount);
  // `getTypeAtPosition(target, i)`
  noteParameterTypesResolved(self, target, listDeref<SigParam>(tp), paramCount);
  const pairs = pinned(roomy<[u32, u32]>(paramCount + 2, 64));
  if (thisTypes !== null) pairs.push(thisTypes);
  for (let i = 0; i < paramCount; i++) {
    const s = paramTypeAt(self, listDeref<SigParam>(sp), i) ?? TYPE_ID_ANY;
    const t = paramTypeAt(self, listDeref<SigParam>(tp), i) ?? TYPE_ID_ANY;
    pairs.push([s, t]);
  }
  if (targetRest !== null) {
    // For a `const` type parameter whose constraint doesn't require a mutable array, the
    // rest type is readonly.
    const readonly = isConstTypeVariable(self, targetRest, 0) && !check_Parts(self, targetRest).some(x => isMutableArrayLike(self, x));
    pairs.push([restTypeAtPosition(self, listDeref<SigParam>(sp), paramCount, readonly), targetRest]);
  }
  return pairs.moved();
}

/** `isMutableArrayLikeType` */
function isMutableArrayLike(self: Checker, ty: TypeId): boolean {
  if (isMutableArrayOrTuple(self, ty)) return true;
  if (isAny(self, ty) || typeIdIsUndefined(ty) || typeIdIsNull(ty)) return false;
  const anyArray = arrayOf(self, TYPE_ID_ANY);
  return isAssignable(self, ty, anyArray);
}

/**
 * Returns the pair `applyToReturnTypes` visits, if any. The source's type predicate or return
 * type is resolved only if needed.
 */
function returnTypePair(self: Checker, source: SigId, target: SigId): ReturnTypePair | null {
  // `typePredicateKindsMatch`
  const t = sigPredicate(self, target);
  if (t !== null) {
    const s = sigPredicate(self, source);
    if (s !== null && t.asserts === s.asserts && t.param === s.param) {
      const s2 = s.ty;
      const t2 = t.ty;
      if (s2 !== null && t2 !== null) return new ReturnTypePair(s2, t2);
    }
  }
  // A `NoInfer<T>` in the declaration is preserved.
  const t2 = sigReturn(self, target);
  if (!couldContainTypeVariables(self, t2)) return null;
  const s = sigReturn(self, source);
  return new ReturnTypePair(s, t2);
}

/** `inferFromIndexTypes` */
function inferFromIndexTypes(self: Checker, n: Pinned<Inference>, source: TypeId, target: TypeId): void {
  const apparent = isOwnReducedApparentType(self, target) ? target : reducedApparentTypeAsObject(self, target);
  const sm = checkerMembers(self, source);
  const tm = structuredMembers(self, apparent);
  if (!(sm !== null && tm !== null)) return;
  if (tm.indexInfos().length === 0) return;
  const sourceData = data(self, source);
  const holds =
    sourceData.it.kind === TypeDataKind.Anon &&
    sourceData.it.origin.kind === OriginKind.Mapped &&
    holdsFor(data(self, target), data2 => data2.it.kind === TypeDataKind.Anon && data2.it.origin.kind === OriginKind.Mapped);
  const priority = holds ? PRIORITY_HOMOMORPHIC : 0;
  // A type known to have exactly its visible properties has an implicit index signature.
  // `inferFromTypes` has replaced the source with `getApparentType(source)`, unless the
  // constraints of type parameters are to be ignored.
  const apparentSource = (n.priority & PRIORITY_NO_CONSTRAINTS) !== 0 ? source : apparentTypeOfIntersection(self, source);
  if (isObjectTypeWithInferableIndex(self, apparentSource)) {
    for (const info of tm.indexInfos()) {
      const expected = instantiate(self, info.value, tm.mapper);
      const types = pinned(new Vec<u32>(64));
      for (const prop of sm.resolved.shape.props) {
        if (isPropertyApplicableToIndex(self, source, prop, info.key)) {
          // The type of the property when it is present.
          const ty = typeOfProp(self, prop, sm.mapper);
          types.push((prop.flags & PROP_FLAGS_OPTIONAL) !== 0 ? removeMissingOrUndefinedType(self, ty) : ty);
        }
      }
      for (const other of structured(self, sm).indexInfos()) {
        if (other.key === info.key || isApplicableIndexType(self, other.key, info.key))
          types.push(instantiate(self, other.value, sm.mapper));
      }
      if (types.length !== 0) inferWithPriority(self, n, checkerUnion(self, types.all()), expected, priority);
    }
  }
  for (const info of tm.indexInfos()) {
    const indexed = structured(self, sm);
    const sourceInfo = applicableIndexInfo(self, indexed, info.key);
    if (sourceInfo !== null) {
      const expected = instantiate(self, info.value, tm.mapper);
      inferWithPriority(self, n, sourceInfo.value, expected, priority);
    }
  }
}

/** `inferToMappedType`. Returns true if it handled the inference. */
function inferToMappedType(self: Checker, n: Pinned<Inference>, source: TypeId, target: TypeId, constraint: TypeId): boolean {
  const constraintData = data(self, constraint);
  switch (constraintData.it.kind) {
    case TypeDataKind.Union:
    case TypeDataKind.Intersection: {
      const constraintData = data(self, constraint);
      const parts = constraintData.it.kind === TypeDataKind.Intersection ? constraintData.it.value : check_Parts(self, constraint);
      let result: boolean = false;
      for (const t of parts) {
        const more = inferToMappedType(self, n, source, target, t);
        result ||= more;
      }
      return result;
    }
    case TypeDataKind.Keyof: {
      const of = constraintData.it.value;
      // `{ [P in keyof T]: X }`: reverse the mapping to recover the type it was mapped
      // from, and infer from that to `T`, at a lower priority than a direct inference to
      // `T`, and lower still if it is only partial.
      const index = n.indexOf(of);
      if (index !== null && n.candidates.room[index].fixed === null) {
        const inferred = reverseMappedType(self, source, target, of);
        if (inferred !== null) {
          const priority = isNonInferrable(self, source) ? PRIORITY_PARTIAL_HOMOMORPHIC : PRIORITY_HOMOMORPHIC;
          inferWithPriority(self, n, inferred, of, priority);
        }
      }
      return true;
    }
    case TypeDataKind.TypeParam: {
      // `{ [P in K]: X }`: `K` is the keys of the source.
      const again = data(self, source);
      const it = again.it;
      let keys: TypeId;
      if (it.kind === TypeDataKind.Synth && literalnessIsOfPattern(it.value.literal)) {
        const shape = it.value;
        // `patternForType`, `IndexFlagsNoIndexSignatures`: the `...rest` of a pattern
        // isn't a key.
        const keys2 = pinned(roomy<u32>(shape.props.length));
        for (const prop of shape.props.all()) {
          const keyType = keyTypeOfName(self, prop.name);
          if (keyType !== null) keys2.push(keyType);
        }
        for (const item of shape.index.all()) {
          const key = item.key;
          if (!(key === TYPE_ID_NUMBER || key === TYPE_ID_SYMBOL)) continue;
          keys2.push(item.key);
        }
        keys = checkerUnion(self, keys2.all());
      } else {
        keys = keyof(self, source);
      }
      inferWithPriority(self, n, keys, constraint, PRIORITY_MAPPED_CONSTRAINT);
      // With `K extends keyof T`, as for `{ [P in keyof T]: X }`. That is `Pick<T, K>`.
      const extended = constraintOf(self, constraint);
      if (extended !== null && inferToMappedType(self, n, source, target, extended)) return true;
      // `X` is the type of the properties of the source.
      const sm = checkerMembers(self, source);
      if (sm === null) return true;
      const all = sm.resolved.shape.props;
      const types = pinned(new Vec<u32>());
      types.reserve(all.length);
      for (const item of all) types.push(typeOfPropWithMissing(self, item, sm.mapper));
      const indexed = structured(self, sm);
      for (const item of indexed.indexInfos()) {
        if (item.isEnumNumberIndexInfo) continue;
        types.push(instantiate(self, item.value, sm.mapper));
      }
      const union2 = checkerUnion(self, types.all());
      const template = mappedTemplate(self, target);
      inferTypes(self, n, union2, template);
      return true;
    }
    default:
      return false;
  }
}

/** `createReverseMappedType`. Returns the type that `{ [P in keyof T]: X }` maps to `source`. */
export function reverseMappedType(self: Checker, source: TypeId, target: TypeId, of: TypeId): TypeId | null {
  const members = membersOfReducedApparentType(self, source);
  if (members === null) return null;
  // It requires a string index signature, or properties that aren't all omitted.
  if (!(
    structured(self, members)
      .indexInfos()
      .some(x => x.key === TYPE_ID_STRING) ||
    (members.resolved.shape.props.length !== 0 && isPartiallyInferable(self, source))
  ))
    return null;
  const element = arrayElement(self, source);
  if (element !== null) {
    const element2 = inferReverseMappedType(self, element, target, of);
    if (element2 === null) return null;
    const readonly = isReferenceToGlobal(self, source, ReadonlyArray, 1);
    return readonly ? readonlyArrayOf(self, element2) : arrayOf(self, element2);
  }
  const sourceData = data(self, source);
  if (sourceData.it.kind === TypeDataKind.Tuple) {
    const flags = sourceData.it.flags;
    const readonly = sourceData.it.readonly;
    const sourceTypeArguments = typeArguments(self, source);
    const elementTypes = pinned(new Vec<u32 | null>(64));
    elementTypes.reserve(sourceTypeArguments.length);
    for (const sourceTypeArgument of sourceTypeArguments) elementTypes.push(inferReverseMappedType(self, sourceTypeArgument, target, of));
    const all = elementTypes.all();
    const elementTypes2 = pinned(new Vec<u32>(64));
    const found = all.every(item => {
      if (item !== null) elementTypes2.push(item);
      return item !== null;
    });
    if (!found) return null;
    const addsOptional = mappedOptionalModifier(self, target) === MappedModifier.Add;
    const elementInfos = pinned(new Vec<Wide>(128));
    elementInfos.reserve(flags.length);
    for (const flag of flags) {
      elementInfos.push(
        addsOptional && flag.and(ELEM_FLAGS_OPTIONAL).equals(ELEM_FLAGS_OPTIONAL)
          ? elemFlagsWithLabel(ELEM_FLAGS_REQUIRED, elemFlagsLabeledDeclaration(flag))
          : flag,
      );
    }
    return normalizedTuple(self, elementTypes2.all(), elementInfos.all(), readonly);
  }
  // Its members are resolved on demand.
  return intern(self, new Held({ kind: TypeDataKind.ReverseMapped, source, mapped: target, of }));
}

/**
 * `t.objectFlags&ObjectFlagsNonInferrableType != 0`: `ty` is, or contains, `autoType`,
 * `silentNeverType` or a literal checked without its context sensitive functions.
 */
export function isNonInferrable(self: Checker, ty: TypeId): boolean {
  const flags = checkerTypes(self).objectFlags(ty);
  return (
    (flags & OBJECT_FLAGS_NON_INFERRABLE_TYPE) === OBJECT_FLAGS_NON_INFERRABLE_TYPE ||
    ((flags & OBJECT_FLAGS_NON_INFERRABLE_BY_ALIAS) === OBJECT_FLAGS_NON_INFERRABLE_BY_ALIAS && isNonInferrableByAlias(self, ty))
  );
}

/** `isNonInferrable` for a type that has `ObjectFlags.NON_INFERRABLE_BY_ALIAS` only. */
function isNonInferrableByAlias(self: Checker, ty: TypeId): boolean {
  const tyData = data(self, ty);
  {
    let shortList: Lasting<TypeId[]>;
    let list: Lasting<TypeId[]>;
    arm2: {
      arm: {
        switch (tyData.it.kind) {
          case TypeDataKind.Synth: {
            const shape = tyData.it.value;
            const found = shape.props.all().some(item => {
              const source = item.source;
              const holds =
                source.kind === PropSourceKind.Copy && isNonInferrable(self, source.first)
                  ? true
                  : source.kind === PropSourceKind.Type && isNonInferrable(self, source.value)
                    ? true
                    : false;
              return holds;
            });
            return found;
          }
          case TypeDataKind.Tuple:
            if (tyData.it.elems.kind === TypeArgumentsKind.Given) {
              shortList = tyData.it.elems.value;
              break arm;
            }
            break;
          case TypeDataKind.Ref:
            if (tyData.it.args.kind === TypeArgumentsKind.Given) {
              shortList = tyData.it.args.value;
              break arm;
            }
            break;
          case TypeDataKind.Union:
            list = tyData.it.value;
            break arm2;
          case TypeDataKind.Intersection:
            list = tyData.it.value;
            break arm2;
          case TypeDataKind.Anon:
          case TypeDataKind.Fns: {
            // `instantiateAnonymousType`: `objectFlags |=
            // getPropagatingFlagsOfTypes(aliasTypeArguments)`. A type substituted for a type
            // parameter in an anonymous type doesn't mark it, unless the anonymous type has an
            // alias and the substituted type is a type argument of the alias.
            const alias = aliasOfType(self, ty);
            return alias !== null && alias[1].all().some(x => isNonInferrable(self, x));
          }
        }
        return false;
      }
      return shortList.some(x => isNonInferrable(self, x));
    }
    return list.some(x => isNonInferrable(self, x));
  }
}

/** `isPartiallyInferableType` */
function isPartiallyInferable(self: Checker, ty: TypeId): boolean {
  if (!isNonInferrable(self, ty)) return true;
  if (isObjectLiteralType(self, ty)) {
    const tyMembers = checkerMembers(self, ty);
    let holds: boolean;
    if (tyMembers !== null) {
      holds = tyMembers.resolved.shape.props.some(x => {
        const ty = typeOfProp(self, x, tyMembers.mapper);
        return isPartiallyInferable(self, ty);
      });
    } else {
      holds = false;
    }
    return holds;
  }
  return isTuple(self, ty) && typeArguments(self, ty).some(x => isPartiallyInferable(self, x));
}

/** `resolveReverseMappedTypeMembers` for `ty`. */
export function buildReverseMappedShape(self: Checker, ty: TypeId, source: TypeId, target: TypeId, of: TypeId): Shape {
  const shape = pinned(Shape.newIn());
  const members = membersOfReducedApparentType(self, source);
  if (members === null) return shape.moved();
  const addsOptional = mappedOptionalModifier(self, target) === MappedModifier.Add;
  const origin = mappedOrigin(self, target);
  const addsReadonly = origin !== null && mappedDecl(self, origin[0], origin[1]).readonly === MappedModifier.Add;
  const info =
    structured(self, members)
      .indexInfos()
      .find(item => item.key === TYPE_ID_STRING) ?? null;
  if (info !== null) {
    const value = inferReverseMappedType(self, instantiate(self, info.value, members.mapper), target, of) ?? TYPE_ID_UNKNOWN;
    shape.index.push(IndexInfo.new(TYPE_ID_STRING, value, !addsReadonly && info.readonly));
  }
  const limited = limitedConstraint(self, target, of);
  for (const prop of members.resolved.shape.props) {
    // Properties that the rest of the constraint filters out wouldn't have passed through
    // the mapping.
    if (limited !== null) {
      const key = keyTypeOfProp(self, source, prop);
      if (key !== null && !isAssignable(self, key, limited)) continue;
    }
    // `links.propertyType = c.getTypeOfSymbol(prop)`
    typeOfPropWithMissing(self, prop, members.mapper);
    // It has `prop`'s `nameType` and `Declarations`, and no `ValueDeclaration`.
    let flags: PropFlags = nameFlagOfCopy(self, source, prop, true);
    if (!addsOptional && (prop.flags & PROP_FLAGS_OPTIONAL) !== 0) flags = (flags | PROP_FLAGS_OPTIONAL) >>> 0;
    if (!addsReadonly && (prop.flags & PROP_FLAGS_READONLY) !== 0) flags = (flags | PROP_FLAGS_READONLY) >>> 0;
    shape.props.push(
      new Prop(
        prop.name,
        flags,
        { kind: PropSourceKind.ReverseMapped, first: ty, second: checkerListOf(self, declaredProperties([prop])) },
        MAPPER_ID_IDENTITY,
        nameTypeOfCopy(self, source, prop),
      ),
    );
  }
  return shape.moved();
}

/** `getTypeOfReverseMappedSymbol` for the property `name` of the reverse mapped type `ty`. */
export function typeOfReverseMappedProp(self: Checker, ty: TypeId, name: SemaAtom): TypeId {
  const tyData = data(self, ty);
  if (tyData.it.kind !== TypeDataKind.ReverseMapped) return TYPE_ID_BLANK;
  const { source, mapped, of } = tyData.it;
  const members = membersOfReducedApparentType(self, source);
  if (members === null) return TYPE_ID_BLANK;
  const prop = members.resolved.prop(name);
  if (prop === null) return TYPE_ID_BLANK;
  const propertyType = typeOfPropWithMissing(self, prop, members.mapper);
  // `{ [P in keyof T[K]]: X }` was mapped from the same type as `{ [P in keyof T]: X }`.
  // Normalizing to that form creates fewer types.
  let mapped2: TypeId = mapped;
  let of2: TypeId = of;
  const data2 = data(self, of2);
  if (data2.it.kind === TypeDataKind.IndexedAccess) {
    const { obj, index } = data2.it;
    if (data(self, obj).it.kind === TypeDataKind.TypeParam) {
      if (data(self, index).it.kind === TypeDataKind.TypeParam) {
        // `replaceIndexedAccess`: `[T][0]` is `T`.
        const zero = numberLiteral(self, 0, false);
        const one = tuple(self, [obj], [ELEM_FLAGS_REQUIRED], false);
        const mapper = mapperFrom(self, [index, obj], [zero, one]);
        const replaced = instantiate(self, mapped2, mapper);
        if (mappedOrigin(self, replaced) !== null) {
          mapped2 = replaced;
          of2 = obj;
        }
      }
    }
  }
  return inferReverseMappedType(self, propertyType, mapped2, of2) ?? TYPE_ID_UNKNOWN;
}

/** `getLimitedConstraint`. Returns the `K` in `{ [P in keyof T & K]: X }`. */
function limitedConstraint(self: Checker, target: TypeId, of: TypeId): TypeId | null {
  const constraint = mappedKeys(self, target);
  // `keyof T & ("a" | "b")` has already been distributed to `keyof T & "a" | keyof T & "b"`.
  const constraintData = data(self, constraint);
  const unionOrigin = checkerOrigin(self, constraint);
  let typeIds: Lasting<TypeId[]>;
  if (constraintData.it.kind === TypeDataKind.Union && unionOrigin.kind === UnionOriginKind.Intersection) {
    const types = unionOrigin.value;
    typeIds = types;
  } else if (constraintData.it.kind === TypeDataKind.Intersection) {
    const types = constraintData.it.value;
    typeIds = types;
  } else {
    return null;
  }
  const constraintType = intern(self, new Held({ kind: TypeDataKind.Keyof, value: of }));
  const others = pinned(new Vec<u32>(64));
  for (const item of typeIds) {
    if (item === constraintType) continue;
    others.push(item);
  }
  const limited = intersection(self, others.all());
  return !typeIdIsNever(limited) ? limited : null;
}

/** `inferReverseMappedType` */
function inferReverseMappedType(self: Checker, source: TypeId, target: TypeId, of: TypeId): TypeId | null {
  const cached = self.p.reverseMappedCache.lookUp(self.task, [source, target, of]);
  if (cached !== undefined) return cached ?? TYPE_ID_UNKNOWN;
  const scope = beginScope(self);
  const push = 2 * self.reverseMappedSourceStack.length;
  self.reverseMappedSourceStack.push([source, push + 1]);
  self.reverseMappedTargetStack.push([target, push]);
  const saved = self.reverseExpanding;
  const sources = pinned(self.reverseMappedSourceStack.taken());
  const targets = pinned(self.reverseMappedTargetStack.taken());
  if (isDeeplyNestedType(self, source, [sources.all(), targets.all()], true, 2)) self.reverseExpanding |= 1;
  if (isDeeplyNestedType(self, target, [sources.all(), targets.all()], false, 2)) self.reverseExpanding |= 2;
  self.reverseMappedSourceStack.become(sources);
  self.reverseMappedTargetStack.become(targets);
  const before = interruptions(self);
  let result: TypeId | null;
  if (self.reverseExpanding !== 3) {
    // `inferReverseMappedTypeWorker`: `T[P]` is what is inferred.
    self.reverseMappedInferencesFrom.push(self.stack.length);
    const param = mappedTypeParam(self, target);
    const element = indexedAccess(self, of, param);
    const template = mappedTemplate(self, target);
    const inner = newInference(self, [element], null);
    infer(self, inner, source, template, 0);
    const inferred = typeFromInference(self, inner.candidates.room[0]) ?? TYPE_ID_UNKNOWN;
    recycleInference(self, inner);
    const widened = getWidenedType(self, inferred);
    if (self.reverseMappedInferencesFrom.length > 0) self.reverseMappedInferencesFrom.pop();
    result = widened;
  } else {
    result = null;
  }
  if (self.reverseMappedSourceStack.length > 0) self.reverseMappedSourceStack.pop();
  if (self.reverseMappedTargetStack.length > 0) self.reverseMappedTargetStack.pop();
  self.reverseExpanding = saved;
  // `c.reverseMappedCache[key] = t` at every return, whatever is in progress, so the
  // outermost call for a key assigns last. A result cut short by a rejected request or by a
  // limit tsgo doesn't have isn't stored.
  const interruptions2 = interruptions(self);
  const isCutShort = !(before[0] === interruptions2[0] && before[1] === interruptions2[1] && before[2] === interruptions2[2]);
  const endScope = endScopeByCounters(self, scope);
  let stored: Stored | null;
  if (!(endScope instanceof ThrownTaskOpen) && self.reverseMappedSourceStack.length !== 0) {
    // Nested inside another call, the result depends on the two stacks, and the outer call
    // may have the same key.
    stored = storedHeldBack(endScope);
  } else {
    if (!(endScope instanceof ThrownTaskOpen)) stored = endScope;
    else stored = !isCutShort ? newStored() : null;
  }
  if (stored !== null) self.p.reverseMappedCache.rewrite(self.task, [source, target, of], result, stored);
  return result;
}

/** `getRestTypeAtPosition` */
export function restTypeAtPosition(self: Checker, params: Lasting<SigParam[]>, pos: usize, readonly: boolean): TypeId {
  const count = parameterCount(self, params);
  const minArgumentCount = relateMinArgumentCount(self, params);
  const restType = effectiveRestType(self, params);
  if (restType !== null && pos + 1 >= count) {
    if (pos + 1 === count) return restType;
    const element = indexedAccess(self, restType, TYPE_ID_NUMBER);
    return arrayOf(self, element);
  }
  const types = pinned(new Vec<u32>(64));
  const infos = pinned(new Vec<Wide>(128));
  for (let i = pos; i < count; i++) {
    let ty: u32;
    let flags: Wide;
    if (restType !== null && i + 1 === count) {
      ty = restType;
      flags = ELEM_FLAGS_VARIADIC;
    } else {
      ty = paramTypeAt(self, params, i) ?? TYPE_ID_ANY;
      flags = i < minArgumentCount ? ELEM_FLAGS_REQUIRED : ELEM_FLAGS_OPTIONAL;
    }
    types.push(ty);
    infos.push(elemFlagsWithLabel(flags, nameableDeclarationAtPosition(self, params, i)));
  }
  return normalizedTuple(self, types.all(), infos.all(), readonly);
}

/** `getNameableDeclarationAtPosition` */
function nameableDeclarationAtPosition(self: Checker, params: Lasting<SigParam[]>, pos: usize): LabeledDeclaration {
  if (params.length === 0) return LABELED_DECLARATION_NONE;
  const last = params[params.length - 1];
  const paramCount = params.length - bitOf(last.rest);
  if (pos < paramCount) {
    const parameter = params[pos];
    const declaration = parameter.declaration;
    if (declaration !== null) {
      const [file, p] = declaration;
      if (atomIsSome(parameter.name)) return new LabeledDeclaration(parameter.name, file, checkerHir(self, file).params[p].pos);
    }
    return LABELED_DECLARATION_NONE;
  }
  if (!last.rest) return LABELED_DECLARATION_NONE;
  const data2 = data(self, last.ty);
  if (data2.it.kind === TypeDataKind.Tuple) {
    const flags = data2.it.flags;
    const at = pos - paramCount;
    return at < flags.length ? elemFlagsLabeledDeclaration(flags[at]) : LABELED_DECLARATION_NONE;
  }
  const declaration = last.declaration;
  if (declaration !== null) {
    const [file, p] = declaration;
    if (atomIsSome(last.name)) {
      // `isValidDeclarationForTupleLabel`: `name` is `NONE` for a pattern.
      return new LabeledDeclaration(last.name, file, checkerHir(self, file).params[p].pos);
    }
  }
  return LABELED_DECLARATION_NONE;
}

/** `getBaseSignature`: `sig` with each of its type parameters replaced by its base constraint. */
function baseSig(self: Checker, sig: SigId): SigId {
  "use inline";
  return derivedSig(self, sig, DerivedSig.Base, c => deriveBaseSig(c, sig));
}

function deriveBaseSig(self: Checker, sig: SigId): SigId {
  const params = sigTypeParams(self, sig);
  if (listDeref<TypeId>(params).length === 0) return sig;
  const outer = outerMapperOfSig(self, sig);
  const all = listDeref<TypeId>(params);
  const bases = pinned(new Vec<u32>(64));
  bases.reserve(all.length);
  for (const item of all) {
    const c = constraintOfTypeParam(self, item);
    bases.push(c !== null && isClonedTypeParam(self, item) ? c : c !== null ? instantiate(self, c, outer) : TYPE_ID_UNKNOWN);
  }
  // Repeated until mutually dependent constraints reduce to outer types; whatever is still
  // circular becomes `any`.
  const toConstraints = mapperFrom(self, listDeref<TypeId>(params), bases.all());
  const end = listDeref<TypeId>(params).length;
  for (let i = 1; i < end; i++) {
    const all = bases.all();
    for (let i2 = 0; i2 < all.length; i2++) {
      const next = instantiate(self, all[i2], toConstraints);
      all[i2] = next;
    }
  }
  const anys = pinned(vecOf<u32>(filled<u32>(listDeref<TypeId>(params).length, TYPE_ID_ANY)));
  const eraser = mapperFrom(self, listDeref<TypeId>(params), anys.all());
  const basesAll = bases.all();
  for (let i = 0; i < basesAll.length; i++) {
    const next = instantiate(self, basesAll[i], eraser);
    basesAll[i] = next;
  }
  return withOwnTypeParams(self, sig, listDeref<TypeId>(params), bases.all());
}

/**
 * `assignContextualParameterTypes`: a context sensitive function expression, arrow function or
 * object literal method without type parameters adopts those of its contextual signature
 * (`sig.typeParameters = context.typeParameters`). Returns the adopted type parameters that
 * `sig` has no type argument for.
 */
export function adoptedTypeParams(self: Checker, sig: SigId): Vec<TypeId> {
  const sig2 = checkerTypes(self).sig(sig);
  if (sig2.kind === SigDataKind.Decl) return adoptedTypeParamsOf(self, sig2.file, sig2.func, sig2.mapper);
  return new Vec<u32>();
}

/** `adoptedTypeParams` for the signature of `func` that has `mapper`. */
export function adoptedTypeParamsOf(self: Checker, file: FileId, func: FnId, mapper: MapperId): Vec<TypeId> {
  if (!checkerHir(self, file).fns[func].typeParams.isEmpty()) return new Vec<u32>();
  // The contextual signature leads back to the function, so there are no type parameters to adopt.
  if (self.adoptingTypeParams.all().some(other => other[0] === file && other[1] === func)) return new Vec<u32>();
  const owner = takesContext(self, file, func);
  if (owner === null) return new Vec<u32>();
  if (!isContextSensitive(self, file, owner)) return new Vec<u32>();
  // tsc stored the type parameters when it checked the function, so a cycle through this
  // lookup isn't an error.
  self.adoptingTypeParams.push([file, func]);
  self.eager.push(self.stack.length);
  const contextual = assignedContextualSignature(self, file, func);
  if (self.eager.length > 0) self.eager.pop();
  const params: Pinned<Vec<TypeId>> | null = contextual !== null ? listIntoVec<TypeId>(sigTypeParams(self, contextual)) : null;
  self.adoptingTypeParams.length > 0 ? self.adoptingTypeParams.pop() : null;
  const params2 = params ?? pinned(new Vec<u32>());
  params2.retain(given => {
    const typeId = checkerTypes(self).map(mapper, given);
    return typeId === null || typeId === given;
  });
  return params2.moved();
}

/**
 * `cloneTypeParameter`. True if `param` belongs to a signature found in an instantiated type.
 * Its constraint and default are already instantiated with the signature's outer mapper. For
 * any other type parameter that still has to be done.
 */
function isClonedTypeParam(self: Checker, param: TypeId): boolean {
  "use inline";
  const it = data(self, param).it;
  if (it.kind === TypeDataKind.TypeParam) {
    const outerMapper = it.third;
    if (outerMapper !== MAPPER_ID_IDENTITY) return true;
  }
  return false;
}

/** `hasPrimitiveConstraint` for a type parameter with the constraint `constraint`. */
function isPrimitiveConstraint(self: Checker, constraint: TypeId | null): boolean {
  if (constraint === null) return false;
  let constraint2: TypeId = constraint;
  if (data(self, constraint2).it.kind === TypeDataKind.Cond) constraint2 = defaultConstraintOfConditional(self, constraint2);
  return mayBePrimitiveOrKey(self, constraint2);
}

/** `maybeTypeOfKind(t, Primitive | Index | TemplateLiteral | StringMapping)` */
export function mayBePrimitiveOrKey(self: Checker, ty: TypeId): boolean {
  return maybeTypeOfKind(self, ty, PRIMITIVE | INDEX);
}

/** `isTypeParameterAtTopLevel` */
function isTypeParameterAtTopLevel(self: Checker, ty: TypeId, param: TypeId, depth: u32): boolean {
  if (ty === param) return true;
  const tyData = data(self, ty);
  if (tyData.it.kind === TypeDataKind.Union || tyData.it.kind === TypeDataKind.Intersection) {
    const parts = tyData.it.value;
    return parts.some(x => isTypeParameterAtTopLevel(self, x, param, depth));
  }
  if (tyData.it.kind === TypeDataKind.Cond && depth < 3) {
    const yes = condPiece(self, ty, 2);
    const no = condPiece(self, ty, 3);
    return isTypeParameterAtTopLevel(self, yes, param, (depth + 1) >>> 0) || isTypeParameterAtTopLevel(self, no, param, (depth + 1) >>> 0);
  }
  return false;
}

/** `isTypeParameterAtTopLevelInReturnType` */
function isTypeParameterAtTopLevelInReturnType(self: Checker, sig: SigId, param: TypeId): boolean {
  const predicate = sigPredicate(self, sig);
  if (predicate !== null) {
    const ty = predicate.ty;
    return ty !== null && isTypeParameterAtTopLevel(self, ty, param, 0);
  }
  const ret = sigReturn(self, sig);
  return isTypeParameterAtTopLevel(self, ret, param, 0);
}

/** `getCommonSupertype` */
function commonSupertype(self: Checker, types: Lasting<TypeId[]>): TypeId {
  if (types.length === 1) return types[0];
  // Nullable members are set aside and added back at the end.
  let primary: Pinned<Vec<TypeId>>;
  if (self.p.files.options.strictNullChecks) {
    const all = pinned(new Vec<u32>(64));
    all.reserve(types.length);
    for (const type2 of types) all.push(filter(self, type2, (given, m) => !(typeIdIsUndefined(m) || typeIdIsNull(m))));
    primary = all;
  } else {
    primary = vecCopied(types, 64);
  }
  // Literals of one primitive stay a union. Otherwise pick the leftmost type that has no
  // supertype to its right.
  const supertype = literalTypesWithSameBaseType(self, primary.all())
    ? checkerUnion(self, primary.all())
    : singleCommonSupertype(self, primary.all());
  if (isSameList(primary.all(), types, (x, y) => x === y)) return supertype;
  const withNullable = pinned(new Vec<u32>(64));
  withNullable.push(supertype);
  for (const t of types) {
    for (const m of check_Parts(self, t)) {
      // `getNullableType` adds the ordinary ones.
      if (typeIdIsUndefined(m) || typeIdIsNull(m)) {
        const plain2 = typeIdPlain(m);
        if (!withNullable.all().includes(plain2)) withNullable.push(typeIdPlain(m));
      }
    }
  }
  return checkerUnion(self, withNullable.all());
}

/** `literalTypesWithSameBaseType` */
function literalTypesWithSameBaseType(self: Checker, types: Lasting<TypeId[]>): boolean {
  let common: TypeId | null = null;
  for (const t of types) {
    if (typeIdIsNever(t)) continue;
    const base = baseOfLiteral(self, t);
    if (common === null) common = base;
    if (base === t || base !== common) return false;
  }
  return true;
}

/** `getSingleCommonSupertype` */
function singleCommonSupertype(self: Checker, types: Lasting<TypeId[]>): TypeId {
  let candidate: TypeId = types[0];
  for (let i = 1; i < types.length; i++) {
    const t = types[i];
    if (isStrictSubtype(self, candidate, t)) candidate = t;
  }
  const candidate2 = candidate;
  if (types.every(x => x === candidate2 || isStrictSubtype(self, x, candidate2))) return candidate2;
  let typesCandidate: TypeId = types[0];
  for (let i = 1; i < types.length; i++) {
    const t = types[i];
    if (isSubtype(self, typesCandidate, t)) typesCandidate = t;
  }
  return typesCandidate;
}

/** `getCommonSubtype`. Returns the leftmost type that has no subtype to its right. */
function commonSubtype(self: Checker, types: Lasting<TypeId[]>): TypeId {
  let best: TypeId = types[0];
  for (let i = 1; i < types.length; i++) {
    const t = types[i];
    if (isSubtype(self, t, best)) best = t;
  }
  return best;
}

/** `getTypeFromInference` */
function typeFromInference(self: Checker, c: Pinned<Candidate>): TypeId | null {
  "use inline";
  if (c.covariant.length !== 0) return unionReduced(self, c.covariant.all());
  if (c.contravariant.length !== 0) return intersection(self, c.contravariant.all());
  return null;
}

/** `isObjectOrArrayLiteralType` */
function isObjectOrArrayLiteralType(self: Checker, ty: TypeId): boolean {
  return checkerTypes(self).isArrayLiteral(ty) || isObjectLiteralType(self, ty);
}

/** `getCovariantInference`. Also returns `param`'s constraint. */
function covariantInference(self: Checker, c: Pinned<Candidate>, param: TypeId, sig: SigId, isFixed: boolean): [TypeId, TypeId | null] {
  // `unionObjectAndArrayLiteralCandidates`: the object and array literals are merged into one
  // candidate, placed after the others.
  const candidates = pinned(vecCopied<u32>(c.covariant.all()));
  if (candidates.length > 1) {
    const all = candidates.all();
    const yes = pinned(new Vec<u32>(64));
    const no = pinned(new Vec<u32>(64));
    for (const item of all) {
      if (isObjectOrArrayLiteralType(self, item)) yes.push(item);
      else no.push(item);
    }
    if (yes.length !== 0) {
      candidates.length = 0;
      candidates.add(no.all());
      candidates.push(unionReduced(self, yes.all()));
    }
  }
  // Literals are widened if every inference was to the type parameter itself, its constraint
  // isn't primitive, and it was fixed early or isn't the return type.
  const constraint = constraintOfTypeParam(self, param);
  const primitiveConstraint = isPrimitiveConstraint(self, constraint) || isConstTypeVariable(self, param, 0);
  const widen = !primitiveConstraint && c.topLevel && (isFixed || !isTypeParameterAtTopLevelInReturnType(self, sig, param));
  const all = candidates.all();
  for (let i = 0; i < all.length; i++) {
    const next = primitiveConstraint ? regular(self, all[i]) : widen ? widenLiteral(self, all[i]) : all[i];
    all[i] = next;
  }
  const unwidened =
    (c.priority & PRIORITY_IMPLIES_COMBINATION) === 0 ? commonSupertype(self, candidates.all()) : unionReduced(self, candidates.all());
  return [getWidenedType(self, unwidened), constraint];
}

/**
 * `getInferredType`. `isFixed` means the inference is being fixed, because something needs it
 * before all candidates have been collected.
 */
export function getInferredType(self: Checker, n: Pinned<Inference>, index: usize, isFixed: boolean): TypeId {
  "use inline";
  return getInferredTypeComparing(self, n, index, isFixed, (c, s, t) => isAssignable(c, s, t));
}

/**
 * `compare` is `InferenceContext.compareTypes`, returning whether the result isn't
 * `TernaryFalse`. A comparison of two signatures passes its own `isRelatedTo`, so its
 * in-progress state and depth also apply when an inferred type is checked against its
 * constraint. Everything else passes `compareTypesAssignable`.
 */
function getInferredTypeComparing(
  self: Checker,
  n: Pinned<Inference>,
  index: usize,
  isFixed: boolean,
  compare: (a: Checker, b: TypeId, c: TypeId) => boolean,
): TypeId {
  const c2 = n.candidates.room[index];
  const fixed = c2.fixed;
  if (fixed !== null) return fixed;
  const inferred = c2.inferred;
  if (inferred !== null) return inferred;
  const inferred2 = getInferredTypeUncached(self, n, index, isFixed, compare);
  n.candidates.room[index].inferred = inferred2;
  return inferred2;
}

function getInferredTypeUncached(
  self: Checker,
  n: Pinned<Inference>,
  index: usize,
  isFixed: boolean,
  compare: (a: Checker, b: TypeId, c: TypeId) => boolean,
): TypeId {
  const c2 = n.candidates.room[index];
  const param = n.params.room[index];
  if (param === TYPE_ID_ERROR) return param;
  if ((c2.priority & PRIORITY_RETURN) !== 0 && c2.covariant.all().includes(TYPE_ID_ANY))
    self.typeArgumentsFromAny = wrapU64(self.typeArgumentsFromAny + 1n);
  // The type containing the signature has been instantiated. A clone already reflects that.
  let outer: MapperId;
  if (isClonedTypeParam(self, param)) {
    outer = MAPPER_ID_IDENTITY;
  } else {
    const sig = n.sig;
    if (sig !== null) outer = outerMapperOfSig(self, sig);
    else outer = n.conditionalOuterMapper;
  }
  let inferred: TypeId | null = null;
  let fallback: TypeId | null = null;
  // The constraint of `param`, if it has been resolved.
  let extended: TypeId | null | undefined = undefined;
  const sig = n.sig;
  if (sig !== null) {
    let covariant: TypeId | null;
    if (c2.covariant.length === 0) {
      covariant = null;
    } else {
      const [inferenceCovariant, constraint] = covariantInference(self, c2, param, sig, isFixed);
      extended = constraint;
      covariant = inferenceCovariant;
    }
    const contravariant =
      c2.contravariant.length === 0
        ? null
        : (c2.priority & PRIORITY_IMPLIES_COMBINATION) !== 0
          ? intersection(self, c2.contravariant.all())
          : commonSubtype(self, c2.contravariant.all());
    if (covariant !== null || contravariant !== null) {
      // Prefer the covariant inference, unless it's `never` or `any`, or is one of
      // several candidates that disagree, or is assignable to no contravariant candidate,
      // or an inference for a parameter constrained by this one isn't assignable to it.
      let preferCovariant: boolean;
      if (covariant !== null && contravariant === null) {
        preferCovariant = true;
      } else if (covariant === null) {
        preferCovariant = false;
      } else {
        if (!(covariant !== null && contravariant !== null)) unreachable();
        const co = covariant;
        let holds: boolean = !typeIdIsNever(co) && !isAny(self, co) && c2.contravariant.all().some(x => isAssignable(self, co, x));
        if (holds) {
          const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, n.params.length]);
          const from = ref.value[0];
          const end = ref.value[1];
          let found: boolean = true;
          for (let item = from; item < end; item++) {
            if (!(
              (item !== index && constraintOfTypeParam(self, n.params.room[item]) !== param) ||
              n.candidates.room[item].covariant.all().every(x => isAssignable(self, x, co))
            )) {
              found = false;
              break;
            }
          }
          holds = found;
        }
        preferCovariant = holds;
      }
      let lhs: u32 | null;
      let lhs2: u32 | null;
      if (preferCovariant) {
        lhs = covariant;
        lhs2 = contravariant;
      } else {
        lhs = contravariant;
        lhs2 = covariant;
      }
      inferred = lhs;
      fallback = lhs2;
    } else if (n.noDefault) {
      inferred = TYPE_ID_SILENT_NEVER;
    } else {
      const default_ = defaultOfTypeParam(self, param);
      if (default_ !== null) {
        // A default may mention the preceding parameters. This parameter and the ones after
        // it have no type yet.
        let default2: TypeId = instantiate(self, default_, outer);
        if (hasTypeVariables(self, default2)) {
          const unknowns = pinned(vecOf(filled<u32>(n.params.length - index, TYPE_ID_UNKNOWN)));
          const backreference = mapperFrom(self, subarray(n.params.room, index, n.params.length), unknowns.all());
          default2 = instantiate(self, default2, backreference);
          const soFar = nonFixingMapperComparing(self, n, default2, compare);
          default2 = instantiate(self, default2, soFar);
        }
        inferred = default2;
      }
    }
  } else {
    inferred = typeFromInference(self, c2);
  }
  const provisional = inferred ?? (n.anyDefault ? TYPE_ID_ANY : TYPE_ID_UNKNOWN);
  const extended2 = extended !== undefined ? extended : constraintOfTypeParam(self, param);
  if (extended2 === null) return provisional;
  const constraint = instantiate(self, extended2, outer);
  // Its constraint may refer back to it.
  c2.inferred = provisional;
  const soFar = nonFixingMapperComparing(self, n, constraint, compare);
  const constraint2 = instantiate(self, constraint, soFar);
  if (inferred !== null) {
    const constraintWithThis = typeWithThisArgument(self, constraint2, inferred);
    if (!compare(self, inferred, constraintWithThis) && !satisfiesConstraintInOuterContext(self, n, inferred, constraint2, compare)) {
      // An inference from only the contextual return type is speculative anyway, so use
      // the part of it that satisfies the constraint.
      const filtered =
        c2.priority === PRIORITY_RETURN ? filter(self, inferred, (k, m) => compare(k, m, constraintWithThis)) : TYPE_ID_NEVER;
      inferred = !typeIdIsNever(filtered) ? filtered : null;
    }
  }
  if (inferred !== null) return inferred;
  if (fallback !== null) {
    const constraintWithThis = typeWithThisArgument(self, constraint2, fallback);
    if (compare(self, fallback, constraintWithThis)) return fallback;
    return constraint2;
  }
  return constraint2;
}

/**
 * True if the constraint of `ty`, a type parameter of the source signature, is related to
 * `constraint` once it's instantiated with that signature's outer mapper.
 * `instantiateSignature` clones the type parameters, so in tsgo `ty` has that constraint. Here
 * an instantiated signature has the declared type parameters and a mapper.
 */
function satisfiesConstraintInOuterContext(
  self: Checker,
  n: Pinned<Inference>,
  ty: TypeId,
  constraint: TypeId,
  compare: (a: Checker, b: TypeId, c: TypeId) => boolean,
): boolean {
  if (n.sourceOuterMapper === MAPPER_ID_IDENTITY || data(self, ty).it.kind !== TypeDataKind.TypeParam || isClonedTypeParam(self, ty))
    return false;
  const declared = constraintOfTypeParam(self, ty);
  if (declared === null) return false;
  const extended = instantiate(self, declared, n.sourceOuterMapper);
  return extended !== declared && (extended === constraint || compare(self, extended, constraint));
}

/** `nonFixingMapper`, for the parameters `ty` mentions. */
export function nonFixingMapper(self: Checker, n: Pinned<Inference>, ty: TypeId): MapperId {
  "use inline";
  return nonFixingMapperComparing(self, n, ty, (c, s, t) => isAssignable(c, s, t));
}

function nonFixingMapperComparing(
  self: Checker,
  n: Pinned<Inference>,
  ty: TypeId,
  compare: (a: Checker, b: TypeId, c: TypeId) => boolean,
): MapperId {
  if (!hasTypeVariables(self, ty)) return mapperOfContextNotMentionedIn(self, ty);
  const pairs = pinned(new Vec<[u32, u32]>());
  const mentioned = pinned(paramsMentionedIn(self, ty, n.params.all()));
  const end = n.params.length;
  for (let i = 0; i < end; i++) {
    if (mentioned.room[i]) {
      const inferred = getInferredTypeComparing(self, n, i, false, compare);
      pairs.push([n.params.room[i], inferred]);
    }
  }
  if (pairs.length === 0) return mapperOfContextNotMentionedIn(self, ty);
  return checkerTypes(self).mapper(pairs);
}

/**
 * Returns an inference context's mapper for a `ty` that mentions none of its type parameters.
 * It isn't nil, so `instantiateType` replaces what has `ObjectFlags.HAS_OTHER_INSTANTIATION`.
 * Only type parameters are looked up in a mapper, so the pair maps nothing.
 */
function mapperOfContextNotMentionedIn(self: Checker, ty: TypeId): MapperId {
  const flags = checkerTypes(self).objectFlags(ty);
  if ((flags & OBJECT_FLAGS_HAS_OTHER_INSTANTIATION) === OBJECT_FLAGS_HAS_OTHER_INSTANTIATION)
    return checkerTypes(self).mapperOf([[TYPE_ID_NEVER, TYPE_ID_UNKNOWN]]);
  return MAPPER_ID_IDENTITY;
}

/** `context.mapper`, for what `ty` mentions (`InferenceTypeMapper.Map`). */
export function fixingMapper(self: Checker, n: Pinned<Inference>, ty: TypeId): MapperId {
  if (!mayMentionTypeParameter(self, ty)) return mapperOfContextNotMentionedIn(self, ty);
  const mentioned = pinned(paramsMentionedIn(self, ty, n.params.all()));
  const pairs = pinned(new Vec<[u32, u32]>());
  const end = n.params.length;
  for (let i = 0; i < end; i++) {
    if (!mentioned.room[i]) continue;
    if (n.candidates.room[i].fixed === null) {
      inferFromIntraExpressionSites(self, n);
      n.clearCachedInferences();
      const next = getInferredType(self, n, i, true);
      n.candidates.room[i].fixed = next;
    }
    pairs.push([n.params.room[i], getInferredType(self, n, i, true)]);
  }
  if (pairs.length === 0) return mapperOfContextNotMentionedIn(self, ty);
  return checkerTypes(self).mapper(pairs);
}

/** `inferFromIntraExpressionSites` */
function inferFromIntraExpressionSites(self: Checker, n: Pinned<Inference>): void {
  const all = n.intraExpressionInferenceSites.taken().all();
  for (const [file, e, ty] of all) {
    const contextualType = contextContextualType(self, file, e, CONTEXT_FLAGS_NO_CONSTRAINTS);
    if (contextualType !== null) infer(self, n, ty, contextualType, 0);
  }
}

/** `core.Some(n.inferences, hasInferenceCandidatesOrDefault)` */
export function hasInferenceCandidatesOrDefault(self: Checker, n: Pinned<Inference>): boolean {
  const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, n.params.length]);
  const from = ref.value[0];
  const end = ref.value[1];
  return anyFrom(from, end, i => {
    const c = n.candidates.room[i];
    return c.covariant.length !== 0 || c.contravariant.length !== 0 || hasTypeParameterDefault(self, n.params.room[i]);
  });
}

/** Maps every parameter to its current inference. */
export function inferenceMapper(self: Checker, n: Pinned<Inference>): MapperId {
  "use inline";
  return inferenceMapperComparing(self, n, (c, s, t) => isAssignable(c, s, t));
}

export function inferenceMapperComparing(
  self: Checker,
  n: Pinned<Inference>,
  compare: (a: Checker, b: TypeId, c: TypeId) => boolean,
): MapperId {
  const end = n.params.length;
  const types = pinned(new Vec<u32>(64));
  types.reserve(end);
  for (let i = 0; i < end; i++) types.push(getInferredTypeComparing(self, n, i, false, compare));
  return mapperFrom(self, n.params.all(), types.all());
}

/** True if `param` occurs in `ty`, as far as can be told without resolving members. */
export function mentions(self: Checker, ty: TypeId, param: TypeId): boolean {
  "use inline";
  return anyTypeIn(self, ty, false, t => t === param);
}

/**
 * `couldContainTypeVariables`. True wherever `hasTypeVariables`, which is exact, is true,
 * and for every type that the original doesn't look into. Inference to such a type finds no
 * candidate, but resolves the parts of the source that it visits.
 */
export function couldContainTypeVariables(self: Checker, ty: TypeId): boolean {
  return couldContainTypeVariablesInlined(self, ty);
}

function couldContainTypeVariablesInlined(self: Checker, ty: TypeId): boolean {
  const summary = checkerTypes(self).summary(ty);
  const flags = summary.getFlags();
  const objectFlags = summary.getObjectFlags();
  const hasTypeVariables = (objectFlags & OBJECT_FLAGS_COULD_CONTAIN_TYPE_VARIABLES) !== 0;
  if (hasTypeVariables || (flags & INSTANTIABLE) !== 0) return true;
  if ((flags & (OBJECT | UNION_OR_INTERSECTION)) === 0) return false;
  // `ObjectFlagsCouldContainTypeVariablesComputed`. Types share their parts. Without this
  // cache a part is visited once for each path to it, 2^n times in `type P1 = Pair<P0, P0>`
  // .. `type Pn = Pair<Pn-1, Pn-1>`.
  const known = summary.couldContainTypeVariables();
  if (known !== null) return known;
  return computeCouldContainTypeVariables(self, ty);
}

function computeCouldContainTypeVariables(self: Checker, ty: TypeId): boolean {
  "use cold";
  // The worker reads the type, its mapper, its alias, and symbols' flags and declarations.
  const couldContain = couldContainTypeVariablesWorker(self, ty);
  checkerTypes(self).setCouldContainTypeVariables(ty, couldContain);
  return couldContain;
}

/** `couldContainTypeVariablesWorker` */
function couldContainTypeVariablesWorker(self: Checker, ty: TypeId): boolean {
  const genericKinds = SYM_FLAGS_FUNCTION | SYM_FLAGS_METHOD | SYM_FLAGS_CLASS | SYM_FLAGS_TYPE_LITERAL | SYM_FLAGS_OBJECT_LITERAL;
  const tyData = data(self, ty);
  let mapper: u32;
  let couldContain: boolean;
  matched: {
    let args: TypeArguments;
    let types: Lasting<TypeId[]>;
    arm2: {
      switch (tyData.it.kind) {
        case TypeDataKind.Ref:
          args = tyData.it.args;
          break;
        case TypeDataKind.Tuple:
          args = tyData.it.elems;
          break;
        case TypeDataKind.Anon: {
          const { origin, mapper: mapper2 } = tyData.it;
          let couldContain2: boolean;
          matched2: {
            let symbol: Sym;
            switch (origin.kind) {
              case OriginKind.TypeLiteral:
              case OriginKind.Mapped:
              case OriginKind.ObjectLiteral:
              case OriginKind.WidenedLiteral:
                couldContain2 = true;
                break matched2;
              case OriginKind.ClassStatic:
                symbol = origin.value;
                break;
              case OriginKind.Function:
                symbol = origin.value;
                break;
              case OriginKind.EnumObject:
                symbol = origin.value;
                break;
              case OriginKind.Module:
                symbol = origin.value;
                break;
              case OriginKind.Namespace:
                symbol = origin.module;
                break;
              case OriginKind.GlobalThis:
                couldContain2 = false;
                break matched2;
            }
            couldContain2 = (self.files.flags(symbol) & genericKinds) !== 0;
          }
          mapper = mapper2;
          couldContain = couldContain2;
          break matched;
        }
        case TypeDataKind.Fns:
          mapper = tyData.it.mapper;
          couldContain = true;
          break matched;
        case TypeDataKind.ReverseMapped:
          mapper = MAPPER_ID_IDENTITY;
          couldContain = true;
          break matched;
        case TypeDataKind.Union:
          types = tyData.it.value;
          break arm2;
        case TypeDataKind.Intersection:
          types = tyData.it.value;
          break arm2;
        case TypeDataKind.Synth: {
          const shape = tyData.it.value;
          const shapeMapper = shape.mapper;
          const holds =
            shape.isObjectRestType ||
            shape.instantiationExpression !== null ||
            (shape.symbolDeclaredAt !== null && exprIdIsSome(shape.symbolDeclaredAt[2]));
          mapper = shapeMapper;
          couldContain = holds;
          break matched;
        }
        default:
          return false;
      }
      if (args.kind === TypeArgumentsKind.Given) {
        const actual = args.value;
        const types2 = actual;
        mapper = MAPPER_ID_IDENTITY;
        couldContain = types2.some(x => couldContainTypeVariables(self, x));
      } else {
        const deferred = args.value;
        mapper = deferred.mapper;
        couldContain = true;
      }
      break matched;
    }
    let flags2: boolean = (checkerFlags(self, ty) & ENUM_LITERAL) === 0;
    if (flags2) {
      const types2 = types;
      flags2 = types2.some(x => couldContainTypeVariables(self, x));
    }
    mapper = MAPPER_ID_IDENTITY;
    couldContain = flags2;
  }
  // `getObjectTypeInstantiation`: an instantiation could contain what the type arguments for
  // its outer type parameters could.
  if (mapper !== MAPPER_ID_IDENTITY) {
    let left = checkerTypes(self).mapping(mapper);
    let found: boolean = false;
    for (;;) {
      const left2 = left;
      if (left2.length === 0) break;
      left = subarray(left2, 1);
      if (couldContainTypeVariables(self, left2[0][1])) {
        found = true;
        break;
      }
    }
    return found;
  }
  return couldContain && !isNonGenericTopLevelType(self, ty);
}

/** `isNonGenericTopLevelType` */
function isNonGenericTopLevelType(self: Checker, ty: TypeId): boolean {
  "use inline";
  const alias = aliasSymbolOfType(self, ty);
  return alias !== null && isNonGenericTopLevelAlias(self, alias);
}

/** `isNonGenericTopLevelType` for a type whose `alias.symbol` is `alias`. */
export function isNonGenericTopLevelAlias(self: Checker, alias: Sym): boolean {
  const declarations = self.files.declsOf(alias);
  const all = listDeref<[FileId, Decl]>(declarations);
  let found: [u32, u32] | null = null;
  for (const [file, decl] of all) {
    const fileId: [FileId, AliasId] | null = decl.kind === DeclKind.Alias ? [file, decl.value] : null;
    if (fileId !== null) {
      found = fileId;
      break;
    }
  }
  if (found === null) return false;
  const [file, declaration] = found;
  // Declared there, it has type arguments exactly if it has type parameters.
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const parent = bound.scopeOfDeclaration(hir, { kind: DeclKind.Alias, value: declaration });
  return (
    hir.aliases[declaration].typeParams.isEmpty() && parent < bound.scopes.length && bound.scopes[parent].kind.kind === ScopeKindTag.File
  );
}

/** True if instantiating `ty` may map a type parameter. */
export function mayMentionTypeParameter(self: Checker, ty: TypeId): boolean {
  return (checkerTypes(self).objectFlags(ty) & (OBJECT_FLAGS_COULD_CONTAIN_TYPE_VARIABLES | OBJECT_FLAGS_HAS_REVERSE_MAPPED)) !== 0;
}

/** `mentions` for each of `params`, in a single traversal of `ty`. */
export function paramsMentionedIn(self: Checker, ty: TypeId, params: Lasting<TypeId[]>): Vec<boolean> {
  const mentioned = pinned(vecOf(filled(params.length, false)));
  const mayBeAny = anyTypeIn(self, ty, false, t => {
    const i = positionFrom(0, params.length, i => params[i] === t);
    if (i !== null) mentioned.room[i] = true;
    return false;
  });
  if (mayBeAny) mentioned.room.fill(true, 0, mentioned.length);
  return mentioned.moved();
}

/**
 * True if `found` returns true for `ty` or one of its constituents, as far as can be
 * determined without resolving members. Also true where that can't be determined. A type
 * refers only to types created before it, and each is visited once, however deeply nested.
 * With `all`, signatures are traversed too, so the result is always exact. An alias's type
 * arguments aren't traversed: `getObjectTypeInstantiation` leaves a type unchanged if it
 * mentions none of its outer type parameters, whatever it's an alias of.
 */
function anyTypeIn(self: Checker, ty: TypeId, all: boolean, found: (a: TypeId) => boolean): boolean {
  const left = pinned(new Vec<u32>(64));
  left.push(ty);
  const signatures = pinned(new Vec<u32>(64));
  // The first few are searched linearly.
  const seen = pinned(new Vec<u32>(64));
  const seenLater = pinned(HashSet.default2<TypeId, typeof OfTypesTypeId>(OfTypesTypeId));
  while (left.length > 0) {
    const ty = left.pop();
    if (found(ty)) return true;
    if (!mayMentionTypeParameter(self, ty) || seen.all().includes(ty)) continue;
    if (seen.length < 16) seen.push(ty);
    else if (!seenLater.insert(ty)) continue;
    if (listParts(self, ty, all, left, signatures)) return true;
  }
  return false;
}

/** Where `anyTypeIn` goes on from `ty`. True where it can't tell. `signatures` is empty before and behind. */
export function listParts(self: Checker, ty: TypeId, all: boolean, left: Pinned<Vec<TypeId>>, signatures: Pinned<Vec<SigId>>): boolean {
  "use inline";
  const tyData = data(self, ty);
  matched: {
    let types: Lasting<TypeId[]>;
    let args: TypeArguments;
    let mapper: MapperId;
    arm3: {
      arm2: {
        switch (tyData.it.kind) {
          case TypeDataKind.Union:
            types = tyData.it.value;
            break;
          case TypeDataKind.Intersection:
            types = tyData.it.value;
            break;
          case TypeDataKind.Ref:
            args = tyData.it.args;
            break arm2;
          case TypeDataKind.Tuple:
            args = tyData.it.elems;
            break arm2;
          case TypeDataKind.Template: {
            const tyDataTypes = tyData.it.types;
            left.add(tyDataTypes);
            break matched;
          }
          case TypeDataKind.Anon:
            mapper = tyData.it.mapper;
            break arm3;
          case TypeDataKind.Fns:
            mapper = tyData.it.mapper;
            break arm3;
          case TypeDataKind.Cond:
            mapper = tyData.it.mapper;
            break arm3;
          case TypeDataKind.Synth: {
            const shape = tyData.it.value;
            if (all) {
              const shapeAll = shape.call.all();
              const all2 = shape.construct.all();
              signatures.add(shapeAll);
              signatures.add(all2);
            } else if (shape.call.length !== 0 || shape.construct.length !== 0) {
              return true;
            }
            for (const p of shape.props.all()) {
              const source = p.source;
              if (
                source.kind === PropSourceKind.Type ||
                source.kind === PropSourceKind.Copy ||
                source.kind === PropSourceKind.ReverseMapped
              ) {
                const t =
                  source.kind === PropSourceKind.Type
                    ? source.value
                    : source.kind === PropSourceKind.Copy
                      ? source.first
                      : source.kind === PropSourceKind.ReverseMapped
                        ? source.first
                        : unreachable();
                left.push(t);
              } else {
                const mapper = p.mapper;
                for (const item of checkerTypes(self).mapping(mapper)) left.push(item[1]);
                const separateKey = checkerTypes(self).separateKey(p);
                if (separateKey !== null) left.push(separateKey);
              }
            }
            for (const item of shape.index.all()) left.push(item.value);
            const mapper = shape.mapper;
            for (const item of checkerTypes(self).mapping(mapper)) left.push(item[1]);
            break matched;
          }
          case TypeDataKind.IndexedAccess:
            left.pushAll(tyData.it.obj, tyData.it.index);
            break matched;
          case TypeDataKind.Substitution:
            left.pushAll(tyData.it.base, tyData.it.constraint);
            break matched;
          case TypeDataKind.ReverseMapped:
            // `instantiateReverseMappedType` instantiates all three.
            left.pushAll(tyData.it.source, tyData.it.mapped, tyData.it.of);
            break matched;
          case TypeDataKind.Keyof:
            left.push(tyData.it.value);
            break matched;
          case TypeDataKind.StringMapping:
            left.push(tyData.it.ty);
            break matched;
          default:
            break matched;
        }
        left.add(types);
        break matched;
      }
      if (args.kind === TypeArgumentsKind.Given) {
        const actual = args.value;
        left.add(actual);
      } else {
        const deferred = args.value;
        const mapper = deferred.mapper;
        for (const item of checkerTypes(self).mapping(mapper)) left.push(item[1]);
      }
      break matched;
    }
    for (const item of checkerTypes(self).mapping(mapper)) left.push(item[1]);
  }
  while (signatures.length > 0) {
    const sig = signatures.pop();
    const sig2 = checkerTypes(self).sig(sig);
    let mapper: MapperId;
    switch (sig2.kind) {
      case SigDataKind.Decl:
        mapper = sig2.mapper;
        break;
      case SigDataKind.Construct:
        mapper = sig2.mapper;
        break;
      case SigDataKind.DefaultConstruct: {
        const { base, mapper } = sig2;
        if (base !== null) signatures.push(base);
        for (const item of checkerTypes(self).mapping(mapper)) left.push(item[1]);
        continue;
      }
      case SigDataKind.Synth: {
        const params = sig2.value.params;
        const { ret, this_ } = sig2.value;
        const of = sig2.value.of;
        const all: Lasting<u32[]> = [ret];
        const all2: Lasting<u32[]> = this_ !== null ? [this_] : [];
        for (const param of params) left.push(param.ty);
        for (const item of [ret] as const) left.push(item);
        left.add(all2);
        signatures.add(of);
        continue;
      }
      case SigDataKind.WithReturn: {
        const { sig, ret } = sig2;
        signatures.push(sig);
        left.push(ret);
        continue;
      }
    }
    for (const item of checkerTypes(self).mapping(mapper)) left.push(item[1]);
  }
  return false;
}

/** The arguments of `applyToReturnTypes`'s callback. */
class ReturnTypePair implements Value {
  constructor(
    readonly s: TypeId,
    readonly t: TypeId,
  ) {}
}

/** Tracks which members of two lists `inferFromMatchingTypes` has matched. Empty until one is. */
class Matched implements Value {
  constructor(
    readonly sources: Inline<Pinned<Vec<boolean>>>,
    readonly targets: Inline<Pinned<Vec<boolean>>>,
  ) {}

  static default(): Matched {
    "use inline";
    return new Matched(new Vec<boolean>(64), new Vec<boolean>(64));
  }

  /**
   * Marks the source and the target at these indices as matched. `lengths` are the two lists'
   * lengths.
   */
  add(this: Pinned<Matched>, source: usize, target: usize, lengths: [usize, usize]): void {
    if (this.sources.length === 0) {
      this.sources.resize(lengths[0], false);
      this.targets.resize(lengths[1], false);
    }
    this.sources.room[source] = true;
    this.targets.room[target] = true;
  }

  removeFrom(
    this: Pinned<Matched>,
    sources: Ref<Cow<Lasting<TypeId[]>, Pinned<Vec<TypeId>>>>,
    targets: Ref<Cow<Lasting<TypeId[]>, Pinned<Vec<TypeId>>>>,
  ): void {
    if (this.sources.length === 0) return;
    sources.value = left(cowDeref(sources.value), this.sources.all());
    targets.value = left(cowDeref(targets.value), this.targets.all());
  }
}

function left(list: Lasting<TypeId[]>, matched: Lasting<boolean[]>): Cow<Lasting<TypeId[]>, Pinned<Vec<TypeId>>> {
  const count = Math.min(list.length, matched.length);
  const all = pinned(new Vec<u32>());
  for (let i = 0; i < count; i++) {
    const item = list[i];
    if (matched[i]) continue;
    all.push(item);
  }
  return { kind: CowKind.Owned, value: all };
}

/** The kind of type `inferToMultipleTypes` infers to. */
const enum Multiple {
  Union,
  Intersection,
  /** The branches of a conditional type. */
  Branches,
}

class OfArgumentWalk {
  static hashOne(self: ArgumentWalk): u64 {
    "use inline";
    return self.hashOne();
  }

  static eq(self: ArgumentWalk, other: ArgumentWalk): boolean {
    "use inline";
    return self.eq(other);
  }
}
