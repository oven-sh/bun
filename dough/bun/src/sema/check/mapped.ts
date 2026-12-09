"use on demand";
"use among threads";
import { Buf, charIn, stripPrefix, stripPrefixBytes, textOf, zeros } from "../../../rust/buf.ts";
import { type Bytes, cut, isAsciiDigit, startsWith, storeWtf8 } from "../../../rust/bytes.ts";
import { Ref, holdsFor, unreachable } from "../../../rust/core.ts";
import { fromU32, parseU32 } from "../../../rust/integers.ts";
import { anyFrom, either, positionFrom } from "../../../rust/lists.ts";
import { type Aim, type One, aim, aimed, oneOf } from "../../../rust/pointers.ts";
import { floatIn, lenUtf8Char, saturatingAddU8 } from "../../../rust/rare.ts";
import { inCase, toLowercaseChar, toUppercaseChar } from "../../../rust/texts.ts";
import { Pulled, Vec, filled, isSameList, mappedList, pinned, roomy, vecCopied, vecOf } from "../../../rust/vec.ts";
import { Wide } from "../../../rust/wide.ts";
import { isUtf8 } from "../../../simd/utf8.ts";
import { ch, floatOf, int, latin1, letters, subarray, u64, wrapU64 } from "dough";
import {
  GET_INDEX_TYPE_EX_TABLE,
  checkCrossProductUnion,
  checkerUnion,
  filter,
  intersection,
  intersectionWithAlias,
  isObjectLiteralType,
  isPatternLiteral,
  isPatternLiteralPlaceholder,
  literalTypeFromPropertyName,
  mapType,
  mapTypeWithAlias,
  unionUnreduced,
  unionWithAlias,
} from "../../ahead.ts";
import { fmtParseF64 } from "../../bun-core/fmt.ts";
import { u32Cmp } from "../../common/answers.ts";
import { OfFileIdAndTypeNodeIdAndMapperId } from "../../common/manuals.ts";
import { Split, SplitN } from "../../model/core/slice/iter.ts";
import { Utf8Chunks } from "../../model/core/str/lossy.ts";
import { Held } from "../../model/held.ts";
import "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import { KNOWN_Array, OfU32, ReadonlyArray, SYMBOL_NAME_PREFIX, type SemaAtom, empty } from "../atom.ts";
import {
  type Decl,
  DeclKind,
  ParentKind,
  definePropertyCall,
  equalsDecl,
  getValueOfDecl,
  scopeIdIsNone,
  scopeIdIsSome,
} from "../bind/index.ts";
import {
  type NewAlias,
  NewAliasKind,
  aliasOfNodeUnder,
  aliasSymbolOfType,
  checkerOrigin,
  storedAlias,
  withAlias,
  withAliasOfInstantiation,
  withOrigin,
} from "./alias.ts";
import { moduleOptions, noUncheckedIndexedAccessAt } from "./aot/compiled-file.ts";
import { memberContainerOfType } from "./aot/diagnostic-subject.ts";
import { contextualProperty } from "./context.ts";
import { aliasWithBody, constraintOfTypeParam, declaredType, isInstantiating, typeFromNode } from "./decl.ts";
import { isAssignmentToReadonlyEntity, spanOfExpr, spanOfParenthesizedExpr } from "./errors.ts";
import { isBlockScopedGlobal, reducedApparentType, reportImplicitAnyElement } from "./errors-access.ts";
import { reportCircularMappedKey } from "./errors-circular.ts";
import { startOfType } from "./errors-type-nodes.ts";
import { isAssignmentTarget, isJsLiteralType, maybeTypeOfKind, typeOfExpr, typeOfNameThatSomeLiteralsHave } from "./expr.ts";
import type { Checker } from "./flow.ts";
import {
  type Query,
  QueryKind,
  arrayElement,
  arrayOf,
  atoms,
  bailedOut,
  beginScope,
  cacheProvisionally,
  checkerBound,
  checkerFlags,
  checkerHir,
  checkerIsBehindBarrier,
  checkerIsBoolean,
  checkerListOf,
  checkerTypes,
  circularMappedProperty,
  containsMissingType,
  cycleResult,
  data,
  endScopeByCounters,
  enter,
  everyType,
  excessivelyDeep,
  globalTypeOfArity,
  hasAnyFlag,
  hasTypeVariables,
  innermostInFlight,
  instantiationTooDeep,
  intern,
  isAny,
  isArrayOrTuple,
  isErrorType,
  isInFlight,
  isMostOfStackInUse,
  isNullish,
  isObjectType,
  isReferenceToGlobal,
  isResolving,
  isStringLike,
  isTuple,
  isUnion,
  leave,
  list as check_List,
  markCycleFrom,
  markTaintedByLimit,
  markTaintedFrom,
  nonCacheableMark,
  noteCycle,
  numberLiteral,
  optional,
  optionalProperty,
  parts as check_Parts,
  provisional,
  provisionalAsAssigned,
  readonlyArrayOf,
  removeMissingOrUndefinedType,
  serialOfOutermost,
  stackInUse,
  stringLiteral,
  synth,
  tooManyTailCalls,
  treesOfAnyFile,
  tuple,
  typeParam,
  withMissing,
} from "./index.ts";
import { couldContainTypeVariables, inferFromTypes, paramsMentionedIn } from "./infer.ts";
import {
  compose,
  instantiate,
  isAssignablePermissive,
  isAssignableRestrictive,
  mapMapper,
  normalizedTuple,
  permissiveInstantiation,
  uniqueLiteralFilledInstantiation,
} from "./instantiate.ts";
import { isTypeNodeSettled } from "./links.ts";
import { ThrownTaskOpen } from "./records.ts";
import {
  apparentTypeOfIntersection,
  apparentTypeOfMapped,
  baseConstraintOf,
  condOrigin,
  constraintFromConditional,
  defaultConstraintOfConditional,
  fixedLength,
  hasNonCircularBaseConstraint,
  isAssignable,
  isEmptyAnonymousObjectType,
  isGenericTupleType,
  isIntersection,
  mappedKeys,
  mappedModifiersType,
  mappedNameType,
  mappedOrigin,
  propertyInType,
  reducedApparentTypeAsObject,
} from "./relate.ts";
import {
  type Members,
  actualTypeVariable,
  apparentType,
  apparentTypeOrTypeVariable,
  applicableIndexInfo,
  checkerMembers,
  createPropertiesOfIntersectionInProgress,
  declaredProperties,
  findIndexInfo,
  getNamedMembers,
  getPropertyOfType,
  isConstEnumObject,
  isNumericName,
  mayBeReduced,
  membersForIndexInfos,
  nextBaseConstraint,
  noInfer,
  numberName,
  propertyNameOfType,
  reduced,
  resolvedUnionTypeMembers,
  structured,
  structuredMembers,
  tupleElementUnion,
  typeArguments,
  typeOfProp,
  writeTypeOfProp,
} from "./shape.ts";
import { GENERIC_OBJECT_FLAGS_COMPUTED, IS_GENERIC_INDEX_TYPE, IS_GENERIC_OBJECT_TYPE, isSomeTypeOfKind } from "./shortcuts.ts";
import { type Arg, ArgKind, errorAt, keepReportedAboutEarlyMembers } from "./sink.ts";
import { checkerSpans, endOfNameAt, endOfPat, endOfTypeNodeFrom, skipTriviaBack } from "./spans.ts";
import { type Stored, newStored, storedHeldBack } from "./task.ts";
import {
  type ExprId,
  ExprKindTag,
  Keyword,
  type Mapped,
  MappedModifier,
  type MemberId,
  NameKind,
  type PatId,
  type PatPropId,
  type PropKey,
  PropKeyKind,
  StmtKindTag,
  type TypeNodeId,
  TypeNodeKindTag,
  type TypeParamId,
  UnOp,
  isBigintLiteralAt,
  isDynamicName,
  isParenthesized,
  tupleElemIdFrom,
  typeNodeIdIsNone,
  typeNodeIdIsSome,
} from "../hir.ts";
import { fileInCheckedKind } from "../hir/expr-flags.ts";
import { Part, memberIdToNode, nodeWith, patPropIdToNode } from "../node.ts";
import { type FileId, Sym } from "../program.ts";
import { isCasedSinceUnicode16 } from "../resolve.ts";
import "../table.ts";
import {
  ACCESS_FLAGS_ALLOW_MISSING,
  ACCESS_FLAGS_CONTEXTUAL,
  ACCESS_FLAGS_EXPRESSION_POSITION,
  ACCESS_FLAGS_INCLUDE_UNDEFINED,
  ACCESS_FLAGS_NO_INDEX_SIGNATURES,
  ACCESS_FLAGS_SUPPRESS_NO_IMPLICIT_ANY_ERROR,
  ACCESS_FLAGS_WRITING,
  ANY,
  type AccessFlags,
  ELEM_FLAGS_OPTIONAL,
  ELEM_FLAGS_REQUIRED,
  ELEM_FLAGS_REST,
  ELEM_FLAGS_VARIADIC,
  ENUM_LITERAL,
  ES_SYMBOL_LIKE,
  EnumValueKind,
  INDEX,
  INDEX_FLAGS_NO_INDEX_SIGNATURES,
  INDEX_FLAGS_NO_REDUCIBLE_CHECK,
  INSTANTIABLE,
  INSTANTIABLE_NON_PRIMITIVE,
  type IndexFlags,
  IndexInfo,
  InstantiationKey,
  Intrinsic,
  MAPPER_ID_IDENTITY,
  type MapperId,
  NUMBER_LIKE,
  NUMBER_LITERAL,
  OBJECT,
  OBJECT_FLAGS_COULD_CONTAIN_TYPE_VARIABLES,
  OBJECT_FLAGS_HAS_OTHER_INSTANTIATION,
  OfTypesTypeId,
  OriginKeyKind,
  OriginKind,
  PROP_FLAGS_OPTIONAL,
  PROP_FLAGS_PRIVATE,
  PROP_FLAGS_PROTECTED,
  PROP_FLAGS_READONLY,
  PROP_FLAGS_STRING_NAME,
  Prop,
  type PropFlags,
  PropSourceKind,
  ProvenanceKey,
  STRING_LIKE,
  STRING_LITERAL,
  Shape,
  StringMappingKind,
  TF_INTERSECTION,
  TYPE_ID_ANY,
  TYPE_ID_BIGINT,
  TYPE_ID_BLANK,
  TYPE_ID_EMPTY_TYPE_LITERAL,
  TYPE_ID_ERROR,
  TYPE_ID_NEVER,
  TYPE_ID_NUMBER,
  TYPE_ID_STRING,
  TYPE_ID_SYMBOL,
  TYPE_ID_UNDEFINED,
  TYPE_ID_UNKNOWN,
  TYPE_ID_WILDCARD,
  TYPE_PARAMETER,
  ThrownTypesTypeId,
  TypeDataKind,
  type TypeId,
  type TypeKey,
  TypeKeyKind,
  UNDEFINED,
  UNKNOWN,
  type UniqueSymbolDeclaration,
  UniqueSymbolDeclarationKind,
  VOID,
  elemFlagsLabeledDeclaration,
  elemFlagsWithLabel,
  originKeyFrom,
  typeIdIsNever,
  typeIdPlain,
} from "../types.ts";
import { type List, ListKind, listDeref, sharedSortUnstable } from "../util.ts";

const GET_LITERAL_TYPE_FROM_PROPERTIES_UNCACHED_TABLE: Lasting<u32[]> = [TYPE_ID_STRING, TYPE_ID_NUMBER];

const IS_KEY_LIKE_TABLE: Lasting<u32[]> = [TYPE_ID_NUMBER, TYPE_ID_STRING, TYPE_ID_SYMBOL];

export function getFirstOfAccessNode(accessNode: AccessNode): u32 {
  switch (accessNode.kind) {
    case AccessNodeKind.IndexedAccessType:
    case AccessNodeKind.ElementAccess:
    case AccessNodeKind.PropertyName:
    case AccessNodeKind.BindingName:
      return accessNode.first;
    default:
      unreachable();
  }
}

/** How much stack `isGenericMappedType` of types from one declaration takes before it counts as having no end. */
const MOST_STACK_OF_GENERIC_MAPPED_TYPES: int = 12 << 20;

/**
 * `accessNode` of `getIndexedAccessTypeOrUndefined`. `null` is an access produced by instantiation
 * or by a constraint. `Other` is a name in a pattern, where nothing is reported yet.
 */
export const enum AccessNodeKind {
  None,
  IndexedAccessType,
  /** `accessExpression` */
  ElementAccess,
  /** `PropertyNameOrName` of an element of an object binding pattern. */
  PropertyName,
  /** `declaration.Name()` of an element of an array binding pattern. */
  BindingName,
  /** The name of a property in an assignment pattern, or an element of one (`createSyntheticExpression`). */
  Name,
  Other,
}
export type AccessNode =
  | { readonly kind: AccessNodeKind.None }
  | { readonly kind: AccessNodeKind.IndexedAccessType; readonly first: FileId; readonly second: TypeNodeId }
  | { readonly kind: AccessNodeKind.ElementAccess; readonly first: FileId; readonly second: ExprId }
  | { readonly kind: AccessNodeKind.PropertyName; readonly first: FileId; readonly second: PatPropId }
  | { readonly kind: AccessNodeKind.BindingName; readonly first: FileId; readonly second: PatId }
  | { readonly kind: AccessNodeKind.Name; readonly value: [FileId, u32, u32] }
  | { readonly kind: AccessNodeKind.Other };

/** The target and key of a `getObjectTypeInstantiation` call on a mapped type. */
export class MappedInstantiation implements Value {
  constructor(
    readonly target: [FileId, TypeNodeId],
    /** `InstantiationKey.typeArguments` */
    readonly typeArguments: MapperId,
    /** `NewAlias.Given` */
    readonly alias: [Sym, Pinned<Vec<TypeId>>] | null,
    /** `InstantiationKey.nesting` */
    readonly nesting: u8,
  ) {}
}

/**
 * The parts of tsgo's `ConditionalRoot` that `getConditionalType` reads on every call. See
 * `Checker.conditionalRoots`.
 */
export class ConditionalRoot implements Value {
  constructor(
    /** `root.checkType` */
    public checkDeclared: TypeId,
    /** `getActualTypeVariable(root.checkType)` */
    public checkVariable: TypeId,
    /** `root.extendsType` */
    public extendsDeclared: TypeId,
    /** True if the check and extends nodes are tuples of the same length without optional or rest elements. */
    public checkTuples: boolean,
    /** `root.inferTypeParameters` */
    readonly inferParams: Inline<Pinned<Vec<TypeId>>>,
  ) {}

  moved(): ConditionalRoot {
    return new ConditionalRoot(this.checkDeclared, this.checkVariable, this.extendsDeclared, this.checkTuples, this.inferParams.moved());
  }

  become(this: Pinned<ConditionalRoot>, other: ConditionalRoot): void {
    this.checkDeclared = other.checkDeclared;
    this.checkVariable = other.checkVariable;
    this.extendsDeclared = other.extendsDeclared;
    this.checkTuples = other.checkTuples;
    this.inferParams.become(other.inferParams);
  }

  swapWith(this: Pinned<ConditionalRoot>, other: Pinned<ConditionalRoot>): void {
    const old = this.moved();
    this.become(other);
    other.become(old);
  }
}

/** Returns `mapper` with the pair `param` -> `ty` appended. */
function mapperWithPair(self: Checker, mapper: MapperId, param: TypeId, ty: TypeId): MapperId {
  const mapping = checkerTypes(self).mapping(mapper);
  const pairs = pinned(roomy<[u32, u32]>(mapping.length + 1, 64));
  pairs.add(mapping);
  pairs.push([param, ty]);
  return checkerTypes(self).mapperOf(pairs.all());
}

/**
 * Returns `Prop.mapper`, with the key added if `prop` stores its key separately (`Types.separateKey`). Use this
 * to read the mapper of any property that may belong to a mapped type, except to compare two properties.
 */
export function mapperOfProp(self: Checker, prop: Pinned<Prop>): MapperId {
  const key = checkerTypes(self).separateKey(prop);
  const source = prop.source;
  if (!(key !== null && source.kind === PropSourceKind.Mapped)) return prop.mapper;
  const origin = mappedOrigin(self, source.first);
  if (origin === null) return prop.mapper;
  const [file, node, mapper] = origin;
  const param = typeParam(self, file, mappedDecl(self, file, node).param);
  return mapperWithPair(self, mapper, param, key);
}

/**
 * Returns `compose(prop.mapper, outer)`, to be stored as `Prop.mapper` in a copy of `prop`. The flag is true if
 * the copy still stores its key separately, like `prop`, because composing changed nothing.
 */
export function composedMapperOfProp(self: Checker, prop: Pinned<Prop>, outer: MapperId): [MapperId, boolean] {
  if (checkerTypes(self).separateKey(prop) === null) return [compose(self, prop.mapper, outer), false];
  if (outer === MAPPER_ID_IDENTITY) return [prop.mapper, true];
  const withKey = mapperOfProp(self, prop);
  const composed = compose(self, withKey, outer);
  if (composed === withKey) return [prop.mapper, true];
  return [composed, false];
}

/** Sets `prop.mapper` to `compose(prop.mapper, outer)`. */
export function composeMapperOfProp(self: Checker, prop: Pinned<Prop>, outer: MapperId): void {
  const hadSeparateKey = checkerTypes(self).separateKey(prop) !== null;
  const [composed, hasSeparateKey]: [MapperId, boolean] = composedMapperOfProp(self, prop, outer);
  prop.mapper = composed;
  if (hadSeparateKey && !hasSeparateKey) prop.nameType = TYPE_ID_BLANK;
}

/** Call before changing `prop.source`. Clears a separately stored key, which is only valid for the current source. */
export function forgetSeparateKey(self: Checker, prop: Pinned<Prop>): void {
  "use inline";
  if (checkerTypes(self).separateKey(prop) !== null) prop.nameType = TYPE_ID_BLANK;
}

/**
 * `prependTypeMapping`. It builds a `MergedTypeMapper`, so `source` maps to `mapper`'s result
 * for `target`. That differs from `target` if `target` is a type parameter that `mapper` maps.
 */
export function prependTypeMapping(self: Checker, source: TypeId, target: TypeId, mapper: MapperId): MapperId {
  const target2 = checkerTypes(self).map(mapper, target) ?? target;
  const pairs = pinned(vecCopied(checkerTypes(self).mapping(mapper), 64));
  const all = pairs.all();
  let pair: Aim<[u32, u32]> | null = null;
  for (let i = 0; i < all.length; i++) {
    if (all[i][0] === source) {
      pair = oneOf(all, i);
      break;
    }
  }
  if (pair !== null) aim<[u32, u32]>(pair, [aimed<[u32, u32]>(pair)[0], target2]);
  else pairs.push([source, target2]);
  return checkerTypes(self).mapperOf(pairs.all());
}

/** `isGenericType` */
export function isGeneric(self: Checker, ty: TypeId): boolean {
  const genericObjectFlags = getGenericObjectFlags(self, ty);
  return !(genericObjectFlags[0] === false && genericObjectFlags[1] === false);
}

/** `isGenericObjectType` */
export function isGenericObjectType(self: Checker, ty: TypeId): boolean {
  "use inline";
  return getGenericObjectFlags(self, ty)[0];
}

/** `isGenericIndexType` */
export function isGenericIndexType(self: Checker, ty: TypeId): boolean {
  "use inline";
  return getGenericObjectFlags(self, ty)[1];
}

/**
 * `getGenericObjectFlags`: `ObjectFlagsIsGenericObjectType`, `ObjectFlagsIsGenericIndexType`.
 * A mapped type resolves its constraint type no matter which flag is requested.
 */
function getGenericObjectFlags(self: Checker, ty: TypeId): [boolean, boolean] {
  "use inline";
  const [object, index]: [boolean, boolean, boolean] = genericObjectFlagsAndIsResolved(self, ty);
  return [object, index];
}

/**
 * `getGenericObjectFlags`, plus a third flag that is true if the answer depends on a mapped type, whether it was
 * computed now or cached earlier. If the flag is false, nothing was resolved and the answer depends only on the
 * structure of the types.
 */
function genericObjectFlagsAndIsResolved(self: Checker, ty: TypeId): [boolean, boolean, boolean] {
  const tyData = data(self, ty);
  let parts: Lasting<TypeId[]>;
  arm: {
    switch (tyData.it.kind) {
      case TypeDataKind.Union:
        parts = tyData.it.value;
        break arm;
      case TypeDataKind.Intersection:
        parts = tyData.it.value;
        break arm;
      case TypeDataKind.Substitution:
        return genericObjectFlagsOfAll(self, [tyData.it.base, tyData.it.constraint]);
      case TypeDataKind.Anon:
        if (tyData.it.origin.kind === OriginKind.Mapped) {
          const { first: file, second: node } = tyData.it.origin;
          return [isMappedTypeGeneric(self, ty, file, node, tyData.it.mapper), false, true];
        }
        break;
      case TypeDataKind.Tuple:
        return [isGenericTupleType(self, ty), false, false];
      case TypeDataKind.Template:
      case TypeDataKind.StringMapping:
        return [false, isGenericStringLikeType(self, ty), false];
      case TypeDataKind.TypeParam:
      case TypeDataKind.ThisParam:
      case TypeDataKind.Marker:
      case TypeDataKind.IndexedAccess:
      case TypeDataKind.Cond:
        return [true, true, false];
      case TypeDataKind.Keyof:
        return [false, true, false];
    }
    return [false, false, false];
  }
  // Only object types and instantiable types can be generic.
  const known: [boolean, boolean] | null =
    (checkerTypes(self).memberFlags(ty) & (INSTANTIABLE | OBJECT)) === 0 ? [false, false] : checkerTypes(self).genericObjectFlags(ty);
  if (known !== null) {
    const [object, index] = known;
    return [object, index, false];
  }
  // `ObjectFlagsIsGenericTypeComputed`
  const known2 = self.taskFacts.get3(ty);
  if ((known2 & GENERIC_OBJECT_FLAGS_COMPUTED) !== 0)
    return [(known2 & IS_GENERIC_OBJECT_TYPE) !== 0, (known2 & IS_GENERIC_INDEX_TYPE) !== 0, true];
  const [object, index, isResolved]: [boolean, boolean, boolean] = genericObjectFlagsOfAll(self, parts);
  if (!isResolved) {
    checkerTypes(self).setGenericObjectFlags(ty, [object, index]);
  } else {
    let facts: u32 = GENERIC_OBJECT_FLAGS_COMPUTED;
    if (object) facts = (facts | IS_GENERIC_OBJECT_TYPE) >>> 0;
    if (index) facts = (facts | IS_GENERIC_INDEX_TYPE) >>> 0;
    const all = GENERIC_OBJECT_FLAGS_COMPUTED | IS_GENERIC_OBJECT_TYPE | IS_GENERIC_INDEX_TYPE;
    self.taskFacts.replace(ty, all, facts);
  }
  return [object, index, isResolved];
}

/** ORs together `genericObjectFlagsAndIsResolved` for each of `types`. */
function genericObjectFlagsOfAll(self: Checker, types: Lasting<TypeId[]>): [boolean, boolean, boolean] {
  let all: [boolean, boolean, boolean] = [false, false, false];
  for (const ty of types) {
    const one = genericObjectFlagsAndIsResolved(self, ty);
    all = [either(all[0], one[0]), either(all[1], one[1]), either(all[2], one[2])];
  }
  return all;
}

/** `isGenericStringLikeType` */
function isGenericStringLikeType(self: Checker, ty: TypeId): boolean {
  "use inline";
  const tyData = data(self, ty);
  return (tyData.it.kind === TypeDataKind.Template || tyData.it.kind === TypeDataKind.StringMapping) && !isPatternLiteral(self, ty);
}

/** `isGenericMappedType` */
export function isGenericMappedType(self: Checker, ty: TypeId): boolean {
  "use inline";
  const tyData = data(self, ty);
  if (tyData.it.kind === TypeDataKind.Anon && tyData.it.origin.kind === OriginKind.Mapped) {
    const { first: file, second: node } = tyData.it.origin;
    return isMappedTypeGeneric(self, ty, file, node, tyData.it.mapper);
  }
  return false;
}

/** `isGenericMappedType` of the mapped type `ty`, which is declared at `node` and instantiated with `mapper`. */
function isMappedTypeGeneric(self: Checker, ty: TypeId, file: FileId, node: TypeNodeId, mapper: MapperId): boolean {
  "use noinline";
  const constraint = mappedKeys(self, ty);
  if ((checkerTypes(self).memberFlags(constraint) & OBJECT) === 0) {
    if (isGenericIndexType(self, constraint)) return true;
  } else if (self.mappedTypesWithObjectKeys.all().includes(ty)) {
  } else {
    self.mappedTypesWithObjectKeys.push(ty);
    const isGeneric = isGenericIndexType(self, constraint);
    self.mappedTypesWithObjectKeys.length > 0 ? self.mappedTypesWithObjectKeys.pop() : null;
    if (isGeneric) return true;
  }
  // It's also generic if its `as` clause mentions something generic other than the key, so
  // the name is still generic after the known keys are substituted for the key parameter.
  const mapped = mappedDecl(self, file, node);
  if (typeNodeIdIsNone(mapped.nameTy)) return false;
  const declared = declaredNameTypeOfMapped(self, file, node);
  const param = typeParam(self, file, mapped.param);
  const withKeys = mapperWithPair(self, mapper, param, constraint);
  // The name may contain `ty`, as in `{ [K in keyof C as C[K] & string]: 1 }` as a member of `C`.
  // `isGenericMappedType` has no guard and caches nothing. Each level only instantiates the name with its own
  // mapper, until `instantiationCount` hits its limit. The native stack overflows before that, so the recursion
  // is cut short here. A recursion that terminates, as in type-fest's `PartialOnUndefinedDeep`, isn't cut. Once
  // the limit is hit, the unions and intersections in the name have `ObjectFlagsIsGenericTypeComputed`.
  if (self.genericMappedTypesCutShort.all().includes(ty)) return false;
  // In `{ [K in "a" as Z<T[]>]: 1 }`, every level is a different type from the same declaration.
  const isInProgress = self.genericMappedTypesInProgress.all().some(other => other[0] === file && other[1] === node);
  if (self.genericMappedTypesInProgress.length === 0) self.stackBelowGenericMappedTypes = stackInUse(self);
  self.genericMappedTypesInProgress.push([file, node]);
  const used = stackInUse(self) - self.stackBelowGenericMappedTypes;
  const isEndless = used > Math.min(MOST_STACK_OF_GENERIC_MAPPED_TYPES, Math.trunc(self.stackLimit / 2));
  let name: TypeId;
  if (isInProgress && isEndless) {
    self.genericMappedTypesCutShort.push(ty);
    self.instantiationCount = 0x4c4b40;
    name = instantiationTooDeep(self);
  } else {
    name = instantiate(self, declared, withKeys);
  }
  const isGeneric = isGenericIndexType(self, name);
  if (self.genericMappedTypesInProgress.length > 0) self.genericMappedTypesInProgress.pop();
  return isGeneric;
}

/** `getIndexType` */
export function keyof(self: Checker, ty: TypeId): TypeId {
  return getIndexTypeEx(self, ty, 0);
}

/** `getIndexTypeEx` */
export function getIndexTypeEx(self: Checker, ty: TypeId, indexFlags: IndexFlags): TypeId {
  if (ty === TYPE_ID_BLANK) return ty;
  const ty2 = reduced(self, ty);
  const data2 = data(self, ty2);
  if (data2.it.kind === TypeDataKind.Substitution && data2.it.constraint === TYPE_ID_UNKNOWN) {
    const keys = getIndexTypeEx(self, data2.it.base, indexFlags);
    return noInfer(self, keys);
  }
  if (shouldDeferIndexType(self, ty2, indexFlags)) return intern(self, new Held({ kind: TypeDataKind.Keyof, value: ty2 }));
  const data3 = data(self, ty2);
  if (data3.it.kind === TypeDataKind.Union || data3.it.kind === TypeDataKind.Intersection) {
    const parts = data3.it.value;
    const all = parts;
    const keys = pinned(new Vec<u32>(64));
    const mark = self.idsInUse.lend(keys, all.length);
    for (const item of all) keys.push(getIndexTypeEx(self, item, indexFlags));
    const result = isUnion(self, ty2) ? intersection(self, keys.all()) : checkerUnion(self, keys.all());
    self.idsInUse.release(mark);
    return result;
  }
  if (mappedOrigin(self, ty2) !== null) return getIndexTypeForMappedType(self, ty2, indexFlags);
  if (ty2 === TYPE_ID_WILDCARD) return ty2;
  if (ty2 === TYPE_ID_UNKNOWN) return TYPE_ID_NEVER;
  if (hasAnyFlag(self, ty2) || typeIdIsNever(ty2)) return checkerUnion(self, GET_INDEX_TYPE_EX_TABLE);
  return getLiteralTypeFromProperties(self, ty2, indexFlags);
}

/** `shouldDeferIndexType` */
export function shouldDeferIndexType(self: Checker, ty: TypeId, indexFlags: IndexFlags): boolean {
  if (
    (checkerFlags(self, ty) & INSTANTIABLE_NON_PRIMITIVE) !== 0 ||
    isGenericTupleType(self, ty) ||
    (isGenericMappedType(self, ty) && mappedNameType(self, ty) !== null) ||
    (isUnion(self, ty) && (indexFlags & INDEX_FLAGS_NO_REDUCIBLE_CHECK) !== INDEX_FLAGS_NO_REDUCIBLE_CHECK && isGenericReducible(self, ty))
  )
    return true;
  const it = data(self, ty).it;
  if (it.kind === TypeDataKind.Intersection) {
    const parts = it.value;
    if (maybeTypeOfKind(self, ty, INSTANTIABLE) && parts.some(x => isEmptyAnonymousObjectType(self, x))) return true;
  }
  return false;
}

/** `getIndexTypeForMappedType` */
export function getIndexTypeForMappedType(self: Checker, ty: TypeId, indexFlags: IndexFlags): TypeId {
  const origin = mappedOrigin(self, ty);
  if (origin === null) return TYPE_ID_NEVER;
  const [file, node, mapper] = origin;
  const decl = mappedDecl(self, file, node);
  const constraint = mappedKeys(self, ty);
  const noIndexSignatures = (indexFlags & INDEX_FLAGS_NO_INDEX_SIGNATURES) !== 0;
  // "no mapping and no filtering required, just quickly bail to returning the constraint in the common case"
  if (typeNodeIdIsNone(decl.nameTy) && !noIndexSignatures) return constraint;
  let keys: List<TypeId>;
  if (isGenericIndexType(self, constraint)) {
    // "it's not safe to resolve the shape of modifier type"
    const modifiersSource = mappedModifiersSource(self, file, node);
    if (modifiersSource !== null && modifiersSource[1]) return intern(self, new Held({ kind: TypeDataKind.Keyof, value: ty }));
    keys = { kind: ListKind.Permanent, value: check_Parts(self, constraint) };
  } else {
    keys = mappedKeyTypes(self, file, node, mapper, constraint)[0];
  }
  const nameType: [TypeId, TypeId] | null = typeNodeIdIsSome(decl.nameTy)
    ? [typeParam(self, file, decl.param), declaredNameTypeOfMapped(self, file, node)]
    : null;
  const keyTypes = pinned(roomy<u32>(listDeref<TypeId>(keys).length + 1));
  for (const key of listDeref<TypeId>(keys)) {
    let name: TypeId;
    if (nameType !== null) {
      const [param, declared] = nameType;
      const withKey = mapperWithPair(self, mapper, param, key);
      name = instantiate(self, declared, withKey);
    } else {
      name = key;
    }
    keyTypes.push(name);
    // `stringOrNumberType`, as in `getLiteralTypeFromProperties`
    if (name === TYPE_ID_STRING) keyTypes.push(TYPE_ID_NUMBER);
  }
  let result: TypeId = checkerUnion(self, keyTypes.all());
  if (noIndexSignatures) result = filter(self, result, (c, key) => !hasAnyFlag(c, key) && key !== TYPE_ID_STRING);
  if (
    isUnion(self, result) &&
    isUnion(self, constraint) &&
    isSameList(check_Parts(self, result), check_Parts(self, constraint), (x, y) => x === y)
  )
    return constraint;
  return result;
}

/** `getLiteralTypeFromProperties` */
function getLiteralTypeFromProperties(self: Checker, ty: TypeId, indexFlags: IndexFlags): TypeId {
  if (indexFlags !== 0) return getLiteralTypeFromPropertiesUncached(self, ty, indexFlags);
  const known = self.p.keysOfProperties.get(self.task, ty);
  if (known !== null) return known;
  const scope = beginScope(self);
  const isInner = self.keysOfPropertiesInProgress.all().includes(ty);
  self.keysOfPropertiesInProgress.push(ty);
  const keys = getLiteralTypeFromPropertiesUncached(self, ty, indexFlags);
  if (self.keysOfPropertiesInProgress.length > 0) self.keysOfPropertiesInProgress.pop();
  const stored2 = endScopeByCounters(self, scope);
  // tsgo sets `c.propertiesTypes[key] = result` no matter what's in progress. In `interface D extends M<D>`,
  // whether `M<D>` is a valid base type depends on `keyof D`, which from then on lacks the keys of `M<D>`.
  // The exception is when it all began with `keyof D`, because the evaluation that finishes last wins.
  const replaces = self.p.keysOfProperties.get(self.task, ty) !== null;
  let stored: Stored;
  if (!(stored2 instanceof ThrownTaskOpen) && isInner) {
    stored = storedHeldBack(stored2);
  } else {
    if (!(stored2 instanceof ThrownTaskOpen)) stored = stored2;
    else if (stored2 instanceof ThrownTaskOpen && (replaces || isResolvingBaseTypesOf(self, ty))) stored = newStored();
    else return keys;
  }
  if (replaces) return self.p.keysOfProperties.rewrite(self.task, ty, keys, stored);
  return self.p.keysOfProperties.insert(self.task, ty, keys, stored);
}

/**
 * True if `ty` is the declared type of a class or interface whose `getBaseTypes` is in
 * progress, and it doesn't have `ObjectFlagsUnresolvedMembers`.
 */
function isResolvingBaseTypesOf(self: Checker, ty: TypeId): boolean {
  const tyData = data(self, ty);
  if (tyData.it.kind !== TypeDataKind.Ref) return false;
  const target = tyData.it.target;
  return (
    self.baseTypesSoFar.all().some(x => x[0].equals(target)) &&
    !self.inheriting.all().some(x => x[0] === ty) &&
    declaredType(self, target) === ty
  );
}

function getLiteralTypeFromPropertiesUncached(self: Checker, ty: TypeId, indexFlags: IndexFlags): TypeId {
  const include =
    NUMBER_LIKE |
    ES_SYMBOL_LIKE |
    ((indexFlags & INDEX_FLAGS_NO_INDEX_SIGNATURES) === INDEX_FLAGS_NO_INDEX_SIGNATURES ? STRING_LITERAL : STRING_LIKE);
  const apparent = reducedApparentTypeAsObject(self, ty);
  const members = checkerMembers(self, apparent);
  if (members === null) return TYPE_ID_NEVER;
  const keys = pinned(roomy<u32>(members.resolved.shape.props.length, 64));
  for (const prop of members.resolved.shape.props) {
    if ((prop.flags & (PROP_FLAGS_PRIVATE | PROP_FLAGS_PROTECTED)) === 0) {
      const keyType = keyTypeOfProp(self, apparent, prop);
      if (keyType !== null) keys.push(keyType);
    }
  }
  for (const info of structured(self, members).indexInfos()) {
    // `stringOrNumberType`, as a single type
    if (!info.isEnumNumberIndexInfo && isKeyTypeIncluded(self, info.key, include))
      keys.push(info.key === TYPE_ID_STRING ? checkerUnion(self, GET_LITERAL_TYPE_FROM_PROPERTIES_UNCACHED_TABLE) : info.key);
  }
  // `getUnionTypeEx` returns the only type of a one-element list and ignores the origin.
  if (keys.length === 1) {
    const only = keys.room[0];
    return only;
  }
  const keys2 = checkerUnion(self, keys.all());
  const holds =
    indexFlags === 0 && holdsFor(data(self, ty), data2 => data2.it.kind === TypeDataKind.Ref || data2.it.kind === TypeDataKind.Tuple);
  const hasOrigin = holds || aliasSymbolOfType(self, ty) !== null;
  if (hasOrigin && isUnion(self, keys2)) return withOrigin(self, keys2, { kind: OriginKeyKind.Keyof, value: ty });
  return keys2;
}

/** `isKeyTypeIncluded` */
function isKeyTypeIncluded(self: Checker, key: TypeId, include: u32): boolean {
  if ((checkerFlags(self, key) & include) !== 0) return true;
  const it = data(self, key).it;
  return it.kind === TypeDataKind.Intersection && it.value.some(x => isKeyTypeIncluded(self, x, include));
}

/**
 * Returns the literal type for the property name `name`, as far as the name alone determines
 * it, or `null` for a private name.
 */
export function keyTypeOfName(self: Checker, name: SemaAtom): TypeId | null {
  const text = atoms(self).bytes(name);
  if (atoms(self).isPrivateSymbolName(name)) return null;
  const rest = stripPrefixBytes(text, SYMBOL_NAME_PREFIX);
  if (rest !== null) {
    // `propertyNameOfType` produces this format.
    const parts = pinned(new SplitN(new Split<u8, Bytes>(rest, given => given === ch("@"), false), 2));
    const symbol = atoms(self).intern(parts.next()!);
    const w = parts.next();
    let bytess: Pinned<Vec<Bytes>> | null;
    if (w !== null) {
      const iterator: Pinned<SplitN> = new SplitN(new Split<u8, Bytes>(w, given => given === ch("."), false), 2);
      const all = pinned(new Vec<Bytes>());
      for (let next = iterator.next(); next !== null; next = iterator.next()) all.push(next);
      bytess = all;
    } else {
      bytess = null;
    }
    let declaration: UniqueSymbolDeclaration;
    if (bytess !== null && bytess.length === 2) {
      const b = bytess.room[0];
      const file = isUtf8(b) ? parseU32(latin1(b), 10) : null;
      if (file === null) return null;
      const member = stripPrefix(bytess.room[1], "m");
      if (member !== null) {
        const x = isUtf8(member) ? parseU32(latin1(member), 10) : null;
        if (x === null) return null;
        declaration = { kind: UniqueSymbolDeclarationKind.Member, first: file, second: x };
      } else {
        const b = bytess.room[1];
        const id = isUtf8(b) ? parseU32(latin1(b), 10) : null;
        if (id === null) return null;
        declaration = { kind: UniqueSymbolDeclarationKind.Variable, value: new Sym(file, id) };
      }
    } else {
      declaration = { kind: UniqueSymbolDeclarationKind.SymbolConstructor };
    }
    return intern(self, new Held({ kind: TypeDataKind.UniqueSymbol, symbol: declaration, name: symbol }));
  }
  // `NaN`, `Infinity` and `-Infinity` parse as numbers but only ever occur as identifiers or
  // strings.
  const digits = stripPrefix(text, "-") ?? text;
  if (digits.length > 0 && isAsciiDigit(digits[0]) && isNumericName(self, name)) {
    const n = floatIn(latin1(text))!;
    return numberLiteral(self, n, false);
  }
  return stringLiteral(self, name, false);
}

/**
 * `getLiteralTypeFromProperty`. Returns the literal type for the name of `prop`, a property of
 * `owner`, or `null` for a private name. It prefers the type the name was created from
 * (`nameType`), then falls back to the name's syntax in the property's declaration. A name
 * that parses as a number is a number literal type only if it's a numeric literal in the
 * source. A property without a declaration, like a tuple element, gets a string literal type.
 */
export function keyTypeOfProp(self: Checker, owner: TypeId, prop: Pinned<Prop>): TypeId | null {
  "use inline";
  const key = nameTypeOrKeyTypeOfProp(self, owner, prop);
  if (key === null) return null;
  // `t.flags&include != 0`. No caller includes unions. If two keys of a mapped type produce the same name, the
  // property's `nameType` is a union.
  return isUnion(self, key) ? TYPE_ID_NEVER : key;
}

/** `keyTypeOfProp` without the `t.flags&include` test. */
function nameTypeOrKeyTypeOfProp(self: Checker, owner: TypeId, prop: Pinned<Prop>): TypeId | null {
  // A separately stored key (`Types.separateKey`) is also the `nameType`, because there is no `as` clause.
  if (prop.nameType !== TYPE_ID_BLANK) return prop.nameType;
  const source = prop.source;
  if (source.kind === PropSourceKind.Mapped) {
    const name = nameTypeOfMappedProp(self, source.first, prop);
    if (name !== null) return name;
  }
  if ((prop.flags & PROP_FLAGS_STRING_NAME) !== 0) return stringLiteral(self, prop.name, false);
  const text = atoms(self).bytes(prop.name);
  const propSource = prop.source;
  let fileId: [FileId, [PropKey, NameKind]];
  matched: {
    switch (propSource.kind) {
      case PropSourceKind.Symbol: {
        const sym = propSource.value;
        const valueDeclaration = self.files.valueDeclaration(sym);
        if (valueDeclaration !== null && valueDeclaration[1].kind === DeclKind.Member) {
          const file = valueDeclaration[0];
          const member = getValueOfDecl(valueDeclaration[1]);
          const hir = checkerHir(self, file);
          fileId = [file, hir.keyOf(hir.node<MemberId>(member, memberIdToNode))];
        } else if (
          valueDeclaration !== null &&
          (valueDeclaration[1].kind === DeclKind.Expando ||
            valueDeclaration[1].kind === DeclKind.ThisProperty ||
            valueDeclaration[1].kind === DeclKind.ExportsProperty)
        ) {
          const file = valueDeclaration[0];
          const key = keyOfAssignmentDeclaration(self, file, getValueOfDecl(valueDeclaration[1]));
          fileId = [file, [key, NameKind.Identifier]];
        } else {
          if (valueDeclaration !== null && valueDeclaration[1].kind === DeclKind.ExportExpr) {
            const file = valueDeclaration[0];
            const statement = getValueOfDecl(valueDeclaration[1]);
            const kind = checkerHir(self, file).stmts[statement].kind;
            if (kind.kind === StmtKindTag.ExportAssign) {
              const e = kind.value;
              const kind2 = checkerHir(self, file).exprs[e].kind;
              if (kind2.kind === ExprKindTag.Ident) {
                const name = kind2.value;
                // `export = x` is keyed by "x".
                // An alias: `export { x as "0" }`.
                return stringLiteral(self, name, false);
              }
            }
          }
          if (valueDeclaration === null && !startsWith(text, SYMBOL_NAME_PREFIX)) return stringLiteral(self, prop.name, false);
          return keyTypeOfName(self, prop.name);
        }
        break matched;
      }
      case PropSourceKind.Literal: {
        const { first: file, second: literalProp } = propSource;
        const literalProp2 = checkerHir(self, file).props[literalProp];
        fileId = [file, [literalProp2.key, literalProp2.nameKind]];
        break matched;
      }
      case PropSourceKind.Type:
        if (isTuple(self, owner) && text.length > 0 && isAsciiDigit(text[0])) return stringLiteral(self, prop.name, false);
        break;
      case PropSourceKind.Intersected: {
        const parts = propSource.second;
        return keyTypeOfProps(self, owner, parts);
      }
      case PropSourceKind.Copy:
        if (propSource.third) {
          const parts = propSource.second;
          // The copy has the first part's `ValueDeclaration`, so it uses the name's syntax there.
          return nameTypeOrKeyTypeOfProp(self, owner, parts[0]);
        }
        break;
    }
    return keyTypeOfName(self, prop.name);
  }
  const file = fileId[0];
  const key = fileId[1][0];
  const nameKind = fileId[1][1];
  // A symbol-keyed name also encodes which symbol it is, so it isn't read from the syntax.
  const isBySyntax = key.kind === PropKeyKind.Name || (key.kind === PropKeyKind.Computed && !startsWith(text, SYMBOL_NAME_PREFIX));
  const isLateBound = key.kind === PropKeyKind.Computed && isDynamicName(checkerHir(self, file), key.value);
  // A late-bound symbol has a `nameType`, which spells its name. The name of `[+2]` is `+2`.
  // The position argument is only read for a name that isn't stored.
  if (isBySyntax) {
    const ty = literalTypeFromPropertyName(self, file, key, nameKind, 0);
    if (ty !== null && (!isLateBound || propertyNameOfType(self, ty) === prop.name)) return ty;
  }
  return keyTypeOfName(self, prop.name);
}

/** Returns `Prop.nameType` for a symbol created from `prop`, a property of `owner`. */
export function nameTypeOfCopy(self: Checker, owner: TypeId, prop: Pinned<Prop>): TypeId {
  if (prop.nameType !== TYPE_ID_BLANK && checkerTypes(self).separateKey(prop) === null) return prop.nameType;
  // A `nameType` is stored for a late-bound name (`lateBindMember`), for a computed name in an
  // object literal (`checkObjectLiteral`), and by a mapped type.
  const source = prop.source;
  let isStored: boolean;
  switch (source.kind) {
    case PropSourceKind.Type:
      isStored = false;
      break;
    case PropSourceKind.Symbol: {
      const sym = source.value;
      const valueDeclaration = self.files.valueDeclaration(sym);
      done: {
        if (valueDeclaration !== null && valueDeclaration[1].kind === DeclKind.Member) {
          const file = valueDeclaration[0];
          const m = getValueOfDecl(valueDeclaration[1]);
          if (checkerHir(self, file).members[m].key.kind === PropKeyKind.Computed) {
            isStored = true;
            break done;
          }
        }
        isStored = false;
      }
      break;
    }
    case PropSourceKind.Literal: {
      const { first: file, second: literalProp } = source;
      if (checkerHir(self, file).props[literalProp].key.kind === PropKeyKind.Computed) isStored = true;
      else isStored = false;
      break;
    }
    case PropSourceKind.Mapped:
    case PropSourceKind.Intersected:
    case PropSourceKind.Copy:
    case PropSourceKind.ReverseMapped:
      isStored = true;
      break;
  }
  const key = isStored ? nameTypeOrKeyTypeOfProp(self, owner, prop) : undefined;
  const key2 = key !== undefined ? key : null;
  if (key2 !== null && (checkerFlags(self, key2) & ENUM_LITERAL) !== 0) return key2;
  if (key2 !== null && isUnion(self, key2)) return key2;
  return TYPE_ID_BLANK;
}

/**
 * Returns the `nameType` of `prop`, a property of the mapped type `of`. That's `propNameType` in
 * `addMemberForKeyTypeWorker`, for all the keys that map to the property's name. An enum member
 * isn't the same type as the string it spells. Returns `null` if the property's key is unknown.
 */
function nameTypeOfMappedProp(self: Checker, of: TypeId, prop: Pinned<Prop>): TypeId | null {
  const ofData = data(self, of);
  if (!(ofData.it.kind === TypeDataKind.Anon && ofData.it.origin.kind === OriginKind.Mapped)) return null;
  const { first: file, second: node } = ofData.it.origin;
  const mapped = mappedDecl(self, file, node);
  const param = typeParam(self, file, mapped.param);
  const key = checkerTypes(self).map(prop.mapper, param);
  if (key === null) return null;
  let names: TypeId;
  if (typeNodeIdIsSome(mapped.nameTy)) {
    const declared = declaredNameTypeOfMapped(self, file, node);
    names = instantiate(self, declared, prop.mapper);
  } else {
    names = key;
  }
  const matchingNames = pinned(new Vec<u32>(64));
  for (const name of check_Parts(self, names)) if (propertyNameOfType(self, name) === prop.name) matchingNames.push(name);
  if (matchingNames.length === 0) return null;
  if (matchingNames.length === 1) {
    const one = matchingNames.room[0];
    return one;
  }
  return checkerUnion(self, matchingNames.all());
}

/**
 * `GetNonAssignedNameOfDeclaration` of `e`, an assignment or call that declares a property, as a
 * member key: `a` for `f.a = v`, and `[k]` for `f[k] = v` and `Object.defineProperty(f, k, d)`.
 * If `k` isn't a literal, its type becomes the symbol's `nameType`.
 */
export function keyOfAssignmentDeclaration(self: Checker, file: FileId, e: ExprId): PropKey {
  const hir = checkerHir(self, file);
  const kind = hir.exprs[e].kind;
  let argument: ExprId | null;
  if (kind.kind === ExprKindTag.Assign) {
    const exprKind = fileInCheckedKind(hir, kind.target);
    if (exprKind.kind === ExprKindTag.Dot) return { kind: PropKeyKind.Name, value: exprKind.name };
    if (exprKind.kind === ExprKindTag.Index) argument = exprKind.index;
    else argument = null;
  } else {
    const propertyCall = definePropertyCall(hir, e);
    argument = propertyCall !== null ? propertyCall[1] : null;
  }
  return argument !== null ? { kind: PropKeyKind.Computed, value: argument } : { kind: PropKeyKind.None };
}

/**
 * `keyTypeOfProp` for the property that combines `props`, the same-named properties of a union's
 * or intersection's members. `owner` has the first one. `createUnionOrIntersectionProperty` takes
 * the first property's `nameType`. If that has none it uses the declaration, and the combined
 * property has a declaration only if all declared properties share one.
 */
export function keyTypeOfProps(self: Checker, owner: TypeId, props: Lasting<Pinned<Prop>[]>): TypeId | null {
  const first = props[0];
  const key = keyTypeOfProp(self, owner, first);
  if (key === null) return null;
  const source = first.source;
  let firstDeclaration: [FileId, Decl] | null;
  if (source.kind === PropSourceKind.Symbol) {
    const sym = source.value;
    const declaration = self.files.valueDeclaration(sym);
    const fileId = declaration !== null ? (declaration[1].kind === DeclKind.Member ? declaration : null) : null;
    firstDeclaration = fileId;
  } else if (source.kind === PropSourceKind.Literal) {
    const { first: file, second: literalProp } = source;
    firstDeclaration = [file, { kind: DeclKind.Property, value: literalProp }];
  } else {
    firstDeclaration = null;
  }
  let isByDeclaration: boolean;
  if (firstDeclaration !== null && firstDeclaration[1].kind === DeclKind.Member) {
    const file = firstDeclaration[0];
    const m = getValueOfDecl(firstDeclaration[1]);
    if (checkerHir(self, file).members[m].key.kind === PropKeyKind.Name) isByDeclaration = true;
    else isByDeclaration = false;
  } else if (firstDeclaration !== null && firstDeclaration[1].kind === DeclKind.Property) {
    const file = firstDeclaration[0];
    const p = getValueOfDecl(firstDeclaration[1]);
    if (checkerHir(self, file).props[p].key.kind === PropKeyKind.Name) isByDeclaration = true;
    else isByDeclaration = false;
  } else {
    isByDeclaration = false;
  }
  if (isByDeclaration && data(self, key).it.kind === TypeDataKind.NumberLit) {
    let found: boolean = false;
    for (let i = 1; i < props.length; i++) {
      const source = props[i].source;
      let fileId: [FileId, Decl] | null;
      if (source.kind === PropSourceKind.Symbol) {
        const sym = source.value;
        // The declaration, if it's a member of a class, interface, type literal or object literal.
        const declaration = self.files.valueDeclaration(sym);
        const fileId2 = declaration !== null ? (declaration[1].kind === DeclKind.Member ? declaration : null) : null;
        fileId = fileId2;
      } else if (source.kind === PropSourceKind.Literal) {
        const { first: file, second: literalProp } = source;
        fileId = [file, { kind: DeclKind.Property, value: literalProp }];
      } else {
        fileId = null;
      }
      if (
        fileId !== null &&
        !(firstDeclaration !== null && firstDeclaration[0] === fileId[0] && equalsDecl(firstDeclaration[1], fileId[1]))
      ) {
        found = true;
        break;
      }
    }
    if (found) return stringLiteral(self, first.name, false);
  }
  return key;
}

/** Returns `obj[index]` as a type, or `unknown` if there's no such property. */
export function indexedAccess(self: Checker, obj: TypeId, index: TypeId): TypeId {
  return indexedAccessIfAny(self, obj, index) ?? TYPE_ID_UNKNOWN;
}

/**
 * Instantiates a deferred `obj[index]` now that more is known about `obj` or `index`.
 * `undefined` is the flag preserved from its creation (`AccessFlagsPersistent`). It's no
 * longer an expression access, so the deferral rules for types apply.
 */
export function indexedAccessFlagged(
  self: Checker,
  obj: TypeId,
  index: TypeId,
  undefined_: boolean,
  alias: [Sym, Lasting<TypeId[]>] | null,
): TypeId | null {
  "use inline";
  let accessFlags: AccessFlags = 0;
  if (undefined_) accessFlags |= ACCESS_FLAGS_INCLUDE_UNDEFINED;
  else accessFlags &= ~ACCESS_FLAGS_INCLUDE_UNDEFINED & 0xffff;
  return indexedAccessWorker(self, obj, index, accessFlags, { kind: AccessNodeKind.None }, alias);
}

/**
 * `getTypeFromIndexedAccessTypeNode`. Returns `null` if the type node `obj[index]` at `node`
 * doesn't resolve to a type.
 */
export function indexedAccessOfTypeNode(
  self: Checker,
  obj: TypeId,
  index: TypeId,
  node: [FileId, TypeNodeId],
  alias: [Sym, Lasting<TypeId[]>] | null,
): TypeId | null {
  "use inline";
  const accessNode: AccessNode = { kind: AccessNodeKind.IndexedAccessType, first: node[0], second: node[1] };
  return indexedAccessWorker(self, obj, index, 0, accessNode, alias);
}

/** Returns `null` if the expression `obj[index]` at `e` doesn't resolve to a type. */
export function indexedAccessOfElementAccess(
  self: Checker,
  obj: TypeId,
  index: TypeId,
  accessFlags: AccessFlags,
  e: [FileId, ExprId],
): TypeId | null {
  "use inline";
  const accessNode: AccessNode = { kind: AccessNodeKind.ElementAccess, first: e[0], second: e[1] };
  return indexedAccessWorker(self, obj, index, accessFlags, accessNode, null);
}

/** Returns `null` if `obj` has nothing at `index` for the binding pattern element that `accessNode` names. */
export function indexedAccessOfBindingElement(
  self: Checker,
  obj: TypeId,
  index: TypeId,
  accessFlags: AccessFlags,
  accessNode: AccessNode,
): TypeId | null {
  return indexedAccessWorker(self, obj, index, accessFlags, accessNode, null);
}

/** `getIndexedAccessTypeOrUndefined(obj, index, accessFlags, nil, nil)` */
export function indexedAccessWithFlags(self: Checker, obj: TypeId, index: TypeId, accessFlags: AccessFlags): TypeId | null {
  "use inline";
  return indexedAccessWorker(self, obj, index, accessFlags, { kind: AccessNodeKind.None }, null);
}

/**
 * Returns `null` if `obj` has nothing at `index`, or at some member of `index` if it's a
 * union.
 */
export function indexedAccessIfAny(self: Checker, obj: TypeId, index: TypeId): TypeId | null {
  "use inline";
  return indexedAccessWorker(self, obj, index, 0, { kind: AccessNodeKind.None }, null);
}

/** `getIndexedAccessTypeOrUndefined` */
function indexedAccessWorker(
  self: Checker,
  obj: TypeId,
  index: TypeId,
  accessFlags: AccessFlags,
  accessNode: AccessNode,
  alias: [Sym, Lasting<TypeId[]>] | null,
): TypeId | null {
  if (obj === TYPE_ID_BLANK || index === TYPE_ID_BLANK) return TYPE_ID_BLANK;
  if (obj === TYPE_ID_WILDCARD || index === TYPE_ID_WILDCARD) return TYPE_ID_WILDCARD;
  // `getReducedType` removes an intersection that reduces to `never`.
  const obj2 = reduced(self, obj);
  const index2 = keyIntoStringIndexOnly(self, obj2, index);
  if (noUncheckedIndexedAccessAt(self, accessNode) && (accessFlags & ACCESS_FLAGS_EXPRESSION_POSITION) !== 0)
    accessFlags |= ACCESS_FLAGS_INCLUDE_UNDEFINED;
  let isExpression: boolean;
  switch (accessNode.kind) {
    case AccessNodeKind.ElementAccess:
    case AccessNodeKind.PropertyName:
    case AccessNodeKind.BindingName:
    case AccessNodeKind.Name:
    case AccessNodeKind.Other:
      isExpression = true;
      break;
    default:
      isExpression = false;
  }
  // `accessNode != nil && !ast.IsIndexedAccessTypeNode(accessNode)`
  if (isGenericIndexType(self, index2) || defersAccess(self, obj2, index2, isExpression)) {
    if (hasAnyFlag(self, obj2) || obj2 === TYPE_ID_UNKNOWN) return obj2;
    const deferred = intern(
      self,
      new Held({
        kind: TypeDataKind.IndexedAccess,
        obj: obj2,
        index: index2,
        undefined_: (accessFlags & ACCESS_FLAGS_INCLUDE_UNDEFINED) !== 0,
      }),
    );
    const typeId = alias !== null ? withAlias(self, deferred, alias[0], alias[1]) : deferred;
    return typeId;
  }
  const apparent = reducedApparentType(self, obj2);
  const holder = apparentTypeOrTypeVariable(self, obj2, apparent);
  const data2 = data(self, index2);
  if (data2.it.kind === TypeDataKind.Union) {
    const keys = data2.it.value;
    if (!checkerIsBoolean(self, index2)) {
      const readAt: [FileId, ExprId] | null =
        accessNode.kind === AccessNodeKind.ElementAccess && (accessFlags & (ACCESS_FLAGS_WRITING | ACCESS_FLAGS_CONTEXTUAL)) === 0
          ? [accessNode.first, accessNode.second]
          : null;
      if (readAt !== null) {
        const [file, e] = readAt;
        const declared = self.typesOfPropertiesUnderKeys.lookUp([holder, index2]);
        if (declared !== undefined) {
          const types = pinned(new Vec<u32>(64));
          types.reserve(declared.length);
          for (const item of declared) types.push(self.flowTypeOfReference(file, e, item));
          return unionWithAlias(self, types.all(), alias);
        }
      }
      const cyclesBefore = self.cycles;
      const types = pinned(roomy<u32>(keys.length, 64));
      let wasMissingProp: boolean = false;
      for (const key of keys) {
        const ty = propertyTypeForIndex(self, [apparent, holder], [key, index2], accessNode, accessFlags);
        if (ty !== null) {
          // "If there's no error node, we can immediately stop, since error reporting is off"
          types.push(ty);
        } else {
          if (ty === null) {
            if (accessNode.kind === AccessNodeKind.None || accessNode.kind === AccessNodeKind.Other) return null;
          }
          wasMissingProp = true;
          accessFlags |= ACCESS_FLAGS_SUPPRESS_NO_IMPLICIT_ANY_ERROR;
        }
      }
      if (wasMissingProp) return null;
      if (readAt !== null && self.cycles === cyclesBefore) keepTypesOfPropertiesUnderKeys(self, holder, index2, keys);
      return (accessFlags & ACCESS_FLAGS_WRITING) === ACCESS_FLAGS_WRITING
        ? intersectionWithAlias(self, types.all(), alias)
        : unionWithAlias(self, types.all(), alias);
    }
  }
  return propertyTypeForIndex(self, [apparent, holder], [index2, index2], accessNode, accessFlags);
}

function keepTypesOfPropertiesUnderKeys(self: Checker, holder: TypeId, index: TypeId, keys: Lasting<TypeId[]>): void {
  const cyclesBefore = self.cycles;
  const seen = pinned(HashSet.default2<TypeId, typeof OfTypesTypeId>(OfTypesTypeId));
  const declared = pinned(new Vec<u32>());
  for (const key of keys) {
    const name = propertyNameOfType(self, key);
    if (name === null) return;
    const propertyOfType = getPropertyOfType(self, holder, name);
    if (propertyOfType === null) return;
    const [prop, mapper] = propertyOfType;
    const ty = typeOfProp(self, prop, mapper);
    if (ty === TYPE_ID_BLANK) return;
    if (seen.insert(ty)) declared.push(ty);
  }
  if (self.cycles === cyclesBefore) self.typesOfPropertiesUnderKeys.insertLasting([holder, index], declared.all());
}

/**
 * The start of `getIndexedAccessTypeOrUndefined`. If the reduced `obj` has only a string index
 * signature, that signature applies to any key, so the key becomes `string`.
 */
function keyIntoStringIndexOnly(self: Checker, obj: TypeId, index: TypeId): TypeId {
  if (
    isStringIndexSignatureOnly(self, obj) &&
    !isNullish(self, index) &&
    (isAssignable(self, index, TYPE_ID_NUMBER) || isAssignable(self, index, TYPE_ID_STRING))
  )
    return TYPE_ID_STRING;
  return index;
}

/** `isStringIndexSignatureOnlyType` */
export function isStringIndexSignatureOnly(self: Checker, ty: TypeId): boolean {
  const tyData = data(self, ty);
  if (tyData.it.kind === TypeDataKind.Union || tyData.it.kind === TypeDataKind.Intersection) {
    const parts = tyData.it.value;
    return parts.every(x => isStringIndexSignatureOnly(self, x));
  }
  if (!isObjectType(self, ty) || isGenericMappedType(self, ty)) return false;
  // FOR SPEED: a tuple has a `length`. A deferred tuple takes the slow path because
  // requesting its members resolves its elements.
  if (isTuple(self, ty) && checkerTypes(self).deferred(ty) === null) return false;
  const m = checkerMembers(self, ty);
  if (m === null) return false;
  if (m.resolved.shape.props.length !== 0) return false;
  const all = m.indexInfos();
  return all.length === 1 && all[0].key === TYPE_ID_STRING;
}

/** `shouldDeferIndexedAccessType`, the part for the object type. */
function defersAccess(self: Checker, obj: TypeId, index: TypeId, isExpression: boolean): boolean {
  const objData = data(self, obj);
  if (objData.it.kind === TypeDataKind.Tuple) {
    const flags = objData.it.flags;
    if (!flags.some(x => x.and(ELEM_FLAGS_VARIADIC).equals(ELEM_FLAGS_VARIADIC))) return false;
    const limit: number = totalFixedElementCount(flags);
    // `indexTypeLessThan`
    return !everyType(self, index, (c, key) => {
      const it = data(c, key).it;
      let at: number;
      switch (it.kind) {
        case TypeDataKind.NumberLit:
          at = floatOf(it.bits);
          break;
        case TypeDataKind.EnumLit:
          if (it.value.kind === EnumValueKind.Number) {
            const bits = it.value.value;
            at = floatOf(bits);
            break;
          }
          if (it.value.kind === EnumValueKind.String) {
            const name = it.value.value;
            if (isNumericName(c, name)) {
              at = fmtParseF64(atoms(c).bytes(name)) ?? floatOf(0x7ff8000000000000n);
              break;
            }
          }
          return false;
        case TypeDataKind.StringLit: {
          const name = it.value;
          if (isNumericName(c, name)) {
            at = fmtParseF64(atoms(c).bytes(name)) ?? floatOf(0x7ff8000000000000n);
            break;
          }
          return false;
        }
        default:
          return false;
      }
      return at >= 0 && at < limit;
    });
  }
  // An expression access uses a type parameter's constraint. Only a type access is deferred.
  return !isExpression && hasTypeVariables(self, obj) && (isGenericObjectType(self, obj) || isGenericReducible(self, obj));
}

/** `getTotalFixedElementCount`. Counts the elements before the first and after the last variable-length element. */
export function totalFixedElementCount(flags: Lasting<Wide[]>): usize {
  const variable = ELEM_FLAGS_REST.or(ELEM_FLAGS_VARIADIC);
  let count = 0;
  for (const flag of flags) {
    if (!flag.and(variable).equals(new Wide(0n, 0n))) break;
    count++;
  }
  let count2 = 0;
  for (let i = flags.length - 1; i >= 0; i--) {
    if (!flags[i].and(variable).equals(new Wide(0n, 0n))) break;
    count2++;
  }
  return count + count2;
}

/** `isGenericReducibleType` */
function isGenericReducible(self: Checker, ty: TypeId): boolean {
  const tyData = data(self, ty);
  if (tyData.it.kind === TypeDataKind.Union) {
    const parts = tyData.it.value;
    return mayBeReduced(self, ty) && parts.some(x => isGenericReducible(self, x));
  }
  if (tyData.it.kind === TypeDataKind.Intersection) return isReducibleIntersection(self, ty);
  return false;
}

/** `isReducibleIntersection` */
function isReducibleIntersection(self: Checker, ty: TypeId): boolean {
  const filled = uniqueLiteralFilledInstantiation(self, ty);
  return reduced(self, filled) !== filled;
}

/** `getIndexNodeForAccessExpression`, as an error position. */
function spanOfIndexNode(self: Checker, accessNode: AccessNode): [FileId, u32, u32] | null {
  switch (accessNode.kind) {
    case AccessNodeKind.ElementAccess: {
      const { first: file, second: e } = accessNode;
      const kind = fileInCheckedKind(checkerHir(self, file), e);
      if (kind.kind === ExprKindTag.Index) return spanOfParenthesizedExpr(self, file, kind.index);
      return null;
    }
    case AccessNodeKind.IndexedAccessType: {
      const { first: file, second: node } = accessNode;
      const kind = checkerHir(self, file).types[node].kind;
      if (kind.kind === TypeNodeKindTag.IndexedAccess) {
        const index = kind.index;
        const start = startOfType(checkerHir(self, file), index);
        return [file, start, endOfTypeNodeFrom(self, file, index, start)];
      }
      return null;
    }
    case AccessNodeKind.PropertyName: {
      const { first: file, second: p } = accessNode;
      // For a computed name, the expression in the brackets. `["a"]` is stored as the name
      // `a`.
      const hir = checkerHir(self, file);
      const prop = checkerHir(self, file).patProps[p];
      const { key: x, nameKind: x2 } = prop;
      if (x.kind === PropKeyKind.Computed) return spanOfParenthesizedExpr(self, file, x.value);
      if (x2 === NameKind.ComputedString || x2 === NameKind.ComputedNumber) {
        const at = hir.start(nodeWith(hir.node<PatPropId>(p, patPropIdToNode), Part.NameLiteral));
        return [file, at, endOfNameAt(self, file, at)];
      }
      return [file, prop.pos, endOfNameAt(self, file, prop.pos)];
    }
    case AccessNodeKind.BindingName: {
      const { first: file, second: pat } = accessNode;
      return [file, checkerHir(self, file).pats[pat].pos, endOfPat(self, file, pat)];
    }
    case AccessNodeKind.Name:
      return accessNode.value;
    case AccessNodeKind.None:
    case AccessNodeKind.Other:
      return null;
  }
}

/** `errorIfWritingToReadonlyIndex` */
function errorIfWritingToReadonlyIndex(
  self: Checker,
  isReadonly: boolean,
  object: TypeId,
  accessExpression: [FileId, ExprId] | null,
): void {
  if (isReadonly && accessExpression !== null) {
    const [file, e] = accessExpression;
    let assignmentTarget = isAssignmentTarget(self, file, e);
    if (!assignmentTarget) {
      const parentOfExpr = checkerBound(self, file).parentOfExpr(e);
      done2: {
        if (parentOfExpr.kind === ParentKind.Expr) {
          const p = parentOfExpr.value;
          const kind = checkerHir(self, file).exprs[p].kind;
          if (kind.kind === ExprKindTag.Unary && kind.op === UnOp.Delete) {
            assignmentTarget = true;
            break done2;
          }
        }
        assignmentTarget = false;
      }
    }
    if (assignmentTarget) errorAt(self, spanOfExpr(self, file, e), 2542, [{ kind: ArgKind.Type, value: object }]);
  }
}

/**
 * What an object literal of an untyped file, or a union of them, holds under a name that it doesn't have: anything. See
 * `typeOfNameThatSomeLiteralsHave`.
 */
function typeUnderNameInLiterals(self: Checker, literals: TypeId, name: SemaAtom | null, accessFlags: AccessFlags): TypeId {
  "use inline";
  const name2 = name !== null && (accessFlags & ACCESS_FLAGS_WRITING) !== ACCESS_FLAGS_WRITING ? name : null;
  const held = name2 !== null ? typeOfNameThatSomeLiteralsHave(self, literals, name2) : null;
  return held ?? TYPE_ID_ANY;
}

/**
 * `getPropertyTypeForIndexType`. `object` is a reduced apparent type, and `holder` is what
 * `apparentTypeOrTypeVariable` returns for it. The index pair is `indexType`, which isn't a union, and
 * `fullIndexType`.
 */
function propertyTypeForIndex(
  self: Checker,
  given: [TypeId, TypeId],
  given2: [TypeId, TypeId],
  accessNode: AccessNode,
  accessFlags: AccessFlags,
): TypeId | null {
  const object = given[0];
  const holder = given[1];
  const index = given2[0];
  const fullIndex = given2[1];
  const includeUndefined = (accessFlags & ACCESS_FLAGS_INCLUDE_UNDEFINED) !== 0;
  const accessExpression: [FileId, ExprId] | null =
    accessNode.kind === AccessNodeKind.ElementAccess ? [accessNode.first, accessNode.second] : null;
  const name = propertyNameOfType(self, index);
  if (name !== null) {
    if ((accessFlags & ACCESS_FLAGS_CONTEXTUAL) === ACCESS_FLAGS_CONTEXTUAL) {
      const ty = contextualProperty(self, object, name);
      return ty ?? TYPE_ID_ANY;
    }
    const propertyOfType = getPropertyOfType(self, holder, name);
    if (propertyOfType !== null) {
      const prop = propertyOfType[0];
      const mapper = propertyOfType[1];
      if ((accessFlags & ACCESS_FLAGS_WRITING) !== ACCESS_FLAGS_WRITING) {
        const propType = typeOfProp(self, prop, mapper);
        const typeId =
          accessNode.kind === AccessNodeKind.ElementAccess
            ? self.flowTypeOfReference(accessNode.first, accessNode.second, propType)
            : accessNode.kind === AccessNodeKind.IndexedAccessType && containsMissingType(self, propType)
              ? checkerUnion(self, [propType, TYPE_ID_UNDEFINED])
              : propType;
        return typeId;
      }
      if (accessExpression !== null) {
        const file = accessExpression[0];
        const e = accessExpression[1];
        const kind = fileInCheckedKind(checkerHir(self, file), e);
        if (kind.kind === ExprKindTag.Index) {
          if (isAssignmentToReadonlyEntity(self, file, e, kind.obj, prop)) {
            const indexNode = spanOfIndexNode(self, accessNode);
            if (indexNode !== null) {
              errorAt(self, indexNode, 2540, [{ kind: ArgKind.Prop, value: prop }]);
              return null;
            }
          }
        }
      }
      // `getWriteTypeOfSymbol`
      const ty = writeTypeOfProp(self, prop, mapper);
      const takesUndefined = (prop.flags & PROP_FLAGS_OPTIONAL) !== 0 && !self.p.files.options.exactOptionalPropertyTypes;
      const propType = takesUndefined ? optional(self, ty) : ty;
      // `getAssignmentTargetKind(accessExpression) != AssignmentKindDefinite`
      if (accessExpression !== null) {
        const file = accessExpression[0];
        const e = accessExpression[1];
        if ((accessFlags & ACCESS_FLAGS_EXPRESSION_POSITION) === ACCESS_FLAGS_EXPRESSION_POSITION) {
          return self.flowTypeOfReference(file, e, propType);
        }
      }
      return propType;
    }
    if (isNumericName(self, name) && everyType(self, object, (c: Checker, t: TypeId): boolean => isTuple(c, t))) {
      const at = fmtParseF64(atoms(self).bytes(name)) ?? floatOf(0x7ff8000000000000n);
      const ends = (c: Checker, t: TypeId): boolean => {
        const it = data(c, t).it;
        if (it.kind === TypeDataKind.Tuple) {
          const flags = it.flags;
          if (fixedLength(flags) === flags.length) return true;
        }
        return false;
      };
      if (
        (accessNode as AccessNode).kind !== AccessNodeKind.None &&
        (accessFlags & ACCESS_FLAGS_ALLOW_MISSING) !== ACCESS_FLAGS_ALLOW_MISSING &&
        everyType(self, object, ends)
      ) {
        const indexNode = spanOfIndexNode(self, accessNode);
        const objectData = data(self, object);
        if (objectData.it.kind === TypeDataKind.Tuple) {
          const flags = objectData.it.flags;
          if (at < 0) {
            if (indexNode !== null) errorAt(self, indexNode, 2514, []);
            return TYPE_ID_UNDEFINED;
          }
          if (indexNode !== null) {
            const printed = apparentTypeOfIntersection(self, object);
            const args: Arg = { kind: ArgKind.Type, value: printed } as Arg;
            const args2: Arg = { kind: ArgKind.Number, value: flags.length } as Arg;
            const args3: Arg = { kind: ArgKind.Atom, value: name } as Arg;
            errorAt(self, indexNode, 2493, [args, args2, args3]);
          }
        } else if (indexNode !== null) {
          const printed = apparentTypeOfIntersection(self, object);
          errorAt(self, indexNode, 2339, [
            { kind: ArgKind.Atom, value: name },
            { kind: ArgKind.Type, value: printed },
          ]);
        }
      }
      if (at >= 0) {
        if (accessExpression !== null) {
          const members2 = membersForIndexInfos(self, object);
          let isReadonly: boolean;
          if (members2 !== null) {
            const infos = members2.indexInfos();
            isReadonly = infos.some(x => x.key === TYPE_ID_NUMBER && x.readonly);
          } else {
            isReadonly = false;
          }
          errorIfWritingToReadonlyIndex(self, isReadonly, object, accessExpression);
        }
        // `getTupleElementTypeOutOfStartCount`
        return mapType(self, object, (c, t): TypeId => {
          const data2 = data(c, t);
          if (data2.it.kind !== TypeDataKind.Tuple) return t;
          const flags = data2.it.flags;
          const elems = typeArguments(c, t);
          const fixed = fixedLength(flags);
          if (fixed === flags.length) return TYPE_ID_UNDEFINED;
          const rest = tupleElementUnion(c, subarray(elems, fixed), subarray(flags, fixed));
          if (includeUndefined && at >= (totalFixedElementCount(flags) as number)) return withMissing(c, rest);
          return rest;
        });
      }
    }
  }
  if (isKeyLike(self, index)) {
    if (isAny(self, object) || typeIdIsNever(object)) return object;
    // "If no index signature is applicable, we default to the string index signature. In effect,
    // this means the string index signature applies even when accessing with a symbol-like type."
    const members2 = membersForIndexInfos(self, object);
    const info: IndexInfo | null =
      members2 !== null ? (applicableIndexInfo(self, members2, index) ?? findIndexInfo(self, members2, TYPE_ID_STRING)) : null;
    if (info !== null) {
      if ((accessFlags & ACCESS_FLAGS_NO_INDEX_SIGNATURES) === ACCESS_FLAGS_NO_INDEX_SIGNATURES && info.key !== TYPE_ID_NUMBER) {
        if (accessExpression !== null) {
          const file = accessExpression[0];
          const e = accessExpression[1];
          const kind = fileInCheckedKind(checkerHir(self, file), e);
          if (kind.kind === ExprKindTag.Index) {
            const obj = kind.obj;
            const at = spanOfExpr(self, file, e);
            // `originalObjectType`
            const originalObject = typeOfExpr(self, file, obj);
            const originalObject2 = self.nonNullType(originalObject);
            if ((accessFlags & ACCESS_FLAGS_WRITING) === ACCESS_FLAGS_WRITING) {
              errorAt(self, at, 2862, [{ kind: ArgKind.Type, value: originalObject2 }]);
            } else {
              errorAt(self, at, 2536, [
                { kind: ArgKind.Type, value: index },
                { kind: ArgKind.Type, value: originalObject2 },
              ]);
            }
          }
        }
        return null;
      }
      const objectData = data(self, object);
      const indexData = data(self, index);
      let isOwnMember: boolean;
      done3: {
        if (
          objectData.it.kind === TypeDataKind.Anon &&
          objectData.it.origin.kind === OriginKind.EnumObject &&
          indexData.it.kind === TypeDataKind.EnumLit
        ) {
          const owner = objectData.it.origin.value;
          const member = indexData.it.member;
          if (self.files.sym(member.file, self.files.symbol(member).parent).equals(owner)) {
            isOwnMember = true;
            break done3;
          }
        }
        isOwnMember = false;
      }
      // An enum indexed by one of its own members always has an entry.
      done4: {
        if (info.key === TYPE_ID_STRING && !isAssignable(self, index, TYPE_ID_STRING) && !isAssignable(self, index, TYPE_ID_NUMBER)) {
          const indexNode = spanOfIndexNode(self, accessNode);
          if (indexNode !== null) {
            errorAt(self, indexNode, 2538, [{ kind: ArgKind.Type, value: index }]);
            break done4;
          }
        }
        errorIfWritingToReadonlyIndex(self, info.readonly, object, accessExpression);
      }
      return includeUndefined && !isOwnMember ? withMissing(self, info.value) : info.value;
    }
    if (typeIdIsNever(index)) return TYPE_ID_NEVER;
    if (isJsLiteralType(self, object)) return typeUnderNameInLiterals(self, object, name, accessFlags);
    if (accessExpression !== null) {
      const file = accessExpression[0];
      const e = accessExpression[1];
      if (!isConstEnumObject(self, object)) {
        const noImplicitAny = moduleOptions(self, file).noImplicitAny;
        if (isObjectLiteralType(self, object)) {
          if (noImplicitAny && (checkerFlags(self, index) & (STRING_LITERAL | NUMBER_LITERAL)) !== 0 && name !== null) {
            const at = spanOfExpr(self, file, e);
            const printed = apparentTypeOfIntersection(self, object);
            errorAt(self, at, 2339, [
              { kind: ArgKind.Atom, value: name },
              { kind: ArgKind.Type, value: printed },
            ]);
            return TYPE_ID_UNDEFINED;
          }
          if (index === TYPE_ID_STRING || index === TYPE_ID_NUMBER) {
            const objectMembers = checkerMembers(self, object);
            if (objectMembers === null) return null;
            const types = pinned(vecOf<u32>([TYPE_ID_UNDEFINED]));
            for (const prop of objectMembers.resolved.shape.props) {
              types.push(typeOfProp(self, prop, objectMembers.mapper));
            }
            return checkerUnion(self, types.all());
          }
        }
        done3: {
          if (name !== null) {
            const objectData = data(self, object);
            if (
              objectData.it.kind === TypeDataKind.Anon &&
              objectData.it.origin.kind === OriginKind.GlobalThis &&
              isBlockScopedGlobal(self, name)
            ) {
              const at = spanOfExpr(self, file, e);
              const printed = apparentTypeOfIntersection(self, object);
              errorAt(self, at, 2339, [
                { kind: ArgKind.Atom, value: name },
                { kind: ArgKind.Type, value: printed },
              ]);
              break done3;
            }
          }
          if (
            noImplicitAny &&
            (accessFlags & ACCESS_FLAGS_SUPPRESS_NO_IMPLICIT_ANY_ERROR) !== ACCESS_FLAGS_SUPPRESS_NO_IMPLICIT_ANY_ERROR
          ) {
            const printed = apparentTypeOfIntersection(self, object);
            const from = self.reported.length;
            reportImplicitAnyElement(self, [file, e], printed, [index, fullIndex], name);
            keepReportedAboutEarlyMembers(self, object, from);
          }
        }
        return null;
      }
    }
  }
  if ((accessFlags & ACCESS_FLAGS_ALLOW_MISSING) === ACCESS_FLAGS_ALLOW_MISSING && isObjectLiteralType(self, object))
    return TYPE_ID_UNDEFINED;
  if (isJsLiteralType(self, object)) return typeUnderNameInLiterals(self, object, name, accessFlags);
  const indexNode = spanOfIndexNode(self, accessNode);
  if (indexNode !== null) {
    let isBigintLiteral: boolean;
    switch (accessNode.kind) {
      case AccessNodeKind.ElementAccess: {
        const { first: file, second: e } = accessNode;
        const kind = fileInCheckedKind(checkerHir(self, file), e);
        if (
          kind.kind === ExprKindTag.Index &&
          checkerHir(self, file).exprs[kind.index].kind.kind === ExprKindTag.BigInt &&
          !isParenthesized(checkerHir(self, file), kind.index)
        ) {
          isBigintLiteral = true;
        } else {
          isBigintLiteral = false;
        }
        break;
      }
      case AccessNodeKind.PropertyName: {
        const { first: file, second: prop } = accessNode;
        const key = checkerHir(self, file).patProps[prop].key;
        if (key.kind === PropKeyKind.Name) {
          isBigintLiteral = isBigintLiteralAt(checkerHir(self, file), indexNode[1]);
        } else if (key.kind === PropKeyKind.Computed) {
          const k = key.value;
          isBigintLiteral = checkerHir(self, file).exprs[k].kind.kind === ExprKindTag.BigInt && !isParenthesized(checkerHir(self, file), k);
        } else {
          isBigintLiteral = false;
        }
        break;
      }
      case AccessNodeKind.Name: {
        const file = accessNode.value[0];
        const start = accessNode.value[1];
        isBigintLiteral = isBigintLiteralAt(checkerHir(self, file), start);
        break;
      }
      default:
        isBigintLiteral = false;
    }
    if (isBigintLiteral) {
      errorAt(self, indexNode, 2538, [{ kind: ArgKind.Bytes, value: letters("bigint") }]);
    } else if ((checkerFlags(self, index) & (STRING_LITERAL | NUMBER_LITERAL)) !== 0 && name !== null) {
      const printed = apparentTypeOfIntersection(self, object);
      const memberContainer = memberContainerOfType(self, printed);
      errorAt(self, indexNode, 2339, [
        { kind: ArgKind.Atom, value: name },
        { kind: ArgKind.Type, value: printed },
      ]).subject = memberContainer;
    } else if (index === TYPE_ID_STRING || index === TYPE_ID_NUMBER) {
      const printed = apparentTypeOfIntersection(self, object);
      errorAt(self, indexNode, 2537, [
        { kind: ArgKind.Type, value: printed },
        { kind: ArgKind.Type, value: index },
      ]);
    } else {
      errorAt(self, indexNode, 2538, [{ kind: ArgKind.Type, value: index }]);
    }
  }
  return hasAnyFlag(self, index) ? index : null;
}

/**
 * `indexType.flags&TypeFlagsNullable == 0 && isTypeAssignableToKind(indexType,
 * StringLike|NumberLike|ESSymbolLike)`. Each kind is tested separately.
 */
function isKeyLike(self: Checker, index: TypeId): boolean {
  "use inline";
  return !isNullish(self, index) && IS_KEY_LIKE_TABLE.some(x => isAssignable(self, index, x));
}

/** `getIndexTypeOfType` */
export function indexTypeOfType(self: Checker, ty: TypeId, keyType: TypeId): TypeId | null {
  const members = membersForIndexInfos(self, ty);
  if (members === null) return null;
  const info = members.indexInfos().find(item => item.key === keyType) ?? null;
  if (info === null) return null;
  return instantiate(self, info.value, members.mapper);
}

/**
 * `getUnionIndexInfos`. Returns the first member's index signatures whose keys all the other
 * members have too. A tuple has the index signature of an array of all its elements.
 */
export function unionIndexInfos(self: Checker, parts: Lasting<TypeId[]>): Vec<IndexInfo> {
  const all = pinned(roomy<Members>(parts.length));
  for (const part of parts) {
    const apparent = apparentType(self, part);
    const members = structuredMembers(self, apparent);
    if (members === null) return new Vec<IndexInfo>(64);
    all.push(members);
  }
  const infos = pinned(new Vec<IndexInfo>(64));
  if (all.length === 0) return infos.moved();
  const first = all.room[0];
  outer: for (const info of first.indexInfos()) {
    const values = pinned(roomy<u32>(all.length));
    let readonly: boolean = false;
    for (const members of all.all()) {
      const same = members.indexInfos().find(item => item.key === info.key) ?? null;
      if (same === null) continue outer;
      values.push(instantiate(self, same.value, members.mapper));
      readonly ||= same.readonly;
    }
    infos.push(IndexInfo.new(info.key, checkerUnion(self, values.all()), readonly));
  }
  return infos.moved();
}

/**
 * `getInferTypeParameters` for the conditional type whose `extends` type node is `extends`. Collects the
 * type parameters among its locals, each identified by the declaration that `getDeclaredTypeOfSymbol` uses.
 */
export function collectInferParams(self: Checker, file: FileId, extends_: TypeNodeId, out: Pinned<Vec<TypeParamId>>): void {
  const bound = checkerBound(self, file);
  const own = bound.typeScope[extends_];
  if (scopeIdIsNone(own)) return;
  // `extends` has its own scope (`ScopeKind.Extends`), nested in the scope that has the locals.
  const scope = bound.scopes[own].parent;
  const all = bound.table(bound.scopes[scope].locals);
  for (const [, symbol] of all) {
    const decls = bound.symbol(symbol).decls;
    let found: u32 | null = null;
    for (const decl of decls) {
      const typeParamId = decl.kind === DeclKind.TypeParam ? decl.value : null;
      if (typeParamId !== null) {
        found = typeParamId;
        break;
      }
    }
    if (found !== null) out.push(found);
  }
  sharedSortUnstable<TypeParamId>(out.all(), u32Cmp);
}

/** `getConditionalTypeInstantiation` without an alias. */
export function conditionalType(self: Checker, file: FileId, node: TypeNodeId, mapper: MapperId): TypeId {
  return conditionalTypeInstantiation(self, file, node, mapper, null);
}

/**
 * `getConditionalTypeInstantiation`: the conditional type at `node`, with `mapper` for its
 * outer type parameters. A type created with an alias isn't cached, because
 * `getConditionalTypeKey` includes the alias and the key of `conditionals` doesn't.
 */
export function conditionalTypeInstantiation(
  self: Checker,
  file: FileId,
  node: TypeNodeId,
  mapper: MapperId,
  alias: [Sym, Lasting<TypeId[]>] | null,
): TypeId {
  return conditionalTypeCached(self, file, node, mapper, alias, false);
}

/**
 * `isMember` marks the `getConditionalType` call that `getConditionalTypeInstantiation` makes for each
 * member of the union it distributes over. That call neither reads nor writes `root.instantiations`. FOR
 * SPEED: it still shares the entries that it would only recompute, see `Program.conditionals`.
 */
function conditionalTypeCached(
  self: Checker,
  file: FileId,
  node: TypeNodeId,
  mapper: MapperId,
  alias: [Sym, Lasting<TypeId[]>] | null,
  isMember: boolean,
): TypeId {
  const q: Query = { kind: QueryKind.Cond, first: file, second: node, third: mapper };
  if (alias === null) {
    const typeId = self.p.conditionals.get(self.task, [file, node, mapper]);
    if (typeId !== null) {
      const [known, isRepeatable] = typeId;
      if (isRepeatable || !isMember) {
        // The call in progress will overwrite the entry.
        if (!isRepeatable && isInFlight(self, q)) noteCycle(self);
        return known;
      }
    }
  }
  if (alias === null) {
    const raw = provisional(self, q);
    if (raw !== null) return int(raw & 0xffffffffn);
  }
  if (!enter(self, q)) return excessivelyDeep(self);
  const mark = nonCacheableMark(self);
  const ty = conditionalTypeUncached(self, file, node, mapper, false, alias);
  // A call that ends at `tailCount == 1000` reports that every time.
  const cacheableMark = nonCacheableMark(self);
  const isRepeatable = cacheableMark[0] === mark[0] && cacheableMark[1] === mark[1] && !isErrorType(self, ty);
  const stored = leave(self, q);
  if (!(stored instanceof ThrownTaskOpen) && alias === null) {
    if (isMember) {
      if (isRepeatable) self.p.conditionals.insert(self.task, [file, node, mapper], [ty, true], stored);
      return ty;
    }
  }
  if (!(stored instanceof ThrownTaskOpen) && alias === null) {
    // If the query was in progress several times, the outermost one stores last.
    const isInner = isInFlight(self, q);
    const stored2: Stored = isInner || !isRepeatable ? storedHeldBack(stored) : stored;
    self.p.conditionals.rewrite(self.task, [file, node, mapper], [ty, isRepeatable], stored2);
    return ty;
  }
  if (stored instanceof ThrownTaskOpen && alias === null) {
    cacheProvisionally(self, q, u64(ty));
    return ty;
  }
  return ty;
}

/** `ConditionalRoot.isDistributive` */
function isDistributiveConditional(self: Checker, file: FileId, node: TypeNodeId): boolean {
  const kind = checkerHir(self, file).types[node].kind;
  if (kind.kind !== TypeNodeKindTag.Cond) return false;
  const declared = typeFromNode(self, file, kind.check_);
  return (checkerFlags(self, declared) & TYPE_PARAMETER) !== 0;
}

/**
 * `forConstraint` means the check type is the type's constraint rather than the type itself,
 * so the type may still pass a test that the constraint fails.
 */
export function conditionalTypeUncached(
  self: Checker,
  file: FileId,
  node: TypeNodeId,
  mapper: MapperId,
  forConstraint: boolean,
  alias: [Sym, Lasting<TypeId[]>] | null,
): TypeId {
  const kind = checkerHir(self, file).types[node].kind;
  if (kind.kind !== TypeNodeKindTag.Cond) return TYPE_ID_BLANK;
  const checkDeclared = typeFromNode(self, file, kind.check_);
  // `T extends U ? X : Y` with a naked `T` distributes over a union.
  if ((checkerFlags(self, checkDeclared) & TYPE_PARAMETER) !== 0) {
    const value = checkerTypes(self).map(mapper, checkDeclared);
    if (value !== null) {
      // `getConditionalTypeInstantiation` removes an intersection that reduces to `never` before it distributes.
      const typesTypeId = reduced(self, value);
      if (typeIdIsNever(typesTypeId) || isUnion(self, typesTypeId)) {
        const only = forConstraint ? null : filterByConditional(self, file, node, checkDeclared, mapper);
        const mapMember = (c: Checker, part: TypeId): TypeId => {
          if (only !== null && !hasAnyFlag(c, part) && part !== TYPE_ID_WILDCARD && !couldContainTypeVariables(c, part))
            return isAssignable(c, part, only[0]) === only[1] ? part : TYPE_ID_NEVER;
          const one = prependTypeMapping(c, checkDeclared, part, mapper);
          if (forConstraint) return resolveConditional(c, file, node, one, mapper, mapper, null);
          // FOR SPEED: a cached `getConditionalType`. `part` isn't a union, and without a
          // type variable nothing is deferred, so no type ends up with the merged mapper.
          const hasTypeVariables =
            (checkerTypes(c).mapperFlags(one) & OBJECT_FLAGS_COULD_CONTAIN_TYPE_VARIABLES) === OBJECT_FLAGS_COULD_CONTAIN_TYPE_VARIABLES;
          if (!hasTypeVariables && checkerTypes(c).map(one, checkDeclared) === part)
            return conditionalTypeCached(c, file, node, one, null, true);
          const forConstraint2 = MAPPER_ID_IDENTITY;
          // The type arguments of the union that is distributed over.
          return resolveConditional(c, file, node, one, mapper, forConstraint2, null);
        };
        return mapTypeWithAlias(self, typesTypeId, mapMember, alias);
      }
    }
  }
  const forConstraint2 = forConstraint ? mapper : MAPPER_ID_IDENTITY;
  return resolveConditional(self, file, node, mapper, MAPPER_ID_IDENTITY, forConstraint2, alias);
}

/**
 * FOR SPEED: if the conditional type at `node` is `T extends U ? T : never` or `T extends U ? never : T`, like `Extract` and
 * `Exclude`, returns `U` and whether it keeps what is assignable to `U`. `T` is `checkDeclared`. No mapper is made for
 * each member of a union then.
 */
function filterByConditional(
  self: Checker,
  file: FileId,
  node: TypeNodeId,
  checkDeclared: TypeId,
  mapper: MapperId,
): [TypeId, boolean] | null {
  const hir = checkerHir(self, file);
  const conditional = hir.types[node].kind;
  if (conditional.kind !== TypeNodeKindTag.Cond) return null;
  const { check_, extends_, yes, no } = conditional;
  const plainName = (node: TypeNodeId): SemaAtom | null => {
    const kind = hir.types[node].kind;
    return kind.kind === TypeNodeKindTag.Ref && kind.name.len === 1 && kind.args.isEmpty() ? hir.names[kind.name.start].text : null;
  };
  const isNever = (node: TypeNodeId): boolean => {
    const kind = hir.types[node].kind;
    return kind.kind === TypeNodeKindTag.Keyword && kind.value === Keyword.Never;
  };
  const checked = plainName(check_);
  if (checked === null) return null;
  const keepsAssignable = isNever(no);
  if (!keepsAssignable && !isNever(yes)) return null;
  if (plainName(keepsAssignable ? yes : no) !== checked) return null;
  const extendsDeclared = typeFromNode(self, file, extends_);
  // Neither depends on a member that `T` stands for.
  const isOtherTypeParam = extendsDeclared !== checkDeclared && (checkerFlags(self, extendsDeclared) & TYPE_PARAMETER) !== 0;
  if (!isOtherTypeParam && couldContainTypeVariables(self, extendsDeclared)) return null;
  const extendsTy = instantiate(self, extendsDeclared, mapper);
  const isPlain =
    extendsTy !== TYPE_ID_UNKNOWN &&
    extendsTy !== TYPE_ID_WILDCARD &&
    extendsTy !== TYPE_ID_BLANK &&
    !hasAnyFlag(self, extendsTy) &&
    !couldContainTypeVariables(self, extendsTy);
  return isPlain ? [extendsTy, keepsAssignable] : null;
}

/** Returns the element count of the tuple type node at `node`, if it has no optional or rest elements. */
export function simpleTupleLen(self: Checker, file: FileId, node: TypeNodeId): usize | null {
  const hir = checkerHir(self, file);
  const kind = hir.types[node].kind;
  if (kind.kind !== TypeNodeKindTag.Tuple) return null;
  const elems = kind.value;
  if (!elems.isEmpty()) {
    const from = elems.start;
    const end = (elems.start + elems.len) >>> 0;
    let found: boolean = true;
    for (let i = from; i < end; i++) {
      const e = tupleElemIdFrom(i);
      const list = hir.tupleElems;
      if (!(!(list !== null ? list.all() : [])[e].optional && !(hir.tupleElems !== null ? hir.tupleElems.all() : [])[e].rest)) {
        found = false;
        break;
      }
    }
    if (found) {
      const from = elems.start;
      const end = (elems.start + elems.len) >>> 0;
      return end - from;
    }
  }
  return null;
}

export function hasGenericElement(self: Checker, ty: TypeId): boolean {
  return isTuple(self, ty) && typeArguments(self, ty).some(x => isGeneric(self, x));
}

/** `getConditionalType`. For `distributedOver` and `forConstraint`, see `TypeData.Cond`. */
function resolveConditional(
  self: Checker,
  file: FileId,
  node: TypeNodeId,
  mapper: MapperId,
  distributedOver: MapperId,
  forConstraint: MapperId,
  alias: [Sym, Lasting<TypeId[]>] | null,
): TypeId {
  let file2: FileId = file;
  let node2: TypeNodeId = node;
  let mapper2: MapperId = mapper;
  const extraTypes = pinned(new Vec<u32>());
  // `tailCount`
  let tailCount: i32 = 0;
  // The roots that the loop has reached through a type reference.
  const tailRoots = pinned(
    HashSet.default2<[FileId, TypeNodeId, MapperId], typeof OfFileIdAndTypeNodeIdAndMapperId>(OfFileIdAndTypeNodeIdAndMapperId),
  );
  // For each of their nodes, true if it's the body of a type alias.
  const hasAlias = pinned(new Vec<[[u32, u32], boolean]>(64));
  let result: TypeId;
  for (;;) {
    // `tailCount` skips roots that aren't the body of a type alias. In tsgo,
    // `instantiationCount` ends a loop of those.
    if (tailCount === 1000 || tailRoots.all.length === 10000) return tooManyTailCalls(self);
    const kind = checkerHir(self, file2).types[node2].kind;
    if (kind.kind !== TypeNodeKindTag.Cond) return TYPE_ID_BLANK;
    const { check_, extends_, yes, no } = kind;
    // A cache hit skips the lookups below. A miss does them in tsgo's order and fills the cache afterwards.
    const k = file2;
    const k2 = node2;
    const x = self.conditionalRoots.find([k, k2]);
    let root: Pinned<ConditionalRoot> | null;
    if (x !== null) {
      const root2 = self.conditionalRoots.rows.values.room[x];
      const inferParams = pinned(new Vec<u32>(64));
      for (const param of root2.inferParams.all()) inferParams.push(param);
      root = new ConditionalRoot(root2.checkDeclared, root2.checkVariable, root2.extendsDeclared, root2.checkTuples, inferParams.moved());
    } else {
      root = null;
    }
    const mark = nonCacheableMark(self);
    let checkDeclared: u32;
    let checkVariable: u32;
    if (root !== null) {
      const root2 = root;
      checkDeclared = root2.checkDeclared;
      checkVariable = root2.checkVariable;
    } else {
      const checkDeclared2 = typeFromNode(self, file2, check_);
      checkDeclared = checkDeclared2;
      checkVariable = actualTypeVariable(self, checkDeclared2);
    }
    const checkTy = instantiate(self, checkVariable, mapper2);
    let extendsDeclared: TypeId;
    if (root !== null) {
      const root2 = root;
      extendsDeclared = root2.extendsDeclared;
    } else {
      extendsDeclared = typeFromNode(self, file2, extends_);
    }
    if (checkTy === TYPE_ID_BLANK) return TYPE_ID_BLANK;
    // `extendsType`, as opposed to `inferredExtendsType`.
    const extendsBeforeInference = instantiate(self, extendsDeclared, mapper2);
    if (checkTy === TYPE_ID_ERROR || extendsBeforeInference === TYPE_ID_ERROR) return TYPE_ID_ERROR;
    if (checkTy === TYPE_ID_WILDCARD || extendsBeforeInference === TYPE_ID_WILDCARD) return TYPE_ID_WILDCARD;
    // `[A] extends [B]` is deferred on its elements like `A extends B` would be.
    let checkTuples: boolean;
    if (root !== null) {
      const root2 = root;
      checkTuples = root2.checkTuples;
    } else {
      const a = simpleTupleLen(self, file2, check_);
      const b = simpleTupleLen(self, file2, extends_);
      if (a !== null && b !== null) checkTuples = a === b;
      else checkTuples = false;
    }
    const checkIsGeneric = isGeneric(self, checkTy) || (checkTuples && hasGenericElement(self, checkTy));
    let params: Pinned<Vec<TypeId>>;
    if (root !== null) {
      const root2 = root;
      params = root2.inferParams;
    } else {
      const inferParams = pinned(new Vec<u32>());
      collectInferParams(self, file2, extends_, inferParams);
      const all = inferParams.all();
      const params2 = pinned(new Vec<u32>(64));
      params2.reserve(all.length);
      for (const item of all) params2.push(typeParam(self, file2, item));
      const cacheableMark = nonCacheableMark(self);
      if (
        cacheableMark[0] === mark[0] &&
        cacheableMark[1] === mark[1] &&
        isTypeNodeSettled(self, file2, check_) &&
        isTypeNodeSettled(self, file2, extends_)
      ) {
        const root = pinned(new ConditionalRoot(checkDeclared, checkVariable, extendsDeclared, checkTuples, params2.clone()));
        self.conditionalRoots.insertRecords([file2, node2], root);
      }
      params = params2;
    }
    let combined: MapperId = mapper2;
    if (params.length !== 0) {
      if (!checkIsGeneric) {
        // The `infer` positions are found in the `extends` type with everything else
        // instantiated.
        const target = instantiate(self, extendsDeclared, mapper2);
        const inferred = pinned(inferFromTypes(self, params.all(), checkTy, target, mapper2));
        const pairs = pinned(vecCopied<[u32, u32]>(checkerTypes(self).mapping(mapper2), 64));
        // `combineTypeMappers(context.mapper, mapper)`: an inferred type is
        // instantiated with `mapper`.
        const all = params.all();
        const inferredAll = inferred.all();
        const count = Math.min(all.length, inferredAll.length);
        for (let i = 0; i < count; i++) {
          const param = all[i];
          const inferred = inferredAll[i];
          pairs.push([param, instantiate(self, inferred, mapper2)]);
        }
        combined = checkerTypes(self).mapperOf(pairs.all());
      } else {
        if (params.all().some(x => self.p.typeParamConstraints.lookUp(self.task, x) === undefined)) {
          // `instantiateType(root.extendsType, context.mapper)` fixes the `infer` type
          // parameters in the extends type. FOR SPEED: nothing reads the result, so this
          // only resolves what `getInferredType` resolves, which can close a cycle.
          const mentioned = pinned(paramsMentionedIn(self, extendsDeclared, params.all()));
          const all = params.all();
          const mentionedAll = mentioned.all();
          const count = Math.min(all.length, mentionedAll.length);
          for (let i = 0; i < count; i++) {
            const param = all[i];
            if (!mentionedAll[i]) continue;
            constraintOfTypeParam(self, param);
          }
        }
      }
    }
    const extendsTy = instantiate(self, extendsDeclared, combined);
    if (extendsTy === TYPE_ID_BLANK) return TYPE_ID_BLANK;
    if (checkIsGeneric || isGeneric(self, extendsTy) || (checkTuples && hasGenericElement(self, extendsTy))) {
      const deferred = deferredConditionalType(self, file2, node2, mapper2, distributedOver, forConstraint, alias);
      instantiateNarrowedCheckType(self, file2, node2, mapper2);
      result = deferred;
      break;
    }
    const extendsIsTop = hasAnyFlag(self, extendsTy) || extendsTy === TYPE_ID_UNKNOWN;
    let branch: u32;
    let branchMapper: u32;
    let isFalseBranch: boolean;
    if (!extendsIsTop && (hasAnyFlag(self, checkTy) || !isAssignablePermissive(self, checkTy, extendsTy))) {
      // `any` may pass. So may a type constrained by `checkTy`, if some type that passes
      // is assignable to `checkTy`.
      let withTrue = hasAnyFlag(self, checkTy);
      if (!withTrue) {
        withTrue = forConstraint !== MAPPER_ID_IDENTITY && !typeIdIsNever(extendsTy);
        if (withTrue) {
          const extendsTy2 = permissiveInstantiation(self, extendsTy);
          const checkTy2 = permissiveInstantiation(self, checkTy);
          withTrue = check_Parts(self, extendsTy2).some(x => isAssignable(self, x, checkTy2));
        }
      }
      if (withTrue) {
        const yesDeclared = typeFromNode(self, file2, yes);
        extraTypes.push(instantiate(self, yesDeclared, combined));
      }
      branch = no;
      branchMapper = mapper2;
      isFalseBranch = true;
    } else {
      if (!extendsIsTop && !isAssignableRestrictive(self, checkTy, extendsTy)) {
        const deferred = deferredConditionalType(self, file2, node2, mapper2, distributedOver, forConstraint, alias);
        instantiateNarrowedCheckType(self, file2, node2, mapper2);
        result = deferred;
        break;
      }
      branch = yes;
      branchMapper = combined;
      isFalseBranch = false;
    }
    const recursionRoot = tailRecursionRoot(self, file2, branch, branchMapper, checkDeclared, isFalseBranch);
    if (!(recursionRoot instanceof ThrownTypesTypeId)) {
      const [root, isTailCall] = recursionRoot;
      // `newRootMapper` isn't a merged mapper.
      if (isTailCall) {
        alias = null;
        distributedOver = MAPPER_ID_IDENTITY;
      }
      // A root other than the branch node itself is reached through a type reference.
      // The other steps descend into the syntax.
      if (isTailCall && !(root[0] === file2 && root[1] === branch)) {
        // The loop is deterministic, so a root that recurs under the same mapper
        // recurs until a limit is hit.
        if (!tailRoots.insert(root)) return tooManyTailCalls(self);
        // `newRoot.alias != nil`
        const found =
          hasAlias.all().find(([pair]) => {
            return pair[0] === root[0] && pair[1] === root[1];
          }) ?? null;
        const known = found !== null ? found[1] : null;
        let rootHasAlias: boolean;
        if (known !== null) {
          rootHasAlias = known;
        } else {
          const scope = checkerBound(self, root[0]).typeScope[root[1]];
          const found = scopeIdIsSome(scope) && aliasWithBody(self, root[0], scope, root[1]) !== null;
          hasAlias.push([[root[0], root[1]], found]);
          rootHasAlias = found;
        }
        if (rootHasAlias) tailCount = (tailCount + 1) | 0;
      }
      const [lhs, rootLhs, lhs2] = root;
      file2 = lhs;
      node2 = rootLhs;
      mapper2 = lhs2;
    } else {
      const declared = recursionRoot.error;
      result = instantiate(self, declared, branchMapper);
      break;
    }
  }
  if (extraTypes.length === 0) return result;
  extraTypes.push(result);
  return checkerUnion(self, extraTypes.all());
}

/**
 * `result.checkType = c.instantiateType(root.checkType, mapper)` of a deferred conditional type. The
 * pieces are instantiated lazily, when they're read. The exception is a check type narrowed by the true
 * branch of an enclosing conditional type, or an indexed access of one. Instantiating that substitution
 * type compares the base type with the constraint, and the timing of that comparison is observable.
 */
function instantiateNarrowedCheckType(self: Checker, file: FileId, node: TypeNodeId, mapper: MapperId): void {
  const kind = checkerHir(self, file).types[node].kind;
  if (kind.kind === TypeNodeKindTag.Cond) {
    const declared = typeFromNode(self, file, kind.check_);
    if (actualTypeVariable(self, declared) !== declared) instantiate(self, declared, mapper);
  }
}

/**
 * `newConditionalType` with `alias`. Without one, the type has
 * `instantiateTypeAlias(root.alias, mapper)`, which the node determines.
 */
function deferredConditionalType(
  self: Checker,
  file: FileId,
  node: TypeNodeId,
  mapper: MapperId,
  distributedOver: MapperId,
  forConstraint: MapperId,
  alias: [Sym, Lasting<TypeId[]>] | null,
): TypeId {
  const deferred = intern(self, new Held({ kind: TypeDataKind.Cond, file, node, mapper, distributedOver, forConstraint }));
  if (alias !== null) {
    const [alias2, typeArguments] = alias;
    return withAlias(self, deferred, alias2, typeArguments);
  }
  return deferred;
}

/**
 * Returns `Ok` with the conditional type that `getConditionalType`'s loop continues with instead of
 * instantiating the branch at `branch` under `mapper`, plus a flag that's true if `getTailRecursionRoot`
 * returns it. Returns `Err` with the branch's declared type if the branch has to be instantiated.
 * `outerCheck` is the declared check type of the conditional type that contains the branch.
 */
function tailRecursionRoot(
  self: Checker,
  file: FileId,
  branch: TypeNodeId,
  mapper: MapperId,
  outerCheck: TypeId,
  isFalseBranch: boolean,
): [[FileId, TypeNodeId, MapperId], boolean] | ThrownTypesTypeId {
  const declared = typeFromNode(self, file, branch);
  const declaredData = data(self, declared);
  if (declaredData.it.kind !== TypeDataKind.Cond) return new ThrownTypesTypeId(declared);
  const { file: rootFile, node: root, mapper: own } = declaredData.it;
  const kind = checkerHir(self, rootFile).types[root].kind;
  if (kind.kind !== TypeNodeKindTag.Cond) return new ThrownTypesTypeId(declared);
  const check_ = kind.check_;
  const rootMapper = mapMapper(self, own, mapper);
  const rootCheck = typeFromNode(self, rootFile, check_);
  const isDistributive = isDistributiveConditional(self, rootFile, root);
  // A conditional type nested directly in the false branch is treated as part of the outer
  // one, unless it distributes over a different check type.
  if (isFalseBranch && rootFile === file && root === branch && (!isDistributive || rootCheck === outerCheck))
    return [[rootFile, root, rootMapper], false];
  // `getTailRecursionRoot`. A root without outer type parameters has the identity mapper, which
  // `mapMapper` returns unchanged. A mapper that changes no type argument yields `declared` again.
  if (rootMapper === own) return new ThrownTypesTypeId(declared);
  if (isDistributive) {
    const value = checkerTypes(self).map(rootMapper, rootCheck);
    if (value !== null && (isUnion(self, value) || typeIdIsNever(value))) return new ThrownTypesTypeId(declared);
  }
  return [[rootFile, root, rootMapper], true];
}

/** `computeBaseConstraint` of the conditional type `this`. */
export function constraintOfConditional(self: Checker, this_: TypeId): TypeId | null {
  const origin = condOrigin(self, this_);
  const [file, , mapper] = origin;
  const check_ = origin[3][0];
  // `conditionalConstraintDepth`. The second test fires before `enter` would reject a query for lack of stack.
  if (self.conditionalConstraintDepth >= 100 || isMostOfStackInUse(self)) {
    bailedOut(self);
    return null;
  }
  self.conditionalConstraintDepth = (self.conditionalConstraintDepth + 1) >>> 0;
  // `getConstraintOfTypeParameter`: a type parameter with a circular constraint has no
  // constraint to substitute.
  const checkDeclared = typeFromNode(self, file, check_);
  const checked = instantiate(self, checkDeclared, mapper);
  const holds =
    (checkerFlags(self, checkDeclared) & TYPE_PARAMETER) !== 0 &&
    holdsFor(data(self, checked), data2 => data2.it.kind === TypeDataKind.TypeParam || data2.it.kind === TypeDataKind.ThisParam);
  const isCircular = holds && !hasNonCircularBaseConstraint(self, checked);
  const constraint = isCircular ? defaultConstraintOfConditional(self, this_) : constraintFromConditional(self, this_);
  self.conditionalConstraintDepth = (self.conditionalConstraintDepth - 1) >>> 0;
  // A remaining type variable isn't a constraint. A mapped type over one is an ordinary object type.
  const typeId = nextBaseConstraint(self, constraint);
  if (typeId === null) return null;
  const isDeferred = INSTANTIABLE_NON_PRIMITIVE | INDEX;
  return !isSomeTypeOfKind(self, typeId, isDeferred) ? typeId : null;
}

export function mappedDecl(self: Checker, file: FileId, node: TypeNodeId): Mapped {
  "use inline";
  const hir = treesOfAnyFile(self, file).hir;
  const kind = hir.types[node].kind;
  if (kind.kind !== TypeNodeKindTag.Mapped) unreachable();
  const m = kind.value;
  const list = hir.mapped;
  return (list !== null ? list.all() : [])[m];
}

/**
 * `getNameTypeFromMappedType` for the mapped type as declared at `node`, which has an `as`
 * clause. `m.nameType` is assigned when the first request returns, no matter what's in
 * progress. A later request just reads it, so it doesn't push a resolution or close a cycle.
 */
export function declaredNameTypeOfMapped(self: Checker, file: FileId, node: TypeNodeId): TypeId {
  const name = mappedDecl(self, file, node).nameTy;
  const raw = provisionalAsAssigned(self, { kind: QueryKind.TypeNode, first: file, second: name });
  if (raw !== null && raw !== u64(TYPE_ID_BLANK) && self.p.typeNodeTypes.get(self.task, [file, name]) === null)
    return int(raw & 0xffffffffn);
  return typeFromNode(self, file, name);
}

/** `getConstraintOfTypeParameter` for the parameter of the mapped type at `node`. */
function constraintOfMappedParam(self: Checker, file: FileId, node: TypeNodeId): TypeId | null {
  const known = self.p.mappedParamConstraints.lookUp(self.task, [file, node]);
  if (known !== undefined) return known;
  const scope = beginScope(self);
  const param = typeParam(self, file, mappedDecl(self, file, node).param);
  const constraint = constraintOfTypeParam(self, param);
  const stored = endScopeByCounters(self, scope);
  if (!(stored instanceof ThrownTaskOpen)) {
    return self.p.mappedParamConstraints.insert(self.task, [file, node], constraint, stored);
  }
  return constraint;
}

/**
 * `getConstraintTypeFromMappedType`: the type that the mapped type's parameter ranges over. An
 * `any` annotation there means every kind of key (`getConstraintFromTypeParameter`). A
 * constraint that refers back to the parameter is an error.
 */
export function mappedConstraint(self: Checker, file: FileId, node: TypeNodeId, mapper: MapperId): TypeId {
  // `getConstraintOfTypeParameter` is nil unless `hasNonCircularBaseConstraint`. When `pushTypeResolution`
  // fails, the cycle includes the first request and every resolution above it (the cycle start is inclusive).
  const all = self.mappedConstraintsInProgress.all();
  const start = positionFrom(0, all.length, i => {
    const pair = all[i][0];
    return pair[0] === file && pair[1] === node && pair[2] === mapper;
  });
  if (start !== null) {
    const height = self.mappedConstraintsInProgress.room[start][1];
    if (markCycleFrom(self, height)) {
      for (let i = start; i < self.mappedConstraintsInProgress.length; i++) {
        self.mappedConstraintsInProgress.room[i] = [
          self.mappedConstraintsInProgress.room[i][0],
          self.mappedConstraintsInProgress.room[i][1],
          true,
        ];
      }
      noteCycle(self);
      self.task.closedACycle = true;
    }
    self.p.circularMappedConstraints.insert(self.task, [file, node, mapper], true, newStored());
    self.links.noteCircularMappedConstraint();
    return TYPE_ID_ERROR;
  }
  const outermost = self.activeMappers.serialOfOutermost();
  if (self.instantiationLimitHits !== 0n) {
    const x = self.mappedConstraintsUpToALimit.find([file, node, mapper]);
    if (x !== null) {
      const under = self.mappedConstraintsUpToALimit.rows.values.room[x][0];
      const known = self.mappedConstraintsUpToALimit.rows.values.room[x][1];
      const taintedUnder = self.mappedConstraintsUpToALimit.rows.values.room[x][2];
      if (under === 0 || (under === outermost && taintedUnder === serialOfOutermost(self))) {
        // A cache hit records the same marks as recomputing it would.
        self.instantiationLimitHits = wrapU64(self.instantiationLimitHits + 1n);
        if (under !== 0) markTaintedByLimit(self);
        if (self.p.circularMappedConstraints.get(self.task, [file, node, mapper]) !== null) return TYPE_ID_ERROR;
        return known;
      }
    }
  }
  const hits = self.instantiationLimitHits;
  const limits = self.limits;
  const cycles = self.cycles;
  self.mappedConstraintsInProgress.push([[file, node, mapper], self.stack.length, false]);
  const constraint = instantiatedConstraintOfMappedParam(self, file, node, mapper);
  const isTainted = self.limits !== limits;
  if (
    self.instantiationLimitHits !== hits &&
    self.instantiationCount < 0x4c4b40 &&
    self.cycles === cycles &&
    (!isTainted || outermost !== 0)
  ) {
    const under = isTainted ? outermost : 0;
    const entry = serialOfOutermost(self);
    self.mappedConstraintsUpToALimit.insert([file, node, mapper], [under, constraint, entry]);
  }
  // `!popTypeResolution()` in `getResolvedBaseConstraint`
  const fileId = self.mappedConstraintsInProgress.length > 0 ? self.mappedConstraintsInProgress.pop() : null;
  if (fileId !== null && fileId[2]) {
    self.p.circularMappedConstraints.insert(self.task, [file, node, mapper], true, newStored());
    self.links.noteCircularMappedConstraint();
    reportCircularMappedKey(self, file, node);
  }
  // Checked afterwards because the cycle may have been closed during this resolution.
  if (self.p.circularMappedConstraints.get(self.task, [file, node, mapper]) !== null) return TYPE_ID_ERROR;
  return constraint;
}

/**
 * `instantiateType(getConstraintTypeFromMappedType(t), m)`, where `t` is the mapped type as
 * declared. This doesn't mark the instantiation's key as being resolved.
 */
function instantiatedConstraintOfMappedParam(self: Checker, file: FileId, node: TypeNodeId, mapper: MapperId): TypeId {
  "use inline";
  const declared = constraintOfMappedParam(self, file, node) ?? TYPE_ID_ERROR;
  return instantiate(self, declared, mapper);
}

/**
 * `getModifiersTypeFromMappedType`. Returns `T` as declared for `{ [P in keyof T]: X }`, and
 * for `{ [P in K]: X }` where `K` is an alias of `keyof T` or is constrained by it. `T`'s
 * properties determine what's optional and what's read-only. The flag is true if the
 * constraint node is `keyof T` (`isMappedTypeWithKeyofConstraintDeclaration`).
 */
export function mappedModifiersSource(self: Checker, file: FileId, node: TypeNodeId): [TypeId, boolean] | null {
  const id = mappedDecl(self, file, node).param;
  const param = checkerHir(self, file).typeParams[id];
  const constraint = param.constraint;
  // This goes by the syntax, because the type of `keyof` of a non-generic type is already a
  // plain union. A `ParenthesizedType` isn't a type operator.
  const kind = checkerHir(self, file).types[constraint].kind;
  if (kind.kind === TypeNodeKindTag.Keyof) {
    const of = kind.value;
    const floor = param.pos;
    const spans = checkerSpans(self, file);
    const pos = spans.typePos(constraint);
    let at = pos;
    const next = (): usize | null => {
      for (;;) {
        const end = skipTriviaBack(spans.text, at);
        if (end === 0 || end <= floor) return null;
        at = end - 1;
        const c = spans.text[at];
        if (c === ch("(")) return at;
        if (!(c === ch("|") || c === ch("&") || c === ch("!"))) return null;
      }
    };
    const paramFloor = param.pos;
    const fileSpans = checkerSpans(self, file);
    const fileSpansPos = fileSpans.typePos(constraint);
    let at2: usize = fileSpansPos;
    const next2 = (): usize | null => {
      for (;;) {
        const end = skipTriviaBack(fileSpans.text, at2);
        if (end === 0 || end <= paramFloor) return null;
        at2 = end - 1;
        const c = fileSpans.text[at2];
        if (c === ch("(")) return at2;
        if (!(c === ch("|") || c === ch("&") || c === ch("!"))) return null;
      }
    };
    let found: usize | null = null;
    for (let item = next2(); item !== null; item = next2()) {
      found = item;
      break;
    }
    if (found === null) return [typeFromNode(self, file, of), true];
  }
  const declared = typeFromNode(self, file, constraint);
  const declaredData = data(self, declared);
  if (declaredData.it.kind === TypeDataKind.TypeParam) {
    const c = constraintOfTypeParam(self, declared);
    if (c !== null) {
      const data2 = data(self, c);
      if (data2.it.kind === TypeDataKind.Keyof) return [data2.it.value, false];
      return null;
    }
    return null;
  }
  if (declaredData.it.kind === TypeDataKind.Keyof) return [declaredData.it.value, false];
  return null;
}

/** True if `mappedModifiersSource` reads every type it requests from a table and those entries are final. */
export function isMappedModifiersSourceSettled(self: Checker, file: FileId, node: TypeNodeId): boolean {
  const id = mappedDecl(self, file, node).param;
  const param = checkerHir(self, file).typeParams[id];
  const constraint = param.constraint;
  const kind = checkerHir(self, file).types[constraint].kind;
  if (kind.kind === TypeNodeKindTag.Keyof) {
    const of = kind.value;
    const floor = param.pos;
    const spans = checkerSpans(self, file);
    const pos = spans.typePos(constraint);
    let at = pos;
    const next = (): usize | null => {
      for (;;) {
        const end = skipTriviaBack(spans.text, at);
        if (end === 0 || end <= floor) return null;
        at = end - 1;
        const c = spans.text[at];
        if (c === ch("(")) return at;
        if (!(c === ch("|") || c === ch("&") || c === ch("!"))) return null;
      }
    };
    const paramFloor = param.pos;
    const fileSpans = checkerSpans(self, file);
    const fileSpansPos = fileSpans.typePos(constraint);
    let at2: usize = fileSpansPos;
    const next2 = (): usize | null => {
      for (;;) {
        const end = skipTriviaBack(fileSpans.text, at2);
        if (end === 0 || end <= paramFloor) return null;
        at2 = end - 1;
        const c = fileSpans.text[at2];
        if (c === ch("(")) return at2;
        if (!(c === ch("|") || c === ch("&") || c === ch("!"))) return null;
      }
    };
    let found: usize | null = null;
    for (let item = next2(); item !== null; item = next2()) {
      found = item;
      break;
    }
    if (found === null) return isTypeNodeSettled(self, file, of);
  }
  const declared = self.p.typeNodeTypes.get(self.task, [file, constraint]);
  let typeNodeSettled = isTypeNodeSettled(self, file, constraint);
  if (typeNodeSettled) {
    if (declared !== null) {
      const again = data(self, declared);
      typeNodeSettled = again.it.kind !== TypeDataKind.TypeParam || self.p.typeParamConstraints.lookUp(self.task, declared) !== undefined;
    } else {
      typeNodeSettled = false;
    }
  }
  return typeNodeSettled;
}

/**
 * `getHomomorphicTypeVariable`: the `T` of a mapped type whose constraint type is `keyof T`,
 * regardless of its syntax.
 */
export function homomorphicTypeVariable(self: Checker, file: FileId, node: TypeNodeId, mapper: MapperId): TypeId | null {
  const constraint = mappedConstraint(self, file, node, mapper);
  const constraintData = data(self, constraint);
  if (constraintData.it.kind !== TypeDataKind.Keyof) return null;
  const target = constraintData.it.value;
  const variable = actualTypeVariable(self, target);
  return (checkerFlags(self, variable) & TYPE_PARAMETER) !== 0 ? variable : null;
}

/**
 * `getResolvedApparentTypeOfMappedType`: `{ [P in keyof T]: X }` is an array or tuple too if
 * `T` can only be one. The flag is true if the modifiers type was requested.
 */
export function deriveApparentTypeOfMapped(self: Checker, ty: TypeId): [TypeId, boolean] {
  const tyData = data(self, ty);
  if (!(tyData.it.kind === TypeDataKind.Anon && tyData.it.origin.kind === OriginKind.Mapped)) return [ty, false];
  const { first: file, second: node } = tyData.it.origin;
  const mapper = tyData.it.mapper;
  const source = homomorphicTypeVariable(self, file, node, MAPPER_ID_IDENTITY);
  if (source === null) return [ty, false];
  if (typeNodeIdIsSome(mappedDecl(self, file, node).nameTy)) return [ty, false];
  // `source` won't do here. In the true branch of `T extends X[] ? .. : ..`, the `T` of
  // `keyof T` is a substitution type whose base constraint is `X[]`.
  const modifiersSource = mappedModifiersSource(self, file, node);
  if (modifiersSource === null) return [ty, true];
  const modifiers = modifiersSource[0];
  const modifiers2 = instantiate(self, modifiers, mapper);
  const baseConstraint = isGenericMappedType(self, modifiers2)
    ? apparentTypeOfMapped(self, modifiers2)
    : baseConstraintOf(self, modifiers2);
  // `isArrayOrTupleType(t) || isArrayOrTupleOrIntersection(t)`
  const isArrayLike = (c: Checker, t: TypeId): boolean => {
    if (isArrayOrTuple(c, t)) return true;
    const it = data(c, t).it;
    return it.kind === TypeDataKind.Intersection && it.value.every(x => isArrayOrTuple(c, x));
  };
  if (baseConstraint !== null && everyType(self, baseConstraint, isArrayLike)) {
    const applied = prependTypeMapping(self, source, baseConstraint, mapper);
    return [instantiateMapped(self, file, node, applied), true];
  }
  return [ty, true];
}

/**
 * Returns the mapped type at `node` under `mapper`, the way `getObjectTypeInstantiation`
 * creates it without an alias.
 */
export function instantiateMapped(self: Checker, file: FileId, node: TypeNodeId, mapper: MapperId): TypeId {
  return instantiateMappedType(self, file, node, mapper, { kind: NewAliasKind.OfNode });
}

/**
 * `getObjectTypeInstantiation` of the mapped type at `node`, from the cache miss on its key up
 * to `data.instantiations[key] = result`. The same key may be requested again in between.
 */
export function instantiateMappedType(self: Checker, file: FileId, node: TypeNodeId, mapper: MapperId, alias: NewAlias): TypeId {
  const nesting = mappedInstantiationsInProgressUnder(self, file, node, mapper, alias);
  const syms: [Sym, Pinned<Vec<TypeId>>] | null = alias.kind === NewAliasKind.Given ? [alias.first, vecCopied(alias.second, 64)] : null;
  self.mappedInstantiationsInProgress.push(
    new MappedInstantiation(/* target */ [file, node], /* typeArguments */ mapper, /* alias */ syms, nesting),
  );
  const result = instantiateMappedTypeWorker(self, file, node, mapper, alias);
  if (self.mappedInstantiationsInProgress.length > 0) self.mappedInstantiationsInProgress.pop();
  return result;
}

/** Returns how many `instantiateMappedType` calls with these arguments' key are in progress. */
function mappedInstantiationsInProgressUnder(self: Checker, file: FileId, node: TypeNodeId, mapper: MapperId, alias: NewAlias): u8 {
  const all = self.mappedInstantiationsInProgress.all();
  const vec = pinned(new Vec<MappedInstantiation>());
  for (let i = all.length - 1; i >= 0; i--) {
    const it = all[i];
    if (!(it.target[0] === file && it.target[1] === node && it.typeArguments === mapper)) continue;
    vec.push(it);
  }
  let withTypeArguments = vec.all();
  // The target itself is stored under its type parameters' key from the start.
  if (withTypeArguments.length === 0 || !isInstantiating(self, mapper)) return 0;
  // `instantiateTypeAlias(t.alias, m)` is the same key whether or not it's passed in.
  const nodeAlias = aliasOfNodeUnder(self, file, node, mapper);
  const nodeAlias2: [Sym, Lasting<TypeId[]>] | null = nodeAlias !== null ? [nodeAlias[0], nodeAlias[1].all()] : null;
  const newAlias: [Sym, Lasting<TypeId[]>] | null = alias.kind === NewAliasKind.Given ? [alias.first, alias.second] : nodeAlias2;
  let innermost: MappedInstantiation | null = null;
  for (;;) {
    const left = withTypeArguments;
    if (left.length === 0) break;
    withTypeArguments = subarray(left, 1);
    const it = left[0];
    const alias = it.alias;
    let holds: boolean;
    if (alias !== null) {
      const [alias2, typeArguments] = alias;
      holds = newAlias !== null && newAlias[0].equals(alias2) && isSameList(newAlias[1], typeArguments.all(), (x, y) => x === y);
    } else {
      holds =
        nodeAlias2 === null || newAlias === null
          ? nodeAlias2 === null && newAlias === null
          : nodeAlias2[0].equals(newAlias[0]) && isSameList(nodeAlias2[1], newAlias[1], (x, y) => x === y);
    }
    if (holds) {
      innermost = it;
      break;
    }
  }
  return innermost !== null ? saturatingAddU8(innermost.nesting, 1) : 0;
}

/** `InstantiationKey.nesting` of the innermost `instantiateMappedType`. */
function nestingOfMappedInstantiation(self: Checker): u8 {
  "use inline";
  return self.mappedInstantiationsInProgress.length > 0
    ? self.mappedInstantiationsInProgress.room[self.mappedInstantiationsInProgress.length - 1].nesting
    : 0;
}

/** `InstantiationKey.alias` for the alias passed to `instantiateMappedType`. */
function aliasOfInstantiationKey(self: Checker, file: FileId, node: TypeNodeId, mapper: MapperId, alias: NewAlias): [Sym, TypeId] | null {
  if (alias.kind !== NewAliasKind.Given) return null;
  const alias2 = alias.first;
  const typeArguments = alias.second;
  const nodeAlias = aliasOfNodeUnder(self, file, node, mapper);
  if (nodeAlias !== null && nodeAlias[0].equals(alias2) && isSameList(nodeAlias[1].all(), typeArguments, (x, y) => x === y)) return null;
  const flags = pinned(vecOf(filled(typeArguments.length, ELEM_FLAGS_REQUIRED)));
  return [alias2, tuple(self, typeArguments, flags.all(), false)];
}

/** `instantiateMappedType`. A mapped type over the keys of an array is an array, and so on. */
function instantiateMappedTypeWorker(self: Checker, file: FileId, node: TypeNodeId, mapper: MapperId, alias: NewAlias): TypeId {
  const anon = (c: Checker): TypeId => {
    // `instantiateMappedType` instantiates the constraint type eagerly (its wildcard test), so a cycle through
    // the keys starts here. `getTypeFromMappedTypeNode` has already resolved the declared type's constraint.
    if (
      checkerTypes(c)
        .mapping(mapper)
        .some(x => x[0] !== x[1]) &&
      instantiatedConstraintOfMappedParam(c, file, node, mapper) === TYPE_ID_WILDCARD
    )
      return TYPE_ID_WILDCARD;
    const created = pinned(new Held({ kind: TypeDataKind.Anon, origin: { kind: OriginKind.Mapped, first: file, second: node }, mapper }));
    const nesting = nestingOfMappedInstantiation(c);
    if (nesting !== 0) {
      const given = aliasOfInstantiationKey(c, file, node, mapper, alias);
      const couldContainTypeVariables = couldTypeArgumentsContainTypeVariables(c, mapper);
      const types2 = checkerTypes(c);
      const typeKey: TypeKey = { kind: TypeKeyKind.Data, value: created };
      let syms: [Sym, Lasting<TypeId[]>] | null = null;
      if (alias.kind === NewAliasKind.Given) {
        const alias2 = alias.first;
        const typeArguments = alias.second;
        if (given !== null) syms = [alias2, typeArguments];
      }
      return types2.internKeyWith(
        typeKey,
        new ProvenanceKey(
          /* alias */ syms,
          { kind: OriginKeyKind.None },
          /* isEnum */ false,
          /* storedUnder */ new InstantiationKey(/* typeArguments */ mapper, /* alias */ given, couldContainTypeVariables, nesting),
          /* isArrayLiteral */ false,
          /* isArrayPattern */ false,
          /* hasOtherInstantiation */ false,
        ),
      );
    }
    const created2 = intern(c, created);
    // `instantiateAnonymousType`
    if (alias.kind === NewAliasKind.Given) {
      const alias2 = alias.first;
      const typeArguments = alias.second;
      return withAliasOfInstantiation(c, created2, alias2, typeArguments);
    }
    return created2;
  };
  const source = homomorphicTypeVariable(self, file, node, MAPPER_ID_IDENTITY);
  if (source === null) return anon(self);
  const value = checkerTypes(self).map(mapper, source);
  if (value === null) return anon(self);
  if (value === source) return anon(self);
  const ty = reduced(self, value);
  const given = aliasOfInstantiationKey(self, file, node, mapper, alias);
  // `instantiateTypeAlias(t.alias, m)`
  const nodeAlias = alias.kind === NewAliasKind.OfNode && isUnion(self, ty) ? aliasOfNodeUnder(self, file, node, mapper) : null;
  let alias2: [Sym, Lasting<TypeId[]>] | null;
  if (alias.kind === NewAliasKind.Given) {
    const alias3 = alias.first;
    const typeArguments = alias.second;
    alias2 = [alias3, typeArguments];
  } else {
    const syms: [Sym, Lasting<TypeId[]>] | null = nodeAlias !== null ? [nodeAlias[0], nodeAlias[1].all()] : null;
    alias2 = syms;
  }
  const result = mapTypeWithAlias(self, ty, (c, t) => instantiateMappedConstituent(c, file, node, mapper, source, t, given), alias2);
  // `getObjectTypeInstantiation`: "If none of the type arguments for the outer type
  // parameters contain type variables, it follows that the instantiated type doesn't
  // reference type variables."
  const hasOtherInstantiation =
    (checkerTypes(self).objectFlags(result) & OBJECT_FLAGS_HAS_OTHER_INSTANTIATION) === OBJECT_FLAGS_HAS_OTHER_INSTANTIATION;
  if (!hasOtherInstantiation || !isUnion(self, result) || couldTypeArgumentsContainTypeVariables(self, mapper)) return result;
  const own = storedAlias(self, result);
  const types2 = checkerTypes(self);
  const typeKey: TypeKey = { kind: TypeKeyKind.Data, value: data(self, result) };
  const syms: [Sym, Lasting<TypeId[]>] | null = own !== null ? [own[0], own[1]] : null;
  return types2.internKeyWith(
    typeKey,
    new ProvenanceKey(
      /* alias */ syms,
      originKeyFrom(checkerOrigin(self, result)),
      /* isEnum */ false,
      /* storedUnder */ new InstantiationKey(
        /* typeArguments */ mapper,
        /* alias */ given,
        /* couldContainTypeVariables */ false,
        nestingOfMappedInstantiation(self),
      ),
      /* isArrayLiteral */ false,
      /* isArrayPattern */ false,
      /* hasOtherInstantiation */ false,
    ),
  );
}

/** `core.Some(typeArguments, c.couldContainTypeVariables)` in `getObjectTypeInstantiation` */
function couldTypeArgumentsContainTypeVariables(self: Checker, newMapper: MapperId): boolean {
  return checkerTypes(self)
    .mapping(newMapper)
    .some(x => couldContainTypeVariables(self, x[1]));
}

/**
 * `hasArrayOrTypeTypeConstraint`, which `instantiateMappedType` calls unless
 * `findResolutionCycleStartIndex` finds the base constraint of `typeVariable`.
 */
function hasArrayOrTupleTypeConstraint(self: Checker, typeVariable: TypeId): boolean {
  if (isResolving(self, { kind: QueryKind.Constraint, value: typeVariable })) {
    self.task.closedACycle = true;
    return false;
  }
  self.arrayOrTupleConstraintRequests.push(self.stack.length);
  const constraint = constraintOfTypeParam(self, typeVariable);
  if (self.arrayOrTupleConstraintRequests.length > 0) self.arrayOrTupleConstraintRequests.pop();
  return constraint !== null && everyType(self, constraint, (c, m) => isArrayOrTuple(c, m));
}

/**
 * `instantiateConstituent`: the mapped type over the keys of `source`, with `t` (not a union)
 * substituted for `source`. `given` is `InstantiationKey.alias`.
 */
function instantiateMappedConstituent(
  self: Checker,
  file: FileId,
  node: TypeNodeId,
  mapper: MapperId,
  source: TypeId,
  t: TypeId,
  given: [Sym, TypeId] | null,
): TypeId {
  const isMapped = ANY | UNKNOWN | INSTANTIABLE_NON_PRIMITIVE | OBJECT | TF_INTERSECTION;
  if ((checkerFlags(self, t) & isMapped) === 0 || t === TYPE_ID_BLANK || t === TYPE_ID_WILDCARD || isErrorType(self, t)) return t;
  const mapped = mappedDecl(self, file, node);
  const one = prependTypeMapping(self, source, t, mapper);
  if (typeNodeIdIsSome(mapped.nameTy)) {
    // `instantiateAnonymousType(t, prependTypeMapping(typeVariable, s, m), nil)`
    const created = pinned(
      new Held({ kind: TypeDataKind.Anon, origin: { kind: OriginKind.Mapped, first: file, second: node }, mapper: one }),
    );
    // `getObjectTypeInstantiation` stores the result under `m` and the alias.
    const nesting = nestingOfMappedInstantiation(self);
    if (one === mapper && given === null && nesting === 0) return intern(self, created);
    const distributed = checkerTypes(self).map(mapper, source) ?? source;
    const distributed2 = reduced(self, distributed);
    const couldContainTypeVariables = isUnion(self, distributed2) || couldTypeArgumentsContainTypeVariables(self, mapper);
    return checkerTypes(self).internKeyWith(
      { kind: TypeKeyKind.Data, value: created },
      new ProvenanceKey(
        /* alias */ null,
        { kind: OriginKeyKind.None },
        /* isEnum */ false,
        /* storedUnder */ new InstantiationKey(/* typeArguments */ mapper, /* alias */ given, couldContainTypeVariables, nesting),
        /* isArrayLiteral */ false,
        /* isArrayPattern */ false,
        /* hasOtherInstantiation */ false,
      ),
    );
  }
  const param = typeParam(self, file, mapped.param);
  const template = (c: Checker, of: MapperId, key: TypeId, isOptional: boolean): TypeId => {
    // `instantiateMappedTypeTemplate`
    // `getTemplateTypeFromMappedType`
    const declared = typeNodeIdIsSome(mapped.ty) ? typeFromNode(c, file, mapped.ty) : TYPE_ID_ERROR;
    const withKey = mapperWithPair(c, of, param, key);
    const ty = instantiate(c, declared, withKey);
    if (!c.p.files.options.strictNullChecks) return ty;
    // `getTemplateTypeFromMappedType` adds the optionality to the declared template type.
    const optional = mapped.optional;
    if (optional === MappedModifier.Add) return optionalProperty(c, ty);
    if (optional === MappedModifier.Remove && isOptional) return c.typeWithNeUndefined(ty);
    return ty;
  };
  // `any` for a `T` constrained to arrays or tuples is mapped as an array.
  const anyAsArray = hasAnyFlag(self, t) && hasArrayOrTupleTypeConstraint(self, source);
  // `instantiateMappedArrayType`
  if (anyAsArray || arrayElement(self, t) !== null) {
    const element = template(self, one, TYPE_ID_NUMBER, true);
    if (isErrorType(self, element)) return TYPE_ID_ERROR;
    const mappedReadonly = mapped.readonly;
    let readonly: boolean;
    switch (mappedReadonly) {
      case MappedModifier.Add:
        readonly = true;
        break;
      case MappedModifier.Remove:
        readonly = false;
        break;
      default:
        readonly = isReferenceToGlobal(self, t, ReadonlyArray, 1);
        break;
    }
    if (readonly) return readonlyArrayOf(self, element);
    return arrayOf(self, element);
  }
  const data2 = data(self, t);
  if (data2.it.kind === TypeDataKind.Tuple) {
    const flags = data2.it.flags;
    const readonly = data2.it.readonly;
    const elems = typeArguments(self, t);
    // `instantiateMappedTupleType`. Elements before the first rest or variadic element are
    // looked up by index. After that the indexes are unknown, so a variadic element is
    // mapped as a whole and any other element as the element of its own array.
    const fixed = fixedLength(flags);
    const newElems = pinned(roomy<u32>(elems.length));
    const newFlags = pinned(roomy<Wide>(elems.length));
    for (let i = 0; i < flags.length; i++) {
      const f = flags[i];
      let elem: TypeId;
      if (i < fixed) {
        const name = numberName(self, i);
        const key = stringLiteral(self, name, false);
        elem = template(self, one, key, f.and(ELEM_FLAGS_OPTIONAL).equals(ELEM_FLAGS_OPTIONAL));
      } else if (f.and(ELEM_FLAGS_VARIADIC).equals(ELEM_FLAGS_VARIADIC)) {
        const elementMapper = prependTypeMapping(self, source, elems[i], mapper);
        // If the tuple that `m` maps `T` to contains `...T`, the element is that tuple
        // again, and the same instantiation restarts until `instantiationDepth == 100`.
        if (elementMapper === mapper) return excessivelyDeep(self);
        const declared = typeFromNode(self, file, node);
        elem = instantiate(self, declared, elementMapper);
      } else {
        const listMapper = prependTypeMapping(self, source, arrayOf(self, elems[i]), mapper);
        // `getElementTypeOfArrayType` of `instantiateMappedArrayType`'s result. The
        // error type isn't an array.
        const element = template(self, listMapper, TYPE_ID_NUMBER, true);
        if (isErrorType(self, element)) elem = TYPE_ID_UNKNOWN;
        else elem = element;
      }
      // `slices.Contains(newElementTypes, c.errorType)`
      if (elem === TYPE_ID_ERROR) return TYPE_ID_ERROR;
      const optional = mapped.optional;
      const flag =
        optional === MappedModifier.Add && f.and(ELEM_FLAGS_REQUIRED).equals(ELEM_FLAGS_REQUIRED)
          ? elemFlagsWithLabel(ELEM_FLAGS_OPTIONAL, elemFlagsLabeledDeclaration(f))
          : optional === MappedModifier.Remove && f.and(ELEM_FLAGS_OPTIONAL).equals(ELEM_FLAGS_OPTIONAL)
            ? elemFlagsWithLabel(ELEM_FLAGS_REQUIRED, elemFlagsLabeledDeclaration(f))
            : f;
      // `TupleNormalizer.add`: an optional element reads as `undefined` when omitted.
      newElems.push(flag.and(ELEM_FLAGS_OPTIONAL).equals(ELEM_FLAGS_OPTIONAL) ? optionalProperty(self, elem) : elem);
      newFlags.push(flag);
    }
    const mappedReadonly = mapped.readonly;
    let readonly2: boolean;
    switch (mappedReadonly) {
      case MappedModifier.Add:
        readonly2 = true;
        break;
      case MappedModifier.Remove:
        readonly2 = false;
        break;
      default:
        readonly2 = readonly;
        break;
    }
    return normalizedTuple(self, newElems.all(), newFlags.all(), readonly2);
  }
  // `isArrayOrTupleOrIntersection`: mapped member by member.
  const data3 = data(self, t);
  if (data3.it.kind === TypeDataKind.Intersection) {
    const parts = data3.it.value;
    if (parts.every(x => isArrayOrTuple(self, x))) {
      const members = mappedList<u32, u32>(parts, item => instantiateMappedConstituent(self, file, node, mapper, source, item, given));
      return intersection(self, members.all());
    }
  }
  const created = pinned(
    new Held({ kind: TypeDataKind.Anon, origin: { kind: OriginKind.Mapped, first: file, second: node }, mapper: one }),
  );
  const nesting = nestingOfMappedInstantiation(self);
  if (one === mapper && given === null && nesting === 0) return intern(self, created);
  // It sets its result's flag from the type arguments. For a union member,
  // `couldContainTypeVariables` computes the flag instead, and it's true for every mapped type.
  const distributed = checkerTypes(self).map(mapper, source) ?? source;
  const distributed2 = reduced(self, distributed);
  const couldContainTypeVariables = isUnion(self, distributed2) || couldTypeArgumentsContainTypeVariables(self, mapper);
  return checkerTypes(self).internKeyWith(
    { kind: TypeKeyKind.Data, value: created },
    new ProvenanceKey(
      /* alias */ null,
      { kind: OriginKeyKind.None },
      /* isEnum */ false,
      /* storedUnder */ new InstantiationKey(/* typeArguments */ mapper, /* alias */ given, couldContainTypeVariables, nesting),
      /* isArrayLiteral */ false,
      /* isArrayPattern */ false,
      /* hasOtherInstantiation */ false,
    ),
  );
}

/**
 * `getKnownKeysOfTupleType`: the indexes before the first variable-length element, and the
 * keys of `globalArrayType` or `globalReadonlyArrayType`.
 */
export function knownKeysOfTupleType(self: Checker, flags: Lasting<Wide[]>, readonly: boolean): TypeId {
  const fixed = fixedLength(flags);
  const keys = pinned(new Vec<u32>());
  keys.reserve(fixed);
  for (let i = 0; i < fixed; i++) keys.push(stringLiteral(self, numberName(self, i), false));
  const readOnly: SemaAtom | null = readonly ? ReadonlyArray : null;
  const sym: Sym | null = readOnly !== null ? globalTypeOfArity(self, readOnly, 1) : null;
  const array = sym ?? globalTypeOfArity(self, KNOWN_Array, 1);
  if (array !== null) {
    const array2 = declaredType(self, array);
    keys.push(keyof(self, array2));
  }
  return checkerUnion(self, keys.all());
}

/** `getLowerBoundOfKeyType`. For keys that are still generic, returns the keys that exist in every instantiation. */
function lowerBoundOfKeyType(self: Checker, ty: TypeId): TypeId {
  const tyData = data(self, ty);
  switch (tyData.it.kind) {
    case TypeDataKind.Keyof: {
      const of = tyData.it.value;
      const apparent = apparentType(self, of);
      const apparentData = data(self, apparent);
      if (apparentData.it.kind === TypeDataKind.Tuple) {
        const flags = apparentData.it.flags;
        const readonly = apparentData.it.readonly;
        if (flags.some(x => x.and(ELEM_FLAGS_VARIADIC).equals(ELEM_FLAGS_VARIADIC))) return knownKeysOfTupleType(self, flags, readonly);
      }
      if (apparent === of) return ty;
      return keyof(self, apparent);
    }
    case TypeDataKind.Cond: {
      const { file, node, mapper } = tyData.it;
      // `Exclude<keyof T, "a">` is evaluated over the lower bound of `keyof T`.
      const kind = checkerHir(self, file).types[node].kind;
      if (kind.kind !== TypeNodeKindTag.Cond) return ty;
      const check_ = kind.check_;
      if (!isDistributiveConditional(self, file, node)) return ty;
      const declared = typeFromNode(self, file, check_);
      const checked = checkerTypes(self).map(mapper, declared);
      if (checked === null) return ty;
      const bound = lowerBoundOfKeyType(self, checked);
      if (bound === checked) return ty;
      const mapper2 = prependTypeMapping(self, declared, bound, mapper);
      return conditionalType(self, file, node, mapper2);
    }
    case TypeDataKind.Union: {
      const parts = tyData.it.value;
      // `mapTypeEx(.., noReductions)`: `string` from `keyof S` doesn't absorb the names next to it.
      const bounds = mappedList<u32, u32>(parts, item => lowerBoundOfKeyType(self, item));
      if (isSameList(bounds.all(), parts, (x, y) => x === y)) return ty;
      return unionUnreduced(self, bounds.all());
    }
    case TypeDataKind.Intersection: {
      const parts = tyData.it.value;
      // `string & {}` and the like are preserved.
      const all = parts;
      if (all.length === 2 && all[1] === TYPE_ID_EMPTY_TYPE_LITERAL) {
        const first = all[0];
        if (first === TYPE_ID_STRING || first === TYPE_ID_NUMBER || first === TYPE_ID_BIGINT) return ty;
      }
      // The intersection is rebuilt even if no member changes. `` `a${string}` & {} ``,
      // which a type node keeps as written, becomes `` `a${string}` ``.
      const bounds = mappedList<u32, u32>(parts, item => lowerBoundOfKeyType(self, item));
      return intersection(self, bounds.all());
    }
    default:
      return ty;
  }
}

/**
 * For `{ [P in K]: E }[X]` where `K` is known and `X` is generic, returns `E` with `X` substituted
 * for `P`. That preserves the per-key correlation in `E` that the union over all keys would lose.
 */
export function substituteIndexedMapped(self: Checker, obj: TypeId, index: TypeId): TypeId | null {
  const objData = data(self, obj);
  if (!(objData.it.kind === TypeDataKind.Anon && objData.it.origin.kind === OriginKind.Mapped)) return null;
  const { first: file, second: node } = objData.it.origin;
  const mapper = objData.it.mapper;
  const mapped = mappedDecl(self, file, node);
  if (mapped.optional === MappedModifier.Remove || typeNodeIdIsSome(mapped.nameTy) || typeNodeIdIsNone(mapped.ty)) return null;
  if (isGeneric(self, obj) || !isGeneric(self, index)) return null;
  const param = typeParam(self, file, mapped.param);
  const withKey = mapperWithPair(self, mapper, param, index);
  const template = typeFromNode(self, file, mapped.ty);
  const template2 = instantiate(self, template, withKey);
  // `couldAccessOptionalProperty`: the access may hit one of the optional properties.
  let optional: boolean = (mapped.optional as MappedModifier) === MappedModifier.Add;
  if (!optional) {
    const keys = baseConstraintOf(self, index);
    if (keys !== null) {
      const objMembers = checkerMembers(self, obj);
      if (objMembers === null) return null;
      for (const prop of objMembers.resolved.shape.props) {
        if ((prop.flags & PROP_FLAGS_OPTIONAL) !== 0) {
          const key = keyTypeOfProp(self, obj, prop);
          if (key !== null && isAssignable(self, key, keys)) {
            optional = true;
            break;
          }
        }
      }
    }
  }
  return optional ? optionalProperty(self, template2) : template2;
}

/**
 * Returns an object type with the properties available on a value of the union `ty` without knowing which
 * member it is (`getPropertiesOfUnionOrIntersectionType`), plus the index signatures common to all members.
 */
export function unionAsObject(self: Checker, ty: TypeId): TypeId {
  const known = self.p.unionObjects.get(self.task, ty);
  if (known !== null) return known;
  const scope = beginScope(self);
  const parts = check_Parts(self, ty);
  const shape = pinned(Shape.newIn());
  const checked = pinned(HashSet.default2<SemaAtom, typeof OfU32>(OfU32));
  const wasListing = self.unionMembers.setListing(true);
  for (const part of parts) {
    // `getPropertiesOfType`. The apparent type of an intersection with a conditional type
    // is a union if the conditional type's constraint is one.
    const apparent = apparentType(self, part);
    const apparent2 = isUnion(self, apparent) ? unionAsObject(self, apparent) : apparent;
    const members = checkerMembers(self, apparent2);
    if (members === null) break;
    for (const prop of members.resolved.shape.props) {
      if (checked.insert(prop.name)) {
        const propertyOfType = getPropertyOfType(self, ty, prop.name);
        const prop2: Pinned<Prop> | null = propertyOfType !== null ? propertyOfType[0].cloneIn() : null;
        if (prop2 !== null) shape.props.push(prop2);
      }
    }
    // A property common to all members is declared by name in the first member that has no index signature.
    if (structured(self, members).indexInfos().length === 0) break;
  }
  self.unionMembers.setListing(wasListing);
  // `getIndexInfosOfType` returns what `resolveUnionTypeMembers` set, once it has run. This object
  // is also built when only the properties are needed, which doesn't resolve the union's members.
  const resolved = resolvedUnionTypeMembers(self, ty);
  const index = resolved !== null ? pinned(vecCopied<IndexInfo>(resolved.indexInfos(), 64)) : pinned(unionIndexInfos(self, parts));
  shape.index.add(index.all());
  const object = synth(self, shape);
  const stored = endScopeByCounters(self, scope);
  if (!(stored instanceof ThrownTaskOpen)) {
    return self.p.unionObjects.insert(self.task, ty, object, stored);
  }
  return object;
}

/**
 * Returns the key types that `resolveMappedTypeMembers` and `getIndexTypeForMappedType`
 * iterate over, for the mapped type at `node` under `mapper`, whose constraint is
 * `constraint`. Also returns the `T` of `keyof T` (`getModifiersTypeFromMappedType`).
 */
function mappedKeyTypes(
  self: Checker,
  file: FileId,
  node: TypeNodeId,
  mapper: MapperId,
  constraint: TypeId,
): [List<TypeId>, Modifiers | null] {
  const source = mappedModifiersSource(self, file, node);
  const overKeyof = source !== null && source[1];
  // `getReducedApparentType` replaces a type parameter with its constraint and removes an
  // intersection that reduces to `never`.
  let modifiersTy: TypeId | null;
  if (source !== null) {
    const source2 = source[0];
    const ty = instantiate(self, source2, mapper);
    modifiersTy = reducedApparentType(self, ty);
  } else {
    modifiersTy = null;
  }
  // `getPropertiesOfType(modifiersType)`
  if (overKeyof && self.neverInProgress.length !== 0 && modifiersTy !== null) createPropertiesOfIntersectionInProgress(self, modifiersTy);
  let modifiers: Modifiers | null;
  if (modifiersTy !== null && isUnion(self, modifiersTy) && !overKeyof) {
    modifiers = { kind: ModifiersKind.Union, value: modifiersTy };
  } else {
    if (modifiersTy !== null) {
      const owner = isUnion(self, modifiersTy) ? unionAsObject(self, modifiersTy) : modifiersTy;
      const ownerMembers = checkerMembers(self, owner);
      modifiers = ownerMembers !== null ? { kind: ModifiersKind.Object, first: owner, second: ownerMembers } : null;
    } else {
      modifiers = null;
    }
  }
  let keys: List<TypeId>;
  done2: {
    if (modifiers !== null && modifiers.kind === ModifiersKind.Object) {
      const owner = modifiers.first;
      const m = modifiers.second;
      if (overKeyof) {
        // `forEachMappedTypePropertyKeyTypeAndIndexSignatureKeyType`. Over `keyof T`, it visits `T`'s properties
        // and index signatures one by one, because in the union `keyof T`, `string` has absorbed the names.
        const renames = typeNodeIdIsSome(mappedDecl(self, file, node).nameTy);
        const keys2 = pinned(roomy<u32>(m.resolved.shape.props.length + structured(self, m).indexInfos().length));
        for (const prop of m.resolved.shape.props) {
          const isPublic = (prop.flags & (PROP_FLAGS_PRIVATE | PROP_FLAGS_PROTECTED)) === 0;
          const key = isPublic ? keyTypeOfProp(self, owner, prop) : null;
          if (key !== null) {
            keys2.push(key);
          } else if (key === null && renames) {
            // A non-public property has the key `never`, which only an `as` clause can
            // turn into a name.
            keys2.push(TYPE_ID_NEVER);
          }
        }
        for (const item of structured(self, m).indexInfos()) keys2.push(item.key);
        keys = { kind: ListKind.Own, value: keys2.all() };
        break done2;
      }
    }
    if (overKeyof && modifiersTy !== null && hasAnyFlag(self, modifiersTy)) {
      // A type that can be anything is iterated as if every string were a property name.
      keys = { kind: ListKind.One, value: TYPE_ID_STRING };
    } else if (overKeyof) {
      // Only `T` is inspected. `never`, `unknown` and the like have nothing to iterate over,
      // no matter what `keyof` yields for them.
      keys = { kind: ListKind.Permanent, value: [] };
    } else {
      if (isGeneric(self, constraint) || check_Parts(self, constraint).some(x => isIntersection(self, x))) {
        // For any other constraint, `lowerBoundOfKeyType` returns the type itself.
        const bound = lowerBoundOfKeyType(self, constraint);
        keys = eachType(self, bound);
      } else {
        keys = eachType(self, constraint);
      }
    }
  }
  return [keys, modifiers];
}

/** Returns what `forEachType` visits: a union's members, or the type itself for anything else, including `never`. */
function eachType(self: Checker, ty: TypeId): List<TypeId> {
  if (isUnion(self, ty)) return { kind: ListKind.Permanent, value: check_Parts(self, ty) };
  return { kind: ListKind.One, value: ty };
}

/**
 * `getTypeOfMappedSymbol`: the type of a property of a mapped type, where `ty` is the instantiated template
 * for it. `strips` means `-?` turns an optional property into a required one (`CheckFlagsStripOptional`).
 */
function mappedPropertyType(self: Checker, ty: TypeId, modifier: MappedModifier, optional: boolean, strips: boolean): TypeId {
  if (modifier === MappedModifier.Add) return optionalProperty(self, ty);
  if (optional) {
    if (maybeTypeOfKind(self, ty, UNDEFINED | VOID)) return ty;
    // `getTemplateTypeFromMappedType` adds the optionality to the declared template type,
    // no matter what it instantiates to.
    return optionalProperty(self, ty);
  }
  if (strips) return removeMissingOrUndefinedType(self, ty);
  return ty;
}

/**
 * `links.containingType` of the symbol that `prop` represents. `buildMappedShape` created `prop` for the
 * mapped type `of`, so `prop.mapper` is `of`'s mapper plus the key type for the type parameter. In a copy
 * of the property, that mapper is composed with another one. `resolveObjectTypeMembers` instantiates the
 * base type, and a mapped type instantiated with different type arguments has its own symbols.
 */
export function containingTypeOfMappedProp(self: Checker, of: TypeId, prop: Pinned<Prop>): TypeId {
  const origin = mappedOrigin(self, of);
  if (origin === null) return of;
  const [file, node, mapper] = origin;
  // The key is stored separately.
  if (prop.mapper === mapper) return of;
  const types = checkerTypes(self);
  const own = types.mapping(mapper);
  if (
    own.every(x => {
      const param = x[0];
      return param === x[0] && (types.map(prop.mapper, param) ?? x[1]) === x[1];
    })
  ) {
    return of;
  }
  const typeArguments = pinned(new Vec<[u32, u32]>(64));
  typeArguments.reserve(own.length);
  for (const item of own) {
    const param = item[0];
    typeArguments.push([param, types.map(prop.mapper, param) ?? item[1]]);
  }
  return intern(
    self,
    new Held({
      kind: TypeDataKind.Anon,
      origin: { kind: OriginKind.Mapped, first: file, second: node },
      mapper: types.mapperOf(typeArguments.all()),
    }),
  );
}

/**
 * `links.syntheticOrigin` of the symbol that `prop` represents: `modifiersProp` of
 * `addMemberForKeyTypeWorker`. `buildMappedShape` created `prop` for the mapped type `of`.
 */
export function syntheticOrigin(self: Checker, of: TypeId, prop: Pinned<Prop>): Pinned<Prop> | null {
  const of2 = containingTypeOfMappedProp(self, of, prop);
  const fileId = mappedOrigin(self, of2);
  if (fileId === null) return null;
  const [file, node, mapper] = fileId;
  const param = typeParam(self, file, mappedDecl(self, file, node).param);
  const keyType2 = checkerTypes(self).separateKey(prop);
  let keyType: TypeId;
  if (keyType2 !== null) {
    keyType = keyType2;
  } else {
    const typeId = checkerTypes(self).map(prop.mapper, param);
    if (typeId === null) return null;
    keyType = typeId;
  }
  // `keyType` is the union of the keys that map to the name. The first of them created the symbol.
  let key: TypeId;
  if (isUnion(self, keyType)) {
    const constraint = mappedConstraint(self, file, node, mapper);
    const keys = mappedKeyTypes(self, file, node, mapper, constraint)[0];
    const keysWithSameName = check_Parts(self, keyType);
    const result = listDeref<TypeId>(keys).find(item => keysWithSameName.includes(item)) ?? null;
    if (result === null) return null;
    key = result;
  } else {
    key = keyType;
  }
  const name = propertyNameOfType(self, key);
  if (name === null) return null;
  const modifiersType = mappedModifiersType(self, of2) ?? TYPE_ID_UNKNOWN;
  const propertyOfType = getPropertyOfType(self, modifiersType, name);
  if (propertyOfType === null) return null;
  const origin = propertyOfType[0];
  return origin;
}

/**
 * `getTypeOfMappedSymbol`: the type of `prop`, which `buildMappedShape` created for the
 * mapped type `of`, or of a copy of it. `strips` is `CheckFlagsStripOptional`.
 */
export function typeOfMappedProp(self: Checker, of: TypeId, prop: Pinned<Prop>, strips: boolean): TypeId {
  // FOR SPEED: nearly every call is for a stored type, and finding its entry is slower than reading it.
  const { mapper: key, name: key2 } = prop;
  const x = self.knownMappedPropTypes.lookUp([of, key, key2]);
  if (x !== undefined) {
    const known = x;
    return known;
  }
  const known = self.p.mappedPropTypes.get(self.task, [of, prop.name]);
  // `TypeFlagsAny`: no type variables, so it's the same under every mapper.
  if (known !== null && hasAnyFlag(self, known)) {
    self.knownMappedPropTypes.insert([of, key, key2], known);
    return known;
  }
  const origin = mappedOrigin(self, of);
  if (origin === null) return TYPE_ID_BLANK;
  const [file, node] = origin;
  const of2 = containingTypeOfMappedProp(self, of, prop);
  // The `created_for` entry is read first and wins if its type is `any`. While that entry is missing, a later
  // call may find one, so the result isn't cached here.
  const alwaysReadsThisEntry = of2 === of || known !== null;
  const known2 = of2 === of ? known : self.p.mappedPropTypes.get(self.task, [of2, prop.name]);
  if (known2 !== null) {
    if (alwaysReadsThisEntry) self.knownMappedPropTypes.insert([of, key, key2], known2);
    return known2;
  }
  const q: Query = { kind: QueryKind.MappedProp, first: of2, second: prop.name };
  const raw = provisional(self, q);
  if (raw !== null) return int(raw & 0xffffffffn);
  if (!enter(self, q)) {
    if (!self.foundCycle) return TYPE_ID_BLANK;
    // `mappedType.containsError = true`
    const stored = cycleResult(self);
    self.p.mappedTypesWithErrors.insert(self.task, of2, true, stored);
    // `resolveMappedTypeMembers` resolves the constraint type of `of` and the members of a
    // reverse mapped modifiers type before the symbol exists. See `circularMappedProperty`.
    const at = innermostInFlight(self, q);
    if (at !== null) {
      const own = mappedOrigin(self, of2);
      const all = self.mappedConstraintsInProgress.all();
      let found: boolean = false;
      for (const item of all) {
        if (item[1] > at) {
          let holds: boolean = false;
          if (own !== null) {
            const pair = item[0];
            holds = own[0] === pair[0] && own[1] === pair[1] && own[2] === pair[2];
          }
          if (holds) {
            found = true;
            break;
          }
        }
      }
      let isThroughMembers = found;
      if (!isThroughMembers) {
        const from = at + 1;
        let holds: boolean = false;
        for (let i = from; i < self.stack.length; i++) {
          const between = self.stack.room[i];
          let holds2: boolean;
          if (between.kind === QueryKind.Shape && data(self, between.value).it.kind === TypeDataKind.ReverseMapped) {
            holds2 = true;
          } else {
            done4: {
              if (between.kind === QueryKind.Properties) {
                const again2 = data(self, between.value);
                if (again2.it.kind === TypeDataKind.ReverseMapped) {
                  holds2 = true;
                  break done4;
                }
              }
              holds2 = false;
            }
          }
          if (holds2) {
            holds = true;
            break;
          }
        }
        isThroughMembers = holds;
      }
      if (isThroughMembers) self.mappedPropsReenteredThroughMembers.push(at);
    }
    return TYPE_ID_ERROR;
  }
  const mapped = mappedDecl(self, file, node);
  const template = typeNodeIdIsSome(mapped.ty) ? typeFromNode(self, file, mapped.ty) : TYPE_ID_ERROR;
  const withKey = mapperOfProp(self, prop);
  const ty = instantiate(self, template, withKey);
  const ty2 = mappedPropertyType(self, ty, mapped.optional, (prop.flags & PROP_FLAGS_OPTIONAL) !== 0, strips);
  const left = leave(self, q);
  const at = self.stack.length;
  const reenteredThroughMembers = self.mappedPropsReenteredThroughMembers.all().includes(at);
  self.mappedPropsReenteredThroughMembers.retain(given => given < at);
  if (self.leftACycle) {
    // Behind a barrier that isn't the value assigned in a loop, tsgo resolves the property
    // later or never, with another `currentNode`.
    if (checkerIsBehindBarrier(self, 0)) {
      markTaintedFrom(self, 0);
      return TYPE_ID_ERROR;
    }
    const stored = cycleResult(self);
    const cachedEntry = self.p.mappedPropTypes.insert(self.task, [of2, prop.name], TYPE_ID_ERROR, stored);
    // Reported after `links.resolvedType = c.errorType`, because the message prints `of`,
    // which has this property.
    circularMappedProperty(self, of2, prop.name, reenteredThroughMembers);
    return cachedEntry;
  }
  if (!(left instanceof ThrownTaskOpen)) {
    return self.p.mappedPropTypes.insert(self.task, [of2, prop.name], ty2, left);
  }
  // `if links.resolvedType == nil`: the type that an inner evaluation above a `resolutionStart` barrier has
  // assigned stays.
  const assigned = self.p.mappedPropTypes.get(self.task, [of2, prop.name]);
  if (assigned !== null) {
    return assigned;
  }
  cacheProvisionally(self, q, u64(ty2));
  return ty2;
}

/** `resolveMappedTypeMembers` */
export function buildMappedShape(self: Checker, file: FileId, node: TypeNodeId, mapper: MapperId): Shape {
  const mapped = mappedDecl(self, file, node);
  const param = typeParam(self, file, mapped.param);
  const constraint = mappedConstraint(self, file, node, mapper);
  const shape = pinned(Shape.newIn());
  const nameDeclared = typeNodeIdIsSome(mapped.nameTy) ? declaredNameTypeOfMapped(self, file, node) : null;
  const templateDeclared = typeNodeIdIsSome(mapped.ty) ? typeFromNode(self, file, mapped.ty) : TYPE_ID_ERROR;
  const [keys, modifiers] = mappedKeyTypes(self, file, node, mapper, constraint);
  const of = intern(self, new Held({ kind: TypeDataKind.Anon, origin: { kind: OriginKind.Mapped, first: file, second: node }, mapper }));
  if (listDeref<TypeId>(keys).length > 4) shape.props.reserve(listDeref<TypeId>(keys).length);
  // `shouldLinkPropDeclarations`: `getMappedTypeNameTypeKind(mappedType) != MappedTypeNameTypeKindRemapping`
  const linksDeclarations = modifiers !== null && (nameDeclared !== null ? isAssignable(self, nameDeclared, param) : true);
  // See `Types.separateKey`. An `as` clause is instantiated for every key, using the mapper that includes the
  // key.
  const storesKeysSeparately = nameDeclared === null && checkerTypes(self).map(mapper, param) === null;
  // Maps each name to its index in `shape.props`. Only filled once there are 16 properties.
  const propIndexes = pinned(HashMap.default2<SemaAtom, usize, typeof OfU32>(OfU32));
  for (const key of listDeref<TypeId>(keys)) {
    const created: MapperId | null = !storesKeysSeparately ? mapperWithPair(self, mapper, param, key) : null;
    let names: TypeId;
    if (nameDeclared !== null) {
      const withKey = created ?? mapperWithPair(self, mapper, param, key);
      names = instantiate(self, nameDeclared, withKey);
    } else {
      names = key;
    }
    const keyName = propertyNameOfType(self, key);
    // `modifiersProp`: `getPropertyOfType(modifiersType, ..)`
    let sourceProp: Pinned<Prop> | null;
    if (modifiers !== null && modifiers.kind === ModifiersKind.Object && keyName !== null) {
      const modifiersType = modifiers.first;
      const property = propertyInType(self, modifiersType, modifiers.second, keyName);
      sourceProp = property !== null ? property[0] : null;
    } else if (modifiers !== null && modifiers.kind === ModifiersKind.Union && keyName !== null) {
      const union = modifiers.value;
      const propertyOfType = getPropertyOfType(self, union, keyName);
      sourceProp = propertyOfType !== null ? propertyOfType[0] : null;
    } else {
      sourceProp = null;
    }
    // `addMemberForKeyTypeWorker`
    for (const nameTy of check_Parts(self, names)) {
      const name: SemaAtom | null = nameTy === key ? keyName : propertyNameOfType(self, nameTy);
      let existingIndex: usize | null;
      if (name !== null && shape.props.length < 16) {
        const props = shape.props.all();
        existingIndex = positionFrom(0, props.length, i => props[i].name === name);
      } else if (name !== null) {
        if (propIndexes.rows.keys.length === 0) {
          const props = shape.props.all();
          for (let i = 0; i < props.length; i++) {
            const k = props[i].name;
            propIndexes.insert(k, i);
          }
        }
        existingIndex = propIndexes.get(name);
      } else {
        existingIndex = null;
      }
      if (name !== null) {
        if (existingIndex !== null) {
          // One property for all the keys that map to its name. Its `keyType` is
          // their union. The first key determines the modifiers.
          const types = checkerTypes(self);
          const soFar =
            types.separateKey(shape.props.room[existingIndex]) ?? types.map(shape.props.room[existingIndex].mapper, param) ?? key;
          const ty = checkerUnion(self, [soFar, key]);
          if (ty !== soFar) {
            const next = mapperWithPair(self, mapper, param, ty);
            shape.props.room[existingIndex].mapper = next;
            shape.props.room[existingIndex].nameType = TYPE_ID_BLANK;
          }
        } else {
          const wasOptional = sourceProp !== null && (sourceProp.flags & PROP_FLAGS_OPTIONAL) !== 0;
          const mappedOptional = mapped.optional;
          let optional: boolean;
          switch (mappedOptional) {
            case MappedModifier.Add:
              optional = true;
              break;
            case MappedModifier.Remove:
              optional = false;
              break;
            default:
              optional = wasOptional;
              break;
          }
          const mappedReadonly = mapped.readonly;
          let readonly: boolean;
          switch (mappedReadonly) {
            case MappedModifier.Add:
              readonly = true;
              break;
            case MappedModifier.Remove:
              readonly = false;
              break;
            default:
              readonly = sourceProp !== null && (sourceProp.flags & PROP_FLAGS_READONLY) !== 0;
              break;
          }
          const strips = self.p.files.options.strictNullChecks && !optional && wasOptional;
          let flags: PropFlags = 0;
          if (optional) flags = (flags | PROP_FLAGS_OPTIONAL) >>> 0;
          if (readonly) flags = (flags | PROP_FLAGS_READONLY) >>> 0;
          // `nameType`: a name created from a string type is a string name, even if it looks numeric.
          if (isStringLike(self, nameTy) && isNumericName(self, name)) flags = (flags | PROP_FLAGS_STRING_NAME) >>> 0;
          if (propIndexes.rows.keys.length !== 0) propIndexes.insert(name, shape.props.length);
          // `prop.Declarations = modifiersProp.Declarations`
          const declared: Pinned<Vec<Pinned<Prop>>> =
            sourceProp !== null && linksDeclarations ? declaredProperties([sourceProp]) : new Vec<Pinned<Prop>>(64);
          const declared2 = declared.length !== 0 ? checkerListOf(self, declared) : null;
          const isSeparateKey = storesKeysSeparately && nameTy === key && key !== TYPE_ID_BLANK;
          let ownMapper: u32;
          let nameType: u32;
          if (isSeparateKey) {
            ownMapper = mapper;
            nameType = key;
          } else {
            ownMapper = created ?? mapperWithPair(self, mapper, param, key);
            nameType = TYPE_ID_BLANK;
          }
          // The type, which is the template under `withKey`, is resolved on
          // demand (`typeOfMappedProp`).
          const prop = pinned(
            new Prop(name, flags, { kind: PropSourceKind.Mapped, first: of, second: strips, third: declared2 }, ownMapper, nameType),
          );
          shape.props.push(prop);
        }
      } else {
        // `isValidIndexKeyType`, `any` and enums. A name of type `any` can be any
        // string, and a name of an enum type can be any number. Anything else, like
        // a type parameter or a template containing one, adds nothing.
        let indexKey: TypeId;
        if (isAny(self, nameTy) || nameTy === TYPE_ID_STRING) {
          indexKey = TYPE_ID_STRING;
        } else {
          if (nameTy === TYPE_ID_NUMBER || data(self, nameTy).it.kind === TypeDataKind.Enum) {
            indexKey = TYPE_ID_NUMBER;
          } else if (nameTy === TYPE_ID_SYMBOL || isPatternLiteral(self, nameTy)) {
            // `string & {}` is a distinct key type that no number matches.
            indexKey = nameTy;
          } else {
            done5: {
              const nameTyData = data(self, nameTy);
              if (nameTyData.it.kind === TypeDataKind.Intersection) {
                const parts = nameTyData.it.value;
                if (!isGeneric(self, nameTy)) {
                  const all = parts;
                  if (all.some(x => x === TYPE_ID_STRING || x === TYPE_ID_NUMBER || x === TYPE_ID_SYMBOL || isPatternLiteral(self, x))) {
                    indexKey = nameTy;
                    break done5;
                  }
                }
              }
              continue;
            }
          }
        }
        const withKey = created ?? mapperWithPair(self, mapper, param, key);
        const ty = instantiate(self, templateDeclared, withKey);
        const ty2 = mapped.optional === MappedModifier.Add ? optionalProperty(self, ty) : ty;
        // `getApplicableIndexInfo(modifiersType, propNameType)` runs before the `templateModifiers`
        // test, so it resolves a union's members even under `readonly` and `-readonly`.
        let isSourceIndexReadonly: boolean;
        if (modifiers !== null) {
          let members: Members | null;
          if (modifiers.kind === ModifiersKind.Object) {
            members = modifiers.second;
          } else {
            const union = modifiers.value;
            // `resolveUnionTypeMembers` doesn't create properties.
            members = membersForIndexInfos(self, union);
          }
          if (members !== null) {
            const m2 = structured(self, members);
            const indexInfo = applicableIndexInfo(self, m2, nameTy);
            isSourceIndexReadonly = indexInfo !== null && indexInfo.readonly;
          } else {
            isSourceIndexReadonly = false;
          }
        } else {
          isSourceIndexReadonly = false;
        }
        const mappedReadonly = mapped.readonly;
        let readonly: boolean;
        switch (mappedReadonly) {
          case MappedModifier.Add:
            readonly = true;
            break;
          case MappedModifier.None:
            readonly = isSourceIndexReadonly;
            break;
          default:
            readonly = false;
            break;
        }
        // `appendIndexInfo`
        const indexInfos = shape.index.all();
        let existing: One<IndexInfo> | null = null;
        for (let i = 0; i < indexInfos.length; i++) {
          if (indexInfos[i].key === indexKey) {
            existing = oneOf(indexInfos, i);
            break;
          }
        }
        if (existing !== null) {
          const next = checkerUnion(self, [existing[0].value, ty2]);
          existing[0] = existing[0].withValue(next);
          existing[0] = existing[0].withReadonly(either(existing[0].readonly, readonly));
        } else {
          shape.index.push(IndexInfo.new(indexKey, ty2, readonly));
        }
      }
    }
  }
  getNamedMembers(self, shape.props, given => true, []);
  return shape.moved();
}

/** `getTemplateLiteralType`: `` `${A}text${B}` `` */
export function templateType(self: Checker, texts: Lasting<SemaAtom[]>, types: Lasting<TypeId[]>): TypeId {
  // `mapType` returns a type with `TypeFlagsNever` unchanged. After a union there's one
  // result per member, and their union is `never`.
  const at = positionFrom(0, types.length, i => typeIdIsNever(types[i]));
  if (at !== null) {
    const followsUnion = anyFrom(0, at, i => isUnion(self, types[i]));
    if (followsUnion) return TYPE_ID_NEVER;
    return types[at];
  }
  if (types.includes(TYPE_ID_BLANK)) return TYPE_ID_BLANK;
  const at2 = positionFrom(0, types.length, i => isUnion(self, types[i]));
  if (at2 !== null) {
    if (!checkCrossProductUnion(self, types)) return TYPE_ID_ERROR;
    const parts = pinned(vecCopied(check_Parts(self, types[at2])));
    const results = pinned(roomy<u32>(parts.length));
    for (const part of parts.all()) {
      const with_ = pinned(vecCopied(types));
      with_.room[at2] = part;
      results.push(templateType(self, texts, with_.all()));
    }
    return checkerUnion(self, results.all());
  }
  if (types.includes(TYPE_ID_WILDCARD)) return TYPE_ID_WILDCARD;
  const newTexts = pinned(vecOf<Pinned<Buf>>([Buf.of(atoms(self).bytes(texts[0]))]));
  const newTypes = pinned(new Vec<u32>());
  for (let i = 0; i < types.length; i++) {
    const ty = types[i];
    const data2 = data(self, typeIdPlain(ty));
    let literal: Pinned<Buf> | null;
    matched: {
      let value: SemaAtom;
      let bits: u64;
      arm2: {
        arm: {
          switch (data2.it.kind) {
            case TypeDataKind.StringLit:
              value = data2.it.value;
              break arm;
            case TypeDataKind.EnumLit:
              if (data2.it.value.kind === EnumValueKind.String) {
                value = data2.it.value.value;
                break arm;
              }
              if (data2.it.value.kind === EnumValueKind.Number) {
                bits = data2.it.value.value;
                break arm2;
              }
              break;
            case TypeDataKind.NumberLit:
              bits = data2.it.bits;
              break arm2;
            case TypeDataKind.BoolLit:
              literal = data2.it.value ? Buf.ofText("true") : Buf.ofText("false");
              break matched;
            case TypeDataKind.BigIntLit: {
              const text = data2.it.text;
              const t = data2.it.negative ? pinned(Buf.ofText("-")) : pinned(new Buf());
              t.add(atoms(self).bytes(text));
              literal = t;
              break matched;
            }
            case TypeDataKind.Intrinsic:
              if (data2.it.value === Intrinsic.Null) {
                literal = Buf.ofText("null");
                break matched;
              }
              if (data2.it.value === Intrinsic.Undefined) {
                literal = Buf.ofText("undefined");
                break matched;
              }
              break;
          }
          literal = null;
          break matched;
        }
        literal = Buf.of(atoms(self).bytes(value));
        break matched;
      }
      const name = numberName(self, floatOf(bits));
      literal = Buf.of(atoms(self).bytes(name));
    }
    const next = atoms(self).bytes(texts[i + 1]);
    if (literal !== null) {
      const last = newTexts.length - 1;
      if (newTexts.length === 0) unreachable();
      const lastNewText = newTexts.room[last];
      lastNewText.add(literal.bytes());
      lastNewText.add(next);
    } else {
      const tyData = data(self, ty);
      if (tyData.it.kind === TypeDataKind.Template) {
        const innerTexts = tyData.it.texts;
        const innerTypes = tyData.it.types;
        const last = newTexts.length - 1;
        if (newTexts.length === 0) unreachable();
        newTexts.room[last].add(atoms(self).bytes(innerTexts[0]));
        for (let j = 0; j < innerTypes.length; j++) {
          const t = innerTypes[j];
          newTypes.push(t);
          newTexts.push(Buf.of(atoms(self).bytes(innerTexts[j + 1])));
        }
        const newTextsLast = newTexts.length - 1;
        if (newTexts.length === 0) unreachable();
        newTexts.room[newTextsLast].add(next);
      } else if (isGenericIndexType(self, ty) || isPatternLiteralPlaceholder(self, ty)) {
        newTypes.push(ty);
        newTexts.push(Buf.of(next));
      } else {
        // With anything else in it, like a symbol or an object, the result is just `string`.
        return TYPE_ID_STRING;
      }
    }
  }
  for (const text of newTexts.all()) combineSurrogatePairs(text);
  if (newTypes.length === 0) return stringLiteral(self, atoms(self).intern(newTexts.room[0].bytes()), false);
  if (newTexts.all().every(x => x.length === 0)) {
    if (newTypes.all().every(x => x === TYPE_ID_STRING)) return TYPE_ID_STRING;
    // `${Uppercase<string>}` is `Uppercase<string>`.
    if (newTypes.length === 1) {
      const ty = newTypes.room[0];
      if (isPatternLiteral(self, ty)) return ty;
    }
  }
  const bufs = newTexts.all();
  const count = bufs.length;
  const list = pinned(roomy<u32>(count));
  for (const buf of bufs) list.push(atoms(self).intern(buf.bytes()));
  return intern(self, new Held({ kind: TypeDataKind.Template, texts: list.all(), types: check_List<TypeId>(self, newTypes.all()) }));
}

/** `applyStringMapping` */
function mapText(self: Checker, kind: StringMappingKind, value: SemaAtom): SemaAtom {
  const mapped = pinned(new Buf());
  // A lone surrogate (three bytes that aren't valid UTF-8) has no case.
  const iterator: Pinned<Utf8Chunks> = new Utf8Chunks(atoms(self).bytes(value));
  let count = 0;
  for (let chunk = iterator.next(); chunk !== null; chunk = iterator.next()) {
    const i = count++;
    const text = latin1(chunk.valid);
    const chars = new Pulled<u32>(
      [],
      (function* (): Generator<u32> {
        for (let next: usize = 0; next < text.length;) {
          const found = charIn(text, next);
          next = next + found[1];
          yield found[0];
        }
      })(),
    );
    // The tail of `text` that's copied unchanged.
    const first: u32 | null = chars.has() ? chars.take() : null;
    let rest: string;
    if (kind === StringMappingKind.Uppercase) {
      for (let next: usize = 0; next < text.length;) {
        const found = charIn(text, next);
        next = next + found[1];
        const c = found[0];
        let isUnmapped = isCasedSinceUnicode16(c);
        if (!isUnmapped) {
          const ref: Gc<Ref<Lasting<u32[]>>> = new Ref<Lasting<u32[]>>(toUppercaseChar(c));
          let holds: boolean = false;
          for (;;) {
            const left = ref.value;
            if (left.length === 0) break;
            ref.value = subarray(left, 1);
            if (isCasedSinceUnicode16(left[0])) {
              holds = true;
              break;
            }
          }
          isUnmapped = holds;
        }
        const left = toUppercaseChar(c);
        const all: Lasting<u32[]> = isUnmapped ? [c] : [];
        for (const item of left) {
          if (isUnmapped) continue;
          const room = zeros(4);
          const length = storeWtf8(room, item);
          mapped.addText(latin1(room.subarray(0, length)));
        }
        for (const item of all) {
          const room = zeros(4);
          const length = storeWtf8(room, item);
          mapped.addText(latin1(room.subarray(0, length)));
        }
      }
      rest = "";
    } else if (kind === StringMappingKind.Lowercase) {
      // Lowercased a word at a time rather than a character at a time, because a sigma at
      // the end of a word has its own form. An unassigned character ends a word.
      let word: usize = 0;
      for (let next: usize = 0; next < text.length;) {
        const at = next;
        const found = charIn(text, at);
        next = at + found[1];
        const unmapped = found[0];
        if (isCasedSinceUnicode16(unmapped)) {
          const lower = inCase(text.slice(word, at), false);
          for (let next: usize = 0; next < lower.length;) {
            const char = charIn(lower, next);
            next = next + char[1];
            const c = char[0];
            const room = zeros(4);
            const length = storeWtf8(room, c);
            mapped.addText(latin1(room.subarray(0, length)));
          }
          for (const item of [unmapped] as const) {
            const room = zeros(4);
            const length = storeWtf8(room, item);
            mapped.addText(latin1(room.subarray(0, length)));
          }
          word = at + lenUtf8Char(unmapped);
        }
      }
      const text2 = inCase(text.slice(word), false);
      for (let next: usize = 0; next < text2.length;) {
        const found = charIn(text2, next);
        next = next + found[1];
        const c = found[0];
        const room = zeros(4);
        const length = storeWtf8(room, c);
        mapped.addText(latin1(room.subarray(0, length)));
      }
      rest = "";
    } else if (kind === StringMappingKind.Capitalize && first !== null && i === 0) {
      let isUnmapped = isCasedSinceUnicode16(first);
      if (!isUnmapped) {
        const ref: Gc<Ref<Lasting<u32[]>>> = new Ref<Lasting<u32[]>>(toUppercaseChar(first));
        let found: boolean = false;
        for (;;) {
          const left = ref.value;
          if (left.length === 0) break;
          ref.value = subarray(left, 1);
          if (isCasedSinceUnicode16(left[0])) {
            found = true;
            break;
          }
        }
        isUnmapped = found;
      }
      const left = toUppercaseChar(first);
      const all: Lasting<u32[]> = isUnmapped ? [first] : [];
      for (const item of left) {
        if (isUnmapped) continue;
        const room = zeros(4);
        const length = storeWtf8(room, item);
        mapped.addText(latin1(room.subarray(0, length)));
      }
      for (const item of all) {
        const room = zeros(4);
        const length = storeWtf8(room, item);
        mapped.addText(latin1(room.subarray(0, length)));
      }
      rest = textOf(chars.rest());
    } else if (kind === StringMappingKind.Uncapitalize && first !== null && i === 0) {
      const isUnmapped = isCasedSinceUnicode16(first);
      const left = toLowercaseChar(first);
      const all: Lasting<u32[]> = isUnmapped ? [first] : [];
      for (const item of left) {
        if (isUnmapped) continue;
        const room = zeros(4);
        const length = storeWtf8(room, item);
        mapped.addText(latin1(room.subarray(0, length)));
      }
      for (const item of all) {
        const room = zeros(4);
        const length = storeWtf8(room, item);
        mapped.addText(latin1(room.subarray(0, length)));
      }
      rest = textOf(chars.rest());
    } else {
      rest = text;
    }
    mapped.addText(rest);
    mapped.add(chunk.invalid);
  }
  return atoms(self).intern(mapped.bytes());
}

/** `getStringMappingType` */
export function stringMapping(self: Checker, kind: StringMappingKind, ty: TypeId): TypeId {
  const it = data(self, ty).it;
  let value: SemaAtom;
  arm2: {
    arm: {
      switch (it.kind) {
        case TypeDataKind.Union:
          return mapType(self, ty, (c, m) => stringMapping(c, kind, m));
        case TypeDataKind.Intrinsic:
          switch (it.value) {
            case Intrinsic.Never:
            case Intrinsic.SilentNever:
            case Intrinsic.UnreachableNever:
            case Intrinsic.ImplicitNever:
            case Intrinsic.UniqueLiteral:
            case Intrinsic.Unresolved:
              return ty;
            case Intrinsic.Any:
            case Intrinsic.Error:
            case Intrinsic.Auto:
            case Intrinsic.IntrinsicMarker:
            case Intrinsic.Wildcard:
            case Intrinsic.NonInferrableAny:
            case Intrinsic.String:
              break arm2;
          }
          break;
        case TypeDataKind.StringLit:
          value = it.value;
          break arm;
        case TypeDataKind.EnumLit:
          if (it.value.kind === EnumValueKind.String) {
            value = it.value.value;
            break arm;
          }
          break;
        case TypeDataKind.Template: {
          const texts = it.texts;
          const types = it.types;
          // `applyTemplateStringMapping`: a mapping of all letters applies to every part, and a
          // mapping of the first letter only to the first part.
          const texts2 = pinned(vecCopied(texts));
          const types2 = pinned(vecCopied(types));
          if (kind === StringMappingKind.Uppercase || kind === StringMappingKind.Lowercase) {
            const all = texts2.all();
            for (let i = 0; i < all.length; i++) {
              const next = mapText(self, kind, all[i]);
              all[i] = next;
            }
            const all2 = types2.all();
            for (let i = 0; i < all2.length; i++) {
              const next = stringMapping(self, kind, all2[i]);
              all2[i] = next;
            }
          } else if (texts2.room[0] !== empty) {
            const next = mapText(self, kind, texts2.room[0]);
            texts2.room[0] = next;
          } else {
            const next = stringMapping(self, kind, types2.room[0]);
            types2.room[0] = next;
          }
          return templateType(self, texts2.all(), types2.all());
        }
        case TypeDataKind.StringMapping: {
          const same = it.what;
          if (same === kind) return ty;
          break arm2;
        }
        case TypeDataKind.UnresolvedName:
          break arm2;
      }
      if (isGenericIndexType(self, ty)) return intern(self, new Held({ kind: TypeDataKind.StringMapping, what: kind, ty }));
      if (isPatternLiteralPlaceholder(self, ty)) {
        // A number is mapped as its string form.
        const inner = templateType(self, [empty, empty], [ty]);
        return intern(self, new Held({ kind: TypeDataKind.StringMapping, what: kind, ty: inner }));
      }
      // The mapping is idempotent.
      return ty;
    }
    // `TypeFlagsStringLiteral`, which a string enum member has too. The result is a plain string literal.
    const mapped = mapText(self, kind, value);
    return stringLiteral(self, mapped, false);
  }
  return intern(self, new Held({ kind: TypeDataKind.StringMapping, what: kind, ty }));
}

/**
 * `CombineSurrogatePairs`: a lone high surrogate immediately before a lone low one combines with
 * it into one character. Each is three bytes (`EncodeJSStringRune`).
 */
export function combineSurrogatePairs(text: Pinned<Buf>): void {
  let from: usize = 0;
  while (from + 6 <= text.length) {
    const x = cut(text.room, from, from + 6);
    if (!(
      x.length === 6 &&
      x[0] === 237 &&
      x[1] >= 160 &&
      x[1] <= 175 &&
      x[2] >= 128 &&
      x[2] <= 191 &&
      x[3] === 237 &&
      x[4] >= 176 &&
      x[4] <= 191 &&
      x[5] >= 128 &&
      x[5] <= 191
    )) {
      from++;
      continue;
    }
    const h = x[1];
    const h2 = x[2];
    const l = x[4];
    const l2 = x[5];
    const high = ((h & 15) << 6) | (h2 & 63);
    const low = ((l & 15) << 6) | (l2 & 63);
    const ch_ = fromU32(0x10000 + ((high << 10) | low)) ?? 65533;
    const to = from + 6;
    const room = zeros(4);
    const length = storeWtf8(room, ch_);
    const text2 = latin1(room.subarray(0, length));
    const all = pinned(new Buf());
    all.reserve(text2.length);
    for (let i = 0; i < text2.length; i++) all.push(text2.charCodeAt(i));
    text.splice(from, to, all);
    from += 4;
  }
}

/** `getModifiersTypeFromMappedType`, as `Checker.mappedKeyTypes` returns it. */
const enum ModifiersKind {
  /** As an object, with its members. */
  Object,
  /**
   * A union whose properties aren't what the mapped type iterates over, as in `Pick<A | B, "id">`.
   * Creating a union property resolves the types of the properties it combines, so only the properties
   * requested by name may be created. Example: `interface B { id: string; shape?: keyof typeof shapes }`,
   * with a `Pick<A | B, "id">` in the initializer of `shapes`.
   */
  Union,
}
type Modifiers =
  | { readonly kind: ModifiersKind.Object; readonly first: TypeId; readonly second: Members }
  | { readonly kind: ModifiersKind.Union; readonly value: TypeId };
