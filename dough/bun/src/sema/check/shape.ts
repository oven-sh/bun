"use on demand";
"use among threads";
import { Buf, concat, orderOfBytes, zeros } from "../../../rust/buf.ts";
import { type Bytes, bytesNear, cut, isText } from "../../../rust/bytes.ts";
import { Ref, USIZE_MAX, holdsFor, isSomeAnd, orderOf, unreachable } from "../../../rust/core.ts";
import { i32OfFloat, nextPowerOfTwo, usizeOf, usizeOfInt } from "../../../rust/integers.ts";
import {
  ThrownUsize,
  allFrom,
  anyFrom,
  at2,
  at3,
  both,
  either,
  lastPositionFrom,
  positionFrom,
  with2,
  with3,
} from "../../../rust/lists.ts";
import { type One, defined, expose, exposedAt, madeUpFor, oneOf, serialIn } from "../../../rust/pointers.ts";
import { Records } from "../../../rust/records.ts";
import {
  Vec,
  filled,
  isSameList,
  mappedList,
  pinned,
  reversePart,
  roomy,
  rotate,
  searchBy,
  sortPart,
  vecCopied,
  vecOf,
} from "../../../rust/vec.ts";
import { Wide } from "../../../rust/wide.ts";
import { bitOf, bitsOf, ch, floatOf, int, letters, subarray, u64, wrapU64 } from "dough";
import {
  FactsOfName,
  GET_INDEX_TYPE_EX_TABLE,
  accessorOfLiteral,
  areFactsUsable,
  buildObjectLiteralShape,
  checkCrossProductUnion,
  checkerUnion,
  checkerWidened,
  classSym,
  containsType,
  factsForSiblings,
  filter,
  flagsOfLiteralMember,
  fnIdToNode,
  getDeclaringConstructor,
  getSymbolFlagsEx,
  getWidenedType,
  hasNamedUnions,
  implicitAnyOfEmptyLiteral,
  instantiationOfPropWithFacts,
  intersection,
  isAssignableToKind,
  isEmptyArrayLiteralType,
  isPatternLiteral,
  isValidSpreadType,
  mayReuseForSiblings,
  nameOfLiteralMember,
  nullWidening,
  reportErrorsFromWidening,
  resolveIdentifier,
  returnTypeOfFn,
  returnTypeOfFnUncached,
  siblingAccessor,
  thisContainer,
  typeNodeOfDeclaration,
  typeOfDeclarationInitializer,
  typeOfExpr,
  typeOfFirstParameter,
  typeOfLiteralProp,
  typeOfPropWithFacts,
  typeOfSymbol,
  unionReduced,
  widenLiteralForContext,
  widenedTypeOfLiteralMember,
  withFlowLoopsVisible,
} from "../../ahead.ts";
import { arenaBoxEmpty, arenaBoxFromIterIn, arenaBoxFrom_134 } from "../../bun-alloc/index.ts";
import { applyPermutationInPlace, identity, sortIndices } from "../../collections/index-sort.ts";
import { arenaBoxDefault, propSourceAndMapperIdAndPropFlagsHash } from "../../common/answers.ts";
import { OfSymAndPropFlags, OfTypesTypeIdAndMapperId, OfUsizeAndU64 } from "../../common/manuals.ts";
import { ThrownU32 } from "../../common/records.ts";
import "../../common/traits.ts";
import { vecFromIterIn, vecFromIterIn2 } from "../../model/alloc.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { Rc } from "../../model/alloc/rcs/rc.ts";
import { Held } from "../../model/held.ts";
import { type FxHasher, fxBuildHasherBuildHasher } from "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { HashSet, IntoIter } from "../../model/std/collections/hash/set.ts";
import {
  ATOM_NONE,
  KNOWN_Array,
  KNOWN_BigInt,
  KNOWN_Boolean,
  KNOWN_Function,
  KNOWN_Number,
  KNOWN_String,
  KNOWN_Symbol,
  KNOWN_default,
  KNOWN_get,
  KNOWN_set,
  KNOWN_value,
  OfU32,
  ReadonlyArray,
  type SemaAtom,
  args,
  assignment_declaration,
  computed,
  empty,
  isReservedMemberName,
  length as atomLength,
  numberToString,
  prototype,
  writable as atomWritable,
  writtenName as atomWrittenName,
} from "../atom.ts";
import {
  ClassOwnerKind,
  type Decl,
  DeclKind,
  FnOwnerKind,
  JsDeclarationKindTag,
  MemberOwnerKind,
  ParentKind,
  SYM_FLAGS_ACCESSOR,
  SYM_FLAGS_ASSIGNMENT,
  SYM_FLAGS_BLOCK_SCOPED_VARIABLE,
  SYM_FLAGS_CLASS,
  SYM_FLAGS_CONST,
  SYM_FLAGS_ENUM,
  SYM_FLAGS_ENUM_MEMBER,
  SYM_FLAGS_FUNCTION,
  SYM_FLAGS_FUNCTION_SCOPED_VARIABLE,
  SYM_FLAGS_GET_ACCESSOR,
  SYM_FLAGS_INTERFACE,
  SYM_FLAGS_MODULE,
  SYM_FLAGS_OBJECT_LITERAL,
  SYM_FLAGS_PROPERTY,
  SYM_FLAGS_SET_ACCESSOR,
  SYM_FLAGS_VALUE,
  SYM_FLAGS_VALUE_MODULE,
  SYM_FLAGS_VARIABLE,
  type ScopeId,
  ScopeKindTag,
  type SymFlags,
  type SymbolId,
  assignmentDeclarationKind,
  declMembersOfClassOrInterface,
  declNamePosOfClassOrInterface,
  equalsDecl,
  equalsMemberOwner,
  equalsParent,
  getValueOfDecl,
  scopeIdIsSome,
  symbolIdIsNone,
  symbolIdIsSome,
  tableIdIsNone,
  tableIdIsSome,
} from "../bind/index.ts";
import { checkerOrigin, withoutAliasOfReference } from "./alias.ts";
import {
  baseOfInterfaceWithoutBunTypes,
  checkerIsInCompileBuild,
  followsUntypedVariables,
  isDeadExpression,
  lacksBunTypes,
  moduleOptions,
} from "./aot/compiled-file.ts";
import { hasCostlyBaseConstraint } from "./aot/type-shape/recursive-conditionals.ts";
import { singleCallSignature } from "./call.ts";
import { checkComputedPropertyName } from "./check-source-file.ts";
import { inheritFromPlainClasses, propertyOfUnlistedClass, resolvesNoMembers } from "./class-members-by-name.ts";
import { apparentTypeOfIntersectionType, contextualType } from "./context.ts";
import {
  checkTypeArgumentCount,
  checkerMapsThisOnly,
  constraintFromTypeParam,
  constraintOfTypeParam,
  declaredType,
  defaultOfTypeParam,
  fillSigTypeArgsAs,
  fillTypeArgsAs,
  identityMapper,
  identityMapperForFns,
  localTypeParamsOfSymbol,
  minArgs,
  outerTypeParamsOfSymbol,
  paramTypeAt,
  resolveTypeReferenceName,
  sigDecl,
  sigOfConstructor,
  sigOfDeclaration,
  sigOfFn,
  sigParams,
  sigParamsUpTo,
  sigPredicate,
  sigReturn,
  sigThisType,
  sigTypeParams,
  typeArgumentsFromNode,
  typeFromNode,
  typeParamsOfSymbol,
  typeReferenceOfNode,
  typesFromNodes,
} from "./decl.ts";
import { errorRangeOfDeclaration, filesLocOfDeclaration, spanOfParenthesizedExpr, startInsideParentheses } from "./errors.ts";
import {
  elaborateNeverIntersection,
  getDeclarationModifierFlagsFromSymbolEx,
  orderOfProperty,
  reducedApparentType,
  reducedApparentTypeOfOther,
} from "./errors-access.ts";
import { minTypeArgumentCount } from "./errors-call.ts";
import { isSettledBase, isValidBaseType } from "./errors-classes.ts";
import { isCheckJs, reportsSemanticErrors } from "./errors-js.ts";
import { checkTargetOfAliasSymbol } from "./errors-modules.ts";
import { isThisless as errorsUnusedIsThisless, isThislessType } from "./errors-unused.ts";
import { capturesSuggestions, sourceText } from "./explain.ts";
import { parameterNameAtPosition, spanOfTypeParameterDeclaration, whyNeverIntersection } from "./explain-relation.ts";
import type { Checker } from "./flow.ts";
import {
  type Query,
  QueryKind,
  type Scope,
  arrayAs,
  arrayElement,
  arrayOf,
  atoms as check_Atoms,
  beginScope,
  cacheProvisionally,
  checkerBound,
  checkerFlags,
  checkerHir,
  checkerIsBoolean,
  checkerTypes,
  closeCycle,
  closeCycleAbove,
  currentNode,
  cycleResult,
  data as check_Data,
  endScope,
  endScopeAs,
  endScopeByCounters,
  enter,
  equalsQuery,
  everyType,
  globalTypeOfArity,
  globalTypeSymbol,
  hasAnyFlag,
  hasTypeVariables,
  incompleteFlowResult,
  intern,
  internKey,
  isAny,
  isArrayOrTuple,
  isDeferred as check_IsDeferred,
  isErrorType,
  isGlobalRef,
  isInFlight as check_IsInFlight,
  isNullish,
  isNumberLike,
  isObjectType,
  isPrimitive,
  isResolving,
  isStackLow,
  isStringLike,
  isSymbolLike,
  isTuple,
  isTypeVariable,
  isUnion,
  leave,
  list as check_List,
  markTaintedByPatternFrom,
  markTaintedFrom,
  nonCacheableMark,
  noteMembersInPlace,
  noteMembersInPlaceOf,
  noteMembersInPlaceReadAbove,
  noteStateWasRead,
  numberLiteral,
  optionalProperty,
  parts as check_Parts,
  provisional,
  querySyntax,
  regular,
  removeMissingOrUndefinedType,
  removeMissingType,
  restoreDropsReported,
  restoreTainted,
  saveDropsReported,
  saveTainted,
  storedInCycleSince,
  stringLiteral,
  synth,
  treesOfAnyFile,
  waitsForLastRound,
  widenLiteral,
  withMissing,
} from "./index.ts";
import { buildReverseMappedShape, elementTypeOfSlice, typeOfReverseMappedProp } from "./infer.ts";
import {
  type PropInstantiation,
  assignResolvedTypeOfInstantiatedSymbol,
  compose,
  composeForMember,
  countInstantiationOfTupleBaseType,
  hasLinksOfInstantiatedSymbols,
  instantiate,
  instantiateList,
  instantiateProp,
  instantiateSig,
  linkOfInstantiatedSymbol,
  mapMapperForMember,
  mapperFrom,
  mapsToDeepReferences,
  normalizedTuple,
  propInstantiationApplyTo,
  propInstantiationMakes,
  propInstantiationYieldsSamePropAs,
  typeOfInstantiatedSymbol,
} from "./instantiate.ts";
import {
  declarationsOfMember,
  isLateBound,
  isLateBoundByAnotherCall,
  lateBoundMembers,
  mergedSymbolOfProperty,
  resolvedExportOfAlias,
} from "./late-bound.ts";
import {
  buildMappedShape,
  composeMapperOfProp,
  composedMapperOfProp,
  constraintOfConditional,
  forgetSeparateKey,
  getIndexTypeForMappedType,
  indexedAccess,
  indexedAccessFlagged,
  isGeneric,
  isGenericMappedType,
  isGenericObjectType,
  keyTypeOfProp,
  mappedConstraint,
  mappedDecl,
  mappedModifiersSource,
  mapperOfProp,
  nameTypeOfCopy,
  stringMapping,
  substituteIndexedMapped,
  templateType,
  typeOfMappedProp,
  unionAsObject,
  unionIndexInfos,
} from "./mapped.ts";
import { nameOfAssignmentDeclaration, propToString, symbolOfMemberOwner, typeToStringWithGenericArrays } from "./print.ts";
import { ThrownClassIdAndBool, ThrownTaskOpen } from "./records.ts";
import {
  TERNARY_FALSE,
  TERNARY_TRUE,
  type Ternary,
  apparentTypeOfMapped,
  baseConstraintOf,
  checkerSimplified,
  declaringClassOfSymbol,
  fixedLength,
  hasEffectiveRestParameter,
  isAssignable,
  isEmptyAnonymousObjectType,
  isEmptyObjectType,
  isGenericTupleType,
  isIdentical,
  isInstantiable,
  isIntersection,
  isObjectKind,
  isSameUninstantiatedMember,
  isSubtype,
  isUninstantiatedMember,
  mappedOrigin,
  minArgumentCountForComparison,
  parameterCount,
  plainGlobalRef,
  propertyInType,
  recursionIdentity,
  reducedApparentTypeAsObject,
  sigParamsForComparison,
  ternaryBitand,
  ternaryBitandAssign,
  ternaryHolds,
  ternaryOf,
  withOwnTypeParams,
} from "./relate.ts";
import { HAS_REGULAR_TYPE, isEveryTypeOfKind, isKind, isMappedType, isPlainObjectType, isSomeTypeOfKind } from "./shortcuts.ts";
import type { SiblingIntersections } from "./sibling-intersections.ts";
import {
  type Arg,
  ArgKind,
  type Reported,
  addDiagnostic,
  addDiagnosticOf,
  addErrorOrSuggestion,
  errorAt,
  isReportedInTimeOnRequest,
  newDiagnostic,
  newDiagnosticChain,
} from "./sink.ts";
import {
  endInsideParentheses,
  endOfClass,
  endOfMemberName,
  endOfNameAt,
  endOfParam,
  endOfTokenBefore,
  endOfTypeNode,
  errorRangeOfClass,
  startOfErrorRange,
} from "./spans.ts";
import { type Stored, newStored, storedHeldBack, storedSince } from "./task.ts";
import { unionProperty, unionPropertyEx } from "./union-property.ts";
import {
  type Constituent,
  findSharedNames,
  instantiateConstituent,
  isOwnPropertyOfIntersection,
  leaveUnlisted,
  listProperties,
  listUnlistedIntersection,
  mayStayUnlisted,
  membersForAName,
  noteNamesOfConstituents,
  propertyOfUnlistedIntersection,
} from "./unlisted-intersections.ts";
import {
  type ClassId,
  type ExprId,
  ExprKindTag,
  FLAGS_ABSTRACT,
  FLAGS_ACCESSOR,
  FLAGS_AMBIENT,
  FLAGS_CONST,
  FLAGS_OPTIONAL,
  FLAGS_PARAMETER_PROPERTY,
  FLAGS_PRIVATE,
  FLAGS_PROTECTED,
  FLAGS_READONLY,
  FLAGS_REPARSED,
  FLAGS_STATIC,
  FileKind,
  type Flags,
  FnBodyKind,
  type FnId,
  FnKind,
  JsDocTypeOwnerKind,
  type Member,
  type MemberId,
  MemberKind,
  ModuleNameKind,
  type PatId,
  PatKindTag,
  type PropId,
  type PropKey,
  PropKeyKind,
  PropKind,
  type Span,
  StmtKindTag,
  TYPE_NODE_ID_NONE,
  ThrownClassId,
  type TypeNodeId,
  TypeNodeKindTag,
  type TypeParamId,
  UnOp,
  VarKind,
  equalsPropKey,
  exprIdCmp,
  exprIdFrom,
  exprIdIsNone,
  exprIdIsSome,
  fileInFindModifier,
  fileInJsdocModifiersOf,
  fileInJsdocType,
  fnIdIsSome,
  hasBody,
  isDynamicName,
  isEntityNameExpression,
  isParenthesized,
  isStringOrNumericLiteralLike,
  memberIdFrom,
  paramIdFrom,
  propIdFrom,
  propKeyName,
  stmtIdIsNone,
  stmtIdIsSome,
  typeNodeIdFrom,
  typeNodeIdIsNone,
  typeNodeIdIsSome,
} from "../hir.ts";
import { fileInCheckedKind } from "../hir/expr-flags.ts";
import "../local.ts";
import {
  Kind,
  NODE_NONE,
  type Node,
  NodeDataKind,
  declToNode,
  exprIdToNode,
  kindIsClassLike,
  kindIsFunctionLike,
  nodeIsNone,
} from "../node.ts";
import { type FileId, OfSym, Sym, fileIdCmp, symCmp } from "../program.ts";
import type { Handle } from "../table.ts";
import {
  BIGINT_LIKE,
  BIGINT_LITERAL,
  BOOLEAN,
  BOOLEAN_LIKE,
  ELEM_FLAGS_OPTIONAL,
  ELEM_FLAGS_REQUIRED,
  ELEM_FLAGS_VARIADIC,
  ENUM,
  ES_SYMBOL_LIKE,
  EnumValueKind,
  FIRST_REQUEST_NONE,
  INDEX,
  INDEXED_ACCESS,
  INSTANTIABLE_NON_PRIMITIVE,
  type IndexComponent,
  IndexComponentKind,
  IndexInfo,
  InstantiationClass,
  Intrinsic,
  type IsBound,
  LABELED_DECLARATION_NONE,
  Listed,
  Literalness,
  MAPPER_ID_IDENTITY,
  type MapperId,
  MarkerKind,
  NULLABLE,
  NUMBER_LIKE,
  NUMBER_LITERAL,
  OBJECT,
  OBJECT_FLAGS_CONTAINS_OBJECT_OR_ARRAY_LITERAL,
  OBJECT_FLAGS_CONTAINS_WIDENING_TYPE,
  OBJECT_FLAGS_COULD_CONTAIN_TYPE_VARIABLES,
  OBJECT_FLAGS_HAS_ONLY_OWN_APPARENT_TYPES,
  OBJECT_FLAGS_HAS_OTHER_INSTANTIATION,
  OBJECT_FLAGS_MAY_BE_REDUCED,
  OBJECT_FLAGS_NON_INFERRABLE_TYPE,
  type ObjectFlags,
  ObjectLiteralCheckKind,
  OfSigId,
  OfTypesTypeId,
  type Origin,
  OriginKind,
  PROP_FLAGS_ABSTRACT,
  PROP_FLAGS_ACCESSOR,
  PROP_FLAGS_DECLARED_IN_LITERAL,
  PROP_FLAGS_HAS_DEEP_MAPPER,
  PROP_FLAGS_JSX_CHILDREN,
  PROP_FLAGS_METHOD,
  PROP_FLAGS_OF_INHERITANCE,
  PROP_FLAGS_OPTIONAL,
  PROP_FLAGS_PRIVATE,
  PROP_FLAGS_PROTECTED,
  PROP_FLAGS_READONLY,
  PROP_FLAGS_READ_PARTIAL,
  PROP_FLAGS_REGULAR,
  PROP_FLAGS_STRING_NAME,
  PROP_FLAGS_THISLESS,
  PROP_FLAGS_WIDEN,
  PROP_FLAGS_WITHOUT_OPTIONALITY,
  PROP_FLAGS_WRITE_ONLY,
  PROP_FLAGS_WRITE_PARTIAL,
  Prop,
  type PropFlags,
  type PropSource,
  PropSourceKind,
  STRING_LIKE,
  STRING_LITERAL,
  STRING_MAPPING,
  SUBSTITUTION,
  Shape,
  SigDataKind,
  type SigId,
  SigParam,
  SynthSig,
  TEMPLATE_LITERAL,
  TF_INTERSECTION,
  TF_UNION,
  TYPE_ID_ANY,
  TYPE_ID_BLANK,
  TYPE_ID_EMPTY_OBJECT,
  TYPE_ID_ERROR,
  TYPE_ID_FALSE,
  TYPE_ID_FRESH_FALSE,
  TYPE_ID_NEVER,
  TYPE_ID_NUMBER,
  TYPE_ID_OBJECT,
  TYPE_ID_STRING,
  TYPE_ID_SYMBOL,
  TYPE_ID_UNDEFINED,
  TYPE_ID_UNIQUE_LITERAL,
  TYPE_ID_UNKNOWN,
  TYPE_ID_VOID,
  TYPE_PARAMETER,
  ThrownTypesTypeId,
  TypeDataKind,
  type TypeId,
  TypeKeyKind,
  UnionOriginKind,
  type UniqueSymbolDeclaration,
  UniqueSymbolDeclarationKind,
  elemFlagsWithLabel,
  equalsOrigin,
  equalsPropSource,
  literalnessIsOfExpression,
  mapperIdVisit,
  propSourceCloneIn,
  typeArgumentsActual,
  typeIdIsLocal,
  typeIdIsNever,
  typeIdIsUndefined,
  withFirstOfPropSource,
} from "../types.ts";
import {
  BitsOfWord,
  type List,
  type ListIter,
  ListKind,
  fxHash,
  isListed,
  listDefault,
  listDeref,
  listEq,
  listIntoIter,
  listIntoVec,
  positionSetInsert,
  positionSetReset,
  sharedSortByKey,
} from "../util.ts";
import { RoomOnLoan } from "../../../rust/scraps.ts";

const MADE_UP_2: Gc<Map<usize, Pinned<Prop>>> = new Map<usize, Pinned<Prop>>();

/** `thisAssignmentDeclarationKind`, with its location. */
export const enum ThisAssignmentDeclarationKind {
  None,
  Typed,
  Constructor,
  Method,
}
export type ThisAssignmentDeclaration =
  | { readonly kind: ThisAssignmentDeclarationKind.None }
  | { readonly kind: ThisAssignmentDeclarationKind.Typed; readonly value: TypeNodeId }
  | { readonly kind: ThisAssignmentDeclarationKind.Constructor; readonly value: FnId }
  | { readonly kind: ThisAssignmentDeclarationKind.Method };

/** A property declaration without a type annotation. */
export const enum UntypedPropertyKind {
  Member,
  /** `f.name = value`, `this.name = value`, or `Object.defineProperty(f, "name", descriptor)`. */
  Assignment,
}
export type UntypedProperty =
  | { readonly kind: UntypedPropertyKind.Member; readonly value: MemberId }
  | { readonly kind: UntypedPropertyKind.Assignment; readonly value: ExprId };

/**
 * Hash index from name to position in a property list. Only used for more than `FEW` properties.
 * Shorter lists are scanned linearly. `P` is the storage: arena memory for the index stored with a
 * shape, a box for a `Builder`'s index.
 */
class NamesArenaBoxU32s implements Value {
  constructor(
    /**
     * Each slot is 0 or a property's position plus one. The length is a power of two, at least
     * twice the number of properties.
     */
    readonly slots: Lasting<u32[]>,
  ) {}

  static default(): NamesArenaBoxU32s {
    return new NamesArenaBoxU32s(arenaBoxDefault());
  }

  /** The flag is `addAll`'s result, or `true` for a list too short to have an index. */
  static of(props: Lasting<Pinned<Prop>[]>): [NamesArenaBoxU32s, boolean] {
    if (props.length <= FEW) return [NamesArenaBoxU32s.default(), true];
    const count = nextPowerOfTwo(props.length * 2);
    const count2 = count;
    const list = pinned(roomy<u32>(count2));
    for (let i = 0; i < count; i++) list.push(0);
    let names: NamesArenaBoxU32s = new NamesArenaBoxU32s(list.all());
    const ref = new Ref<NamesArenaBoxU32s>(names);
    const areDistinct = namesAddAll(ref, props);
    names = ref.value;
    return [names, areDistinct];
  }

  firstSlot(name: SemaAtom): usize {
    "use inline";
    return int(wrapU64(u64(name) * 0x9e3779b97f4a7c15n) >> 32n) & (this.slots.length - 1);
  }

  /**
   * The position of the first property in `props` named `name`. All of `props` must have been
   * added.
   */
  find(props: Lasting<Pinned<Prop>[]>, name: SemaAtom): usize | null {
    "use inline";
    let slot: usize = this.firstSlot(name);
    for (;;) {
      const slot2 = this.slots[slot];
      if (slot2 < 1) return null;
      const at = slot2 - 1;
      if (props[at].name === name) return at;
      slot = (slot + 1) & (this.slots.length - 1);
    }
  }
}

/**
 * Hash index from name to position in a property list. Only used for more than `FEW` properties.
 * Shorter lists are scanned linearly. `P` is the storage: arena memory for the index stored with a
 * shape, a box for a `Builder`'s index.
 */
class NamesBoxU32s implements Value {
  constructor(
    /**
     * Each slot is 0 or a property's position plus one. The length is a power of two, at least
     * twice the number of properties.
     */
    public slots: Lasting<u32[]>,
  ) {}

  moved(): NamesBoxU32s {
    return new NamesBoxU32s(this.slots);
  }

  become(this: Pinned<NamesBoxU32s>, other: NamesBoxU32s): void {
    this.slots = other.slots;
  }

  static default(): NamesBoxU32s {
    return new NamesBoxU32s(arenaBoxDefault());
  }

  static withCapacity(count: usize): NamesBoxU32s {
    "use inline";
    return new NamesBoxU32s(vecOf(filled<u32>(nextPowerOfTwo(count * 2), 0)).all());
  }

  firstSlot(this: Pinned<NamesBoxU32s>, name: SemaAtom): usize {
    "use inline";
    return int(wrapU64(u64(name) * 0x9e3779b97f4a7c15n) >> 32n) & (this.slots.length - 1);
  }

  /**
   * The position of the first property in `props` named `name`. All of `props` must have been
   * added.
   */
  find(this: Pinned<NamesBoxU32s>, props: Lasting<Pinned<Prop>[]>, name: SemaAtom): usize | null {
    "use inline";
    let slot: usize = this.firstSlot(name);
    for (;;) {
      const slot2 = this.slots[slot];
      if (slot2 < 1) return null;
      const at = slot2 - 1;
      if (props[at].name === name) return at;
      slot = (slot + 1) & (this.slots.length - 1);
    }
  }

  /**
   * Adds `props[at]`. Returns `false` without adding it if a property with its name already
   * exists.
   */
  add(this: Pinned<NamesBoxU32s>, props: Lasting<Pinned<Prop>[]>, at: usize): boolean {
    const name = props[at].name;
    let slot: usize = this.firstSlot(name);
    for (;;) {
      const slot2 = this.slots[slot];
      if (slot2 < 1) break;
      if (props[slot2 - 1].name === name) return false;
      slot = (slot + 1) & (this.slots.length - 1);
    }
    this.slots[slot] = ((at >>> 0) + 1) >>> 0;
    return true;
  }

  /** Returns `false` if two of `props` have the same name. */
  addAll(this: Pinned<NamesBoxU32s>, props: Lasting<Pinned<Prop>[]>): boolean {
    "use inline";
    let areDistinct: boolean = true;
    const end = props.length;
    for (let at = 0; at < end; at++) {
      const more = this.add(props, at);
      areDistinct &&= more;
    }
    return areDistinct;
  }
}

export const FEW: usize = 8;

/**
 * Adds `props[at]`. Returns `false` without adding it if a property with its name already
 * exists.
 */
function namesAdd(self: Ref<NamesArenaBoxU32s>, props: Lasting<Pinned<Prop>[]>, at: usize): boolean {
  const name = props[at].name;
  let slot: usize = self.value.firstSlot(name);
  for (;;) {
    const slot2 = self.value.slots[slot];
    if (slot2 < 1) break;
    if (props[slot2 - 1].name === name) return false;
    slot = (slot + 1) & (self.value.slots.length - 1);
  }
  self.value.slots[slot] = ((at >>> 0) + 1) >>> 0;
  return true;
}

/** Returns `false` if two of `props` have the same name. */
function namesAddAll(self: Ref<NamesArenaBoxU32s>, props: Lasting<Pinned<Prop>[]>): boolean {
  "use inline";
  let areDistinct: boolean = true;
  const end = props.length;
  for (let at = 0; at < end; at++) {
    const more = namesAdd(self, props, at);
    areDistinct &&= more;
  }
  return areDistinct;
}

/** Two cache lines. The fields a lookup by name reads are in the first. */
export class Resolved {
  readonly serial: Inline<Lasting<usize[]>, 1> = [0];

  constructor(
    readonly names: NamesArenaBoxU32s,
    readonly shape: Inline<Pinned<Listed>>,
    /** `isWeakType` of an object type with these members: it has properties, all of them optional, and nothing else. */
    readonly isWeak: boolean,
    /** Only meaningful with more than `FEW` properties: true if all their names are distinct. */
    readonly hasDistinctNames: boolean,
  ) {}

  visit(visitor: Pinned<IsBound>): void {
    this.shape.visit(visitor);
  }

  static new(shape: Pinned<Shape>): Resolved {
    return Resolved.of(pinned(Listed.from(shape)));
  }

  static of(shape: Pinned<Listed>): Resolved {
    "use inline";
    const [names, hasDistinctNames]: [NamesArenaBoxU32s, boolean] = NamesArenaBoxU32s.of(shape.props);
    const isWeak = Resolved.isWeakShape(shape);
    return new Resolved(names, shape.moved(), isWeak, hasDistinctNames);
  }

  /** True if all property names are distinct. */
  getHasDistinctNames(): boolean {
    const props = this.shape.props;
    if (props.length > FEW) return this.hasDistinctNames;
    const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([1, props.length]);
    const from = ref.value[0];
    const end = ref.value[1];
    return allFrom(from, end, i => !anyFrom(0, i, i2 => props[i2].name === props[i].name));
  }

  static isWeakShape(shape: Pinned<Listed>): boolean {
    const holds =
      shape.props.length !== 0 &&
      shape.call.length === 0 &&
      shape.construct.length === 0 &&
      shape.index.length === 0 &&
      shape.props.every(x => (x.flags & PROP_FLAGS_OPTIONAL) !== 0);
    return holds;
  }

  /**
   * True if the two have a property name in common. Looks up the names of the one with fewer properties in the
   * other.
   */
  sharesANameWith(other: Resolved): boolean {
    let few: Resolved;
    let many: Resolved;
    if (this.shape.props.length < other.shape.props.length) {
      few = this;
      many = other;
    } else {
      few = other;
      many = this;
    }
    return few.shape.props.some(x => many.prop(x.name) !== null);
  }

  prop(name: SemaAtom): Pinned<Prop> | null {
    const props = this.shape.props;
    if (props.length > FEW) {
      const x = this.names.find(props, name);
      return x !== null ? props[x] : null;
    }
    return props.find(item => item.name === name) ?? null;
  }

  position(name: SemaAtom): usize | null {
    const props = this.shape.props;
    if (props.length > FEW) return this.names.find(props, name);
    return positionFrom(0, props.length, i => props[i].name === name);
  }
}

/** The members of a type: a shape shared by instantiations, and the mapper of this instantiation. */
export class Members implements Value {
  constructor(
    readonly resolved: Resolved,
    readonly mapper: MapperId,
  ) {}

  /** Don't call this or the next two on the `members` of an intersection. See `structured`. */
  indexInfos(): Lasting<IndexInfo[]> {
    return this.resolved.shape.index;
  }

  callSignatures(): Lasting<SigId[]> {
    return this.resolved.shape.call;
  }

  constructSignatures(): Lasting<SigId[]> {
    return this.resolved.shape.construct;
  }

  /** True if there's a call or construct signature. Also valid for the `members` of an intersection. */
  hasSignatures(): boolean {
    "use inline";
    return !(this.resolved.shape.call.length === 0 && this.resolved.shape.construct.length === 0);
  }

  /** See `hasSignatures`. */
  hasSignaturesOfKind(construct: boolean): boolean {
    "use inline";
    if (construct) return this.resolved.shape.construct.length !== 0;
    return this.resolved.shape.call.length !== 0;
  }

  /** The shape, for a caller that needs all the members. Not for an intersection. */
  wholeShape(): Pinned<Listed> {
    return this.resolved.shape;
  }

  /** The first call signature and the first construct signature. See `hasSignatures`. */
  firstSignatures(): [SigId | null, SigId | null] {
    "use inline";
    const shape = this.resolved.shape;
    return [shape.call.length > 0 ? shape.call[0] : null, shape.construct.length > 0 ? shape.construct[0] : null];
  }
}

export const RECENT_MEMBERS: usize = 0x200;

/** A type, and its entry in `Program.members`. */
export class RecentMembers implements Value {
  constructor(
    readonly resolved: Resolved | null,
    readonly ty: TypeId,
    readonly mapper: MapperId,
  ) {}
}

export const RECENT_MEMBERS_NONE: RecentMembers = new RecentMembers(null, 0xffffffff, MAPPER_ID_IDENTITY);

/** `Members` as cached for a type: the shape's handle and the mapper. */
export class CachedMembers implements Value {
  constructor(
    /** A handle into `Program.shapes`. */
    readonly shape: Handle,
    readonly mapper: MapperId,
  ) {}

  withShape(value: Handle): CachedMembers {
    "use inline";
    return new CachedMembers(value, this.mapper);
  }

  clone(): CachedMembers {
    return this;
  }

  visit(visitor: Pinned<IsBound>): void {
    mapperIdVisit(this.mapper, visitor);
  }
}

/** A shape, and its handle in the store if it's final. */
export class Built implements Value {
  constructor(
    readonly resolved: Resolved,
    readonly storeHandle: Handle | null,
  ) {}

  withStoreHandle(value: Handle | null): Built {
    "use inline";
    return new Built(this.resolved, value);
  }
}

/** The kind of result a property lookup by name produced. */
export const enum Found {
  Property,
  /** There's no such property, but an index signature applies. */
  ByIndex,
}

/** Where `getPropertyOfTypeEx` looks up a name in a type. This is the part it computes before it uses the name. */
export const enum PropertyHolderKind {
  /** `getReducedApparentType` of the type is this union. */
  Union,
  /** `getReducedApparentType` of the type is this type, with these members. */
  Members,
  /** It's this intersection, whose properties aren't listed. See check/unlisted_intersections.rs. */
  Unlisted,
  /** It has no members. */
  Nothing,
}
export type PropertyHolder =
  | { readonly kind: PropertyHolderKind.Union; readonly value: TypeId }
  | { readonly kind: PropertyHolderKind.Members; readonly first: TypeId; readonly second: Members }
  | { readonly kind: PropertyHolderKind.Unlisted; readonly value: TypeId }
  | { readonly kind: PropertyHolderKind.Nothing };

/**
 * A property of an intersection's constituent, and the mapper of the constituent's members. Two are equal if both
 * parts are.
 */
export class PropOfConstituent implements Value {
  constructor(
    readonly first: Pinned<Prop>,
    readonly second: MapperId,
  ) {}

  hash(other: Pinned<FxHasher>): void {
    this.hash2(other);
  }

  hashOne(): u64 {
    "use inline";
    const state = fxBuildHasherBuildHasher();
    this.hash2(state);
    return state.finish();
  }

  eq(other: PropOfConstituent): boolean {
    "use inline";
    return this.second === other.second && (this.first === other.first || this.first.equals(other.first));
  }

  hash2(hasher: Pinned<FxHasher>): void {
    "use inline";
    hasher.writeU32(this.second);
    this.first.hashWithoutLists(hasher);
  }
}

/**
 * A property list of at least this length that's searched once per constituent of a union or intersection is mirrored
 * in a hash set.
 */
export const LONG_PROP_LIST: usize = 8;

/**
 * The property names of an intersection's members, in `getPropertiesOfUnionOrIntersectionType` order, and which
 * members have each name. Looking up every name in every member would take names times members lookups, each a cache
 * miss. So the properties are read once, in memory order.
 */
export class SharedNames implements Value {
  constructor(
    /** For each name, the end of its range in `holders`. */
    readonly ends: Pinned<Vec<u32>>,
    /** The members that have the name, in order, each with the position of its first property of that name. */
    readonly holders: Pinned<Vec<[u32, u32]>>,
  ) {}

  static of(all: Lasting<Members[]>): SharedNames {
    const nameIndexes = pinned(HashMap.default2<SemaAtom, u32, typeof OfU32>(OfU32));
    // For each property, the index of its name.
    const found = pinned(new Vec<u32>());
    // For each name, the last member seen that has it, and the number of members that have it.
    const lastHolders = pinned(new Vec<u32>());
    const ends = pinned(new Vec<u32>());
    for (let at = 0; at < all.length; at++) {
      const member = all[at];
      const at2 = at >>> 0;
      for (const prop of member.resolved.shape.props) {
        const next = ends.length;
        const nameIndex = nameIndexes.getOrInsert(prop.name, next);
        if (nameIndex === next) {
          ends.push(1);
          lastHolders.push(at2);
          found.push(nameIndex);
        } else if (lastHolders.room[nameIndex] === at2) {
          found.push(DUPLICATE_IN_MEMBER);
        } else {
          ends.room[nameIndex] = (ends.room[nameIndex] + 1) >>> 0;
          lastHolders.room[nameIndex] = at2;
          found.push(nameIndex);
        }
      }
    }
    let start: u32 = 0;
    const endsAll = ends.all();
    for (let i = 0; i < endsAll.length; i++) {
      const old = endsAll[i];
      endsAll[i] = start;
      start = (start + old) >>> 0;
    }
    const holders = pinned(vecOf(filled<[u32, u32]>(start, [0, 0])));
    let found2 = vecOf(found.all()).all();
    for (let at = 0; at < all.length; at++) {
      const member = all[at];
      const end = member.resolved.shape.props.length;
      for (let i = 0; i < end; i++) {
        const left = found2;
        if (left.length === 0) break;
        found2 = subarray(left, 1);
        const nameIndex = left[0];
        if (nameIndex !== DUPLICATE_IN_MEMBER) {
          holders.room[ends.room[nameIndex]] = [at >>> 0, i >>> 0];
          ends.room[nameIndex] = (ends.room[nameIndex] + 1) >>> 0;
        }
      }
    }
    return new SharedNames(ends, holders);
  }
}

const DUPLICATE_IN_MEMBER: u32 = 0xffffffff;

/** How the looked-up property is used (`getAssignmentTargetKind`, `accessKind`). */
export const enum Access {
  Read,
  /** `IsWriteOnlyAccess` */
  Written,
}

/**
 * Selects the instance or static members of a declaration. Only a class has a static side
 * (`declareClassMember`).
 */
const enum ClassSide {
  Instance,
  Static,
}

/** How far `getResolvedMembersOrExportsOfSymbol` has progressed on a declaration's members. */
export const enum MemberBinding {
  /** `earlySymbols`: only the members the binder can name, without checking any expression. */
  Early,
  /** Also the members with late-bound names. */
  Late,
}

function membersInPlaceCmp(self: MembersInPlace, other: MembersInPlace): int {
  return orderOf(self, other);
}

/** How far `resolveAnonymousTypeMembers` has progressed on a class or enum used as a value. */
export const enum MembersInPlace {
  /** `setStructuredTypeMembers(t, nil, nil, nil, nil)`: a type literal, until it has returned. */
  Empty,
  /** `setStructuredTypeMembers(t, members, nil, nil, nil)` with `getExportsOfSymbol(symbol)`. */
  Exports,
  /** .. and with the properties of the base constructor type. */
  Inherited,
  /** `d.indexInfos = indexInfos` */
  IndexInfos,
  /** `d.signatures`: it has returned. */
  Signatures,
}

/** See `Checker.indexInfosInInstantiation`. */
export class IndexInfosInInstantiation implements Value {
  constructor(
    /** The type whose members are being resolved. */
    public ty: TypeId,
    /** The call is `resolveObjectTypeMembers`, which assigns nothing until it has the index infos. */
    public isReference: boolean,
    /** The members that an inner call for a reference has assigned. */
    public assigned: Built | null,
    /**
     * The results of `instantiate` since `instantiateIndexInfos` began, each with a flag for
     * whether it read members that were in place. Older results aren't read, because `ty` counts
     * as `{}` in the meantime and tsgo's only instantiation cache is that of the active mappers.
     */
    readonly instantiations: Inline<Pinned<HashMap<[TypeId, MapperId], [TypeId, boolean], typeof OfTypesTypeIdAndMapperId>>>,
    /**
     * Only used in the outermost entry: the number of `Checker.membersInPlaceHits` that were
     * hits on a type in this stack (`noteNoMembersInPlace`).
     */
    public hits: u64,
  ) {}

  moved(): IndexInfosInInstantiation {
    return new IndexInfosInInstantiation(this.ty, this.isReference, this.assigned, this.instantiations.moved(), this.hits);
  }

  become(this: Pinned<IndexInfosInInstantiation>, other: IndexInfosInInstantiation): void {
    this.ty = other.ty;
    this.isReference = other.isReference;
    this.assigned = other.assigned;
    this.instantiations.become(other.instantiations);
    this.hits = other.hits;
  }
}

export class FlowContainers implements Value {
  constructor(
    readonly constructor_: MemberId | null,
    readonly staticBlocks: Pinned<Rc<Lasting<MemberId[]>, Lasting<MemberId[]>>>,
  ) {}

  clone(): FlowContainers {
    return new FlowContainers(this.constructor_, Rc.another(this.staticBlocks.it));
  }
}

/** A call of `resolveDeclaredMembers`. See `Checker.declaredIndexInfosInProgress`. */
export class Declaring implements Value {
  constructor(
    /** `t.symbol` */
    readonly symbol: Sym,
    /** `t` of the calling `resolveObjectTypeMembers`. */
    readonly resolving: TypeId | null,
  ) {}
}

/**
 * Selects whether a class or interface shape includes the members of its base types
 * (`resolveObjectTypeMembers`) or only the ones it declares (`resolveDeclaredMembers`).
 */
const enum BaseMembers {
  Omitted,
  Inherited,
}

/**
 * `partialMatch` of `compareSignaturesIdentical`: a target with no fewer required parameters than
 * the source matches too.
 */
export const enum PartialMatch {
  No,
  Yes,
}

/** `ignoreThisTypes` of `compareSignaturesIdentical` */
export const enum IgnoreThisTypes {
  No,
  Yes,
}

/** `ignoreReturnTypes` of `compareSignaturesIdentical` */
export const enum IgnoreReturnTypes {
  No,
  Yes,
}

/** The arguments of `getSpreadSymbol` other than the property. */
export class SpreadSymbolOptions implements Value {
  constructor(
    /** The type the property belongs to. */
    readonly owner: TypeId,
    /** `hasTypeVariables(owner)` */
    readonly ownerIsGeneric: boolean,
    /** `readonly` of `getSpreadSymbol`. */
    readonly readonly: boolean,
    /** The caller calls `getTypeOfSymbol` for the result. */
    readonly resolves: boolean,
  ) {}
}

/** `symbol` and `objectFlags` of `getSpreadType`, for the type of an object literal. */
export class SymbolOfSpread implements Value {
  constructor(
    /** See `Shape.symbolDeclaredAt`. */
    readonly declaredAt: [FileId, u32, ExprId],
    /** See `Shape.mapper`. */
    readonly mapper: MapperId,
    readonly objectFlags: ObjectFlags,
  ) {}

  putOn(shape: Pinned<Shape>): void {
    "use inline";
    if (this.isNonInferrable()) shape.literal = Literalness.Partial as Literalness;
    shape.containsWideningType ||= this.containsWideningType();
    shape.symbolDeclaredAt = this.declaredAt;
    shape.mapper = this.mapper;
  }

  /** True if `putOn` would change nothing. */
  isOn(shape: Pinned<Shape>): boolean {
    return (
      (!this.isNonInferrable() || shape.literal === Literalness.Partial) &&
      (!this.containsWideningType() || shape.containsWideningType) &&
      shape.symbolDeclaredAt !== null &&
      shape.symbolDeclaredAt[0] === this.declaredAt[0] &&
      shape.symbolDeclaredAt[1] === this.declaredAt[1] &&
      shape.symbolDeclaredAt[2] === this.declaredAt[2] &&
      shape.mapper === this.mapper
    );
  }

  isNonInferrable(): boolean {
    return (this.objectFlags & OBJECT_FLAGS_NON_INFERRABLE_TYPE) !== 0;
  }

  containsWideningType(): boolean {
    return (this.objectFlags & OBJECT_FLAGS_CONTAINS_WIDENING_TYPE) !== 0;
  }
}

/** Collects properties by name, in the order they are first seen. */
export class Builder implements Value {
  constructor(
    readonly shape: Inline<Pinned<Shape>>,
    /** Position of each property, while there are more than `FEW`. Empty otherwise. */
    readonly names: Inline<Pinned<NamesBoxU32s>>,
    /**
     * `lateBindIndexSignature`: the members whose computed name doesn't name a property, from
     * every declaration added so far. `addIndexSignaturesOfComputedNames` consumes them once
     * all the members are in place.
     */
    readonly computedNames: Inline<Pinned<Vec<[FileId, MemberId]>>>,
    /**
     * True if the member table also contains a symbol that isn't a property but has an ordinary
     * name: a type parameter, a constructor, a signature, a type that a merged namespace exports.
     */
    public hasNonPropertySymbols: boolean,
    /** The call of `resolveDeclaredMembers` that collects them. */
    public declaring: Declaring | null,
    /** The entry of `Checker.declaredNames` with the names of the members whose names are dynamic. */
    public declaredNames: usize | null,
  ) {}

  moved(): Builder {
    return new Builder(
      this.shape.moved(),
      this.names.moved(),
      this.computedNames.moved(),
      this.hasNonPropertySymbols,
      this.declaring,
      this.declaredNames,
    );
  }

  static newIn(): Builder {
    "use inline";
    return new Builder(
      Shape.newIn(),
      NamesBoxU32s.default(),
      /* computedNames */ new Vec<[u32, u32]>(),
      /* hasNonPropertySymbols */ false,
      /* declaring */ null,
      /* declaredNames */ null,
    );
  }

  /** A builder that adds to `shape`. */
  static of(shape: Pinned<Shape>): Builder {
    const base = pinned(Builder.newIn());
    const b = pinned(
      new Builder(
        shape.moved(),
        base.names.moved(),
        base.computedNames.moved(),
        base.hasNonPropertySymbols,
        base.declaring,
        base.declaredNames,
      ),
    );
    if (b.shape.props.length > FEW) b.reserveNames(b.shape.props.length);
    return b.moved();
  }

  position(this: Pinned<Builder>, name: SemaAtom): usize | null {
    if (this.shape.props.length <= FEW) {
      const all = this.shape.props.all();
      return positionFrom(0, all.length, i => all[i].name === name);
    }
    return this.names.find(this.shape.props.all(), name);
  }

  has(this: Pinned<Builder>, name: SemaAtom): boolean {
    return this.position(name) !== null;
  }

  reserve(this: Pinned<Builder>, more: usize): void {
    "use inline";
    this.shape.props.reserve(more);
    const all = this.shape.props.length + more;
    if (all > FEW && all * 2 > this.names.slots.length) this.reserveNames(all);
  }

  /** Rebuilds `names` with capacity for `count` properties. */
  reserveNames(this: Pinned<Builder>, count: usize): void {
    this.names.become(NamesBoxU32s.withCapacity(count));
    if (this.shape.props.length > FEW) this.names.addAll(this.shape.props.all());
  }

  add(this: Pinned<Builder>, prop: Pinned<Prop>): void {
    "use inline";
    const i = this.position(prop.name);
    if (i !== null) {
      this.shape.props.room[i].become(prop);
      return;
    }
    this.addNew(prop);
  }

  /** Adds a property whose name isn't present yet. */
  addNew(this: Pinned<Builder>, prop: Pinned<Prop>): void {
    this.shape.props.push(prop);
    const count = this.shape.props.length;
    if (count <= FEW) return;
    if (count * 2 > this.names.slots.length) {
      this.reserveNames(count * 2);
      return;
    }
    if (count === FEW + 1) {
      this.names.addAll(this.shape.props.all());
      return;
    }
    this.names.add(this.shape.props.all(), count - 1);
  }

  remove(this: Pinned<Builder>, name: SemaAtom): void {
    const i = this.position(name);
    if (i === null) return;
    this.shape.props.remove(i);
    // The properties after it have shifted.
    if (this.shape.props.length >= FEW) {
      this.names.slots.fill(0);
      if (this.shape.props.length > FEW) this.names.addAll(this.shape.props.all());
    }
  }
}

/**
 * The names `getMembersOfSymbol(symbol)` gave the members of a class or interface whose names are dynamic. `null` if it
 * isn't late-bindable. See `Checker.declaredNames`.
 */
export class DeclaredNames implements Value {
  constructor(
    readonly symbol: Sym,
    /** The names by the file and the expression between the brackets, in that order. */
    readonly names: Pinned<Vec<[FileId, ExprId, SemaAtom | null]>>,
  ) {}

  get(file: FileId, e: ExprId): SemaAtom | null | undefined {
    const at = searchBy(this.names.all(), x => fileIdCmp(x[0], file) || exprIdCmp(x[1], e));
    const result = at instanceof ThrownUsize ? null : at;
    return result !== null ? this.names.room[result][2] : undefined;
  }
}

/**
 * Collects the properties of an intersection's constituents by name. This is the first loop of
 * `createUnionOrIntersectionProperty`, run for every name at once.
 */
class IntersectionBuilder implements Value {
  constructor(
    readonly b: Inline<Pinned<Builder>>,
    /**
     * For each name that several members have, the properties with that name, starting with the
     * one in `b`. A property's type is resolved lazily, because with `this` bound to the whole
     * intersection it can depend on the intersection's other properties.
     */
    readonly lists: Inline<Pinned<Vec<Pinned<Vec<Pinned<Prop>>>>>>,
    /**
     * The contents of the long lists: a list's index, and `hash_for_is_own` of a property in it. An intersection can
     * have hundreds of members with a property of the same name.
     */
    readonly inLongLists: Inline<Pinned<HashSet<[usize, u64], typeof OfUsizeAndU64>>>,
  ) {}

  /** Adds the properties of `constituents`. */
  addAll(this: Pinned<IntersectionBuilder>, constituents: Lasting<Constituent[]>): void {
    for (const constituent of constituents) {
      const count = constituent.props().length;
      this.b.reserve(count);
      for (let position = 0; position < count; position++) this.add(constituent.copyOfProperty(position));
    }
  }

  /**
   * Adds the properties of `constituents` whose name several of them have. Returns false if that's more than half of
   * the properties, in which case it has added all of them. `Components[keyof Components]` in a parameter has little
   * else.
   */
  addShared(this: Pinned<IntersectionBuilder>, constituents: Lasting<Constituent[]>): boolean {
    const shared = findSharedNames(constituents);
    let sum: usize = 0;
    for (const constituent of constituents) sum += constituent.props().length;
    if (shared * 2 > sum) {
      this.addAll(constituents);
      return false;
    }
    for (const constituent of constituents) {
      const all = constituent.shared.all();
      for (let part = 0; part < all.length; part++) {
        const word = all[part];
        const iterator: Pinned<BitsOfWord> = new BitsOfWord(word);
        for (let next: usize | null = iterator.next(); next !== null; next = iterator.next()) {
          const position = part * 64 + next;
          this.add(constituent.copyOfProperty(position));
        }
      }
    }
    return true;
  }

  static newIn(): IntersectionBuilder {
    "use inline";
    return new IntersectionBuilder(Builder.newIn(), new Vec<Pinned<Vec<Pinned<Prop>>>>(), HashSet.default2(OfUsizeAndU64));
  }

  /**
   * `own` is a constituent's property, instantiated with the mapper of the constituent's
   * members.
   */
  add(this: Pinned<IntersectionBuilder>, own: Pinned<Prop>): void {
    const { b, lists, inLongLists } = this;
    // A spread reuses the symbol itself (`getSpreadSymbol`) with different `PropFlags`. If the
    // modifiers differ, the two are combined and get the declaration's modifiers.
    const modifiers = PROP_FLAGS_PRIVATE | PROP_FLAGS_PROTECTED | PROP_FLAGS_READONLY | PROP_FLAGS_OPTIONAL;
    const isOwn = (other: Pinned<Prop>): boolean => {
      // Two properties that satisfy `isOwn` have equal hashes.
      const holds =
        other.equals(own) ||
        (own.source.kind === PropSourceKind.Symbol &&
          equalsPropSource(other.source, own.source) &&
          other.mapper === own.mapper &&
          (other.flags & modifiers) >>> 0 === (own.flags & modifiers) >>> 0);
      return holds;
    };
    const i = b.position(own.name);
    if (i !== null) {
      // The same property reached through two paths is added once.
      if (lists.room[i].length === 0) {
        if (!isOwn(b.shape.props.room[i])) {
          lists.room[i].reserve(2);
          lists.room[i].push(b.shape.props.room[i].cloneIn());
          lists.room[i].push(own);
          return;
        }
        return;
      }
      if (lists.room[i].length < LONG_PROP_LIST) {
        if (!lists.room[i].all().some(x => isOwn(x))) {
          lists.room[i].push(own);
          return;
        }
        return;
      }
      if (lists.room[i].length === LONG_PROP_LIST) {
        for (const item of lists.room[i].all()) {
          const source = item.source;
          const x =
            source.kind === PropSourceKind.Symbol
              ? fxHash<[PropSource, MapperId, PropFlags]>(
                  [item.source, item.mapper, (item.flags & modifiers) >>> 0],
                  propSourceAndMapperIdAndPropFlagsHash,
                )
              : item.fxHashWithoutLists();
          inLongLists.insert([i, x]);
        }
      }
      // A new hash means a new property. Otherwise the list has to be searched.
      const source = own.source;
      const holds =
        inLongLists.insert([
          i,
          source.kind === PropSourceKind.Symbol
            ? fxHash<[PropSource, MapperId, PropFlags]>(
                [own.source, own.mapper, (own.flags & modifiers) >>> 0],
                propSourceAndMapperIdAndPropFlagsHash,
              )
            : own.fxHashWithoutLists(),
        ]) || !lists.room[i].all().some(x => isOwn(x));
      if (holds) {
        lists.room[i].push(own);
        return;
      }
      return;
    }
    b.addNew(own);
    lists.push(new Vec<Pinned<Prop>>());
  }
}

/** What `copyForHeir` keeps from one property of a base type, whose members have the mapper `mapper`, to the next. */
export class Composed implements Value {
  constructor(
    /** The mapper of the most recent property that had its own mapper, and whether that property is a member. */
    public from: MapperId,
    public isMember: boolean,
    /** That mapper's composition with `mapper`, and whether `mapsToDeepReferences` holds for it. */
    public both: MapperId,
    public isDeep: boolean,
    /** Whether it holds for `mapper`, if that was asked. */
    public isBaseDeep: boolean | null,
  ) {}

  become(this: Pinned<Composed>, other: Composed): void {
    this.from = other.from;
    this.isMember = other.isMember;
    this.both = other.both;
    this.isDeep = other.isDeep;
    this.isBaseDeep = other.isBaseDeep;
  }

  static new(mapper: MapperId): Composed {
    return new Composed(/* from */ MAPPER_ID_IDENTITY, /* isMember */ true, /* both */ mapper, /* isDeep */ false, /* isBaseDeep */ null);
  }
}

/** `getTypeArguments` for a reference to a class or interface, an array type or a tuple type. */
export function typeArguments(self: Checker, ty: TypeId): Lasting<TypeId[]> {
  const resolved = resolvedTypeArguments(self, ty);
  if (resolved !== null) return resolved;
  if (resolved === null && checkerTypes(self).deferred(ty) !== null) return resolveTypeArguments(self, ty);
  return [];
}

/** `d.resolvedTypeArguments` of a reference or a tuple type, if they're resolved. */
export function resolvedTypeArguments(self: Checker, ty: TypeId): Lasting<TypeId[]> | null {
  "use inline";
  const tyData = check_Data(self, ty);
  if (tyData.it.kind === TypeDataKind.Ref || tyData.it.kind === TypeDataKind.Tuple) {
    const args =
      tyData.it.kind === TypeDataKind.Ref ? tyData.it.args : tyData.it.kind === TypeDataKind.Tuple ? tyData.it.elems : unreachable();
    const actual = typeArgumentsActual(args);
    if (actual !== null) return actual;
    const ref = self.p.resolvedTypeArguments.get(self.task, ty);
    return ref !== null ? ref : null;
  }
  return null;
}

/** `getTypeArguments` for a deferred type reference whose arguments aren't resolved yet. */
function resolveTypeArguments(self: Checker, ty: TypeId): Lasting<TypeId[]> {
  "use cold";
  const deferred = checkerTypes(self).deferred(ty);
  if (deferred === null) return [];
  const { file, node, mapper } = deferred;
  const scope = beginScope(self);
  if (!enter(self, { kind: QueryKind.TypeArguments, value: ty })) {
    endScopeAs(self, scope, true);
    return errorTypeArguments(self, ty);
  }
  const declared = pinned(typeArgumentsFromNode(self, ty, file, node));
  self.circularTypeArguments.retain((given): boolean => given !== ty);
  const isFrameCacheable = !(leave(self, { kind: QueryKind.TypeArguments, value: ty }) instanceof ThrownTaskOpen);
  if (self.leftACycle) {
    const at = checkerHir(self, file).types[node].pos;
    const at2 = endOfTypeNode(self, file, node);
    const tyData = check_Data(self, ty);
    const err: Pinned<Reported> =
      tyData.it.kind === TypeDataKind.Ref
        ? newDiagnostic(self, [file, at, at2], 4109, [{ kind: ArgKind.Sym, value: tyData.it.target }])
        : newDiagnostic(self, [file, at, at2], 4110, []);
    addDiagnosticOf(self, { kind: QueryKind.TypeArguments, value: ty }, err);
    const count = declared.length;
    const count2 = count;
    const list = pinned(roomy<u32>(count2));
    for (let i = 0; i < count; i++) list.push(TYPE_ID_ERROR);
    const errors = list.all();
    const endScope = endScopeAs(self, scope, false);
    const stored = endScope instanceof ThrownTaskOpen ? cycleResult(self) : endScope;
    return self.p.resolvedTypeArguments.insertRef(self.task, ty, errors, stored)[1];
  }
  const isOutermost = !self.typeArgumentsInInstantiation.all().includes(ty);
  self.typeArgumentsInInstantiation.push(ty);
  const before = nonCacheableMark(self);
  const inPlace = self.membersInPlaceHits;
  const instantiated = instantiateList(self, declared.all(), mapper);
  if (self.typeArgumentsInInstantiation.length > 0) self.typeArgumentsInInstantiation.pop();
  const inPlace2 = wrapU64(self.membersInPlaceHits - inPlace);
  const cacheableMark = nonCacheableMark(self);
  const isFinal = cacheableMark[0] === wrapU64(before[0] + inPlace2) && cacheableMark[1] === before[1];
  const isOpen = !(isFrameCacheable && isOutermost && isFinal);
  const endScope = endScopeAs(self, scope, isOpen);
  if (!(endScope instanceof ThrownTaskOpen)) {
    return self.p.resolvedTypeArguments.insertRef(self.task, ty, instantiated, endScope)[1];
  }
  return provisionalTypeArguments(self, ty, instantiated);
}

/**
 * `errorType` for all of `n.TypeParameters()`, including the outer type parameters of the
 * declaration.
 */
function errorTypeArguments(self: Checker, ty: TypeId): Lasting<TypeId[]> {
  const tyData = check_Data(self, ty);
  let count: usize;
  if (tyData.it.kind === TypeDataKind.Ref) {
    const target = tyData.it.target;
    const declared = declaredType(self, target);
    const parameters = resolvedTypeArguments(self, declared);
    if (parameters !== null) {
      count = parameters.length;
    } else {
      // The declared type failed too, so the native stack is exhausted. The length
      // still has to be right, because callers index into the list: an array type has
      // an element type.
      count = listDeref<TypeId>(outerTypeParamsOfSymbol(self, target)).length + pinned(localTypeParamsOfSymbol(self, target)).length;
    }
  } else if (tyData.it.kind === TypeDataKind.Tuple) {
    const flags = tyData.it.flags;
    count = flags.length;
  } else {
    count = 0;
  }
  return provisionalTypeArguments(self, ty, vecOf<u32>(filled<u32>(count, TYPE_ID_ERROR)).all());
}

/**
 * Returns `arguments` for a result about `ty` that isn't cacheable. They're stored as the
 * arguments of `createTypeReference(ty.Target(), arguments)`.
 */
function provisionalTypeArguments(self: Checker, ty: TypeId, arguments_: Lasting<TypeId[]>): Lasting<TypeId[]> {
  const reference = createTypeReference(self, ty, arguments_);
  const typeArguments = resolvedTypeArguments(self, reference);
  return typeArguments !== null ? typeArguments : [];
}

/**
 * `createTypeReference(ty.Target(), arguments)`. A type that isn't a reference is returned
 * unchanged.
 */
export function createTypeReference(self: Checker, ty: TypeId, arguments_: Lasting<TypeId[]>): TypeId {
  const tyData = check_Data(self, ty);
  if (tyData.it.kind === TypeDataKind.Ref) return internKey(self, { kind: TypeKeyKind.Ref, target: tyData.it.target, args: arguments_ });
  if (tyData.it.kind === TypeDataKind.Tuple) {
    const flags = tyData.it.flags;
    return internKey(self, { kind: TypeKeyKind.Tuple, elems: arguments_, flags, readonly: tyData.it.readonly });
  }
  return ty;
}

/**
 * `getTypeArguments` in `resolveTypeReferenceMembers`. While the type arguments are being
 * resolved, the first request fails, and the members are installed with the error type for each
 * of them.
 */
function typeArgumentsOfMembers(self: Checker, ty: TypeId): Lasting<TypeId[]> {
  if (!isResolving(self, { kind: QueryKind.TypeArguments, value: ty })) return typeArguments(self, ty);
  if (self.circularTypeArguments.all().includes(ty)) {
    noteMembersInPlace(self);
    return errorTypeArguments(self, ty);
  }
  self.circularTypeArguments.push(ty);
  return typeArguments(self, ty);
}

/** `isNoInferType` */
export function isNoInfer(self: Checker, ty: TypeId): boolean {
  "use inline";
  const tyData = check_Data(self, ty);
  if (tyData.it.kind === TypeDataKind.Substitution && tyData.it.constraint === TYPE_ID_UNKNOWN) return true;
  return false;
}

/** `getNoInferType` */
export function noInfer(self: Checker, ty: TypeId): TypeId {
  if (isNoInferTargetType(self, ty)) {
    return intern(self, new Held({ kind: TypeDataKind.Substitution, base: ty, constraint: TYPE_ID_UNKNOWN }));
  }
  return ty;
}

/** `getSubstitutionType` */
export function substitutionType(self: Checker, base: TypeId, constraint: TypeId): TypeId {
  if (isAny(self, constraint) || constraint === TYPE_ID_UNKNOWN || constraint === base || isAny(self, base)) return base;
  return intern(self, new Held({ kind: TypeDataKind.Substitution, base, constraint }));
}

/** `getSubstitutionIntersection` */
export function substitutionIntersection(self: Checker, base: TypeId, constraint: TypeId): TypeId {
  "use inline";
  if (constraint === TYPE_ID_UNKNOWN) return base;
  return intersection(self, [constraint, base]);
}

/** `getActualTypeVariable` */
export function actualTypeVariable(self: Checker, ty: TypeId): TypeId {
  "use inline";
  if (!isKind(self, ty, SUBSTITUTION | INDEXED_ACCESS)) return ty;
  return actualTypeVariableOfAccess(self, ty);
}

function actualTypeVariableOfAccess(self: Checker, ty: TypeId): TypeId {
  "use noinline";
  const it = check_Data(self, ty).it;
  if (it.kind === TypeDataKind.Substitution) return actualTypeVariable(self, it.base);
  if (it.kind === TypeDataKind.IndexedAccess) {
    const { obj, index } = it;
    if (isKind(self, obj, SUBSTITUTION) || isKind(self, index, SUBSTITUTION)) {
      const obj2 = actualTypeVariable(self, obj);
      const index2 = actualTypeVariable(self, index);
      return indexedAccess(self, obj2, index2);
    }
  }
  return ty;
}

/** `isNoInferTargetType` */
function isNoInferTargetType(self: Checker, ty: TypeId): boolean {
  const tyData = check_Data(self, ty);
  if (tyData.it.kind === TypeDataKind.Union || tyData.it.kind === TypeDataKind.Intersection) {
    const parts = tyData.it.value;
    return parts.some(x => isNoInferTargetType(self, x));
  }
  if (tyData.it.kind === TypeDataKind.Substitution) {
    const base = tyData.it.base;
    return tyData.it.constraint !== TYPE_ID_UNKNOWN && isNoInferTargetType(self, base);
  }
  return (isObjectType(self, ty) && !isEmptyAnonymousObjectType(self, ty)) || (isInstantiable(self, ty) && !isPatternLiteral(self, ty));
}

function shapeMemo(self: Checker, key: TypeId, build: (a: Checker) => Pinned<Shape>): Built {
  return shapeMemoOr(self, key, build, given => Shape.newIn());
}

/** A shape that isn't final. It lives until `releaseProvisionalShapes`. */
function provisionalShape(self: Checker, shape: Pinned<Shape>): Built {
  return provisionalMembers(self, Resolved.new(shape));
}

function provisionalMembers(self: Checker, shape: Resolved): Built {
  self.provisionalShapes = (self.provisionalShapes + 1) >>> 0;
  return new Built(shape, null);
}

function cacheShape(self: Checker, key: TypeId, shape: Pinned<Shape>, stored: Stored): Built {
  return cacheResolved(self, key, Resolved.new(shape), stored);
}

function cacheResolved(self: Checker, key: TypeId, resolved: Resolved, stored: Stored): Built {
  const [shapeHandle, resolved2]: [Handle, Resolved] = self.p.shapes.insertRef(self.task, key, resolved, stored);
  return new Built(resolved2, shapeHandle);
}

/**
 * `shapeMemo` for a synthesized type. Its members are the lists of its own `shape`, so nothing is built, and none
 * of the requests in the meantime that `shapeMemoBound` answers can occur.
 */
function membersOfSynthesizedType(self: Checker, key: TypeId, shape: Pinned<Shape>): Built {
  const shapeHandle = self.p.shapes.handle(self.task, key);
  if (shapeHandle !== null) return new Built(self.p.shapes.at(self.task, shapeHandle), shapeHandle);
  const built = provisionallyCachedShape(self, { kind: QueryKind.Shape, value: key });
  if (built !== null) return built;
  if (!enter(self, { kind: QueryKind.Shape, value: key })) return provisionalShape(self, Shape.newIn());
  const resolved = Resolved.of(pinned(Listed.lentBy(shape)));
  const stored = leave(self, { kind: QueryKind.Shape, value: key });
  if (!(stored instanceof ThrownTaskOpen)) return cacheResolved(self, key, resolved, stored);
  const built2 = provisionalMembers(self, resolved);
  const raw = u64(expose(built2.resolved, serialIn(built2.resolved.serial)));
  cacheProvisionally(self, { kind: QueryKind.Shape, value: key }, raw);
  return built2;
}

/** The shape `cacheShapeProvisionally` cached for `q`. */
function provisionallyCachedShape(self: Checker, q: Query): Built | null {
  const raw = provisional(self, q);
  if (raw === null) return null;
  const resolved = (exposedAt(usizeOf(raw)) as Resolved | null)!;
  return new Built(resolved, null);
}

function cacheShapeProvisionally(self: Checker, q: Query, shape: Pinned<Shape>): Built {
  "use inline";
  const built = provisionalShape(self, shape);
  const raw = u64(expose(built.resolved, serialIn(built.resolved.serial)));
  cacheProvisionally(self, q, raw);
  return built;
}

/** Call this only when no value returned by `members` is live. */
export function releaseProvisionalShapes(self: Checker): void {
  "use inline";
  self.provisionalShapes = 0;
}

/** `meanwhile` computes the result for callers that re-enter while `build` is running. */
function shapeMemoOr(self: Checker, key: TypeId, build: (a: Checker) => Pinned<Shape>, meanwhile: (a: Checker) => Pinned<Shape>): Built {
  return shapeMemoBound(self, MemberBinding.Late, key, build, meanwhile);
}

/**
 * `binding` is `MemberBinding.Early` if `build` resolves the members from `earlySymbols` and
 * nothing assigns them again. See `getsEarlySymbolsPermanently`.
 */
function shapeMemoBound(
  self: Checker,
  binding: MemberBinding,
  key: TypeId,
  build: (a: Checker) => Pinned<Shape>,
  meanwhile: (a: Checker) => Pinned<Shape>,
): Built {
  const shapeHandle = self.p.shapes.handle(self.task, key);
  if (shapeHandle !== null) return new Built(self.p.shapes.at(self.task, shapeHandle), shapeHandle);
  // `resolveAnonymousTypeMembers` has already set `ObjectFlagsMembersResolved`, so a request
  // in the meantime isn't a circular resolution, and whatever was computed from the members
  // in place stays as it is.
  if (self.anonymousMembersInPlace.length !== 0) {
    const keyData = check_Data(self, key);
    if (keyData.it.kind === TypeDataKind.Anon) {
      const members = membersInPlaceOf(self, keyData.it.origin);
      if (members !== null) {
        const height = members[1];
        noteMembersInPlace(self);
        noteMembersInPlaceReadAbove(self, height);
        const shape = meanwhile(self);
        return provisionalShape(self, shape);
      }
    }
  }
  // `resolveDeclaredMembers` has the members in place before it requests the index
  // signatures. Resolving them again in the meantime isn't a circular resolution, so nothing
  // is pushed and the result is provisional.
  const all = self.declaredIndexInfosInProgress.all();
  let found: boolean = false;
  for (const item of all) {
    if (item[0] > 0) {
      const at = item[0] - 1;
      if (at < self.stack.length && equalsQuery(self.stack.room[at], { kind: QueryKind.Shape, value: key })) {
        found = true;
        break;
      }
    }
  }
  if (found) {
    self.task.holdBack();
    closeCycle(self, 0);
    self.resolvingMembersAgain = key;
    const shape = build(self);
    self.resolvingMembersAgain = null as u32 | null;
    // `resolveAnonymousTypeMembers` computes the index signatures of the static side of a
    // class before its signatures.
    const keyData = check_Data(self, key);
    if (keyData.it.kind === TypeDataKind.Anon && keyData.it.origin.kind === OriginKind.ClassStatic) {
      shape.call.length = 0;
      shape.construct.length = 0;
    }
    return provisionalShape(self, shape);
  }
  // `getResolvedSignature` resets `resolutionStart`, but not `ObjectFlagsMembersResolved`.
  const result = self.membersResolvedBeforeBaseTypes.all().find(item => item[0] === key) ?? null;
  if (result !== null) {
    const resolved = result[1];
    const keyData = check_Data(self, key);
    if (keyData.it.kind === TypeDataKind.Ref) {
      const query: Query = { kind: QueryKind.Bases, value: keyData.it.target } as Query;
      if (subarray(self.stack.room, self.firstBaseTypesStart, self.stack.length).some(other => equalsQuery(other, query))) {
        noteMembersInPlace(self);
        return new Built(resolved, null);
      }
    }
  }
  // It isn't a circular resolution while the base types are being resolved either.
  // `resolveStructuredTypeMembers` has no guard, so it resolves the members again with the
  // base types found so far.
  // Nor for a mapped type. `resolveMappedTypeMembers` starts with empty members, "such that recursive references
  // see an empty object type". Whatever was computed from them stays as it is.
  // Nor when the declared members (`ObjectFlagsUnresolvedMembers`) or the early-bound members
  // are in place.
  let holds: boolean = areBaseTypesInProgress(self, key) || isMappedType(self, key);
  if (holds) {
    const query: Query = { kind: QueryKind.Shape, value: key } as Query;
    holds = subarray(self.stack.room, self.resolutionStart, self.stack.length).some(other => equalsQuery(other, query));
  }
  if (holds || self.inheriting.all().some(x => x[0] === key) || (binding === MemberBinding.Late && isLateBinding(self, key))) {
    noteMembersInPlaceOf(self, key);
    self.resolvingMembersAgain = key;
    const shape = meanwhile(self);
    self.resolvingMembersAgain = null;
    const built = provisionalShape(self, shape);
    const keyData = check_Data(self, key);
    if (keyData.it.kind === TypeDataKind.Ref) {
      const target = keyData.it.target;
      const syms = self.baseTypesSoFar.all();
      const at: usize | null = lastPositionFrom(0, syms.length, i => syms[i][0].equals(target));
      if (at !== null) self.membersResolvedBeforeBaseTypes.push([key, built.resolved, at]);
    }
    return built;
  }
  const built = provisionallyCachedShape(self, { kind: QueryKind.Shape, value: key });
  if (built !== null) return built;
  if (!enter(self, { kind: QueryKind.Shape, value: key })) {
    // `enter` also fails when the stack is low.
    let isInProgress = !isStackLow(self);
    if (isInProgress) {
      const query: Query = { kind: QueryKind.Shape, value: key } as Query;
      isInProgress = subarray(self.stack.room, self.resolutionStart, self.stack.length).some(other => equalsQuery(other, query));
    }
    const shape = isInProgress ? meanwhile(self) : pinned(Shape.newIn());
    return provisionalShape(self, shape);
  }
  const inPlace = self.membersInPlaceHits;
  const shape = build(self);
  // `getReducedType` is listing this intersection's properties, and sets `resolvedProperties`
  // once it has them all. A list built in the meantime from members in place is only valid
  // until then.
  const isListedAgain = self.membersInPlaceHits !== inPlace && self.neverInProgress.all().includes(key);
  const stored = leave(self, { kind: QueryKind.Shape, value: key });
  if (!(stored instanceof ThrownTaskOpen) && isListedAgain) return provisionalShape(self, shape);
  if (!(stored instanceof ThrownTaskOpen)) {
    const stored2: Stored = stored as u64;
    // See `resolvingAtBaseTypes`: these members are only valid until `getBaseTypes`
    // returns.
    let overwrittenAt: usize | null;
    done2: {
      if (self.resolvingAtBaseTypes.all().includes(key)) {
        const keyData = check_Data(self, key);
        if (keyData.it.kind === TypeDataKind.Ref) {
          const target = keyData.it.target;
          const syms = self.baseTypesSoFar.all();
          overwrittenAt = lastPositionFrom(0, syms.length, i => syms[i][0].equals(target));
          break done2;
        }
      }
      overwrittenAt = null;
    }
    if (overwrittenAt !== null) {
      const at = overwrittenAt as usize;
      const built = provisionalShape(self, shape);
      self.membersResolvedBeforeBaseTypes.push([key, built.resolved, at]);
      return built;
    }
    return cacheShape(self, key, shape, stored2);
  }
  if (!(stored instanceof ThrownTaskOpen)) unreachable();
  const built2 = cacheShapeProvisionally(self, { kind: QueryKind.Shape, value: key }, shape);
  const keyData = check_Data(self, key);
  if (keyData.it.kind === TypeDataKind.Ref) {
    const target = keyData.it.target;
    const syms = self.baseTypesSoFar.all();
    const at: usize | null = lastPositionFrom(0, syms.length, i => syms[i][0].equals(target));
    if (at !== null) self.membersResolvedBeforeBaseTypes.push([key, built2.resolved, at]);
  }
  return built2;
}

/**
 * True if `getResolvedMembersOrExportsOfSymbol` is binding the computed names of `ty`'s
 * members. It assigns the early-bound symbols to its links first, and neither it nor
 * `resolveStructuredTypeMembers` has a guard, so a request in the meantime resolves `ty`'s
 * members from the early-bound symbols.
 */
export function isLateBinding(self: Checker, ty: TypeId): boolean {
  if (self.lateBinding.length === 0) return false;
  const tyData = check_Data(self, ty);
  let container: Sym;
  let isStatic: boolean;
  if (tyData.it.kind === TypeDataKind.Ref) {
    container = tyData.it.target;
    isStatic = false;
  } else if (
    tyData.it.kind === TypeDataKind.Anon &&
    (tyData.it.origin.kind === OriginKind.ClassStatic || tyData.it.origin.kind === OriginKind.Function)
  ) {
    container = tyData.it.origin.value;
    isStatic = true;
  } else {
    return false;
  }
  const side = self.files.canonical(container);
  // `addMembers` resolves an index signature where it finds it, at the same depth of
  // `stack`. `getIndexInfosOfSymbol` runs after all names are bound.
  const all = self.lateBinding.all();
  let found: boolean = false;
  for (const item of all) {
    if (item[1].equals(side) && item[2] === isStatic && !self.declaredIndexInfosInProgress.all().some(x => x[0] === item[0])) {
      found = true;
      break;
    }
  }
  return found;
}

/**
 * Called when a request in the meantime (see `isLateBinding`) assigns the early-bound symbols of one side of
 * `container`. The `resolveDeclaredMembers` or `resolveAnonymousTypeMembers` call that requested the names assigns
 * the members again once they're bound. `getLateBoundSymbol` requests them with no such caller. See
 * `permanentlyEarlyBound`.
 */
function noteMembersFromEarlySymbols(self: Checker, container: Sym, isStatic: boolean): void {
  "use inline";
  const side = self.files.canonical(container);
  if (self.lateBindingBySymbol.all().some(other => other[0].equals(side) && other[1] === isStatic)) {
    self.permanentlyEarlyBound.insert([side, isStatic]);
  }
}

/** `binding`, or `MemberBinding.Early` for a side that is `permanentlyEarlyBound`. */
function bindingOfSide(self: Checker, container: Sym, isStatic: boolean, binding: MemberBinding): MemberBinding {
  let holds = self.permanentlyEarlyBound.all.length !== 0;
  if (holds) {
    const value = self.files.canonical(container);
    holds = self.permanentlyEarlyBound.has([value, isStatic]);
  }
  if (holds) return MemberBinding.Early;
  return binding;
}

/**
 * `getMembersOfSymbol(sym)` or `getExportsOfSymbol(sym)`, which `resolveDeclaredMembers` and
 * `resolveAnonymousTypeMembers` start with. The caller reads the computed names once more and
 * then pops `lateBinding`. Returns `false`, which only happens for the members, if there's
 * nothing to pop. See `resolveMembersFromNilLinks`.
 */
function beginLateBinding(self: Checker, sym: Sym, isStatic: boolean): boolean {
  const container = self.files.canonical(sym);
  lateBoundMembers(self, container, isStatic);
  const all = self.lateBinding.all();
  const hasStartedOver = !isStatic && all.some(x => x[1].equals(container) && x[2] === false) && !self.files.hasMembersTable(container);
  if (!hasStartedOver) self.lateBinding.push([self.stack.length, container, isStatic]);
  return !hasStartedOver;
}

/**
 * `resolveStructuredTypeMembers` of `ty`, a reference to the class or interface `sym`,
 * requested by a computed name that `getResolvedMembersOrExportsOfSymbol` is binding, when
 * `symbol.Members` is nil. The links are nil too, so the names are bound again. The outer
 * call's table replaces this one, and nothing recomputes what was derived from this one, so
 * re-entering a query here is no reason to roll those results back.
 *
 * The members of an interface that extends `sym` are such a result, unless the interface has a
 * `thisType`. The members that are resolved here are then those of a reference with another
 * `this` argument, and the checks of its declaration look at those of its declared type.
 */
function resolveMembersFromNilLinks(self: Checker, ty: TypeId, sym: Sym, under: MapperId): Shape {
  self.resolvingMembersAgain = null;
  const dropped = pinned(saveDropsReported(self));
  const hasThisType = resolvesMembersWithThisType(self, sym);
  const tainted: [Pinned<Vec<boolean>>, usize, Pinned<Vec<[u64, u32]>>] | null = !hasThisType ? saveTainted(self) : null;
  const shape = pinned(buildDeclaredShape(self, sym, under, MemberBinding.Late, BaseMembers.Inherited, null, ty));
  restoreDropsReported(self, dropped);
  if (tainted !== null) restoreTainted(self, tainted);
  return shape.moved();
}

/**
 * `getMembersOfSymbol(sym)` in `getTypeFromTypeLiteralOrFunctionOrConstructorTypeNode`: the
 * computed names among the `members` of a type literal are bound before `links.resolvedType`
 * is assigned, and therefore within the resolution of an alias whose body is the literal.
 */
export function getMembersOfTypeLiteral(self: Checker, file: FileId, members: Span<MemberId>): void {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const from = members.start;
  const end = (members.start + members.len) >>> 0;
  let first: u32 | null = null;
  for (let i = from; i < end; i++) {
    const m = memberIdFrom(i);
    const key = hir.members[m].key;
    if (key.kind === PropKeyKind.Computed && isDynamicName(hir, key.value)) {
      first = m;
      break;
    }
  }
  if (first === null) return;
  const own = bound.memberSymbol[first];
  if (symbolIdIsSome(own) && symbolIdIsSome(bound.symbol(own).parent)) {
    const container = self.files.sym(file, bound.symbol(own).parent);
    lateBoundMembers(self, container, false);
  }
}

/**
 * The members of an object type. For an intersection of object types, this has its properties
 * and only enough of its signatures to tell whether it has any. The rest is in
 * `structuredMembers`. `null` for anything else.
 */
export function checkerMembers(self: Checker, ty: TypeId): Members | null {
  "use inline";
  const recent = self.recentMembers[ty % RECENT_MEMBERS];
  if (recent.ty === ty && self.unresolvedMembers.length === 0) {
    const resolved = recent.resolved;
    return resolved !== null ? new Members(resolved, recent.mapper) : null;
  }
  return membersNotRecent(self, ty);
}

/**
 * True if a computed name in `sym` that is being bound resolves the members of a class, or of an interface that has
 * a `thisType`.
 */
function resolvesMembersWithThisType(self: Checker, sym: Sym): boolean {
  const side = self.files.canonical(sym);
  const result = self.lateBinding.all().find(item => item[1].equals(side) && item[2] === false) ?? null;
  const height = result !== null ? result[0] : 0;
  const querys: Lasting<Query[]> = height <= self.stack.length ? subarray(self.stack.room, height, self.stack.length) : [];
  const targets = pinned(new Vec<Sym>(64));
  for (const query of querys) {
    let sym: Sym | null;
    if (query.kind === QueryKind.Shape) {
      const data2 = check_Data(self, query.value);
      if (data2.it.kind === TypeDataKind.Ref) {
        sym = data2.it.target;
      } else {
        sym = null;
      }
    } else {
      sym = null;
    }
    if (sym === null) continue;
    targets.push(sym);
  }
  return targets.all().some(x => checkerHasThisType(self, x));
}

function recentMembersOf(self: Checker, ty: TypeId): Members | null {
  "use inline";
  const recent = self.recentMembers[ty % RECENT_MEMBERS];
  const resolved = recent.resolved;
  if (resolved !== null && recent.ty === ty) return new Members(resolved, recent.mapper);
  return null;
}

function storedMembers(self: Checker, ty: TypeId): Members | null {
  "use noinline";
  const known = self.p.members.get(self.task, ty);
  if (known === null) return null;
  const resolved = self.p.shapes.at(self.task, known.shape);
  self.recentMembers[ty % RECENT_MEMBERS] = new RecentMembers(resolved, ty, known.mapper);
  return new Members(resolved, known.mapper);
}

/** `members` for a type that wasn't queried recently. */
export function membersNotRecent(self: Checker, ty: TypeId): Members | null {
  const known = self.p.members.get(self.task, ty);
  if (known !== null) {
    if (self.unresolvedMembers.length !== 0) {
      const declared = declaredMembersIfUnresolved(self, ty, known.mapper);
      if (declared !== null) return declared;
    }
    const resolved = self.p.shapes.at(self.task, known.shape);
    self.recentMembers[ty % RECENT_MEMBERS] = new RecentMembers(resolved, ty, known.mapper);
    return new Members(resolved, known.mapper);
  }
  const members = membersOnCacheMiss(self, ty);
  if (members === null) return null;
  if (self.unresolvedMembers.length !== 0) {
    const declared = declaredMembersIfUnresolved(self, ty, members.mapper);
    if (declared !== null) return declared;
  }
  return members;
}

/**
 * The members of `ty`, if they've already been resolved (`ObjectFlagsMembersResolved`).
 * Resolves nothing.
 */
export function resolvedMembers(self: Checker, ty: TypeId): Members | null {
  const recent = self.recentMembers[ty % RECENT_MEMBERS];
  if (recent.ty === ty) {
    const resolved = recent.resolved;
    return resolved !== null ? new Members(resolved, recent.mapper) : null;
  }
  const known = self.p.members.get(self.task, ty);
  if (known === null) return null;
  return new Members(self.p.shapes.at(self.task, known.shape), known.mapper);
}

/**
 * True if `members`, a result of `members(ty)`, are the stored members. Stored members stay valid for as long as
 * the task runs. Others are replaced later and don't outlive the file.
 */
export function hasStoredMembers(self: Checker, ty: TypeId, members: Members): boolean {
  "use inline";
  const stored = resolvedMembers(self, ty);
  return stored !== null && stored.resolved === members.resolved && stored.mapper === members.mapper;
}

/**
 * `resolveStructuredTypeMembers` of a type reference that has `ObjectFlagsUnresolvedMembers`:
 * the members that its class or interface declares. `mapper` is the mapper of `ty`'s members.
 * `null` if `ty` isn't such a type reference. See `unresolvedMembers`.
 */
function declaredMembersIfUnresolved(self: Checker, ty: TypeId, mapper: MapperId): Members | null {
  "use cold";
  const all = self.unresolvedMembers.all();
  const at = positionFrom(0, all.length, i => all[i][0] === mapper);
  if (at === null) return null;
  const tyData = check_Data(self, ty);
  if (tyData.it.kind !== TypeDataKind.Ref) return null;
  const target = tyData.it.target;
  if (listDeref<TypeId>(baseTypes(self, target)).length === 0) return null;
  // Anything derived from this result is only valid until that `compose` returns.
  self.lowestUnresolvedMembersHit = Math.min(self.lowestUnresolvedMembersHit, at >>> 0);
  self.unresolvedMembersHits = wrapU64(self.unresolvedMembersHits + 1n);
  markTaintedByPatternFrom(self, self.unresolvedMembers.room[at][1]);
  noteMembersInPlace(self);
  const shape = pinned(resolveDeclaredMembers(self, target));
  return new Members(provisionalShape(self, shape).resolved, mapper);
}

/**
 * `resolveDeclaredMembers`: the members that the class or interface `sym` declares itself. The
 * members of its base types aren't resolved.
 */
export function resolveDeclaredMembers(self: Checker, sym: Sym): Shape {
  "use inline";
  return buildDeclaredShape(self, sym, MAPPER_ID_IDENTITY, MemberBinding.Late, BaseMembers.Omitted, null, null);
}

/**
 * True if `resolveObjectTypeMembers` of `ty`, a reference to `target`, finds
 * `declaredMembersResolved` set and `declaredIndexInfos` nil, and no enclosing call for `ty`
 * assigns its members again. Then `ty`, and no other reference, ends up without the declared
 * index infos.
 */
function checkerGetsNoDeclaredIndexInfos(self: Checker, target: Sym, ty: TypeId): boolean {
  const all = self.declaredIndexInfosInProgress.all();
  const vec = pinned(new Vec<Declaring>());
  for (const [, , , declaring] of all) {
    if (declaring === null) continue;
    if (!declaring.symbol.equals(target)) continue;
    vec.push(declaring);
  }
  let callers = vec.all();
  if (callers.length === 0) return false;
  let found: boolean = true;
  for (;;) {
    const left = callers;
    if (left.length === 0) break;
    callers = subarray(left, 1);
    if (left[0].resolving === ty) {
      found = false;
      break;
    }
  }
  return found;
}

/**
 * True if `resolveObjectTypeMembers` of `ty`, a reference to `target`, finds `earlySymbols` in
 * `target`'s links, the names were requested by `resolveDeclaredMembers`, and no enclosing
 * call for `ty` assigns its members again. `declaredMembers` is assigned again, so `ty`, and
 * no other reference, ends up without the late-bound members.
 */
function getsEarlySymbolsPermanently(self: Checker, target: Sym, ty: TypeId): boolean {
  let isRequestedByDeclaredMembers: boolean = false;
  for (const caller of self.declaredMembersInProgress.all()) {
    if (caller.symbol.equals(target)) {
      if (caller.resolving === ty) return false;
      isRequestedByDeclaredMembers = true;
    }
  }
  return isRequestedByDeclaredMembers && isLateBinding(self, ty) && self.files.hasMembersTable(target);
}

/** `members` for a type with no cached entry. */
function membersOnCacheMiss(self: Checker, ty: TypeId): Members | null {
  const scope = beginScope(self);
  const built = membersUncached(self, ty);
  return cacheMembers(self, ty, scope, built);
}

/** Caches `built`, computed since `scope` began, as the members of `ty`. */
export function cacheMembers(self: Checker, ty: TypeId, scope: Scope, built: [Built, MapperId] | null): Members | null {
  // The entry is cached exactly when the shape is.
  const isOpen = !(built !== null && built[0].storeHandle !== null);
  const ended = endScopeAs(self, scope, isOpen);
  if (built === null) return null;
  const [built2, mapper] = built;
  const shape = built2.storeHandle;
  if (shape !== null && !(ended instanceof ThrownTaskOpen)) {
    const entry = new CachedMembers(shape, mapper);
    self.p.members.insert(self.task, ty, entry, ended);
    self.recentMembers[ty % RECENT_MEMBERS] = new RecentMembers(built2.resolved, ty, mapper);
  }
  return new Members(built2.resolved, mapper);
}

function membersUncached(self: Checker, ty: TypeId): [Built, MapperId] | null {
  const tyData = check_Data(self, ty);
  switch (tyData.it.kind) {
    case TypeDataKind.Substitution: {
      const both = substitutionIntersection(self, tyData.it.base, tyData.it.constraint);
      const bothMembers = checkerMembers(self, both);
      return bothMembers !== null ? [new Built(bothMembers.resolved, null), bothMembers.mapper] : null;
    }
    case TypeDataKind.Ref: {
      const target = tyData.it.target;
      const assigned: Built | null = membersAssignedByInnerCall(self, ty);
      if (assigned !== null) {
        noteNoMembersInPlace(self);
        return [assigned, MAPPER_ID_IDENTITY];
      }
      const finish = self.membersUpToALimit.lookUp(ty);
      if (finish !== undefined) {
        const members = finish;
        noteStateWasRead(self);
        return [members, MAPPER_ID_IDENTITY];
      }
      const declared = declaredType(self, target);
      if (check_Data(self, declared).it.kind !== TypeDataKind.Ref) return null;
      const params = typeArguments(self, declared);
      const args: Lasting<TypeId[]> = typeArgumentsOfMembers(self, ty);
      // Compared by value, because `args` can be provisional while the final arguments
      // are stored.
      const typeIds = resolvedTypeArguments(self, ty);
      const areProvisional = !(typeIds !== null && isSameList<u32>(typeIds, args, (x, y) => x === y));
      // `resolveTypeReferenceMembers`: the arguments correspond to the outer type
      // parameters of the declaration, then its own, then `this`. Without an argument for
      // `this`, `this` is the type the member is looked up in.
      const at = params.length;
      const this_ = at < args.length ? args[at] : ty;
      const actual = declared === ty ? 0 : Math.min(params.length, args.length);
      const pairs = pinned(new Vec<[u32, u32]>(64));
      const count = Math.min(params.length, args.length);
      const count2 = Math.min(count, actual);
      for (let i = 0; i < count2; i++) {
        const param = params[i];
        const arg = args[i];
        pairs.push([param, arg]);
      }
      pairs.push([intern(self, new Held({ kind: TypeDataKind.ThisParam, value: target })), this_]);
      const mapper = checkerTypes(self).mapperOf(pairs.all());
      const binding = getsEarlySymbolsPermanently(self, target, ty) ? MemberBinding.Early : MemberBinding.Late;
      // All instantiations share the declared type's shape, unless their base types depend on the type
      // arguments or on the type's members. In `interface D extends M<D>`, `D` can end up without the members
      // of `M<D>` while `D` with a `this` argument has them.
      // `ObjectFlagsUnresolvedMembers` and `ObjectFlagsMembersResolved` are per-reference flags. A different
      // reference that's requested while the shared shape is resolving the base types' members, or while
      // `getBaseTypes` is resolving the base types, is resolved separately and keeps what it gets.
      const isOtherInheriting = self.inheriting.all().some(x => x[0] === declared && x[1] !== ty);
      // `baseTypes := c.getBaseTypes(source)` of `resolveObjectTypeMembers`
      let inheritsFromTypeArguments2 = declared !== ty;
      if (inheritsFromTypeArguments2) {
        self.resolvingAtBaseTypes.push(ty);
        const inherits = inheritsFromTypeArguments(self, target);
        if (self.resolvingAtBaseTypes.length > 0) self.resolvingAtBaseTypes.pop();
        inheritsFromTypeArguments2 = inherits;
      }
      // `thisArgument` of `resolveObjectTypeMembers` is `t` itself for the reference that inherits. With a
      // `this` type in its place, this isn't the reference that keeps these members.
      const isAtBaseTypes =
        check_Data(self, this_).it.kind !== TypeDataKind.ThisParam && self.baseTypesSoFar.all().some(x => x[0].equals(target));
      const getsNoDeclaredIndexInfos = checkerGetsNoDeclaredIndexInfos(self, target, ty);
      const hasCircularBaseTypes = self.p.circularBaseTypes.get(self.task, target) !== null;
      // In `interface D extends Pick<D & E, "e">`, resolving the base type's members requests `D` with
      // `D & E` as `this` (`getApparentType(modifiersType)`). Only that reference ends up without them.
      const isOtherInheriting2 = isOtherInheriting || (declared !== ty && hasBaseTypeInProgress(self, target));
      // Which shape it gets, and what's in that shape, depends on what this checker has in progress, or on a
      // note that not every task can see.
      const dependsOnState =
        isOtherInheriting2 ||
        isAtBaseTypes ||
        getsNoDeclaredIndexInfos ||
        hasCircularBaseTypes ||
        (binding as MemberBinding) === MemberBinding.Early;
      // This covers the members of `ty`, even if the shape already exists. The shape is covered below.
      if (dependsOnState) noteStateWasRead(self);
      // `hasCircularBaseTypes` doesn't count: a task that can't see that note yet re-enters the base types
      // itself.
      if (isOtherInheriting2 || isAtBaseTypes || getsNoDeclaredIndexInfos || (binding as MemberBinding) === MemberBinding.Early)
        closeCycle(self, 0);
      let key: u32;
      let under: u32;
      if (declared !== ty && (inheritsFromTypeArguments2 || hasCircularBaseTypes || isOtherInheriting2 || isAtBaseTypes)) {
        key = ty;
        under = mapper;
      } else if ((binding as MemberBinding) === MemberBinding.Early || getsNoDeclaredIndexInfos || isOtherInheriting2) {
        // The declared type is the key of the shared shape, so its own shape is stored
        // under `paddedTypeArguments`.
        const own = declared === ty ? typeWithThisArgument(self, ty, this_) : ty;
        key = own;
        under = MAPPER_ID_IDENTITY;
      } else {
        key = declared;
        under = MAPPER_ID_IDENTITY;
      }
      const key2 = key;
      const under2 = under;
      if (this_ === ty) self.referencesInResolution.push([ty, false]);
      // `getResolvedMembersOrExportsOfSymbol`: while the late-bound names are being
      // resolved, the members with literal names are available.
      let resolved = shapeMemoBound(
        self,
        binding,
        key2,
        c => {
          if (areProvisional && key2 === ty) markTaintedFrom(c, c.frames.length - 1);
          if (dependsOnState) noteStateWasRead(c);
          return buildDeclaredShape(c, target, under2, binding, BaseMembers.Inherited, key2, ty);
        },
        c => {
          // `resolveObjectTypeMembers`: the declared members, then the base types,
          // then the members of those.
          const isBound = !isLateBinding(c, key2);
          if (!isBound && !c.files.hasMembersTable(target)) return resolveMembersFromNilLinks(c, ty, target, under2);
          if (!isBound) noteMembersFromEarlySymbols(c, target, false);
          const isInPlace = c.inheriting.all().some(x => x[0] === key2);
          let binding: MemberBinding;
          let bases: BaseMembers;
          if (isBound && isInPlace) {
            binding = MemberBinding.Late;
            bases = BaseMembers.Omitted;
          } else {
            if (isBound && c.baseTypesSoFar.all().some(x => x[0].equals(target))) {
              binding = MemberBinding.Late;
              bases = BaseMembers.Inherited;
            } else {
              binding = MemberBinding.Early;
              bases = BaseMembers.Inherited;
            }
          }
          return buildDeclaredShape(c, target, under2, binding, bases, null, ty);
        },
      );
      // `mapper` is built from the provisional arguments.
      if (areProvisional) resolved = resolved.withStoreHandle(null);
      // A separate shape is already instantiated. Its inherited members are those of the
      // instantiated base types, where `target`'s type parameters come from `args`.
      const outer = under2 === mapper ? MAPPER_ID_IDENTITY : mapper;
      if (this_ !== ty) return [resolved, outer];
      const hasIndexInfos = resolved.resolved.shape.index.length !== 0;
      const members: [Built, MapperId] =
        outer === MAPPER_ID_IDENTITY || !hasIndexInfos
          ? [resolved, outer]
          : instantiateDeclaredIndexInfos(self, ty, target, resolved, outer);
      self.referencesInResolution.length > 0 ? self.referencesInResolution.pop() : null;
      const all = self.referencesInResolution.all();
      for (let i = 0; i < all.length; i++) {
        all[i] = [all[i][0], either(all[i][1], all[i][0] === ty)];
      }
      return members;
    }
    case TypeDataKind.Anon: {
      const { origin, mapper } = tyData.it;
      if (origin.kind === OriginKind.Mapped) {
        const { first: file, second: node } = origin;
        // `resolveMappedTypeMembers` starts with no members in place, regardless of what `resolutionStart`
        // hides.
        if (self.mappedTypesInProgress.all().includes(ty)) {
          const query: Query = { kind: QueryKind.Shape, value: ty };
          if (!subarray(self.stack.room, self.resolutionStart, self.stack.length).some(other => equalsQuery(other, query))) {
            noteMembersInPlace(self);
            const noMembers = provisionalShape(self, Shape.newIn());
            return [noMembers, MAPPER_ID_IDENTITY];
          }
        }
        const resolved = shapeMemo(self, ty, c => {
          c.mappedTypesInProgress.push(ty);
          const shape = pinned(buildMappedShape(c, file, node, mapper));
          if (c.mappedTypesInProgress.length > 0) c.mappedTypesInProgress.pop();
          return shape;
        });
        return [resolved, MAPPER_ID_IDENTITY];
      }
      const identity = checkerIdentityOf(self, mapper);
      const key = identity === mapper ? ty : intern(self, new Held({ kind: TypeDataKind.Anon, origin, mapper: identity }));
      if (identity !== mapper && hasNoMembersInPlace(self, ty)) {
        const noMembers = pinned(Shape.newIn());
        return [provisionalShape(self, noMembers), MAPPER_ID_IDENTITY];
      }
      const resolved = shapeMemoOr(
        self,
        key,
        c => buildOriginShape(c, origin, MemberBinding.Late, MembersInPlace.Signatures),
        c => originShapeInTheMeantime(c, key, origin),
      );
      if (identity === mapper) return [resolved, MAPPER_ID_IDENTITY];
      return instantiateIndexInfos(self, ty, resolved, mapper);
    }
    case TypeDataKind.Fns: {
      const { decls, mapper } = tyData.it;
      const identity = checkerIdentityOf(self, mapper);
      const key = identity === mapper ? ty : internKey(self, { kind: TypeKeyKind.Fns, decls: decls, mapper: identity });
      const resolved = shapeMemo(self, key, c => {
        let shape: Pinned<Shape> = Shape.newIn();
        const all = decls;
        for (const [file, func] of all) {
          const sig = sigOfDeclaration(c, file, func);
          const isConstructor = checkerHir(c, file).fns[func].kind === FnKind.ConstructorType;
          const list = isConstructor ? shape.construct : shape.call;
          if (list.length === 0) list.reserve(decls.length);
          list.push(sig);
        }
        const all2 = decls;
        if (all2.length > 0) {
          const file = all2[0][0];
          const func = all2[0][1];
          const bound = checkerBound(c, file);
          const symbol = bound.symbolOfFunction(checkerHir(c, file), func);
          // `lateBindMember` creates a symbol without exports.
          const hasExports = symbolIdIsSome(symbol) && tableIdIsSome(bound.symbol(symbol).exports);
          const holds = hasExports && decls.every(x => x[0] === file && bound.symbolOfFunction(checkerHir(c, file), x[1]) === symbol);
          if (holds && !isLateBoundFunction(c, file, func, symbol)) shape = withExpandos(c, shape, file, symbol);
        }
        return shape;
      });
      return [resolved, identity === mapper ? MAPPER_ID_IDENTITY : mapper];
    }
    case TypeDataKind.Synth: {
      const shape = tyData.it.value;
      const resolved = membersOfSynthesizedType(self, ty, shape);
      return [resolved, MAPPER_ID_IDENTITY];
    }
    case TypeDataKind.ReverseMapped: {
      const { source, mapped, of } = tyData.it;
      const resolved = shapeMemo(self, ty, c => buildReverseMappedShape(c, ty, source, mapped, of));
      return [resolved, MAPPER_ID_IDENTITY];
    }
    case TypeDataKind.Tuple: {
      const flags = tyData.it.flags;
      countInstantiationOfTupleBaseType(self, flags);
      return tupleMembers(self, ty, ty);
    }
    case TypeDataKind.Intersection: {
      const parts = tyData.it.value;
      // Its properties. See `structuredMembers`.
      return [propertiesOfIntersection(self, ty, parts, false), MAPPER_ID_IDENTITY];
    }
    default:
      return null;
  }
}

/**
 * True if `ty` has `ObjectFlagsMembersResolved` but no members yet, because
 * `resolveAnonymousTypeMembers` is instantiating them.
 */
export function hasNoMembersInPlace(self: Checker, ty: TypeId): boolean {
  "use inline";
  const isInProgress = self.indexInfosInInstantiation.all().some(x => x.ty === ty && !x.isReference);
  if (isInProgress) noteNoMembersInPlace(self);
  return isInProgress;
}

/**
 * `noteMembersInPlace` for a type that satisfies `hasNoMembersInPlace`, or for a result
 * derived from one.
 */
export function noteNoMembersInPlace(self: Checker): void {
  noteMembersInPlace(self);
  if (self.indexInfosInInstantiation.length > 0) {
    const outermost = self.indexInfosInInstantiation.room[0];
    outermost.hits = wrapU64(outermost.hits + 1n);
  }
}

/**
 * `instantiateIndexInfos` in `resolveAnonymousTypeMembers`, which instantiates the value types
 * eagerly. `ty` is the instantiation with `mapper` of a type whose members are `target`.
 * Returns the members of `ty`.
 *
 * FOR SPEED, an instantiation shares its target's members, and each reader instantiates the
 * member it reads. For a value type that produces the same type as here, unless members in
 * place were read, for instance `ty`'s own. In that case `ty` gets its own members.
 */
function instantiateIndexInfos(self: Checker, ty: TypeId, target: Built, mapper: MapperId): [Built, MapperId] {
  const declared = target.resolved.shape;
  if (declared.index.length === 0) return [target, mapper];
  const limitHits = self.instantiationLimitHits;
  const list = mappedList<IndexInfo, u32>(declared.index, item => item.value);
  const instantiateValues: [Pinned<Vec<TypeId>>, Scope, u64] = instantiateValuesOfIndexInfos(self, ty, false, list.all(), mapper);
  const values = instantiateValues[0];
  const scope = instantiateValues[1];
  const marks: u64 = instantiateValues[2];
  if (marks === 0n) {
    const isValidForEveryCaller = self.instantiationLimitHits === limitHits && self.indexInfosInInstantiation.length === 0;
    const result = endScopeByCounters(self, scope);
    if (!(result instanceof ThrownTaskOpen) && isValidForEveryCaller) {
      const stored: Stored = result as u64;
      const index = declared.index;
      const all = values.all();
      const count = Math.min(index.length, all.length);
      for (let i = 0; i < count; i++) {
        const info = index[i];
        const value = all[i];
        if (value !== info.value && (checkerFlags(self, info.value) & TYPE_PARAMETER) === 0) {
          const key = info.value;
          self.p.instantiations.rewrite(self.task, [key, mapper], value, stored);
        }
      }
    }
    return [target, mapper];
  }
  const all = values.all();
  const values2 = pinned(new Vec<[usize, u32]>(64));
  values2.reserve(all.length);
  for (let item = 0; item < all.length; item++) {
    values2.push([item, all[item]]);
  }
  return membersWithValuesOfIndexInfos(self, ty, target, mapper, values2.all(), scope);
}

/** The identity mapper over the same type parameters. */
function checkerIdentityOf(self: Checker, mapper: MapperId): MapperId {
  const mapping = checkerTypes(self).mapping(mapper);
  if (mapping.every(x => x[0] === x[1])) return mapper;
  const pairs = pinned(new Vec<[u32, u32]>(64));
  for (const pair of mapping) pairs.push([pair[0], pair[0]]);
  return checkerTypes(self).mapperOf(pairs.all());
}

/**
 * `member` is the first declaration of a symbol with `symbolFlags`. `modifiers` is
 * `getDeclarationModifierFlagsFromSymbol`.
 */
function memberFlags(member: Member, modifiers: Flags, symbolFlags: SymFlags): PropFlags {
  let flags: PropFlags = 0;
  // `isReadonlySymbol`: the modifier only counts on a `SymbolFlagsProperty`.
  if ((modifiers & FLAGS_READONLY) !== 0 && (symbolFlags & SYM_FLAGS_PROPERTY) !== 0) flags = (flags | PROP_FLAGS_READONLY) >>> 0;
  if ((modifiers & FLAGS_PRIVATE) !== 0) flags = (flags | PROP_FLAGS_PRIVATE) >>> 0;
  if ((modifiers & FLAGS_PROTECTED) !== 0) flags = (flags | PROP_FLAGS_PROTECTED) >>> 0;
  if ((modifiers & FLAGS_ABSTRACT) !== 0) flags = (flags | PROP_FLAGS_ABSTRACT) >>> 0;
  const kind = member.kind;
  switch (kind) {
    case MemberKind.Method:
      flags = (flags | PROP_FLAGS_METHOD) >>> 0;
      break;
    case MemberKind.Getter:
    case MemberKind.Setter:
      // `bindPropertyWorker`: an `accessor` field is a getter and a setter.
      flags = (flags | PROP_FLAGS_ACCESSOR) >>> 0;
      break;
    case MemberKind.Property:
      if ((member.flags & FLAGS_ACCESSOR) !== 0) {
        flags = (flags | PROP_FLAGS_ACCESSOR) >>> 0;
        break;
      }
      break;
  }
  return flags;
}

/**
 * The members of `target` under `mapper`, computed since `scope` began, where the index infos at some positions have
 * these value types. They're stored under `key`.
 */
function membersWithValuesOfIndexInfos(
  self: Checker,
  key: TypeId,
  target: Built,
  mapper: MapperId,
  values: Lasting<[usize, TypeId][]>,
  scope: Scope,
): [Built, MapperId] {
  const shape = pinned(target.resolved.shape.cloneIn());
  const listsMut: [Lasting<Pinned<Prop>[]>, Lasting<SigId[]>, Lasting<SigId[]>, Lasting<IndexInfo[]>] = shape.listsMut();
  const props: Lasting<Pinned<Prop>[]> = listsMut[0];
  const call: Lasting<SigId[]> = listsMut[1];
  const construct: Lasting<SigId[]> = listsMut[2];
  const index: Lasting<IndexInfo[]> = listsMut[3];
  for (const prop of props) {
    instantiateProp(self, prop, mapper);
  }
  {
    for (let i = 0; i < call.length; i++) {
      const next = instantiateSig(self, call[i], mapper);
      call[i] = next;
    }
    for (let i = 0; i < construct.length; i++) {
      const next = instantiateSig(self, construct[i], mapper);
      construct[i] = next;
    }
  }
  for (let i = 0; i < index.length; i++) {
    let found: [usize, u32] | null = null;
    for (const value of values) {
      if (value[0] === i) {
        found = value;
        break;
      }
    }
    const result: [usize, u32] | null = found;
    const typeId: TypeId = result !== null ? result[1] : instantiate(self, index[i].value, mapper);
    index[i] = index[i].withValue(typeId);
  }
  const own = Resolved.of(shape);
  const result = endScope(self, scope);
  let built: Built;
  done: {
    if (!(result instanceof ThrownTaskOpen)) {
      const stored: Stored = result as u64;
      if (target.storeHandle !== null) {
        const [shapeHandle, resolved]: [Handle, Resolved] = self.p.shapes.insertRef(self.task, key, own, stored);
        built = new Built(resolved, shapeHandle);
        break done;
      }
    }
    built = provisionalMembers(self, own);
  }
  return [built, MAPPER_ID_IDENTITY];
}

/**
 * A member's name, if it's statically known. A computed name is determined only by the
 * expression's type, as in an object literal or a binding pattern
 * (`checkComputedPropertyName`, `isTypeUsableAsPropertyName`).
 */
export function memberName(self: Checker, file: FileId, key: PropKey): SemaAtom | null {
  "use inline";
  switch (key.kind) {
    case PropKeyKind.Name:
      return key.value;
    case PropKeyKind.Private:
      return key.value;
    case PropKeyKind.Computed:
      return computedMemberName(self, file, key.value);
    case PropKeyKind.None:
      return null;
  }
}

function computedMemberName(self: Checker, file: FileId, e: ExprId): SemaAtom | null {
  "use noinline";
  // For `[Symbol.iterator]`, unless `Symbol` is shadowed, read that property of the global `Symbol` without
  // checking the expression. This is very common in the default libraries.
  const hir = checkerHir(self, file);
  const kind = fileInCheckedKind(hir, e);
  if (kind.kind === ExprKindTag.Dot) {
    const { obj, name } = kind;
    const kind2 = hir.exprs[obj].kind;
    if (kind2.kind === ExprKindTag.Ident && kind2.value === KNOWN_Symbol && symbolIdIsNone(checkerBound(self, file).symbolOfExpr(obj))) {
      const global = self.files.global(KNOWN_Symbol, SYM_FLAGS_VALUE);
      if (global !== null) {
        const found = nameOfDeclaredMemberInProgress(self, file, e);
        if (found !== undefined) return found;
        // If `Symbol` has no such property, this requests the members of `Function` and `Object`, which may be what
        // the name is a member of.
        if (self.symbolNamesInProgress.all().some(other => other[0] === file && other[1] === e)) {
          self.task.holdBack();
          closeCycle(self, 0);
        } else {
          self.symbolNamesInProgress.push([file, e]);
          const constructor_ = typeOfSymbol(self, global);
          const ty = typeOfProperty(self, constructor_, name);
          if (self.symbolNamesInProgress.length > 0) self.symbolNamesInProgress.pop();
          if (ty !== null) {
            const found = propertyNameOfType(self, ty);
            if (found !== null) return found;
          }
        }
      }
    }
  }
  const ty = checkComputedPropertyName(self, file, e);
  return propertyNameOfType(self, ty);
}

/**
 * `instantiateIndexInfos` in `resolveObjectTypeMembers` of `ty`, a reference to `target` that is its own `this`,
 * whose members are those of `declared` under `mapper`. No member of `ty` is assigned yet. So a value type that needs
 * them begins the call again, and that ends at `instantiationDepth == 100`. Returns the members of `ty`.
 *
 * FOR SPEED, a reference shares the members of its target, and each reader instantiates the value type it reads.
 * `ty` only gets its own members if the call began again.
 */
function instantiateDeclaredIndexInfos(self: Checker, ty: TypeId, target: Sym, declared: Built, mapper: MapperId): [Built, MapperId] {
  const infos = pinned(new Vec<[usize, u32]>(64));
  const all: Lasting<IndexInfo[]> = declared.resolved.shape.index;
  for (let i = 0; i < all.length; i++) {
    const info = all[i];
    if (checkerTypes(self).instantiationClass(info.value) === InstantiationClass.Other) {
      const declaration = info.declaration;
      if (declaration !== null) {
        const file = declaration[0];
        const member = declaration[1];
        if (isDeclaredMember(self, target, file, member)) infos.push([i, info.value]);
      }
    }
  }
  // Once a call inside this one has assigned the members, they're in place.
  if (infos.length === 0 || self.referencesInResolution.all().some(other => other[0] === ty && other[1] === true))
    return [declared, mapper];
  const infosAll = infos.all();
  const vec: Pinned<Vec<TypeId>> = new Vec<u32>();
  vec.reserve(infosAll.length);
  for (const item of infosAll) {
    vec.push(item[1]);
  }
  const [values, scope]: [Pinned<Vec<TypeId>>, Scope, u64] = instantiateValuesOfIndexInfos(self, ty, true, vec.all(), mapper);
  let beganAgain: boolean = false;
  if (self.referencesInResolution.length > 0) {
    const item: [u32, boolean] = self.referencesInResolution.room[self.referencesInResolution.length - 1];
    beganAgain = item[0] === ty && item[1] === true;
  }
  const isInner = self.indexInfosInInstantiation.all().some(x => x.ty === ty);
  if (!beganAgain && !isInner) {
    endScope(self, scope);
    return [declared, mapper];
  }
  const all2 = infos.all();
  const valuesAll = values.all();
  const count = Math.min(all2.length, valuesAll.length);
  const values2 = pinned(new Vec<[usize, u32]>(64));
  values2.reserve(count);
  for (let i = 0; i < count; i++) {
    values2.push([all2[i][0], valuesAll[i]]);
  }
  if (!isInner) {
    const key = declaredType(self, target) === ty ? typeWithThisArgument(self, ty, ty) : ty;
    const [members, mapper2]: [Built, MapperId] = membersWithValuesOfIndexInfos(self, key, declared, mapper, values2.all(), scope);
    if (members.storeHandle === null) self.membersUpToALimit.insert(ty, members);
    return [members, mapper2];
  }
  // The inherited index infos are instantiated once those of `target` are in place.
  const all3 = self.referencesInResolution.all();
  for (let i = 0; i < all3.length; i++) {
    all3[i] = [all3[i][0], either(all3[i][1], all3[i][0] === ty)];
  }
  const unstored = new Built(declared.resolved, null);
  const [assigned, mapper2]: [Built, MapperId] = membersWithValuesOfIndexInfos(self, ty, unstored, mapper, values2.all(), scope);
  for (const item of self.indexInfosInInstantiation.all()) {
    if (item.ty === ty) item.assigned = assigned;
  }
  noteNoMembersInPlace(self);
  return [assigned, mapper2];
}

/**
 * True if the computed name `[e]` of a member of a class, interface or type literal can
 * declare a member: `e` is a literal, which the binder uses as the name (`IsDynamicName`), or
 * an entity name expression (`isLateBindableAST`).
 */
function canNameAMember(self: Checker, file: FileId, e: ExprId): boolean {
  const hir = checkerHir(self, file);
  return !isDynamicName(hir, e) || isEntityNameExpression(hir, e);
}

/** `e.Name()` of a component of an index signature, and the file it is in. */
export function nameOfIndexComponent(self: Checker, component: IndexComponent): [FileId, PropKey] {
  if (component.kind === IndexComponentKind.Property) {
    const { first: file, second: p } = component;
    return [file, checkerHir(self, file).props[p].key];
  }
  const { first: file, second: m } = component;
  return [file, checkerHir(self, file).members[m].key];
}

/**
 * The name of a member's symbol: the one the binder gives it (`getDeclarationName`), or the
 * late-bound one (`isLateBindableName`).
 */
export function declaredMemberName(self: Checker, file: FileId, key: PropKey): SemaAtom | null {
  if (key.kind === PropKeyKind.Computed) {
    const e = key.value;
    if (!canNameAMember(self, file, e)) return null;
    // `IsSignedNumericLiteral`: `TokenToString(operator) + operand.Text()`
    const hir = checkerHir(self, file);
    const kind = hir.exprs[e].kind;
    if (kind.kind === ExprKindTag.Unary) {
      const { op, operand } = kind;
      const kind2 = hir.exprs[operand].kind;
      if (kind2.kind === ExprKindTag.Number) {
        const n = kind2.value;
        const sign = op === UnOp.Plus ? letters("+") : letters("-");
        const digits = pinned(numberToString(hir.numbers[n]));
        return check_Atoms(self).intern(concat(sign, digits.bytes()).bytes());
      }
    }
  }
  return memberName(self, file, key);
}

/** `getPropertyNameFromType`: the property a value of type `ty` names when used as a key. */
export function propertyNameOfType(self: Checker, ty: TypeId): SemaAtom | null {
  const tyData = check_Data(self, ty);
  let bits: u64;
  switch (tyData.it.kind) {
    case TypeDataKind.StringLit:
      return tyData.it.value;
    case TypeDataKind.EnumLit:
      if (tyData.it.value.kind === EnumValueKind.String) return tyData.it.value.value;
      if (tyData.it.value.kind === EnumValueKind.Number) {
        bits = tyData.it.value.value;
        break;
      }
      return null;
    case TypeDataKind.NumberLit:
      bits = tyData.it.bits;
      break;
    case TypeDataKind.UniqueSymbol: {
      const { symbol, name } = tyData.it;
      const written = check_Atoms(self).bytes(name);
      const text = pinned(new Buf(written.length + "@.m".length + 20));
      text.add(written);
      switch (symbol.kind) {
        case UniqueSymbolDeclarationKind.Variable: {
          const variable = symbol.value;
          text.push(ch("@"));
          pushDecimal(text, variable.file);
          text.push(ch("."));
          pushDecimal(text, variable.id);
          break;
        }
        case UniqueSymbolDeclarationKind.Member: {
          const { first: file, second: member } = symbol;
          text.push(ch("@"));
          pushDecimal(text, file);
          text.addShort(0x6d2en, 2);
          pushDecimal(text, member);
          break;
        }
        case UniqueSymbolDeclarationKind.SymbolConstructor:
          break;
      }
      return check_Atoms(self).symbolName(text.bytes());
    }
    default:
      return null;
  }
  return numberName(self, floatOf(bits));
}

function pushDecimal(text: Pinned<Buf>, number: u32): void {
  const digits = zeros(10);
  let at: usize = 10;
  let rest: u32 = number;
  for (;;) {
    at--;
    digits[at] = ch("0") + (rest % 10);
    rest = Math.trunc(rest / 10);
    if (rest === 0) break;
  }
  text.add(cut(digits, at, 10));
}

function membersAssignedByInnerCall(self: Checker, ty: TypeId): Built | null {
  const result = self.indexInfosInInstantiation.all().find(item => item.ty === ty) ?? null;
  if (result === null) return null;
  return result.assigned;
}

/**
 * Instantiates the value types of the index signatures of `ty` while it's in `indexInfosInInstantiation`. Also
 * returns the scope that began before that and how often members in place were read in it.
 */
function instantiateValuesOfIndexInfos(
  self: Checker,
  ty: TypeId,
  isReference: boolean,
  values: Lasting<TypeId[]>,
  mapper: MapperId,
): [Pinned<Vec<TypeId>>, Scope, u64] {
  const scope = beginScope(self);
  const inPlace = self.membersInPlaceHits;
  const hitAt = self.membersInPlaceHitAt;
  self.indexInfosInInstantiation.push(
    new IndexInfosInInstantiation(
      ty,
      isReference,
      /* assigned */ null,
      /* instantiations */ HashMap.default2(OfTypesTypeIdAndMapperId),
      /* hits */ 0n,
    ),
  );
  // `resolveObjectTypeMembers` creates a mapper, so nothing is in the cache of the active one.
  const outer = isReference ? pinned(takeInstantiationsUnderActiveMappers(self)) : pinned(new Vec<[[u32, u32], [u32, u32, u64 | null]]>());
  const values2 = pinned(new Vec<u32>(64));
  values2.reserve(values.length);
  for (const value of values) {
    values2.push(instantiate(self, value, mapper));
  }
  if (isReference) {
    pinned(takeInstantiationsUnderActiveMappers(self));
    for (const [key, value] of outer.all()) self.instantiationsUpToALimit.insert(key, value);
  }
  const popped: Pinned<IndexInfosInInstantiation> | null =
    self.indexInfosInInstantiation.length > 0 ? self.indexInfosInInstantiation.pop() : null;
  const marks = wrapU64(self.membersInPlaceHits - inPlace);
  if (marks !== 0n && self.indexInfosInInstantiation.length === 0 && popped !== null && popped.hits === marks) {
    const cacheableMark = nonCacheableMark(self);
    if (cacheableMark[0] === wrapU64(scope.counters[0] + marks) && cacheableMark[1] === scope.counters[1]) {
      // The only members read in place are the ones that are complete now, and no caller has
      // seen the marks.
      self.membersInPlaceHits = inPlace as u64;
      self.cycles = scope.counters[0];
      self.membersInPlaceHitAt = hitAt;
    }
  }
  return [values2, scope, marks];
}

export function numberName(self: Checker, n: number): SemaAtom {
  // FOR SPEED: every element of an array literal with a contextual type looks up the name of
  // its index.
  const index = i32OfFloat(n);
  if (index !== n || !(index >= 0 && index < 0x100)) {
    const bits = bitsOf(n);
    const names = self.namesOfOtherNumbers;
    const at = int(wrapU64(bits * 0x9e3779b97f4a7c15n) >> 56n);
    if (names[at][0] !== bits || names[at][1] === ATOM_NONE) {
      const next = check_Atoms(self).intern(numberToString(n).bytes());
      names[at] = [bits, next];
    }
    return names[at][1];
  }
  const index2 = usizeOfInt(index);
  const names = self.namesOfSmallNumbers;
  if (names.length <= index2) names.resize(index2 + 1, ATOM_NONE);
  if (names.room[index2] === ATOM_NONE) {
    const next = check_Atoms(self).intern(numberToString(n).bytes());
    names.room[index2] = next;
  }
  return names.room[index2];
}

/** Removes the entries of `instantiationsUpToALimit` that are valid under an active mapper. */
function takeInstantiationsUnderActiveMappers(self: Checker): Vec<[[TypeId, MapperId], [u32, TypeId, u64 | null]]> {
  const entries = self.instantiationsUpToALimit;
  const { keys, values } = entries.rows;
  const taken = pinned(new Vec<[[u32, u32], [u32, u32, u64 | null]]>());
  for (let i = 0; i < keys.length; i++) if (values.room[i][0] !== 0) taken.push([keys.room[i], values.room[i]]);
  entries.retain((given: [TypeId, MapperId], value: Ref<[u32, TypeId, u64 | null]>): boolean => value.value[0] === 0);
  return taken.moved();
}

/** True if a declaration of `sym` contains `member`. */
function isDeclaredMember(self: Checker, sym: Sym, file: FileId, member: MemberId): boolean {
  let found: boolean = false;
  for (const next of listDeref<[FileId, Decl]>(self.files.declsOf(sym))) {
    const at = next[0];
    const decl: Decl = next[1];
    const members: Span<MemberId> | null = at === file ? declMembersOfClassOrInterface(decl, checkerHir(self, file)) : null;
    if (members !== null) {
      const from = members.start;
      const end = (members.start + members.len) >>> 0;
      if (anyFrom(from, end, i => memberIdFrom(i) === member)) {
        found = true;
        break;
      }
    }
  }
  return found;
}

/** Adds the members declared in `members` (the static ones or the instance ones) to `b`. */
function addMembers(
  checker: Checker,
  b: Pinned<Builder>,
  file: FileId,
  members: Span<MemberId>,
  side: ClassSide,
  binding: MemberBinding,
): void {
  const wantStatic = side === ClassSide.Static;
  const early = binding === MemberBinding.Early;
  // Only a class has a static side (`declareClassMember`). Elsewhere the modifier is an error
  // and has no effect.
  const hir = checkerHir(checker, file);
  const fromStart = members.start;
  const end = (members.start + members.len) >>> 0;
  const hasStaticSide = !(fromStart < end && isDeclaredOutsideClasses(checker, file, memberIdFrom(fromStart)));
  // Declarations with the same name form one property.
  const bound = checkerBound(checker, file);
  // Each name, the member that stands for it, and whether that one is dynamic.
  const groups = pinned(new Vec<[u32, u32, boolean]>(384));
  // Filled once there are too many groups to search one by one.
  const groupIndexes = pinned(HashMap.default2<SemaAtom, usize, typeof OfU32>(OfU32));
  const membersFrom = members.start;
  const end2 = (members.start + members.len) >>> 0;
  for (let i = membersFrom; i < end2; i++) {
    const m = memberIdFrom(i);
    const member = hir.members[m];
    const isConstructor = member.kind === MemberKind.Constructor;
    const isStatic = (member.flags & FLAGS_STATIC) !== 0;
    // `bindParameter` declares the properties of a constructor for the instance, also where it's `static`.
    if ((hasStaticSide && isStatic && !isConstructor) !== wantStatic) continue;
    const key = member.key;
    const isDynamic = key.kind === PropKeyKind.Computed && isDynamicName(hir, key.value);
    // `getResolvedMembersOrExportsOfSymbol`: `isStatic == HasStaticModifier(member)`, no
    // matter what declares the member.
    if (isDynamic && (early || isStatic !== wantStatic)) continue;
    // `getDeclarationName`: a private name outside every class is `InternalSymbolNameMissing`, and
    // `declareSymbolEx` doesn't add such a symbol to the member table.
    if (!hasStaticSide && member.key.kind === PropKeyKind.Private && !isSignatureInsideAClass(checker, file, m)) continue;
    switch (member.kind) {
      case MemberKind.Property:
      case MemberKind.Method:
      case MemberKind.Getter:
      case MemberKind.Setter: {
        const at = b.declaredNames;
        const key = member.key;
        const known =
          at !== null && key.kind === PropKeyKind.Computed && isDynamic ? checker.declaredNames.room[at].get(file, key.value) : undefined;
        const name = known !== undefined ? known : declaredMemberName(checker, file, member.key);
        if (name === null) {
          b.computedNames.push([file, m]);
          // `getMembersOfSymbol`: the instance member table also contains the type
          // parameters.
          let holds = !wantStatic;
          if (holds) {
            const x = checkerBound(checker, file).memberOwner[m];
            const holds2 =
              x.kind === MemberOwnerKind.Class
                ? !hir.classes[x.value].typeParams.isEmpty()
                : x.kind === MemberOwnerKind.Interface
                  ? !hir.interfaces[x.value].typeParams.isEmpty()
                  : false;
            holds = holds2;
          }
          b.hasNonPropertySymbols ||= holds;
          continue;
        }
        if (isDynamic && isLateBoundByAnotherCall(checker, file, m)) continue;
        let group: usize | null;
        if (groups.length <= MAX_GROUPS_SEARCHED) {
          const all = groups.all();
          group = positionFrom(0, all.length, i2 => all[i2][0] === name);
        } else {
          if (groupIndexes.rows.keys.length === 0) {
            const all = groups.all();
            for (let i2 = 0; i2 < all.length; i2++) {
              const k = all[i2][0];
              groupIndexes.insert(k, i2);
            }
          }
          const default_ = groups.length;
          const x = groupIndexes.findOrInsert(name, default_);
          group = groupIndexes.rows.values.room[x] < groups.length ? groupIndexes.rows.values.room[x] : null;
        }
        // `combineSymbolTables`: the table keeps an early-bound symbol, whether or not the late-bound one of that
        // name merges with it.
        // `declareSymbolEx`: the symbol of a declaration that was rejected, or discarded in favor of a method,
        // isn't in the table either.
        if (group === null) {
          groups.push([name, m, isDynamic]);
        } else if (!isDynamic) {
          const [, chosen, isChosenDynamic] = groups.room[group];
          if (isChosenDynamic || (bound.isMemberNotInTable(chosen) && !bound.isMemberNotInTable(m))) groups.room[group] = [name, m, false];
        }
        break;
      }
      case MemberKind.CallSignature:
        b.hasNonPropertySymbols = true;
        b.shape.call.push(sigOfFn(checker, file, member.func));
        break;
      case MemberKind.ConstructSignature:
        b.hasNonPropertySymbols = true;
        b.shape.construct.push(sigOfFn(checker, file, member.func));
        break;
      case MemberKind.IndexSignature: {
        // `getIndexInfosOfIndexSymbol` requires exactly one parameter, with a type. Of that type as
        // written, only the parts that are valid key types count.
        const f = hir.fns[member.func];
        if (f.params.len !== 1 || typeNodeIdIsNone(hir.params[f.params.at(0)].ty)) continue;
        // `resolveDeclaredMembers`: a caller that resolves the members while their index
        // signatures are being resolved gets the members without index signatures.
        const isStatic = (member.flags & FLAGS_STATIC) !== 0;
        const found = checker.declaredIndexInfosInProgress.all().some(item => {
          const own = b.declaring;
          const other = item[3];
          if (own !== null && other !== null) {
            // `declaredIndexInfos` is nil until those of all declarations are resolved.
            return own.symbol.equals(other.symbol);
          }
          let holds = item[1] === file;
          if (holds) {
            const range = members.range();
            const x = item[2];
            holds = x >= range[0] && x < range[1];
          }
          return (
            holds &&
            hir.members[item[2]].kind === MemberKind.IndexSignature &&
            ((hir.members[item[2]].flags & FLAGS_STATIC) !== 0) === isStatic
          );
        });
        if (found) continue;
        const isTypeLiteral = checkerBound(checker, file).memberOwner[m].kind === MemberOwnerKind.TypeLiteral;
        // With `early`, the innermost query isn't the one for these members. A type
        // literal has no members in place (`resolveAnonymousTypeMembers`).
        const isInPlace = !early && !isTypeLiteral;
        if (isInPlace) checker.declaredIndexInfosInProgress.push([checker.stack.length, file, m, b.declaring]);
        const value = typeNodeIdIsSome(member.ty) ? typeFromNode(checker, file, member.ty) : TYPE_ID_ANY;
        const keys = typeFromNode(checker, file, hir.params[f.params.at(0)].ty);
        if (isInPlace) checker.declaredIndexInfosInProgress.length > 0 ? checker.declaredIndexInfosInProgress.pop() : null;
        for (const key of check_Parts(checker, keys)) {
          if (!isValidIndexKeyType(checker, key)) continue;
          const base = IndexInfo.new(key, value, (member.flags & FLAGS_READONLY) !== 0);
          const info: IndexInfo = new IndexInfo(
            base.key,
            base.value,
            base.readonly,
            base.isEnumNumberIndexInfo,
            /* declaration */ [file, m],
            base.components,
          );
          // The first index signature for a key type wins.
          if (!b.shape.index.all().some(x => x.key === key)) b.shape.index.push(info);
        }
        break;
      }
      case MemberKind.Constructor: {
        b.hasNonPropertySymbols ||= !isStatic;
        const self = hir.fns[member.func].params;
        const fromStart = self.start;
        const end = (self.start + self.len) >>> 0;
        for (let i2 = fromStart; i2 < end; i2++) {
          const p = paramIdFrom(i2);
          const param = hir.params[p];
          if ((param.flags & FLAGS_PARAMETER_PROPERTY) === 0) continue;
          const kind = hir.pats[param.pat].kind;
          if (kind.kind !== PatKindTag.Ident) continue;
          const name = kind.value;
          let flags: PropFlags = 0;
          if ((param.flags & FLAGS_OPTIONAL) !== 0) flags = (flags | (PROP_FLAGS_OPTIONAL | PROP_FLAGS_WITHOUT_OPTIONALITY)) >>> 0;
          if ((param.flags & FLAGS_READONLY) !== 0) flags = (flags | PROP_FLAGS_READONLY) >>> 0;
          if ((param.flags & FLAGS_PRIVATE) !== 0) flags = (flags | PROP_FLAGS_PRIVATE) >>> 0;
          if ((param.flags & FLAGS_PROTECTED) !== 0) flags = (flags | PROP_FLAGS_PROTECTED) >>> 0;
          if ((param.flags & FLAGS_ABSTRACT) !== 0) flags = (flags | PROP_FLAGS_ABSTRACT) >>> 0;
          const symbol = checkerBound(checker, file).symbolOfDeclaration({ kind: DeclKind.ParameterProperty, value: p });
          if (symbolIdIsNone(symbol)) continue;
          const source: PropSource = { kind: PropSourceKind.Symbol, value: checker.files.sym(file, symbol) } as PropSource;
          // `ValueDeclaration` is the first of several declarations. A later one adds its `?`.
          const i3 = b.position(name);
          if (i3 !== null && equalsPropSource(b.shape.props.room[i3].source, source)) {
            const optional = (flags & (PROP_FLAGS_OPTIONAL | PROP_FLAGS_WITHOUT_OPTIONALITY)) >>> 0;
            if ((b.shape.props.room[i3].flags & PROP_FLAGS_OPTIONAL) === 0)
              b.shape.props.room[i3].flags = (b.shape.props.room[i3].flags | optional) >>> 0;
            continue;
          }
          b.add(new Prop(name, flags, source, MAPPER_ID_IDENTITY, /* nameType */ TYPE_ID_BLANK));
        }
        break;
      }
      default:
        break;
    }
  }
  b.reserve(groups.length);
  // Whether any name is late-bound, for the instance members and for the static ones.
  // Computed once per side.
  let isLateBound: [boolean | null, boolean | null] = [null, null];
  const files = checker.files;
  for (const [name, first] of groups.all()) {
    const sym = symbolOfMember(checker, file, first);
    const isStatic = (hir.members[first].flags & FLAGS_STATIC) !== 0;
    let isLateBound2 = !early;
    if (isLateBound2) {
      const known = at2(isLateBound, bitOf(isStatic));
      if (known !== null) {
        isLateBound2 = known;
      } else {
        const own = bound.symbolOfDeclaration({ kind: DeclKind.Member, value: first });
        const parent = bound.symbol(own).parent;
        const known = symbolIdIsSome(parent) && lateBoundMembers(checker, checker.files.sym(file, parent), isStatic) !== null;
        const at = bitOf(isStatic);
        isLateBound = with2(isLateBound, at, known);
        isLateBound2 = known;
      }
    }
    // All its declarations, across all declarations of the class or interface. Overloads of
    // a merged interface stay in declaration order. Call resolution reorders them.
    const list = isLateBound2 ? pinned(membersOfSymbol(checker, sym)) : pinned(membersAmong(listDeref(checker.files.declsOf(sym))));
    const symbolFlags = isLateBound2 ? flagsOfProperty(checker, sym) : files.flags(sym);
    const prop = pinned(
      new Prop(
        name,
        flagsOfDeclarations(checker, list.all(), symbolFlags),
        { kind: PropSourceKind.Symbol, value: sym },
        MAPPER_ID_IDENTITY,
        /* nameType */ TYPE_ID_BLANK,
      ),
    );
    const i = b.position(name);
    if (i === null) {
      b.addNew(prop);
    } else if (i !== null && !equalsPropSource(b.shape.props.room[i].source, prop.source)) {
      // A symbol that `declareSymbolEx` or `mergeSymbol` rejected isn't in any table.
      // Between an early-bound and a late-bound symbol, the late-bound one is rejected,
      // wherever it's declared.
      const source = b.shape.props.room[i].source;
      const x = source.kind === PropSourceKind.Symbol && files.symbol(source.value).name === computed;
      if (x && !(prop.source.kind === PropSourceKind.Symbol && files.symbol(prop.source.value).name === computed)) {
        b.shape.props.room[i].become(prop);
      }
    } else {
      if (i === null) unreachable();
      // The same symbol again, in another declaration of the class or interface.
      const existingProp = b.shape.props.room[i];
      let other: PropFlags = prop.flags;
      // A parameter property and a member with the same name are one symbol.
      // `getDeclarationModifierFlagsFromSymbol`: the getter or `symbol.ValueDeclaration`
      // determines its flags.
      if (
        list.all().some(x => checkerHir(checker, x[0]).members[x[1]].kind === MemberKind.Getter) ||
        isSomeAnd(files.valueDeclaration(sym), valueDeclaration => valueDeclaration[1].kind === DeclKind.Member)
      ) {
        const old = existingProp.flags;
        existingProp.flags = other;
        other = old;
      }
      existingProp.flags = (existingProp.flags | (other & (PROP_FLAGS_ACCESSOR | PROP_FLAGS_WRITE_ONLY))) >>> 0;
      if ((other & PROP_FLAGS_OPTIONAL) !== 0 && (existingProp.flags & PROP_FLAGS_OPTIONAL) === 0) {
        const isMethod = (existingProp.flags & PROP_FLAGS_METHOD) !== 0;
        existingProp.flags = (existingProp.flags | PROP_FLAGS_OPTIONAL) >>> 0;
        if (!isMethod) existingProp.flags = (existingProp.flags | PROP_FLAGS_WITHOUT_OPTIONALITY) >>> 0;
        else existingProp.flags = (existingProp.flags & ~PROP_FLAGS_WITHOUT_OPTIONALITY) >>> 0;
      }
    }
  }
}

const MAX_GROUPS_SEARCHED: usize = 32;

/** True if `m` is a member of an interface or a type literal. */
function isDeclaredOutsideClasses(self: Checker, file: FileId, m: MemberId): boolean {
  const x = checkerBound(self, file).memberOwner[m];
  if (x.kind === MemberOwnerKind.Interface || x.kind === MemberOwnerKind.TypeLiteral) return true;
  return false;
}

/** `GetContainingClass(node) != nil` for the member `m` of an interface or a type literal. */
export function isSignatureInsideAClass(self: Checker, file: FileId, m: MemberId): boolean {
  const bound = checkerBound(self, file);
  const item = bound.memberOwner[m];
  let scopeId: ScopeId;
  if (item.kind === MemberOwnerKind.TypeLiteral) {
    const node = item.value;
    scopeId = bound.typeScope[node];
  } else if (item.kind === MemberOwnerKind.Interface) {
    const i = item.value;
    scopeId = bound.interfaceScope[i];
  } else {
    return true;
  }
  let scope: ScopeId = scopeId;
  while (scopeIdIsSome(scope)) {
    if (bound.scopes[scope].kind.kind === ScopeKindTag.Class) return true;
    scope = bound.scopes[scope].parent;
  }
  return false;
}

/**
 * The flags of one property, computed from its declarations `list`, which are in source order,
 * and from `symbol.Flags`.
 */
function flagsOfDeclarations(self: Checker, list: Lasting<[FileId, MemberId][]>, symbolFlags: SymFlags): PropFlags {
  // `getDeclarationModifierFlagsFromSymbol`: the getter determines them, or
  // `ValueDeclaration` if there's no getter.
  let file: u32;
  let modifierSource: u32;
  if ((symbolFlags & SYM_FLAGS_GET_ACCESSOR) !== 0) {
    const hir2 = list.find(item => checkerHir(self, item[0]).members[item[1]].kind === MemberKind.Getter) ?? list[0];
    file = hir2[0];
    modifierSource = hir2[1];
  } else {
    const pair = list[0];
    file = pair[0];
    modifierSource = pair[1];
  }
  const first = checkerHir(self, list[0][0]).members[list[0][1]];
  const modifiers = checkerHir(self, file).members[modifierSource].flags;
  let flags: PropFlags = memberFlags(first, modifiers, symbolFlags);
  // Only class members can be private or protected. Elsewhere the modifier is an error and
  // has no effect.
  if (isDeclaredOutsideClasses(self, file, modifierSource)) flags = (flags & ~(PROP_FLAGS_PRIVATE | PROP_FLAGS_PROTECTED)) >>> 0;
  // `addDeclarationToSymbol`: each declaration adds its flags to the one symbol, so one `?` makes it optional.
  if (list.some(x => (checkerHir(self, x[0]).members[x[1]].flags & FLAGS_OPTIONAL) >>> 0 === FLAGS_OPTIONAL)) {
    flags = (flags | PROP_FLAGS_OPTIONAL) >>> 0;
    // A method includes `undefined` if any of its declarations is optional
    // (`getTypeOfFuncClassEnumModule`), a property if the declaration that determines its
    // type is (`getTypeForVariableLikeDeclaration`). `getTypeOfAccessors` never adds it.
    if (
      (flags & PROP_FLAGS_METHOD) === 0 &&
      ((first.flags & FLAGS_OPTIONAL) === 0 ||
        hasGetOrSetAccessor(self, list) ||
        list.some(x => (checkerHir(self, x[0]).members[x[1]].flags & FLAGS_ACCESSOR) >>> 0 === FLAGS_ACCESSOR))
    )
      flags = (flags | PROP_FLAGS_WITHOUT_OPTIONALITY) >>> 0;
  }
  if ((symbolFlags & SYM_FLAGS_ACCESSOR) >>> 0 === SYM_FLAGS_SET_ACCESSOR) flags = (flags | PROP_FLAGS_WRITE_ONLY) >>> 0;
  // `isReadonlySymbol`
  if ((symbolFlags & SYM_FLAGS_ACCESSOR) !== 0 && (symbolFlags & SYM_FLAGS_SET_ACCESSOR) === 0) flags = (flags | PROP_FLAGS_READONLY) >>> 0;
  return flags;
}

/** `isValidIndexKeyType` */
export function isValidIndexKeyType(self: Checker, ty: TypeId): boolean {
  if (ty === TYPE_ID_STRING || ty === TYPE_ID_NUMBER || ty === TYPE_ID_SYMBOL || isPatternLiteral(self, ty)) return true;
  const tyData = check_Data(self, ty);
  if (tyData.it.kind === TypeDataKind.Intersection) {
    const parts = tyData.it.value;
    return !isGeneric(self, ty) && parts.some(x => isValidIndexKeyType(self, x));
  }
  return false;
}

/** `getTypeOfSymbol(e.Symbol())` for a component of an index signature. */
export function typeOfIndexComponent(self: Checker, component: IndexComponent): TypeId {
  if (component.kind === IndexComponentKind.Property) {
    const file = component.first;
    return typeOfLiteralProp(self, file, component.second);
  }
  const { first: file, second: m } = component;
  const ty = typeOfMemberDeclaration(self, file, m);
  // An optional member may be undefined.
  if ((checkerHir(self, file).members[m].flags & FLAGS_OPTIONAL) !== 0) return optionalProperty(self, ty);
  return ty;
}

/**
 * `getIndexInfosOfIndexSymbol`, for the declarations that `lateBindIndexSignature` has added
 * to the index symbol: `[k] = v` with a `k` of type string, number or symbol implies an index
 * signature for that key type, together with the sibling members whose names match that key
 * type. `b` has the members and index signatures of all the symbol's declarations, and its
 * properties are the siblings.
 */
function addIndexSignaturesOfComputedNames(self: Checker, b: Pinned<Builder>): void {
  const computed = pinned(b.computedNames.taken());
  if (computed.length === 0) return;
  const first = computed.room[0];
  // A caller that resolves the members while their index signatures are being resolved gets
  // the members without index signatures.
  if (
    self.declaredIndexInfosInProgress.all().some(x => {
      const own = b.declaring;
      const other = x[3];
      return own !== null && other !== null ? own.symbol.equals(other.symbol) : x[1] === first[0] && x[2] === first[1];
    })
  ) {
    return;
  }
  self.declaredIndexInfosInProgress.push([self.stack.length, first[0], first[1], b.declaring]);
  addIndexSignaturesImpliedBy(self, b, computed.all());
  if (self.declaredIndexInfosInProgress.length > 0) self.declaredIndexInfosInProgress.pop();
}

/** `addIndexSignaturesOfComputedNames` for the members `computed`. */
function addIndexSignaturesImpliedBy(self: Checker, b: Pinned<Builder>, computed: Lasting<[FileId, MemberId][]>): void {
  // For string, number and symbol keys.
  let hasComputed: [boolean, boolean, boolean] = [false, false, false];
  let readonly: [boolean, boolean, boolean] = [true, true, true];
  // `propertySymbols` before the siblings, with `isSymbolWithNumericName` and
  // `isSymbolWithSymbolName`.
  const declaring = pinned(new Vec<[IndexComponent, boolean, boolean]>());
  for (const [file, m] of computed) {
    const member = checkerHir(self, file).members[m];
    const memberKey = member.key;
    if (memberKey.kind !== PropKeyKind.Computed) continue;
    const e = memberKey.value;
    // `isLateBindableIndexSignature`
    if (!canNameAMember(self, file, e)) continue;
    const key = typeOfExpr(self, file, e);
    // "Explicit index for key type takes priority"
    if (b.shape.index.all().some(x => x.key === key)) continue;
    // A key that isn't definitely a number or a symbol counts as a string.
    let kind: usize;
    if (isAssignable(self, key, TYPE_ID_NUMBER)) {
      kind = 1;
    } else if (isAssignable(self, key, TYPE_ID_SYMBOL)) {
      kind = 2;
    } else {
      const anyKey = checkerUnion(self, GET_INDEX_TYPE_EX_TABLE);
      if (!isAssignable(self, key, anyKey)) continue;
      kind = 0;
    }
    hasComputed = with3(hasComputed, kind, true);
    readonly = with3(readonly, kind, both(at3(readonly, kind), (member.flags & FLAGS_READONLY) !== 0));
    // An `any` key can be a number and a symbol.
    const isSymbol = kind === 2 || (kind === 1 && isAssignable(self, key, TYPE_ID_SYMBOL));
    declaring.push([{ kind: IndexComponentKind.Member, first: file, second: m }, kind === 1, isSymbol]);
  }
  if (!(true === hasComputed[0] || true === hasComputed[1] || true === hasComputed[2])) return;
  // `getObjectLiteralIndexInfo`: the string index signature covers every member that isn't
  // named by a symbol (`isSymbolWithSymbolName`), including those named by a number.
  const values: [Pinned<Vec<TypeId>>, Pinned<Vec<TypeId>>, Pinned<Vec<TypeId>>] = [
    pinned(new Vec<u32>()),
    pinned(new Vec<u32>()),
    pinned(new Vec<u32>()),
  ];
  const components: [Pinned<Vec<IndexComponent>>, Pinned<Vec<IndexComponent>>, Pinned<Vec<IndexComponent>>] = [
    pinned(new Vec<IndexComponent>()),
    pinned(new Vec<IndexComponent>()),
    pinned(new Vec<IndexComponent>()),
  ];
  const add = (value: TypeId, component: IndexComponent | null, isNumeric: boolean, isSymbol: boolean): void => {
    const all: Lasting<boolean[]> = [!isSymbol, isNumeric, isSymbol];
    for (let kind = 0; kind < 3; kind++) {
      const covers = all[kind];
      if (covers && at3(hasComputed, kind)) {
        at3(values, kind).push(value);
        const list = at3(components, kind);
        if (component !== null) list.push(component);
      }
    }
  };
  const all = declaring.all();
  for (const [component, isNumeric, isSymbol] of all) add(typeOfIndexComponent(self, component), component, isNumeric, isSymbol);
  // `getTypeOfSymbol` of a symbol that isn't a property is the error type.
  if (b.hasNonPropertySymbols) add(TYPE_ID_ERROR, null, false, false);
  for (const prop of b.shape.props.all()) {
    const isSymbol = check_Atoms(self).isSymbolName(prop.name);
    // `symbol.Declarations[0]`
    const source = prop.source;
    let first: [FileId, Decl] | null;
    if (source.kind === PropSourceKind.Symbol) {
      const sym = source.value;
      const decls = listDeref<[FileId, Decl]>(declarationsOfProperty(self, sym));
      first = decls.length > 0 ? decls[0] : null;
    } else {
      first = null;
    }
    const isNumeric = hasComputed[1] && isSymbolWithNumericName(self, prop.name, first);
    if (!((hasComputed[0] && !isSymbol) || isNumeric || (hasComputed[2] && isSymbol))) continue;
    const value = typeOfProp(self, prop, MAPPER_ID_IDENTITY);
    // `isSymbolWithComputedName`. `["a"]` is stored as a plain name.
    let component: IndexComponent | null;
    if (first !== null && first[1].kind === DeclKind.Member) {
      const file = first[0];
      const m = getValueOfDecl(first[1]);
      const hir = checkerHir(self, file);
      let hasComputedName = hir.members[m].key.kind === PropKeyKind.Computed;
      if (!hasComputedName) {
        const all = cowDeref_U8s(hir.text);
        const at = hir.members[m].namePos;
        hasComputedName = at < all.length && all[at] === ch("[");
      }
      component = hasComputedName ? { kind: IndexComponentKind.Member, first: file, second: m } : null;
    } else {
      component = null;
    }
    add(value, component, isNumeric, isSymbol);
  }
  for (let kind = 0; kind < GET_INDEX_TYPE_EX_TABLE.length; kind++) {
    const key = GET_INDEX_TYPE_EX_TABLE[kind];
    if (!at3(hasComputed, kind) || b.shape.index.all().some(x => x.key === key)) continue;
    const base = IndexInfo.new(key, unionReduced(self, at3(values, kind).all()), at3(readonly, kind));
    b.shape.index.push(
      new IndexInfo(
        base.key,
        base.value,
        base.readonly,
        base.isEnumNumberIndexInfo,
        base.declaration,
        checkerTypes(self).internComponents(at3(components, kind).all()),
      ),
    );
  }
}

/** `isSymbolWithNumericName` for a symbol named `name` whose `Declarations[0]` is `first`. */
function isSymbolWithNumericName(self: Checker, name: SemaAtom, first: [FileId, Decl] | null): boolean {
  if (isNumericName(self, name)) return true;
  // `isNumericName`: the text of a non-computed name is the symbol's name.
  if (!(first !== null && first[1].kind === DeclKind.Member)) return false;
  const file = first[0];
  const m = getValueOfDecl(first[1]);
  const key = checkerHir(self, file).members[m].key;
  if (key.kind !== PropKeyKind.Computed) return false;
  // `isNumericComputedName`
  const ty = checkComputedPropertyName(self, file, key.value);
  return isAssignableToKind(self, ty, isNumberLike, TYPE_ID_NUMBER, false);
}

/** `SymbolName`: `#x` for a private name, and any other name unchanged. */
export function writtenName(self: Checker, name: SemaAtom): Bytes {
  return atomWrittenName(check_Atoms(self).bytes(name));
}

/** `isStaticPrivateIdentifierProperty` */
export function isStaticPrivateName(self: Checker, prop: Pinned<Prop>): boolean {
  const valueDeclaration = valueDeclarationOfProp(self, prop);
  if (valueDeclaration !== null && valueDeclaration[1].kind === DeclKind.Member) {
    const file = valueDeclaration[0];
    const m = getValueOfDecl(valueDeclaration[1]);
    const member = treesOfAnyFile(self, file).hir.members[m];
    if (member.key.kind === PropKeyKind.Private && (member.flags & FLAGS_STATIC) !== 0) return true;
  }
  return false;
}

/**
 * `isSpreadableProperty`: a property counts as an own property if it isn't a method, an
 * accessor or a `#x`, or if it isn't declared in a class.
 */
export function isSpreadableProperty(self: Checker, prop: Pinned<Prop>): boolean {
  // Sets `inClass` if any declaration is in a class, and `isPrivate` if any is named `#x`.
  if (
    prop.source.kind === PropSourceKind.Symbol &&
    (prop.flags & (PROP_FLAGS_METHOD | PROP_FLAGS_ACCESSOR | PROP_FLAGS_WRITE_ONLY)) === 0
  ) {
    const atoms2 = check_Atoms(self).bytes(prop.name);
    if (!(atoms2.length >= 1 && (atoms2[0] === ch("#") || atoms2[0] === 254))) return true;
  }
  let inClass: boolean = false;
  let isPrivate: boolean = false;
  const ref = new Ref<boolean>(inClass);
  const ref2 = new Ref<boolean>(isPrivate);
  scanDeclarations(self, prop.source, ref, ref2);
  inClass = ref.value;
  isPrivate = ref2.value;
  // `createUnionOrIntersectionProperty`: a property that several members of an intersection
  // have is never a method.
  const kinds =
    prop.source.kind === PropSourceKind.Intersected
      ? PROP_FLAGS_ACCESSOR | PROP_FLAGS_WRITE_ONLY
      : PROP_FLAGS_METHOD | PROP_FLAGS_ACCESSOR | PROP_FLAGS_WRITE_ONLY;
  return !inClass || (!isPrivate && (prop.flags & kinds) === 0);
}

function scanDeclarations(c: Checker, source: PropSource, inClass: Ref<boolean>, isPrivate: Ref<boolean>): void {
  if (source.kind === PropSourceKind.Symbol) {
    const sym = source.value;
    const all = listDeref<[FileId, Decl]>(declarationsOfProperty(c, sym));
    for (const [file, decl] of all) {
      if (decl.kind !== DeclKind.Member) continue;
      const m = decl.value;
      const x = checkerBound(c, file).memberOwner[m];
      inClass.value ||= x.kind === MemberOwnerKind.Class;
      const key = checkerHir(c, file).members[m].key;
      isPrivate.value ||= key.kind === PropKeyKind.Private;
    }
    return;
  }
  if (source.kind === PropSourceKind.Intersected) {
    const parts = source.second;
    for (const part of parts) scanDeclarations(c, part.source, inClass, isPrivate);
  }
}

/**
 * `getTypeWithThisArgument`: `ty` with `thisArgument` substituted for `this` in its members.
 * The argument is appended to a reference's type arguments, where `members` finds it. An
 * intersection is mapped member by member.
 */
export function typeWithThisArgument(self: Checker, ty: TypeId, thisArgument: TypeId): TypeId {
  return typeWithThisArgumentEx(self, ty, thisArgument, false);
}

/**
 * With `needApparentType`, a type that doesn't take a `this` argument is replaced by its
 * apparent type.
 */
export function typeWithThisArgumentEx(self: Checker, ty: TypeId, thisArgument: TypeId, needApparentType: boolean): TypeId {
  const tyData = check_Data(self, ty);
  switch (tyData.it.kind) {
    case TypeDataKind.Ref: {
      const { target, args } = tyData.it;
      // FOR SPEED: every `this.x` in a class asks for the class with the same `this` argument.
      const known = self.recentWithThis.get(ty, thisArgument);
      if (known !== null) return known;
      const isGiven = typeArgumentsActual(args) !== null;
      const declared = declaredType(self, target);
      const args2 = typeArguments(self, ty);
      const declaredData = check_Data(self, declared);
      if (
        declaredData.it.kind !== TypeDataKind.Ref ||
        typeArguments(self, declared).length !== args2.length ||
        (args2.length === 0 && !checkerHasThisType(self, target))
      )
        return ty;
      const withThis = pinned(new Vec<u32>(64));
      withThis.add(args2);
      for (const item of [thisArgument] as const) withThis.push(item);
      const typesTypeId = internKey(self, { kind: TypeKeyKind.Ref, target, args: withThis.all() });
      // Same rule as for `recentInstantiations`. Deferred type arguments can still change.
      if (isGiven && (typeIdIsLocal(ty) || typeIdIsLocal(thisArgument) || !typeIdIsLocal(typesTypeId)))
        self.recentWithThis.put(ty, thisArgument, typesTypeId);
      return typesTypeId;
    }
    case TypeDataKind.Intersection: {
      const parts = tyData.it.value;
      const withThis = mappedList<u32, u32>(parts, item => typeWithThisArgumentEx(self, item, thisArgument, needApparentType));
      // The reference created for a tuple is a different type, so the intersection is
      // too.
      const holds = isSameList<u32>(withThis.all(), parts, (x, y) => x === y) && !parts.some(x => isTuple(self, x));
      if (holds) return ty;
      return intersection(self, withThis.all());
    }
    case TypeDataKind.Tuple:
      // A tuple has no slot for the argument. The recreated reference has no alias.
      return withoutAliasOfReference(self, ty);
  }
  if (needApparentType) return apparentType(self, ty);
  return ty;
}

/**
 * True if the declared type of the class or interface `sym` is a type reference, which has a
 * `thisType` (`getDeclaredTypeOfClassOrInterface`).
 */
export function checkerHasThisType(self: Checker, sym: Sym): boolean {
  if ((self.files.flags(sym) & SYM_FLAGS_CLASS) !== 0) return true;
  const known = self.thisTypes.lookUp(sym);
  if (known !== undefined) {
    return known;
  }
  // `links.declaredType` is assigned first, so an interface that extends itself finds its
  // type without a `thisType`.
  self.thisTypes.insert(sym, false);
  self.thisTypesInProgress.push(sym);
  const hasThisType =
    pinned(localTypeParamsOfSymbol(self, sym)).length !== 0 ||
    listDeref<TypeId>(outerTypeParamsOfSymbol(self, sym)).length !== 0 ||
    !isThislessInterface(self, sym);
  if (self.thisTypesInProgress.length > 0) self.thisTypesInProgress.pop();
  self.thisTypes.insert(sym, hasThisType);
  return hasThisType;
}

/**
 * `thisArgument` of `getTypeWithThisArgument(base, t.thisType)`, where `t` is `sym`'s declared type. If `t` has no
 * `thisType`, it's the `thisType` of `base`'s target.
 */
export function thisArgumentForBaseType(self: Checker, sym: Sym, base: TypeId): TypeId {
  const hasThisType = checkerHasThisType(self, sym);
  const baseData = check_Data(self, base);
  const owner = baseData.it.kind === TypeDataKind.Ref && !hasThisType ? baseData.it.target : sym;
  return intern(self, new Held({ kind: TypeDataKind.ThisParam, value: owner }));
}

/** `isThislessInterface` */
function isThislessInterface(self: Checker, sym: Sym): boolean {
  for (const [file, decl] of listDeref<[FileId, Decl]>(self.files.declsOf(sym))) {
    if (decl.kind !== DeclKind.Interface) continue;
    const i = decl.value;
    const hir = checkerHir(self, file);
    const bound = checkerBound(self, file);
    if (bound.interfaceContainsThis[i]) return false;
    const range = hir.interfaces[i].extends_.range();
    const all = hir.ids;
    const [from, to] = range;
    for (let i2 = from; i2 < to; i2++) {
      const node = typeNodeIdFrom(all[i2]);
      // `ast.IsEntityNameExpression(node.Expression())`
      const kind = hir.types[node].kind;
      if (kind.kind !== TypeNodeKindTag.Ref) continue;
      const name = kind.name;
      const scope = bound.typeScope[node];
      const base = resolveTypeReferenceName(self, file, scope, name, true);
      if (!(base !== null && (self.files.flags(base) & SYM_FLAGS_INTERFACE) !== 0 && !checkerHasThisType(self, base))) return false;
    }
  }
  return true;
}

/**
 * `resolveTypeReferenceMembers` for a tuple: the shape `createTupleTargetType` builds, cached
 * per element flags, and the mapper for its type parameters and for `this`. `null` if `ty`
 * isn't a tuple.
 */
function tupleMembers(self: Checker, ty: TypeId, thisArgument: TypeId): [Built, MapperId] | null {
  const tyData = check_Data(self, ty);
  if (tyData.it.kind !== TypeDataKind.Tuple) return null;
  const flags = tyData.it.flags;
  const readonly = tyData.it.readonly;
  const pairs = pinned(new Vec<[u32, u32]>(64));
  const arguments_: Lasting<TypeId[]> = typeArgumentsOfMembers(self, ty);
  const count = arguments_.length;
  for (let i = 0; i < count; i++) {
    const argument = arguments_[i];
    const parameter = intern(self, new Held({ kind: TypeDataKind.Marker, value: { kind: MarkerKind.TupleElement, value: i } }));
    pairs.push([parameter, argument]);
  }
  const all = pairs.all();
  const parameters = pinned(new Vec<u32>());
  parameters.reserve(all.length);
  for (const item of all) parameters.push(item[0]);
  const this_ = intern(self, new Held({ kind: TypeDataKind.Marker, value: { kind: MarkerKind.TupleThis } }));
  // Labels don't change the members, so tuples that differ only in labels share one shape.
  const flags2 = pinned(new Vec<Wide>(128));
  flags2.reserve(flags.length);
  for (const flag of flags) flags2.push(elemFlagsWithLabel(flag, LABELED_DECLARATION_NONE));
  const target = internKey(self, { kind: TypeKeyKind.Tuple, elems: parameters.all(), flags: flags2.all(), readonly });
  let resolved = shapeMemo(self, target, c => buildTupleShape(c, this_, parameters.all(), flags2.all(), readonly));
  // The mapper is built from `arguments`, which are provisional unless they're the stored
  // ones.
  const typeArguments = resolvedTypeArguments(self, ty);
  if (!(typeArguments !== null && isSameList<u32>(typeArguments, arguments_, (x, y) => x === y))) resolved = resolved.withStoreHandle(null);
  pairs.push([this_, thisArgument]);
  return [resolved, checkerTypes(self).mapperOf(pairs.all())];
}

/** `resolveStructuredTypeMembers(getTypeWithThisArgument(ty, thisArgument))` */
function membersWithThis(self: Checker, ty: TypeId, thisArgument: TypeId): Members | null {
  return typeAndMembersWithThis(self, ty, thisArgument)[1];
}

/**
 * `membersWithThis`, plus `getTypeWithThisArgument(ty, thisArgument)`. For a tuple that's `ty`, which has no
 * slot for the argument.
 */
function typeAndMembersWithThis(self: Checker, ty: TypeId, thisArgument: TypeId): [TypeId, Members | null] {
  const built = tupleMembers(self, ty, thisArgument);
  if (built !== null) {
    const [built2, mapper] = built;
    const members = new Members(built2.resolved, mapper);
    return [ty, members];
  }
  const ty2 = typeWithThisArgument(self, ty, thisArgument);
  return [ty2, checkerMembers(self, ty2)];
}

/**
 * `resolveStructuredTypeMembers(apparent)`, where `apparent` is `getApparentType(ty)`.
 * `getApparentType` passes the type variable `ty` as the `this` argument to a base constraint
 * that's a reference, and to the reference that the members of an intersection become. That intersection is the
 * base constraint or `ty` itself. A tuple has no slot for it. No other apparent type gets a `this` argument.
 */
function membersOfApparentType(self: Checker, ty: TypeId, apparent: TypeId): Members | null {
  if (ty !== apparent && isTuple(self, apparent)) {
    const isPassed = check_IsDeferred(self, ty)
      ? holdsFor(baseConstraint(self, ty), constraint => isTuple(self, constraint) || isIntersection(self, constraint))
      : isIntersection(self, ty);
    if (isPassed) return membersWithThis(self, apparent, ty);
  }
  return checkerMembers(self, apparent);
}

/** The members `resolveObjectTypeMembers` inherits from one base type. */
function inherit(self: Checker, b: Pinned<Builder>, base: TypeId, this_: TypeId | null): void {
  // `anyBaseTypeIndexInfo`
  if (base === TYPE_ID_ANY) {
    if (!b.shape.index.all().some(x => x.key === TYPE_ID_STRING)) b.shape.index.push(IndexInfo.new(TYPE_ID_STRING, TYPE_ID_ANY, false));
    return;
  }
  // `instantiatedBaseType`: `this` in an inherited member is the derived type. This step comes first, because in
  // an intersection's apparent type `this` is the intersection.
  const base2 = this_ !== null ? typeWithThisArgument(self, base, this_) : base;
  // `getPropertiesOfType`, `getSignaturesOfType` and `getIndexInfosOfType` work on
  // `getReducedApparentType`. For a union that means the members common to all its
  // constituents.
  const base3 = reducedApparentTypeAsObject(self, base2);
  // A tuple has no slot for the argument.
  const members = this_ !== null ? membersWithThis(self, base3, this_) : checkerMembers(self, base3);
  if (members === null) return;
  // Nothing that uses them is kept, and in a long chain of base types they'd take gigabytes.
  if (waitsForLastRound(self)) return;
  const mapper = members.mapper;
  b.reserve(members.resolved.shape.props.length);
  const composed = pinned(Composed.new(mapper));
  for (const prop of members.resolved.shape.props) {
    if (b.has(prop.name)) continue;
    const prop2 = pinned(copyForHeir(self, prop, mapper, composed));
    b.addNew(prop2);
  }
  const data2 = check_Data(self, base3);
  let members2: Members;
  if (data2.it.kind === TypeDataKind.Intersection) {
    const members3 = structuredMembers(self, base3);
    if (members3 !== null) members2 = members3;
    else return;
  } else {
    members2 = members;
  }
  for (const sig of members2.callSignatures()) {
    const sig2 = instantiateSig(self, sig, mapper);
    b.shape.call.push(sig2);
  }
  for (const sig of members2.constructSignatures()) {
    const sig2 = instantiateSig(self, sig, mapper);
    b.shape.construct.push(sig2);
  }
  for (const info of members2.indexInfos()) {
    if (b.shape.index.all().some(x => x.key === info.key)) continue;
    const value = instantiate(self, info.value, mapper);
    b.shape.index.push(new IndexInfo(info.key, value, info.readonly, info.isEnumNumberIndexInfo, info.declaration, info.components));
  }
}

/**
 * The copy of `prop` that an heir gets. `prop` is a property of a base type whose members have `mapper`. `composed`
 * is for the properties of that base type.
 */
export function copyForHeir(self: Checker, prop: Pinned<Prop>, mapper: MapperId, composed: Pinned<Composed>): Prop {
  const prop2 = pinned(prop.cloneIn());
  if (checkerTypes(self).separateKey(prop2) !== null) {
    composeMapperOfProp(self, prop2, mapper);
    // The composed mapper includes the property's key, so no other property shares it.
    composed.become(Composed.new(mapper));
    return prop2.moved();
  }
  const source = prop2.source;
  matched: {
    switch (source.kind) {
      case PropSourceKind.Type: {
        let t: u32 = source.value;
        t = instantiate(self, t, mapper);
        prop2.source = { kind: PropSourceKind.Type, value: t } as PropSource;
        break matched;
      }
      case PropSourceKind.Copy: {
        let t: u32 = source.first;
        t = instantiate(self, t, mapper);
        prop2.source = withFirstOfPropSource(prop2.source, t);
        break matched;
      }
      case PropSourceKind.Symbol: {
        if ((prop2.flags & PROP_FLAGS_THISLESS) !== 0) break matched;
        const sym = source.value;
        if (prop2.mapper === MAPPER_ID_IDENTITY && isThislessForThisMapper(self, sym)) {
          // `instantiateSymbol` returns the symbol unchanged. A symbol that it instantiated
          // for a base type has a mapper.
          prop2.flags = (prop2.flags | PROP_FLAGS_THISLESS) >>> 0;
          break matched;
        }
        break;
      }
    }
    const isMember = prop2.source.kind === PropSourceKind.Symbol;
    if (prop2.mapper === MAPPER_ID_IDENTITY) {
      prop2.mapper = mapper;
      if (isMember) {
        if (composed.isBaseDeep === null) composed.isBaseDeep = mapsToDeepReferences(self, mapper);
        const isDeep = composed.isBaseDeep;
        if (isDeep) prop2.flags = (prop2.flags | PROP_FLAGS_HAS_DEEP_MAPPER) >>> 0;
        else prop2.flags = (prop2.flags & ~PROP_FLAGS_HAS_DEEP_MAPPER) >>> 0;
      }
    } else {
      if (!(prop2.mapper === composed.from && isMember === composed.isMember)) {
        // A member's mapper maps the type parameters of the class or interface
        // that declares it, and `mapper` maps those of `base`, which the
        // declaration can't mention. A plain composition would grow with every
        // level.
        // No level gets lost where what it refers to is instantiated.
        const isDeep = (prop2.flags & PROP_FLAGS_HAS_DEEP_MAPPER) !== 0;
        const both = isMember ? mapMapperForMember(self, prop2.mapper, mapper, isDeep) : compose(self, prop2.mapper, mapper);
        composed.isDeep = isMember && (isDeep || mapsToDeepReferences(self, both));
        composed.from = prop2.mapper;
        composed.isMember = isMember;
        composed.both = both;
      }
      prop2.mapper = composed.both;
      if (composed.isDeep) prop2.flags = (prop2.flags | PROP_FLAGS_HAS_DEEP_MAPPER) >>> 0;
      else prop2.flags = (prop2.flags & ~PROP_FLAGS_HAS_DEEP_MAPPER) >>> 0;
    }
  }
  return prop2.moved();
}

/**
 * True if, for the class or interface `sym`, "the members of a base type, instantiated" can
 * differ from "the members of the instantiated base type". That's the case if a base type is a
 * type parameter (`isValidBaseType`), a generic intersection, which `getReducedType` can turn
 * into `never`, a tuple with a `...T` (`createNormalizedTupleType`), or an instantiation of
 * such a class or interface with a generic type argument.
 */
export function inheritsFromTypeArguments(self: Checker, sym: Sym): boolean {
  "use inline";
  return inheritsFromTypeArgumentsPast(self, sym, pinned(HashSet.default2<Sym, typeof OfSym>(OfSym)));
}

function inheritsFromTypeArgumentsPast(self: Checker, sym: Sym, asked: Pinned<HashSet<Sym, typeof OfSym>>): boolean {
  for (const base of listDeref<TypeId>(baseTypes(self, sym))) {
    const baseData = check_Data(self, base);
    switch (baseData.it.kind) {
      case TypeDataKind.TypeParam:
        return true;
      case TypeDataKind.Intersection:
        if (hasTypeVariables(self, base)) return true;
        break;
      case TypeDataKind.Tuple: {
        const flags = baseData.it.flags;
        if (flags.some(x => x.and(ELEM_FLAGS_VARIADIC).equals(ELEM_FLAGS_VARIADIC))) return true;
        break;
      }
      case TypeDataKind.Ref: {
        const target = baseData.it.target;
        if (
          !target.equals(sym) &&
          hasTypeVariables(self, base) &&
          asked.insert(target) &&
          inheritsFromTypeArgumentsPast(self, target, asked)
        )
          return true;
        break;
      }
    }
  }
  return false;
}

/**
 * True if a mapped type whose members are being resolved is a base type of the class or interface `sym`, or of one
 * of its base types. `resolveMappedTypeMembers` starts with no members in place.
 */
function hasBaseTypeInProgress(self: Checker, sym: Sym): boolean {
  if (self.mappedTypesInProgress.length === 0) return false;
  const inProgress = pinned(self.mappedTypesInProgress.clone());
  return hasBaseTypeAmong(self, sym, inProgress.all());
}

/**
 * The members of `part`, a constituent of the intersection `whole`, for deciding whether `whole` is `never`.
 *
 * In `interface D extends Pick<D & E, "e">`, resolving the mapped type's members requests
 * `getApparentType(D & E)`, in which `D` has `D & E` as `this`. The members found for that intersection aren't the
 * ones a later request for `D & E` itself gets.
 */
function membersForReduction(self: Checker, part: TypeId, whole: TypeId): Members | null {
  const partData = check_Data(self, part);
  if (partData.it.kind === TypeDataKind.Ref) {
    if (hasBaseTypeInProgress(self, partData.it.target)) {
      noteMembersInPlace(self);
      return membersWithThis(self, part, whole);
    }
  }
  return checkerMembers(self, part);
}

export function standsBelowUndeclaredClass(self: Checker, class_: Sym): boolean {
  return lacksBunTypes(self) && hasBaseTypeAmong(self, class_, [TYPE_ID_ANY]);
}

export function isOfClassBelowUndeclaredClass(self: Checker, ty: TypeId): boolean {
  const tyData = check_Data(self, ty);
  switch (tyData.it.kind) {
    case TypeDataKind.Ref: {
      const class_ = tyData.it.target;
      return standsBelowUndeclaredClass(self, class_);
    }
    case TypeDataKind.Anon:
      if (tyData.it.origin.kind === OriginKind.ClassStatic) {
        const class_ = tyData.it.origin.value;
        return standsBelowUndeclaredClass(self, class_);
      }
      break;
    case TypeDataKind.Union: {
      const parts = tyData.it.value;
      return parts.every(x => isOfClassBelowUndeclaredClass(self, x));
    }
    case TypeDataKind.Intersection: {
      const parts = tyData.it.value;
      return parts.some(x => isOfClassBelowUndeclaredClass(self, x));
    }
  }
  return false;
}

function hasBaseTypeAmong(self: Checker, sym: Sym, types: Lasting<TypeId[]>): boolean {
  "use inline";
  return hasBaseTypeAmongPast(self, sym, types, pinned(HashSet.default2<Sym, typeof OfSym>(OfSym)));
}

function hasBaseTypeAmongPast(self: Checker, sym: Sym, types: Lasting<TypeId[]>, asked: Pinned<HashSet<Sym, typeof OfSym>>): boolean {
  for (const base of listDeref<TypeId>(baseTypes(self, sym))) {
    const isAmong2 =
      types.includes(base) ||
      holdsFor(
        check_Data(self, base).it,
        it =>
          it.kind === TypeDataKind.Ref &&
          !it.target.equals(sym) &&
          asked.insert(it.target) &&
          hasBaseTypeAmongPast(self, it.target, types, asked),
      );
    if (isAmong2) return true;
  }
  return false;
}

/**
 * The instance shape of a class or interface, with its own type parameters instantiated by
 * `under` (`mapper` of `resolveObjectTypeMembers`). `inPlace` is the key the shape is stored
 * under (see `inheriting`). `resolving` is `t` of `resolveObjectTypeMembers`, or `null` for
 * just `resolveDeclaredMembers`.
 */
function buildDeclaredShape(
  self: Checker,
  sym: Sym,
  under: MapperId,
  binding: MemberBinding,
  baseMembers: BaseMembers,
  inPlace: TypeId | null,
  resolving: TypeId | null,
): Shape {
  const key = self.resolvingMembersAgain;
  self.resolvingMembersAgain = null;
  let isAgain: boolean;
  if (key !== null) {
    const again = check_Data(self, key);
    const it = again.it;
    isAgain = it.kind === TypeDataKind.Ref && it.target.equals(sym);
  } else {
    isAgain = false;
  }
  const b = pinned(Builder.newIn());
  const declaring = new Declaring(sym, resolving);
  b.declaring = declaring;
  const binding2 = bindingOfSide(self, sym, false, binding);
  const isLate = binding2 === MemberBinding.Late;
  // `declaredMembersResolved`: `declaredMembers` is in place, so no name is bound again.
  if (isLate && isAgain) {
    const all = self.declaredNames.all();
    b.declaredNames = lastPositionFrom(0, all.length, i => all[i].symbol.equals(sym));
  }
  const mayPassByListsAbove =
    self.classMembersByName.isOn &&
    isLate &&
    under === MAPPER_ID_IDENTITY &&
    baseMembers === BaseMembers.Inherited &&
    resolvesNoMembers(self);
  const bindsNames = isLate && b.declaredNames === null;
  if (bindsNames) self.declaredMembersInProgress.push(declaring);
  const readsNames = bindsNames && beginLateBinding(self, sym, false);
  if (bindsNames) b.declaredNames = bindDeclaredNames(self, sym);
  const hasDeclaredNames = bindsNames && b.declaredNames !== null;
  for (const [file, decl] of listDeref<[FileId, Decl]>(self.files.declsOf(sym))) {
    const members = declMembersOfClassOrInterface(decl, checkerHir(self, file));
    if (members === null) continue;
    if (!isDeclarationOfSymbol(self, sym, file, decl)) continue;
    addMembers(self, b, file, members, ClassSide.Instance, binding2);
    if (decl.kind === DeclKind.Class) addThisProperties(self, b, file, decl.value, false);
  }
  if (readsNames) self.lateBinding.length > 0 ? self.lateBinding.pop() : null;
  if (bindsNames) self.declaredMembersInProgress.length > 0 ? self.declaredMembersInProgress.pop() : null;
  addIndexSignaturesOfComputedNames(self, b);
  // `thisArgument`: `resolveClassOrInterfaceMembers` has none.
  let this_: TypeId | null = checkerHasThisType(self, sym) ? intern(self, new Held({ kind: TypeDataKind.ThisParam, value: sym })) : null;
  if (under !== MAPPER_ID_IDENTITY) {
    // `instantiateSymbolTable`, `instantiateSignatures`, `instantiateIndexInfos`
    for (const prop of b.shape.props.all()) instantiateProp(self, prop, under);
    const all = b.shape.call.all();
    const all2 = b.shape.construct.all();
    for (let i = 0; i < all.length; i++) {
      const next = instantiateSig(self, all[i], under);
      all[i] = next;
    }
    for (let i = 0; i < all2.length; i++) {
      const next = instantiateSig(self, all2[i], under);
      all2[i] = next;
    }
    const indexInfos = b.shape.index.all();
    for (let i = 0; i < indexInfos.length; i++) {
      const next = instantiate(self, indexInfos[i].value, under);
      indexInfos[i] = indexInfos[i].withValue(next);
    }
    const thisArgument = this_;
    if (thisArgument !== null) this_ = instantiate(self, this_!, under) as u32 | null;
  }
  // `baseTypes := c.getBaseTypes(source)` of `resolveObjectTypeMembers`
  if (resolving !== null) self.resolvingAtBaseTypes.push(resolving);
  const bases = baseTypes(self, sym);
  if (resolving !== null) self.resolvingAtBaseTypes.length > 0 ? self.resolvingAtBaseTypes.pop() : null;
  const own = b.shape.props.length;
  const inherits = baseMembers === BaseMembers.Inherited && !(mayPassByListsAbove && inheritFromPlainClasses(self, b, sym));
  if (inPlace !== null && resolving !== null) self.inheriting.push([inPlace, resolving]);
  for (const base of listDeref<TypeId>(bases)) {
    if (!inherits) continue;
    const base2 = instantiate(self, base, under);
    inherit(self, b, base2, this_);
  }
  if (inPlace !== null) self.inheriting.length > 0 ? self.inheriting.pop() : null;
  if (hasDeclaredNames) self.declaredNames.length > 0 ? self.declaredNames.pop() : null;
  // `getNamedMembers`: the members declared here, then the inherited ones, each in the order
  // of `compareSymbols`.
  const ranges = own < b.shape.props.length ? pinned(rangesOfDeclarations(self, sym)) : pinned(new Vec<[u32, u32]>());
  getNamedMembers(self, b.shape.props, i => i < own, ranges.all());
  return b.shape.moved();
}

/** Adds an entry for `sym` to `declaredNames`, unless no member of its instance side has a dynamic name. */
function bindDeclaredNames(self: Checker, sym: Sym): usize | null {
  const names = pinned(new Vec<[u32, u32, u32 | null]>());
  for (const [file, decl] of listDeref<[FileId, Decl]>(self.files.declsOf(sym))) {
    const hir = checkerHir(self, file);
    const members = declMembersOfClassOrInterface(decl, hir);
    if (members === null) continue;
    const from = members.start;
    const end = (members.start + members.len) >>> 0;
    for (let i = from; i < end; i++) {
      const m = memberIdFrom(i);
      const member = hir.members[m];
      const kind = member.kind;
      const isNamed =
        kind === MemberKind.Property || kind === MemberKind.Method || kind === MemberKind.Getter || kind === MemberKind.Setter;
      if (isNamed && (member.flags & FLAGS_STATIC) === 0) {
        const key = member.key;
        if (key.kind === PropKeyKind.Computed) {
          const e = key.value;
          if (isDynamicName(hir, e) && isDeclarationOfSymbol(self, sym, file, decl))
            names.push([file, e, declaredMemberName(self, file, member.key)]);
        }
      }
    }
  }
  if (names.length === 0) return null;
  sortPart(names.room, 0, names.length, (x, y) => fileIdCmp(x[0], y[0]) || exprIdCmp(x[1], y[1]));
  self.declaredNames.push(new DeclaredNames(sym, names));
  return self.declaredNames.length - 1;
}

/**
 * The name `[e]` of a member of a class or interface whose members are being resolved. Looking it up again may request
 * those members.
 */
function nameOfDeclaredMemberInProgress(self: Checker, file: FileId, e: ExprId): SemaAtom | null | undefined {
  const all = self.declaredNames.all();
  let found: u32 | null | undefined = undefined;
  for (let i = all.length - 1; i >= 0; i--) {
    const atom = all[i].get(file, e);
    if (atom !== undefined) {
      found = atom;
      break;
    }
  }
  if (found === undefined) return undefined;
  if (self.declaredIndexInfosInProgress.length !== 0) {
    self.task.holdBack();
    closeCycle(self, 0);
  }
  return found;
}

/**
 * `getNamedMembers`: sorts `props` into the order in which TypeScript stores a resolved type's
 * properties. Properties contained in the declarations of the class or interface come first,
 * then the rest, each in `compareSymbols` order: by position of the first declaration, with
 * those without a declaration last, then by name. `isContained` returns true if the property
 * at an index is known to be contained. The others are tested with `isDeclarationContainedBy`
 * and `ranges`. For a type that isn't a class or interface, every property is contained.
 */
export function getNamedMembers(
  self: Checker,
  props: Pinned<Vec<Pinned<Prop>>>,
  isContained: (a: usize) => boolean,
  ranges: Lasting<[u32, u32][]>,
): void {
  if (props.length < 2) return;
  const atoms = check_Atoms(self);
  const all = props.all();
  const keys = pinned(new Vec<[u64, u32]>(256));
  const loan = all.length > keys.room.length ? roomForKeys().borrow(all.length) : null;
  if (loan !== null) keys.moveTo(loan);
  for (let i = 0; i < all.length; i++) {
    const isOutside = !isContained(i) && !isWithinRangesOfDeclarations(self, all[i], ranges);
    const [isUndeclared, [isLate, file, position]] = orderOfProperty(self, all[i]);
    keys.push([wrapU64(u64((bitOf(isOutside) << 9) | (isUndeclared << 1) | bitOf(isLate)) << 32n) | u64(file), position]);
  }
  const compare = (x: u32, y: u32): int =>
    orderOf(keys.room[x][0], keys.room[y][0]) ||
    orderOf(keys.room[x][1], keys.room[y][1]) ||
    orderOfBytes(atoms.bytes(all[x].name), atoms.bytes(all[y].name));
  if (!allFrom(1, keys.length, i => compare((i - 1) >>> 0, i >>> 0) <= 0)) {
    const order = pinned(identity(keys.length));
    sortIndices(order.all(), compare);
    applyPermutationInPlace(all, order.all());
  }
  if (loan !== null) roomForKeys().giveBack(loan);
}

let keysHere: PerThread<Pinned<RoomOnLoan<[u64, u32]>> | null> = null;

const roomForKeys = (): Pinned<RoomOnLoan<[u64, u32]>> => (keysHere ??= pinned(new RoomOnLoan<[u64, u32]>()));

/** `Loc` of each declaration of the class or interface `sym`. */
function rangesOfDeclarations(self: Checker, sym: Sym): Vec<[u32, u32]> {
  const ranges = pinned(new Vec<[u32, u32]>());
  for (const [file, decl] of listDeref<[FileId, Decl]>(self.files.declsOf(sym))) {
    const loc = filesLocOfDeclaration(self.files, file, decl);
    if ((decl.kind === DeclKind.Class || decl.kind === DeclKind.Interface) && loc !== null) {
      ranges.push([loc.pos, loc.end]);
    } else if (decl.kind === DeclKind.Class && loc === null) {
      const class_ = decl.value;
      ranges.push([endOfTokenBefore(self, file, checkerHir(self, file).classes[class_].start), endOfClass(self, file, class_)]);
    }
  }
  return ranges.moved();
}

/**
 * `isDeclarationContainedBy`: true if `prop`'s `symbol.ValueDeclaration` lies within one of `ranges`. Only
 * positions are compared, regardless of which files they're in.
 */
function isWithinRangesOfDeclarations(self: Checker, prop: Pinned<Prop>, ranges: Lasting<[u32, u32][]>): boolean {
  const valueDeclaration = valueDeclarationOfProp(self, prop);
  let start: u32;
  let end: u32;
  if (valueDeclaration !== null && valueDeclaration[1].kind === DeclKind.ParameterProperty) {
    const file = valueDeclaration[0];
    const parameter = getValueOfDecl(valueDeclaration[1]);
    const pos = checkerHir(self, file).params[parameter].pos;
    if (!ranges.some(x => x[0] <= pos && pos < x[1])) return false;
    start = checkerHir(self, file).params[parameter].loc.pos;
    end = endOfParam(self, file, parameter);
  } else if (valueDeclaration !== null && valueDeclaration[1].kind === DeclKind.Member) {
    const file = valueDeclaration[0];
    const member = getValueOfDecl(valueDeclaration[1]);
    const pos = checkerHir(self, file).members[member].namePos;
    if (!ranges.some(x => x[0] <= pos && pos < x[1])) return false;
    const loc = checkerHir(self, file).members[member].loc;
    start = loc.pos;
    end = loc.end;
  } else {
    return false;
  }
  return ranges.some(x => x[0] <= start && end <= x[1]);
}

/**
 * `declareSymbolEx`: a class or interface whose name conflicts is listed with the symbol that
 * owns the name, but is a separate symbol.
 */
function isDeclarationOfSymbol(self: Checker, sym: Sym, file: FileId, decl: Decl): boolean {
  const bound = checkerBound(self, file);
  let own: SymbolId;
  if (decl.kind === DeclKind.Class) {
    const c = decl.value;
    own = bound.classSymbol[c];
  } else if (decl.kind === DeclKind.Interface) {
    const i = decl.value;
    own = bound.interfaceSymbol[i];
  } else {
    return true;
  }
  const whole = self.files.canonical(sym);
  const ownSymbol = new Sym(file, own);
  // A symbol that was merged into `whole` is one of its parts, of which there can be thousands.
  return (
    symbolIdIsNone(own) ||
    self.files.canonical(ownSymbol).equals(whole) ||
    listDeref<Sym>(self.files.parts(whole)).some(other => other.equals(ownSymbol))
  );
}

/** `GetClassLikeDeclarationOfSymbol(sym)`, if it has an `extends` clause. */
function extendingDeclaration(self: Checker, sym: Sym): [FileId, ClassId] | null {
  if ((self.files.flags(sym) & SYM_FLAGS_CLASS) === 0) return null;
  let found: [u32, u32] | null = null;
  for (const [file, decl] of listDeref<[FileId, Decl]>(self.files.declsOf(sym))) {
    const fileId: [FileId, ClassId] | null = decl.kind === DeclKind.Class ? [file, decl.value] : null;
    if (fileId !== null) {
      found = fileId;
      break;
    }
  }
  const result = found;
  return result !== null && exprIdIsSome(checkerHir(self, result[0]).classes[result[1]].extends_) ? result : null;
}

/**
 * `getBaseConstructorTypeOfClass`: the type of the expression in the `extends` clause of class
 * `class`. `undefined` if it has no `extends` clause, the error type if the expression depends
 * on the class (2506) or its type isn't a constructor type (2507).
 */
export function baseConstructorTypeOfClass(self: Checker, class_: Sym): TypeId {
  const known = self.p.baseConstructorTypes.get(self.task, class_);
  if (known !== null) return known;
  // This scope encloses the resolution frame, because `isConstructorType` is evaluated after
  // `popTypeResolution` and the result depends on it too.
  const scope = beginScope(self);
  const declaration = extendingDeclaration(self, class_);
  if (declaration === null) {
    const stored = endScope(self, scope);
    if (!(stored instanceof ThrownTaskOpen)) {
      return self.p.baseConstructorTypes.insert(self.task, class_, TYPE_ID_UNDEFINED, stored);
    }
    return TYPE_ID_UNDEFINED;
  }
  const [file, c] = declaration;
  if (!enter(self, { kind: QueryKind.BaseConstructor, value: class_ })) {
    const fallback = self.foundCycle ? TYPE_ID_ERROR : TYPE_ID_BLANK;
    endScope(self, scope);
    return fallback;
  }
  // `checkExpression`, not `checkExpressionCached`: this resolution and the base types resolution right below it
  // don't hide any loop from the expression.
  const resolutions = self.resolutionsBelow(self.stack.length);
  self.quickInitializers.push(resolutions);
  const constructor_ = typeOfExpr(self, file, checkerHir(self, file).classes[c].extends_);
  // `resolveStructuredTypeMembers`: the members of a class need its base constructor type, so
  // a cycle is detected here.
  checkerMembers(self, constructor_);
  self.popQuickInitializer();
  const isFrameCacheable = !(leave(self, { kind: QueryKind.BaseConstructor, value: class_ }) instanceof ThrownTaskOpen);
  if (self.leftACycle) {
    const scopeAs = endScopeAs(self, scope, false);
    const stored = scopeAs instanceof ThrownTaskOpen ? cycleResult(self) : scopeAs;
    // `t.symbol.ValueDeclaration`, which is the function if one is merged with the class.
    const declaration = self.files.valueDeclaration(class_);
    let range: [FileId, u32, u32] | null;
    if (declaration !== null) {
      const f = ([of, declaration]: [FileId, Decl]): [FileId, u32, u32] | null => {
        const errorRange = errorRangeOfDeclaration(self, of, declaration);
        if (errorRange === null) return null;
        const [start, end] = errorRange;
        return [of, start, end];
      };
      range = f(declaration);
    } else {
      range = null;
    }
    let at: [FileId, u32, u32];
    if (range !== null) {
      at = range;
    } else {
      const [start, end]: [u32, u32] = errorRangeOfClass(self, file, c);
      at = [file, start, end];
    }
    const err = pinned(newDiagnostic(self, at, 2506, [{ kind: ArgKind.Sym, value: class_ }]));
    addDiagnosticOf(self, { kind: QueryKind.BaseConstructor, value: class_ }, err);
    const error = TYPE_ID_ERROR;
    return self.p.baseConstructorTypes.insert(self.task, class_, error, stored);
  }
  let ty: TypeId;
  if (constructor_ === nullWidening(self) || hasAnyFlag(self, constructor_) || isConstructorType(self, constructor_)) {
    ty = constructor_;
  } else {
    const at = spanToReportBaseAt(self, file, c);
    if (at !== null) {
      // `TypeToString` comes before `data.resolvedBaseConstructorType` is assigned. If it
      // leads back here the type is resolved and printed again, which closes a cycle
      // through what the first printing is resolving:
      // `const a = f(class extends (() => a) {})` is 7022 and 7024 too.
      const err = pinned(newDiagnostic(self, at, 2507, [{ kind: ArgKind.Type, value: constructor_ }]));
      const data2 = check_Data(self, constructor_);
      if (data2.it.kind === TypeDataKind.TypeParam) {
        const { first: of, second: tp } = data2.it;
        const constraint = constraintOfTypeParam(self, constructor_);
        let sig: SigId | null;
        if (constraint !== null) {
          const all = listDeref<SigId>(signatures(self, constraint, true));
          sig = all.length > 0 ? all[0] : null;
        } else {
          sig = null;
        }
        const returned: u32 = sig !== null ? sigReturn(self, sig) : TYPE_ID_UNKNOWN;
        const at = spanOfTypeParameterDeclaration(self, of, tp);
        const args: Arg = { kind: ArgKind.Atom, value: checkerHir(self, of).typeParams[tp].name };
        const args2: Arg = { kind: ArgKind.Type, value: returned };
        const related = pinned(newDiagnostic(self, at, 2735, [args, args2]));
        err.addRelatedInfo(related);
      }
      if (isFrameCacheable) addDiagnosticOf(self, { kind: QueryKind.BaseConstructor, value: class_ }, err);
    }
    ty = TYPE_ID_ERROR;
  }
  // `if data.resolvedBaseConstructorType == nil`. It's stored exactly when the frame was
  // cacheable.
  const scopeAs = endScopeAs(self, scope, !isFrameCacheable);
  if (!(scopeAs instanceof ThrownTaskOpen)) {
    return self.p.baseConstructorTypes.insert(self.task, class_, ty, scopeAs);
  }
  return self.p.baseConstructorTypes.get(self.task, class_) ?? ty;
}

/** `classDeclarationExtendsNull` */
export function classDeclarationExtendsNull(self: Checker, class_: Sym): boolean {
  "use inline";
  return baseConstructorTypeOfClass(self, class_) === nullWidening(self);
}

/** `isConstructorType` */
function isConstructorType(self: Checker, ty: TypeId): boolean {
  if (listDeref<SigId>(signatures(self, ty, true)).length !== 0) return true;
  if (!isTypeVariable(self, ty)) return false;
  const constraint = baseConstraintOf(self, ty);
  if (constraint === null) return false;
  const sigs = signatures(self, constraint, true);
  return isMixinConstructorType(self, listDeref(sigs));
}

/** `resolveAnonymousTypeMembers`: true if the base constructor type of class `sym` is `any` itself. */
function extendsAny(self: Checker, sym: Sym): boolean {
  "use inline";
  return extendingDeclaration(self, sym) !== null && baseConstructorTypeOfClass(self, sym) === TYPE_ID_ANY;
}

function sigsOfFunctionDeclarations(self: Checker, sym: Sym): Vec<SigId> {
  const iterator = pinned(listIntoIter<[FileId, Decl]>(self.files.declsOf(sym)));
  const decls = pinned(new Vec<[u32, u32]>());
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
    const [file, d] = next;
    const fileId: [FileId, FnId] | null = d.kind === DeclKind.Fn ? [file, d.value] : null;
    if (fileId === null) continue;
    decls.push(fileId);
  }
  const sigs = pinned(roomy<u32>(decls.length));
  const all = decls.all();
  for (let i = 0; i < all.length; i++) {
    const [file, f] = all[i];
    // `getSignaturesOfSymbol`: a declaration with a body that immediately follows another
    // declaration of the function is the implementation of the preceding overloads.
    if (
      i > 0 &&
      hasBody(checkerHir(self, file).fns[f]) &&
      decls.room[i - 1][0] === file &&
      isNextStatement(self, file, decls.room[i - 1][1], f)
    )
      continue;
    sigs.push(sigOfDeclaration(self, file, f));
  }
  return sigs.moved();
}

/**
 * `getSignaturesOfSymbol` for two methods with the same name or two constructors. True if `m`
 * is "the implementation of an overloaded function", which isn't a signature itself. It "has a
 * body and the previous node is of the same kind and immediately precedes" it: "has the same
 * parent and ends where the implementation starts", or is synthesized from an `@overload` tag.
 */
export function isImplementationAfter(self: Checker, file: FileId, previous: MemberId, m: MemberId): boolean {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  return (
    hasBody(hir.fns[hir.members[m].func]) &&
    equalsMemberOwner(bound.memberOwner[previous], bound.memberOwner[m]) &&
    (hir.members[m].loc.pos === hir.members[previous].loc.end || (hir.members[previous].flags & FLAGS_REPARSED) !== 0)
  );
}

/** The same for two declarations of a function, without the check for a body. */
export function isNextStatement(self: Checker, file: FileId, previous: FnId, f: FnId): boolean {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const owner = bound.fns[previous].owner;
  const boundOwner = bound.fns[f].owner;
  if (!(owner.kind === FnOwnerKind.Stmt && boundOwner.kind === FnOwnerKind.Stmt)) return false;
  const before = owner.value;
  const s = boundOwner.value;
  return (
    equalsParent(bound.parentOfStmt(before), bound.parentOfStmt(s)) &&
    (hir.stmts[s].loc.pos === hir.stmts[before].loc.end || (hir.fns[previous].flags & FLAGS_REPARSED) !== 0)
  );
}

/**
 * `hasBaseType`: true if `ty` is any instantiation of `sym` or has one as a base type. This is
 * why `class C<T> extends C<T[]>` has no base type.
 */
export function hasBase(self: Checker, ty: TypeId, sym: Sym): boolean {
  const byName = self.classMembersByName;
  let passesByStoredAncestries = byName.isOn;
  if (passesByStoredAncestries) {
    passesByStoredAncestries = !byName.withStoredAncestry.has(sym);
  }
  let isAllStored = byName.isOn;
  // Whether all that was visited is one row: each class but the last has the next as its one base type.
  let isOneRow = byName.isOn;
  // FOR SPEED: a target that several paths lead to is visited once.
  const seen = pinned(new Vec<Sym>(128));
  // The targets seen after the first 16.
  const seenLater = pinned(HashSet.default2<Sym, typeof OfSym>(OfSym));
  const todo = pinned(new Vec<u32>(64));
  todo.push(ty);
  // Depth first: the last entry is visited next.
  while (todo.length > 0) {
    const next = todo.pop();
    const nextData = check_Data(self, next);
    switch (nextData.it.kind) {
      case TypeDataKind.Ref: {
        const target = nextData.it.target;
        let isKnown2 = self.classMembersByName.isOn;
        if (isKnown2) {
          isKnown2 = self.classMembersByName.rowsKnown.has([target, sym]);
        }
        if (target.equals(sym) || isKnown2) {
          if (isOneRow && isAllStored) {
            const all = seen.all();
            reversePart(seenLater.all.room, 0, seenLater.all.length);
            const iterator: Pinned<IntoIter<Sym>> = new IntoIter<Sym>(seenLater.all.moved());
            for (const value of all) self.classMembersByName.rowsKnown.insert([value, sym]);
            while (iterator.reversed.length > 0) {
              const next = iterator.reversed.pop();
              self.classMembersByName.rowsKnown.insert([next, sym]);
            }
          }
          return true;
        }
        if (passesByStoredAncestries) {
          if (self.classMembersByName.withStoredAncestry.has(target)) continue;
        }
        let isNew = !seen.all().some(other => other.equals(target));
        if (isNew) {
          if (seen.length < 16) {
            seen.push(target);
            isNew = true;
          } else {
            isNew = seenLater.insert(target);
          }
        }
        if (isNew) {
          const bases = baseTypes(self, target);
          isAllStored &&= bases.kind === ListKind.Permanent;
          isOneRow &&= listDeref<TypeId>(bases).length === 1;
          const all = listDeref<TypeId>(bases);
          for (let i = all.length - 1; i >= 0; i--) todo.push(all[i]);
        }
        break;
      }
      case TypeDataKind.Tuple: {
        const flags = nextData.it.flags;
        const readonly = nextData.it.readonly;
        // `getBaseTypes` of a tuple target is `getTupleBaseType`.
        const elems = typeArguments(self, next);
        todo.push(tupleBaseType(self, elems, flags, readonly));
        break;
      }
      case TypeDataKind.Intersection: {
        const parts = nextData.it.value;
        isOneRow = false;
        const all = parts;
        for (let i = all.length - 1; i >= 0; i--) todo.push(all[i]);
        break;
      }
    }
  }
  if (isAllStored) {
    const all = seen.all();
    reversePart(seenLater.all.room, 0, seenLater.all.length);
    const iterator: Pinned<IntoIter<Sym>> = new IntoIter<Sym>(seenLater.all.moved());
    for (const value of all) self.classMembersByName.withStoredAncestry.insert(value);
    while (iterator.reversed.length > 0) {
      const value = iterator.reversed.pop();
      self.classMembersByName.withStoredAncestry.insert(value);
    }
  }
  return false;
}

/** `getBaseTypes`: the base types of a class or interface, in terms of its own type parameters. */
export function baseTypes(self: Checker, sym: Sym): List<TypeId> {
  const known = self.p.baseTypes.get(self.task, sym);
  if (known !== null) return { kind: ListKind.Permanent, value: known };
  if (!enter(self, { kind: QueryKind.Bases, value: sym })) return baseTypesInProgress(self, sym);
  const soFar = self.baseTypesSoFar.length;
  self.baseTypesSoFar.push([sym, new Vec<u32>()]);
  // `resolveBaseTypesOfClass`: the base class comes first, whichever declaration has the
  // `extends` clause.
  const declaration = extendingDeclaration(self, sym);
  if (declaration !== null) {
    const [file, c] = declaration;
    const base = baseInstanceType(self, sym, file, c);
    const valid = asBaseType(self, base, (checker, reduced, unreduced) => {
      const at = spanToReportBaseAt(checker, file, c);
      if (at === null) return;
      const chain = elaborateNeverIntersection(checker, null, at, unreduced);
      const args: Arg = { kind: ArgKind.Type, value: reduced };
      const diagnostic = pinned(newDiagnosticChain(checker, chain, at, 2509, [args]));
      addDiagnostic(checker, diagnostic);
    });
    if (valid !== null) {
      if (!hasBase(self, valid, sym)) {
        // `resolveBaseTypesOfClass` reports at `t.symbol.ValueDeclaration`.
        self.baseTypesSoFar.room[soFar][1].push(valid);
      } else {
        const valueDeclaration = self.files.valueDeclaration(sym);
        if (valueDeclaration !== null) {
          const [file, declaration] = valueDeclaration;
          const err = circularBaseType(self, sym, file, declaration);
          if (err !== null) addDiagnostic(self, err);
        }
      }
    }
  }
  // `resolveBaseTypesOfInterface`. The local symbol of an exported interface doesn't have its flag, but has its

  // declaration.
  const isInterface = (self.files.flags(sym) & SYM_FLAGS_INTERFACE) !== 0;
  const iterator = pinned(listIntoIter<[FileId, Decl]>(self.files.declsOf(sym)));
  for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
    const [file, decl] = next;
    if (decl.kind !== DeclKind.Interface) continue;
    const i = decl.value;
    if (!isInterface) continue;
    const hir = checkerHir(self, file);
    const range = hir.interfaces[i].extends_.range();
    const all = hir.ids;
    const [from, to] = range;
    for (let i2 = from; i2 < to; i2++) {
      const node = typeNodeIdFrom(all[i2]);
      // A base that isn't of the form `A.B<C>` has the error type (2499), which is
      // skipped.
      const kind = hir.types[node].kind;
      if (kind.kind === TypeNodeKindTag.Error || kind.kind === TypeNodeKindTag.Heritage) continue;
      const base = typeFromNode(self, file, node);
      const base2 = baseOfInterfaceWithoutBunTypes(self, base);
      const valid = asBaseType(self, base2, (checker, given, given2) => {
        errorAt(checker, [file, hir.types[node].pos, endOfTypeNode(checker, file, node)], 2312, []);
      });
      if (valid === null) continue;
      if (!hasBase(self, valid, sym)) {
        self.baseTypesSoFar.room[soFar][1].push(valid);
      } else {
        const err = circularBaseType(self, sym, file, decl);
        if (err !== null) addDiagnostic(self, err);
      }
    }
  }
  const left = leave(self, { kind: QueryKind.Bases, value: sym });
  const inCycle = self.leftACycle;
  // `data.baseTypesResolved = true`, even with a loop on `flowLoopStack`.
  let stored: Stored | ThrownTaskOpen;
  if (left instanceof ThrownTaskOpen && !inCycle) {
    const flowResult = incompleteFlowResult(self, { kind: QueryKind.Bases, value: sym });
    let e: ThrownTaskOpen;
    if (flowResult === null) {
      e = new ThrownTaskOpen(true);
      stored = e;
    } else {
      stored = flowResult;
    }
  } else {
    stored = left;
  }
  // `t.objectFlags &^= ObjectFlagsMembersResolved`
  self.membersResolvedBeforeBaseTypes.retain(it => it[2] < soFar);
  const syms: [Sym, Pinned<Vec<TypeId>>] | null = self.baseTypesSoFar.length > 0 ? self.baseTypesSoFar.pop() : null;
  const bases = syms !== null ? syms[1] : pinned(new Vec<u32>());
  let bases2: List<TypeId>;
  if (!(stored instanceof ThrownTaskOpen)) {
    const bases3 = check_List<TypeId>(self, bases.all());
    bases2 = {
      kind: ListKind.Permanent,
      value: self.p.baseTypes.insert(self.task, sym, bases3, stored),
    };
  } else {
    // See `baseTypesInProgress`.
    const known = self.p.baseTypes.get(self.task, sym);
    if (known !== null) {
      bases2 = { kind: ListKind.Permanent, value: known };
    } else if (known === null && inCycle && bases.length === 0) {
      // `data.baseTypesResolved = true`, where `getBaseConstructorTypeOfClass` finds the cycle.
      const stored = cycleResult(self);
      const bases3 = check_List(self, bases.all());
      bases2 = { kind: ListKind.Permanent, value: self.p.baseTypes.insert(self.task, sym, bases3, stored) };
    } else {
      bases2 = { kind: ListKind.Own, value: bases.all() };
    }
  }
  // `popTypeResolution`: they were requested again while being resolved. The error is
  // reported at every class declaration and every interface declaration of the name,
  // regardless of which one has which base type.
  if (inCycle) {
    self.p.circularBaseTypes.insert(self.task, sym, true, newStored());
    for (const [file, decl] of listDeref<[FileId, Decl]>(self.files.declsOf(sym))) {
      let isDeclaration: boolean;
      if (decl.kind === DeclKind.Class) {
        const c = decl.value;
        if (checkerBound(self, file).classOwner[c].kind === ClassOwnerKind.Stmt) isDeclaration = true;
        else isDeclaration = false;
      } else if (decl.kind === DeclKind.Interface) {
        isDeclaration = true;
      } else {
        isDeclaration = false;
      }
      if (isDeclaration) {
        const err = circularBaseType(self, sym, file, decl);
        if (err !== null) addDiagnosticOf(self, { kind: QueryKind.Bases, value: sym }, err);
      }
    }
  }
  return bases2;
}

/**
 * `getBaseTypes(sym)` when `pushTypeResolution` fails. `hasBaseType` rejects the base type that closes the cycle,
 * so the base types of every member of the cycle depend on which member is resolved first. With one checker that's
 * the first one requested in program order. A task doesn't know what the files before its own file request, but
 * `checkSourceFile` requests the base types of every class and interface it visits. So the member that those files
 * declare first is resolved first, above a `resolutionStart` barrier. The cycle's frames below the barrier are
 * tainted, except for `sym`'s, and `baseTypes` returns the stored value for them.
 */
function baseTypesInProgress(self: Checker, sym: Sym): List<TypeId> {
  "use cold";
  const file = self.task.file;
  const own = file !== null && self.foundCycle ? file : null;
  const from = Math.min(self.resolutionStart, self.stack.length);
  const head = lastPositionFrom(from, self.stack.length, i => equalsQuery(self.stack.room[i], { kind: QueryKind.Bases, value: sym }));
  // `return data.resolvedBaseTypes`
  const all = self.baseTypesSoFar.all();
  let soFar: [Sym, Pinned<Vec<u32>>] | null = null;
  for (let i = all.length - 1; i >= 0; i--) {
    const item = all[i];
    if (item[0].equals(sym)) {
      soFar = item;
      break;
    }
  }
  const soFar2: List<TypeId> = soFar !== null ? { kind: ListKind.Own, value: soFar[1].all().slice() } : listDefault<TypeId>();
  if (!(own !== null && head !== null)) return soFar2;
  const before = self.files.rankOfFile(own);
  const from2 = from + head;
  let best: [[u32, u32], Sym] | null = null;
  let top: [u32, u32] | null = null;
  for (let i = from2; i < self.stack.length; i++) {
    const f = (given: Query): [[u32, u32], Sym] | null => {
      if (given.kind === QueryKind.Bases) {
        const member = given.value;
        const declarationCheckedBefore = firstDeclarationCheckedBefore(self, member, before);
        if (declarationCheckedBefore === null) return null;
        return [declarationCheckedBefore, member];
      }
      return null;
    };
    const sym = f(self.stack.room[i]);
    if (sym === null) continue;
    const key = sym[0];
    let holds: boolean;
    if (top === null) {
      holds = true;
    } else {
      const x = key[0];
      const topX = top[0];
      const keyX = key[1];
      const x2 = top[1];
      holds = (orderOf(x, topX) || orderOf(keyX, x2)) < 0;
    }
    if (holds) {
      best = sym;
      top = key;
    }
  }
  if (best !== null) {
    const first = best[1];
    if (!first.equals(sym)) {
      const height = self.stack.length;
      const resolutionStart = self.resolutionStart;
      self.resolutionStart = height;
      const outer = self.firstBaseTypesStart;
      self.firstBaseTypesStart = height;
      baseTypes(self, first);
      self.firstBaseTypesStart = outer;
      self.resolutionStart = resolutionStart;
      const known = self.p.baseTypes.get(self.task, sym);
      return known !== null ? { kind: ListKind.Permanent, value: known } : listDefault<TypeId>();
    }
  }
  return soFar2;
}

/**
 * True if `ty` refers to a class or interface whose base types are being resolved. Every request in the meantime
 * sees the members that follow from `resolvedBaseTypes` so far.
 */
export function areBaseTypesInProgress(self: Checker, ty: TypeId): boolean {
  const it = check_Data(self, ty).it;
  if (it.kind === TypeDataKind.Ref) {
    const target = it.target;
    if (self.baseTypesSoFar.all().some(x => x[0].equals(target))) return true;
  }
  return false;
}

/**
 * The position in check order of `sym`'s first class or interface declaration, among the files
 * that `checkSourceFile` visits before the file with rank `before`.
 */
function firstDeclarationCheckedBefore(self: Checker, sym: Sym, before: u32): [u32, u32] | null {
  let best: [u32, u32] | null = null;
  let top: [u32, u32] | null = null;
  for (const next of listDeref<[FileId, Decl]>(self.files.declsOf(sym))) {
    const f = ([file, declaration]: [FileId, Decl]): [u32, u32] | null => {
      const start = declNamePosOfClassOrInterface(declaration, checkerHir(self, file));
      if (start === null) return null;
      const rank = self.files.rankOfFile(file);
      return rank < before && reportsSemanticErrors(self, file) ? [rank, start] : null;
    };
    const nextF = f(next);
    if (nextF === null) continue;
    let holds: boolean;
    if (top === null) {
      holds = true;
    } else {
      const x = nextF[0];
      const topX = top[0];
      const nextFX = nextF[1];
      const x2 = top[1];
      holds = (orderOf(x, topX) || orderOf(nextFX, x2)) < 0;
    }
    if (holds) {
      best = nextF;
      top = nextF;
    }
  }
  return best;
}

/**
 * True if `checkSourceFile` visits a class or interface declaration of `sym` before the task's
 * file. It requests the base types of every declaration it visits, so with one checker `sym`'s
 * would already be resolved.
 */
export function areBaseTypesResolvedByCheck(self: Checker, sym: Sym): boolean {
  const file = self.task.file;
  if (file === null) return false;
  const before = self.files.rankOfFile(file);
  return firstDeclarationCheckedBefore(self, sym, before) !== null;
}

/**
 * The diagnostic `reportCircularBaseType` reports at `declaration`, a class or interface
 * declaration of `sym`.
 */
function circularBaseType(self: Checker, sym: Sym, file: FileId, declaration: Decl): Pinned<Reported> | null {
  const errorRange = errorRangeOfDeclaration(self, file, declaration);
  if (errorRange === null) return null;
  const [start, end] = errorRange;
  const ty = declaredType(self, sym);
  const name = pinned(typeToStringWithGenericArrays(self, ty));
  return newDiagnostic(self, [file, start, end], 2310, [{ kind: ArgKind.Bytes, value: name.bytes() }]);
}

/**
 * `getReducedType`, `isErrorType`, `isValidBaseType`. Returns `base` as a base type of the
 * class or interface whose base types are being resolved, if it's valid. `report` is called
 * with an invalid base type, both reduced and unreduced.
 */
function asBaseType(self: Checker, base: TypeId, report: (a: Checker, b: TypeId, c: TypeId) => void): TypeId | null {
  // `isGenericMappedType`: the constraint type of a mapped type must be resolved, and `keyof
  // Y` needs the members of `Y`, which need its base types. `getResolvedBaseConstraint`: a
  // resulting cycle goes through the key.
  const baseData = check_Data(self, base);
  const typeIds: Lasting<TypeId[]> = baseData.it.kind === TypeDataKind.Intersection ? baseData.it.value : [base];
  for (const part of typeIds) {
    const partData = check_Data(self, part);
    if (partData.it.kind === TypeDataKind.Anon && partData.it.origin.kind === OriginKind.Mapped) {
      const { first: file, second: node } = partData.it.origin;
      mappedConstraint(self, file, node, partData.it.mapper);
    }
  }
  const base2 = reduced(self, base);
  // `isValidBaseType` accepts a type that couldn't be resolved. Only an object type with
  // such a constituent is listed.
  if (isErrorType(self, base2)) return null;
  if (isValidBaseType(self, base2)) return base2;
  if (isSettledBase(self, base2)) report(self, base2, base);
  return null;
}

/**
 * `baseTypeNode.Expression()` of class `c`. `null` if nothing is reported for it, because
 * `checkSourceFile` never visits it or its type is a guess.
 */
export function spanToReportBaseAt(self: Checker, file: FileId, c: ClassId): [FileId, u32, u32] | null {
  const extends_ = checkerHir(self, file).classes[c].extends_;
  if (checkerBound(self, file).isUnchecked(extends_)) return null;
  return spanOfParenthesizedExpr(self, file, extends_);
}

/**
 * `baseType` of `resolveBaseTypesOfClass`: the instance type of the base class of `sym`. `c`
 * is its `extendingDeclaration`.
 */
function baseInstanceType(self: Checker, sym: Sym, file: FileId, c: ClassId): TypeId {
  const hir = checkerHir(self, file);
  const typeArguments = hir.classes[c].extendsArgs;
  const constructor_ = baseConstructorTypeOfClass(self, sym);
  // `baseType = baseConstructorType`, which has no symbol.
  if (hasAnyFlag(self, constructor_)) return constructor_;
  // "if baseConstructorType.flags&(TypeFlagsObject|TypeFlagsIntersection|TypeFlagsAny) == 0":
  // a union of constructor types gives no base type and no error.
  const constructor = apparentType(self, constructor_);
  if (!isObjectType(self, constructor) && !isIntersection(self, constructor)) return TYPE_ID_ERROR;
  // `baseConstructorType.symbol.Flags&ast.SymbolFlagsClass != 0`
  const it = check_Data(self, constructor).it;
  let class_: Sym | null;
  if (it.kind === TypeDataKind.Anon && it.origin.kind === OriginKind.ClassStatic) {
    class_ = it.origin.value;
  } else {
    if (it.kind === TypeDataKind.Ref && (self.files.flags(it.target) & SYM_FLAGS_CLASS) !== 0) class_ = it.target;
    else class_ = null;
  }
  // `areAllOuterTypeParametersApplied`, applied to the declared type: a class declared inside
  // a generic declaration is resolved through its construct signatures.
  if (class_ !== null) {
    if (listDeref<TypeId>(outerTypeParamsOfSymbol(self, class_)).length === 0) {
      // `getTypeFromClassOrInterfaceReference`. With the error type the class has no base
      // type.
      const actual = typeArguments.len;
      const most = checkTypeArgumentCount(self, class_, actual, file, new ThrownClassId(c));
      if (most === null) return TYPE_ID_ERROR;
      const args = pinned(typesFromNodes(self, file, typeArguments));
      // `fillMissingTypeArguments`
      if (hir.isJs && most > 0) {
        const params = typeParamsOfSymbol(self, class_);
        const filled = pinned(fillTypeArgsAs(self, listDeref(params), args.all(), true));
        return typeReferenceOfNode(self, class_, filled.all());
      }
      return typeReferenceOfNode(self, class_, args.all());
    }
  }
  const sigs = signatures(self, constructor, true);
  const args = pinned(typesFromNodes(self, file, typeArguments));
  const list = pinned(constructorsTaking(self, listDeref(sigs), args.all(), hir.isJs, false));
  if (list.length > 0) {
    const sig = list.room[0];
    return sigReturn(self, sig);
  }
  const at = spanToReportBaseAt(self, file, c);
  if (at !== null) errorAt(self, at, 2508, []);
  return TYPE_ID_ERROR;
}

/**
 * `getInstantiatedConstructorsForTypeArguments`: the signatures in `sigs` that accept `args.len()` type arguments,
 * instantiated with `args`. `isJs` means the `extends` clause is in a JavaScript file, so
 * `fillMissingTypeArguments` fills with `any`. `anyArity` skips the type argument count check, as
 * `getDefaultConstructSignatures` does for a JavaScript class.
 */
function constructorsTaking(self: Checker, sigs: Lasting<SigId[]>, args: Lasting<TypeId[]>, isJs: boolean, anyArity: boolean): Vec<SigId> {
  const fitting = pinned(roomy<u32>(sigs.length));
  for (const sig of sigs) {
    const params = sigTypeParams(self, sig);
    if (
      !anyArity &&
      (args.length < minTypeArgumentCount(self, listDeref<TypeId>(params)) || args.length > listDeref<TypeId>(params).length)
    )
      continue;
    if (listDeref<TypeId>(params).length === 0) {
      fitting.push(sig);
      continue;
    }
    const filled = pinned(fillSigTypeArgsAs(self, sig, listDeref<TypeId>(params), args, isJs));
    const mapper = mapperFrom(self, listDeref<TypeId>(params), filled.all());
    fitting.push(instantiateSig(self, sig, mapper));
  }
  return fitting.moved();
}

/**
 * Returns whether the base constructor type of `class` has any construct signature, along with its construct
 * signatures instantiated with the `extends` clause's type arguments. `forDefaultConstructor` selects them the
 * way `getDefaultConstructSignatures` does. Otherwise they're selected the way
 * `getInstantiatedConstructorsForTypeArguments` does.
 */
function baseConstructors(self: Checker, class_: Sym, forDefaultConstructor: boolean): [boolean, Pinned<Vec<SigId>>] {
  const declaration = extendingDeclaration(self, class_);
  if (declaration === null) return [false, new Vec<u32>()];
  const [file, c] = declaration;
  const hir = checkerHir(self, file);
  const constructor_ = baseConstructorTypeOfClass(self, class_);
  // Such a class hands all that it is given to a constructor that nothing is known of. `tsc` lets it take nothing.
  const takesAnything = lacksBunTypes(self) || checkerIsInCompileBuild(self, file);
  if (forDefaultConstructor && constructor_ === TYPE_ID_ANY && takesAnything)
    return [true, vecOf<u32>([constructSignatureOfUndeclaredClass(self)])];
  const sigs = signatures(self, constructor_, true);
  // `getDefaultConstructSignatures` returns before `getTypeArgumentsFromNode`.
  if (forDefaultConstructor && listDeref<SigId>(sigs).length === 0) return [false, new Vec<u32>()];
  const args = pinned(typesFromNodes(self, file, hir.classes[c].extendsArgs));
  return [
    !(listDeref<SigId>(sigs).length === 0),
    constructorsTaking(self, listDeref<SigId>(sigs), args.all(), hir.isJs, forDefaultConstructor && hir.isJs),
  ];
}

/** `new (...args: any[]) => any` */
function constructSignatureOfUndeclaredClass(self: Checker): SigId {
  const name = args;
  const ty = arrayOf(self, TYPE_ID_ANY);
  const params = new SigParam(name, ty, /* optional */ false, /* rest */ true, /* isRequiredRest */ false, /* declaration */ null);
  return checkerTypes(self).internSynthSig(
    new SynthSig(
      /* typeParams */ arenaBoxEmpty<TypeId>(),
      check_List(self, [params]),
      /* ret */ TYPE_ID_ANY,
      /* this_ */ null,
      /* of */ arenaBoxEmpty<SigId>(),
      /* isUnion */ true,
    ),
  );
}

/**
 * `getInstantiatedConstructorsForTypeArguments` for the `extends` clause of `class`: the candidates of `super(..)`, and the
 * signatures `resolveBaseTypesOfClass` takes the base type from. The type argument count is checked in JavaScript too.
 */
export function superConstructorSigs(self: Checker, class_: Sym): Vec<SigId> {
  return baseConstructors(self, class_, false)[1].moved();
}

/**
 * `getWidenedProperty` (`isWidening`) and `transformTypeOfMembers` call `getTypeOfSymbol` for
 * the properties of the object literal type `ty`, and continue with each property's type. Here
 * a property is widened or made regular when it's read (`PropFlags.WIDEN`,
 * `PropFlags.REGULAR`). By then `checkObjectLiteral` has resolved the type of each of the
 * literal's members except accessors, so this resolves the accessors and the symbols that
 * `getSpreadSymbol` left unresolved. A cycle through one of them is detected here.
 */
function resolveSpreadSymbols(self: Checker, ty: TypeId, isWidening: boolean): void {
  const tyData = check_Data(self, ty);
  if (tyData.it.kind === TypeDataKind.Anon && tyData.it.origin.kind === OriginKind.ObjectLiteral) {
    const { first: file, second: e } = tyData.it.origin;
    const hir = checkerHir(self, file);
    const kind = hir.exprs[e].kind;
    if (kind.kind !== ExprKindTag.Object) return;
    const props = kind.value;
    let mayRepeat: boolean = props.len > 1;
    const from = props.start;
    const end = (props.start + props.len) >>> 0;
    for (let i = from; i < end; i++) {
      const p = propIdFrom(i);
      const kind = hir.props[p].kind;
      if (!(kind === PropKind.Init || kind === PropKind.Shorthand)) {
        resolveMemberOfLiteral(self, file, p, isWidening);
        continue;
      }
      const member = typeOfLiteralProp(self, file, p);
      if (!containsObjectOrArrayLiteral(self, member)) continue;
      if (mayRepeat) {
        const named: Pinned<Vec<PropId>> | null = namedMembersIfNamesRepeat(self, file, props);
        if (named !== null) {
          for (const p of named.all()) {
            resolveMemberOfLiteral(self, file, p, isWidening);
          }
          return;
        }
        mayRepeat = false;
      }
      resolveSpreadSymbolsIn(self, member, isWidening);
    }
    return;
  }
  if (tyData.it.kind === TypeDataKind.Synth) {
    const shape = tyData.it.value;
    for (const prop of shape.props.all()) {
      const source = prop.source;
      switch (source.kind) {
        case PropSourceKind.Type: {
          const member = source.value;
          resolveSpreadSymbolsIn(self, member, isWidening);
          continue;
        }
        case PropSourceKind.Copy: {
          const member = source.first;
          resolveSpreadSymbolsIn(self, member, isWidening);
          continue;
        }
        case PropSourceKind.Literal: {
          const file = source.first;
          resolveMemberOfLiteral(self, file, source.second, isWidening);
          continue;
        }
        case PropSourceKind.Symbol: {
          const symbol = source.value;
          if (!isWidening || (self.files.flags(symbol) & SYM_FLAGS_PROPERTY) !== 0) {
            // `prop.Flags&ast.SymbolFlagsProperty == 0`
            typeOfProp(self, prop, MAPPER_ID_IDENTITY);
            continue;
          }
          break;
        }
        case PropSourceKind.Mapped:
        case PropSourceKind.ReverseMapped:
          typeOfProp(self, prop, MAPPER_ID_IDENTITY);
          continue;
      }
    }
  }
}

/**
 * `getNamedMembers` of the `propertiesTable` of an object literal with the members `props`. `null` if each has a name
 * of its own. The last member of a name stays, and comes where the first one does.
 */
function namedMembersIfNamesRepeat(self: Checker, file: FileId, props: Span<PropId>): Pinned<Vec<PropId>> | null {
  const hir = checkerHir(self, file);
  const hasMany = props.len > 8;
  const indexes = pinned(HashMap.default2<SemaAtom, usize, typeof OfU32>(OfU32));
  const names = pinned(new Vec<u32 | null>(64));
  const named = pinned(new Vec<u32>(64));
  const from = props.start;
  const end = (props.start + props.len) >>> 0;
  for (let i = from; i < end; i++) {
    const p = propIdFrom(i);
    const name = nameOfLiteralMember(self, file, p);
    let first: usize | null;
    if (name === null) {
      first = null;
    } else if (name !== null && hasMany) {
      const default_ = named.length;
      const index = indexes.getOrInsert(name, default_);
      first = index < named.length ? index : null;
    } else {
      const all = names.all();
      first = positionFrom(0, all.length, i2 => all[i2] === name);
    }
    done: {
      if (first !== null) {
        const first2 = first as usize;
        const kind = hir.props[p].kind;
        const holds =
          !(kind === PropKind.Getter || kind === PropKind.Setter) ||
          holdsFor(named.room[first2], p => holdsFor(hir.props[p].kind, kind => !(kind === PropKind.Getter || kind === PropKind.Setter)));
        if (holds) {
          // The two accessors of a symbol.
          named.room[first2] = p as u32;
          break done;
        }
      }
      named.push(p);
      if (!hasMany) names.push(name);
    }
  }
  return named.length < props.len ? named : null;
}

function containsObjectOrArrayLiteral(self: Checker, ty: TypeId): boolean {
  const flags = checkerTypes(self).objectFlags(ty);
  return (flags & OBJECT_FLAGS_CONTAINS_OBJECT_OR_ARRAY_LITERAL) !== 0;
}

/** `resolveSpreadSymbols` for the property declared by `p`, a member of an object literal. */
function resolveMemberOfLiteral(self: Checker, file: FileId, p: PropId, isWidening: boolean): void {
  const hir = checkerHir(self, file);
  const prop = hir.props[p];
  const kind = prop.kind;
  if (kind === PropKind.Init || kind === PropKind.Shorthand) {
    const member = typeOfLiteralProp(self, file, p);
    resolveSpreadSymbolsIn(self, member, isWidening);
    return;
  }
  if (
    (kind === PropKind.Getter || kind === PropKind.Setter) &&
    memberName(self, file, prop.key) !== null &&
    (!isWidening || isAccessorWidenedAsProperty(self, file, p))
  ) {
    // `getTypeOfAccessors`, where the getter comes first.
    const kind2 = hir.exprs[prop.value].kind;
    const getter =
      kind2.kind === ExprKindTag.Fn && prop.kind === PropKind.Setter ? siblingAccessor(self, file, kind2.value, FnKind.Getter) : null;
    if (getter !== null) {
      const [of, getter2] = getter;
      returnTypeOfFn(self, of, getter2);
    } else {
      typeOfLiteralProp(self, file, p);
    }
  }
}

/**
 * True if `getWidenedProperty` gets past its `prop.Flags&ast.SymbolFlagsProperty == 0` check for `p`, an accessor
 * of an object literal. `checkObjectLiteral` puts `member` itself in `propertiesTable`, and a plain member of that
 * name shares the symbol (`PropertyExcludes`). A later member of that name replaces it in the table.
 */
function isAccessorWidenedAsProperty(self: Checker, file: FileId, p: PropId): boolean {
  if ((flagsOfLiteralMember(self, file, p) & SYM_FLAGS_PROPERTY) === 0) return false;
  const owner = checkerBound(self, file).propOwner[p];
  const all = checkerHir(self, file).exprs;
  const owner2 = owner < all.length ? all[owner] : null;
  const exprKind = owner2 !== null ? owner2.kind : null;
  if (!(exprKind !== null && exprKind.kind === ExprKindTag.Object)) return false;
  const props = exprKind.value;
  const name = nameOfLiteralMember(self, file, p);
  const from = props.start;
  const end = (props.start + props.len) >>> 0;
  let found: boolean = false;
  let count = 0;
  let skips = true;
  for (let i = from; i < end; i++) {
    const q = propIdFrom(i);
    if (skips && q !== p) continue;
    skips = false;
    if (!(count++ >= 1)) continue;
    if (nameOfLiteralMember(self, file, q) === name) {
      found = true;
      break;
    }
  }
  return !found;
}

/** Continues `resolveSpreadSymbols` with `member`, a property's type. */
function resolveSpreadSymbolsIn(self: Checker, member: TypeId, isWidening: boolean): void {
  "use inline";
  if (!containsObjectOrArrayLiteral(self, member)) return;
  if (isWidening) {
    getWidenedType(self, member);
    return;
  }
  resolveSpreadSymbolsOfRegularLiteral(self, member);
}

/** The loop over the properties in `getWidenedTypeOfObjectLiteral`. See `resolveSpreadSymbols`. */
export function resolveSpreadSymbolsOfWidenedLiteral(self: Checker, ty: TypeId): void {
  resolveSpreadSymbols(self, ty, true);
}

/** `transformTypeOfMembers(t, c.getRegularTypeOfObjectLiteral)`. See `resolveSpreadSymbols`. */
export function resolveSpreadSymbolsOfRegularLiteral(self: Checker, ty: TypeId): void {
  const tyData = check_Data(self, ty);
  let isFresh: boolean;
  if (tyData.it.kind === TypeDataKind.Anon && tyData.it.origin.kind === OriginKind.ObjectLiteral) {
    isFresh = tyData.it.origin.part6;
  } else if (tyData.it.kind === TypeDataKind.Synth) {
    const shape = tyData.it.value;
    isFresh = literalnessIsOfExpression(shape.literal) && !shape.isRegular;
  } else {
    isFresh = false;
  }
  if (!isFresh || self.taskFacts.has(ty, HAS_REGULAR_TYPE)) return;
  const before = nonCacheableMark(self);
  resolveSpreadSymbols(self, ty, false);
  const cacheableMark = nonCacheableMark(self);
  if (before[0] === cacheableMark[0] && before[1] === cacheableMark[1]) self.taskFacts.add(ty, HAS_REGULAR_TYPE);
}

/** `getRegularTypeOfObjectLiteral` */
export function regularTypeOfObjectLiteral(self: Checker, ty: TypeId): TypeId {
  "use inline";
  resolveSpreadSymbolsOfRegularLiteral(self, ty);
  return regularTypeOfResolvedObjectLiteral(self, ty);
}

/**
 * `getRegularTypeOfObjectLiteral` for a property's type, where the property belongs to a type
 * returned by `regularTypeOfObjectLiteral`.
 */
function regularTypeOfResolvedObjectLiteral(self: Checker, ty: TypeId): TypeId {
  const it = check_Data(self, ty).it;
  if (it.kind === TypeDataKind.Anon && it.origin.kind === OriginKind.ObjectLiteral && it.origin.part6) {
    const { first: file, second: e, third: isJsLiteral, part3: inConstContext, part4: createdBy, part5: objectFlags } = it.origin;
    const mapper = it.mapper;
    return intern(
      self,
      new Held({
        kind: TypeDataKind.Anon,
        origin: {
          kind: OriginKind.ObjectLiteral,
          first: file,
          second: e,
          third: isJsLiteral,
          part3: inConstContext,
          part4: createdBy,
          part5: objectFlags,
          part6: false,
        },
        mapper,
      }),
    );
  }
  if (it.kind === TypeDataKind.Synth) {
    const shape = it.value;
    if (literalnessIsOfExpression(shape.literal) && !shape.isRegular) {
      const known = self.recentRegularLiterals.get(ty, 0);
      if (known !== null) return known;
      const shape2 = shape.cloneIn();
      shape2.isRegular = true;
      for (const prop of shape2.props.all()) prop.flags = (prop.flags | PROP_FLAGS_REGULAR) >>> 0;
      const regular = intern(self, new Held({ kind: TypeDataKind.Synth, value: shape2 }));
      self.recentRegularLiterals.put(ty, 0, regular);
      return regular;
    }
  }
  return ty;
}

/**
 * The shape for a caller that requests the members of `key`, whose origin is `origin`, while
 * `buildOriginShape` is resolving them. `resolveAnonymousTypeMembers` has no guard. For a
 * class or function it starts with `getExportsOfSymbol`, which assigns the early-bound symbols
 * to `links.resolvedExports` before it checks the computed names. So a re-entry from a
 * computed name resolves everything from the early-bound symbols:
 * `f(class { static [a] = 1 })` has its construct signature at that point. After that the
 * members are in place (`hasMembersInPlace`), up to the stage recorded in
 * `anonymousMembersInPlace`.
 */
function originShapeInTheMeantime(self: Checker, key: TypeId, origin: Origin): Shape {
  if (isLateBinding(self, key)) {
    if (origin.kind === OriginKind.ClassStatic || origin.kind === OriginKind.Function) {
      const sym = origin.value;
      noteMembersFromEarlySymbols(self, sym, true);
    }
    return buildOriginShape(self, origin, MemberBinding.Early, MembersInPlace.Signatures);
  }
  const members = membersInPlaceOf(self, origin);
  if (members !== null) {
    const inPlace = members[0];
    return buildOriginShape(self, origin, MemberBinding.Late, inPlace);
  }
  return Shape.newIn();
}

/** The innermost entry of `anonymousMembersInPlace` for `origin`, without the origin. */
function membersInPlaceOf(self: Checker, origin: Origin): [MembersInPlace, usize] | null {
  const all = self.anonymousMembersInPlace.all();
  let found: [Origin, MembersInPlace, usize] | null = null;
  for (let i = all.length - 1; i >= 0; i--) {
    const item = all[i];
    if (equalsOrigin(item[0], origin)) {
      found = item;
      break;
    }
  }
  if (found === null) return null;
  return [found[1], found[2]];
}

/**
 * `symbol.Flags&SymbolFlagsPrototype != 0`: `symbol` is the `prototype` that
 * `bindClassLikeDeclaration` puts in a class's exports. Nothing replaces it there, and the
 * symbol of a declaration that `declareSymbolEx` rejects isn't in any table.
 */
export function isPrototypeSymbol(self: Checker, symbol: Sym): boolean {
  const files = self.files;
  if (files.symbol(symbol).name !== prototype) return false;
  const class_ = files.parentOfSymbol(symbol);
  return (
    class_ !== null &&
    (files.flags(class_) & SYM_FLAGS_CLASS) !== 0 &&
    files.export(class_, prototype)?.equals(files.canonical(symbol)) === true
  );
}

/** `prop.Flags&SymbolFlagsPrototype != 0`. It's synthesized unless a static member declares it. */
export function isPrototypeOfClass(self: Checker, prop: Pinned<Prop>): boolean {
  if (prop.name !== prototype) return false;
  const source = prop.source;
  const holds =
    source.kind === PropSourceKind.Type ? true : source.kind === PropSourceKind.Symbol ? isPrototypeSymbol(self, source.value) : false;
  return holds;
}

/**
 * `getTypeOfPrototypeProperty` for the `prototype` of `class`: `any` for each type parameter,
 * including the outer type parameters of the class.
 */
export function getTypeOfPrototypeProperty(self: Checker, class_: Sym): TypeId {
  const declared = declaredType(self, class_);
  const count = typeArguments(self, declared).length;
  const declaredData = check_Data(self, declared);
  if (declaredData.it.kind === TypeDataKind.Ref) {
    const target = declaredData.it.target;
    if (count !== 0) return internKey(self, { kind: TypeKeyKind.Ref, target, args: vecOf<u32>(filled(count, TYPE_ID_ANY)).all() });
  }
  return declared;
}

/**
 * `binding` applies to the exports of a class or function. `until` is the stage up to which
 * the members of a class or enum value are included. Short of `MembersInPlace.Signatures`,
 * the result is what a caller finds in place, and nothing is requested that
 * `resolveAnonymousTypeMembers` wouldn't have requested by that stage.
 */
export function buildOriginShape(checker: Checker, origin: Origin, binding: MemberBinding, until: MembersInPlace): Shape {
  const originBinding =
    origin.kind === OriginKind.ClassStatic || origin.kind === OriginKind.Function
      ? bindingOfSide(checker, origin.value, true, binding)
      : binding;
  const early = (originBinding as MemberBinding) === MemberBinding.Early;
  const isWhole = until === MembersInPlace.Signatures;
  if ((until as MembersInPlace) === MembersInPlace.Empty) return Shape.newIn();
  const b = pinned(Builder.newIn());
  // Argument for `getNamedMembers`. Only the static side of a class has a container.
  let contained: [[usize, usize], [usize, usize]] = [
    [0, USIZE_MAX],
    [0, 0],
  ];
  let ranges: Pinned<Vec<[u32, u32]>> = new Vec<[u32, u32]>();
  switch (origin.kind) {
    case OriginKind.TypeLiteral: {
      const { first: file, second: node } = origin;
      const kind = checkerHir(checker, file).types[node].kind;
      if (kind.kind === TypeNodeKindTag.Object) {
        const members = kind.value;
        // `resolveAnonymousTypeMembers` of a type literal begins with
        // `setStructuredTypeMembers(t, nil, nil, nil, nil)`.
        const entry = checker.stack.length;
        checker.anonymousMembersInPlace.push([origin, MembersInPlace.Empty, entry]);
        addMembers(checker, b, file, members, ClassSide.Instance, MemberBinding.Late);
        addIndexSignaturesOfComputedNames(checker, b);
        checker.anonymousMembersInPlace.length > 0 ? checker.anonymousMembersInPlace.pop() : null;
      }
      break;
    }
    case OriginKind.ObjectLiteral: {
      const { first: file, second: expr, part3: inConstContext, part6: isFresh } = origin;
      const shape = pinned(buildObjectLiteralShape(checker, file, expr, inConstContext, false));
      if (!isFresh) {
        for (const prop of shape.props.all()) {
          prop.flags = (prop.flags | PROP_FLAGS_REGULAR) >>> 0;
        }
      }
      return shape.moved();
    }
    case OriginKind.WidenedLiteral: {
      const { first: file, second: expr, part3: inConstContext } = origin;
      const shape = pinned(buildObjectLiteralShape(checker, file, expr, inConstContext, false));
      // `getWidenedProperty`: methods and accessors are left unchanged.
      for (const prop of shape.props.all()) {
        if ((prop.flags & (PROP_FLAGS_METHOD | PROP_FLAGS_ACCESSOR)) === 0) prop.flags = (prop.flags | PROP_FLAGS_WIDEN) >>> 0;
      }
      // `getWidenedTypeOfObjectLiteral`: the value type of an index signature is widened
      // like a property.
      const indexInfos = shape.index.all();
      for (let i = 0; i < indexInfos.length; i++) {
        const next = getWidenedType(checker, indexInfos[i].value);
        indexInfos[i] = indexInfos[i].withValue(next);
      }
      return shape.moved();
    }
    case OriginKind.ClassStatic: {
      const sym = origin.value;
      let hasConstructor: boolean = false;
      let outer: MapperId = MAPPER_ID_IDENTITY;
      const iterator: Pinned<ListIter<[FileId, Decl]>> = listIntoIter<[FileId, Decl]>(checker.files.declsOf(sym));
      for (let next = iterator.iteratorNext(); next !== null; next = iterator.iteratorNext()) {
        const file = next[0];
        const decl: Decl = next[1];
        if (decl.kind !== DeclKind.Class) continue;
        const c = decl.value;
        if (!isDeclarationOfSymbol(checker, sym, file, decl)) continue;
        const hir = checkerHir(checker, file);
        // `resolveAnonymousTypeMembers` also instantiates the signatures with the
        // mappings of the outer type parameters of the class, and `instantiateSig`
        // only propagates the type parameters that the mapper of a signature covers.
        const scope = checkerBound(checker, file).classScope[c];
        if (scopeIdIsSome(scope)) {
          const parent = checkerBound(checker, file).scopes[scope].parent;
          outer = identityMapper(checker, file, parent);
        }
        if (!early) beginLateBinding(checker, sym, true);
        addMembers(checker, b, file, hir.classes[c].members, ClassSide.Static, originBinding);
        addThisProperties(checker, b, file, c, true);
        if (!early) {
          if (hir.isJs) addLateBoundExpandos(checker, b, sym);
          checker.lateBinding.length > 0 ? checker.lateBinding.pop() : null;
        }
        // `symbol.Members[InternalSymbolNameConstructor]`: `declareClassMember` puts a static one in the exports.
        const self = hir.classes[c].members;
        const from = self.start;
        const end = (self.start + self.len) >>> 0;
        const constructors = pinned(new Vec<u32>());
        for (let i = from; i < end; i++) {
          const m = memberIdFrom(i);
          if (!(hir.members[m].kind === MemberKind.Constructor && (hir.members[m].flags & FLAGS_STATIC) === 0)) continue;
          constructors.push(m);
        }
        const all = constructors.all();
        for (let i = 0; i < all.length; i++) {
          const m = all[i];
          hasConstructor = true;
          if (i > 0 && isImplementationAfter(checker, file, constructors.room[i - 1], m)) continue;
          const sig = sigOfConstructor(checker, sym, file, c, hir.members[m].func);
          b.shape.construct.push(sig);
        }
      }
      // `declareSymbolEx` adds a static property or accessor of that name to the symbol
      // that `bindClassLikeDeclaration` has put in the table. A declaration it rejects
      // isn't in any table.
      const i = b.position(prototype);
      let declaredPrototype: usize | null;
      if (i !== null) {
        const source = b.shape.props.room[i].source as PropSource;
        declaredPrototype = source.kind === PropSourceKind.Symbol && isPrototypeSymbol(checker, source.value) ? i : null;
      } else {
        declaredPrototype = null;
      }
      done: {
        if (declaredPrototype !== null) {
          const i = declaredPrototype as usize;
          if ((b.shape.props.room[i].flags & PROP_FLAGS_OPTIONAL) !== 0) {
            // Neither `getTypeOfPrototypeProperty` nor `getTypeOfAccessors` adds `undefined`.
            b.shape.props.room[i].flags = (b.shape.props.room[i].flags | PROP_FLAGS_WITHOUT_OPTIONALITY) >>> 0;
            break done;
          }
        }
        if (declaredPrototype === null) b.remove(prototype);
      }
      const own = b.shape.props.length;
      // `declare function C(): T` next to `declare class C`.
      if ((checker.files.flags(sym) & SYM_FLAGS_FUNCTION) !== 0) b.shape.call.become(sigsOfFunctionDeclarations(checker, sym));
      if (declaredPrototype === null) {
        const instance = getTypeOfPrototypeProperty(checker, sym);
        b.addNew(
          new Prop(
            /* name */ prototype,
            /* flags */ 0,
            { kind: PropSourceKind.Type, value: instance },
            MAPPER_ID_IDENTITY,
            /* nameType */ TYPE_ID_BLANK,
          ),
        );
      }
      const exportsFrom = b.shape.props.length;
      addNamespaceExports(checker, b, sym);
      // The static members, and the exports of a merged namespace, but not a `prototype`
      // without a declaration.
      contained = [
        [0, own],
        [exportsFrom, b.shape.props.length],
      ];
      ranges = rangesOfDeclarations(checker, sym);
      const at = checker.anonymousMembersInPlace.length;
      if (isWhole) {
        const entry = checker.stack.length;
        checker.anonymousMembersInPlace.push([origin, MembersInPlace.Exports, entry]);
      }
      if (membersInPlaceCmp(until, MembersInPlace.Inherited) >= 0) {
        // Static members are inherited too.
        const base = baseConstructorTypeOfClass(checker, sym);
        // `getPropertiesOfType`: a type variable is replaced by its constraint.
        const base2 = isTypeVariable(checker, base) ? apparentType(checker, base) : base;
        const members = checkerMembers(checker, base2);
        if (members !== null) {
          // `addInheritedMembers`
          for (const prop of members.resolved.shape.props) {
            if (!b.has(prop.name) && !isStaticPrivateName(checker, prop)) {
              const prop2 = pinned(prop.cloneIn());
              composeMapperOfProp(checker, prop2, members.mapper);
              b.add(prop2);
            }
          }
        }
      }
      if (isWhole)
        checker.anonymousMembersInPlace.room[at] = [
          checker.anonymousMembersInPlace.room[at][0],
          MembersInPlace.Inherited,
          checker.anonymousMembersInPlace.room[at][2],
        ];
      if (membersInPlaceCmp(until, MembersInPlace.IndexInfos) >= 0) {
        // `getIndexInfosOfIndexSymbol`: on this side, the siblings of a computed name
        // are the whole member table. A type exported by a merged namespace is in it
        // too.
        if (b.computedNames.length !== 0 && (checker.files.flags(sym) & SYM_FLAGS_MODULE) !== 0) {
          const exports = pinned(checker.files.eachExport(sym));
          let found: boolean = false;
          for (let next = exports.next(); next !== null; next = exports.next()) {
            if (!b.has(next[0])) {
              found = true;
              break;
            }
          }
          b.hasNonPropertySymbols ||= found;
        }
        addIndexSignaturesOfComputedNames(checker, b);
        // `anyBaseTypeIndexInfo`, if the class has no static index signature at all.
        if (b.shape.index.length === 0 && extendsAny(checker, sym)) {
          b.shape.index.push(IndexInfo.new(TYPE_ID_STRING, TYPE_ID_ANY, false));
        }
      } else {
        b.shape.index.length = 0;
      }
      if (isWhole) {
        checker.anonymousMembersInPlace.room[at] = [
          checker.anonymousMembersInPlace.room[at][0],
          MembersInPlace.IndexInfos,
          checker.anonymousMembersInPlace.room[at][2],
        ];
        if (!hasConstructor) {
          // `getDefaultConstructSignatures`: one for each construct signature of the
          // base constructor that accepts the type arguments of the `extends` clause,
          // which may be none; a single default one if the base constructor has no
          // construct signatures at all. Only the base constructor type is used,
          // regardless of the base types.
          const [canBeCreated, fitting]: [boolean, Pinned<Vec<SigId>>] = baseConstructors(checker, sym, true);
          const bases: Pinned<Vec<SigId | null>> = canBeCreated
            ? mappedList<u32, u32 | null>(fitting.all(), item => item)
            : vecOf<u32 | null>([null]);
          for (const base of bases.all()) {
            b.shape.construct.push(
              checkerTypes(checker).internSig({ kind: SigDataKind.DefaultConstruct, class_: sym, base, mapper: outer }),
            );
          }
        }
        checker.anonymousMembersInPlace.length > 0 ? checker.anonymousMembersInPlace.pop() : null;
      } else {
        b.shape.call.length = 0;
        b.shape.construct.length = 0;
      }
      break;
    }
    case OriginKind.Function: {
      const sym = origin.value;
      b.shape.call.become(sigsOfFunctionDeclarations(checker, sym));
      addNamespaceExports(checker, b, sym);
      if (!early) {
        beginLateBinding(checker, sym, true);
        addLateBoundExpandos(checker, b, sym);
        checker.lateBinding.length > 0 ? checker.lateBinding.pop() : null;
      }
      break;
    }
    case OriginKind.EnumObject: {
      const sym = origin.value;
      const all = pinned(exportsInOrder(checker, sym)).all();
      for (const [name, member] of all) {
        // The values exported by a namespace merged with it are properties as well.
        if (!symbolIsValue(checker, member)) continue;
        b.add(
          new Prop(
            name,
            exportFlags(checker, member),
            { kind: PropSourceKind.Symbol, value: member },
            MAPPER_ID_IDENTITY,
            /* nameType */ TYPE_ID_BLANK,
          ),
        );
      }
      getNamedMembers(checker, b.shape.props, (given: usize): boolean => true, []);
      if (!isWhole) return b.shape.moved();
      const entry = checker.stack.length;
      checker.anonymousMembersInPlace.push([origin, MembersInPlace.Exports, entry]);
      // `enumNumberIndexInfo`, the reverse mapping: a numeric value maps back to the name
      // of its member.
      const declared = declaredType(checker, sym);
      let hasNumbers: boolean = (checkerFlags(checker, declared) & ENUM) !== 0;
      if (!hasNumbers) {
        hasNumbers = b.shape.props.all().some(x => {
          const ty = typeOfProp(checker, x, MAPPER_ID_IDENTITY);
          return isNumberLike(checker, ty);
        });
      }
      checker.anonymousMembersInPlace.length > 0 ? checker.anonymousMembersInPlace.pop() : null;
      if (hasNumbers) {
        const base = IndexInfo.new(TYPE_ID_NUMBER, TYPE_ID_STRING, true);
        b.shape.index.push(
          new IndexInfo(base.key, base.value, base.readonly, /* isEnumNumberIndexInfo */ true, base.declaration, base.components),
        );
      }
      return b.shape.moved();
    }
    case OriginKind.Module: {
      const sym = origin.value;
      // `setStructuredTypeMembers` assigns `properties` after `getNamedMembers`, which resolves the aliases.
      const entry = checker.stack.length;
      checker.anonymousMembersInPlace.push([origin, MembersInPlace.Empty, entry]);
      const all = checker.files.exportsOfModule(sym);
      for (const [name, export_] of all) {
        if (!symbolIsValue(checker, export_)) continue;
        b.add(
          new Prop(
            name,
            exportFlags(checker, export_),
            { kind: PropSourceKind.Symbol, value: export_ },
            MAPPER_ID_IDENTITY,
            /* nameType */ TYPE_ID_BLANK,
          ),
        );
      }
      checker.anonymousMembersInPlace.length > 0 ? checker.anonymousMembersInPlace.pop() : null;
      break;
    }
    case OriginKind.Namespace: {
      const { module, withDefault, isDefaultOnly } = origin;
      // `cloneTypeAsModuleType` over `getTypeWithSyntheticDefaultImportType`: the properties, never the signatures.
      const ty = typeOfSymbol(checker, module);
      // `getSpreadType(ty, { default })` only if `isValidSpreadType(ty)`. It begins with
      // `tryMergeUnionOfObjectTypeAndEmptyObject`.
      const spreads = !isDefaultOnly && (!withDefault || isValidSpreadType(checker, ty));
      const left = spreads && withDefault ? tryMergeUnionOfObjectTypeAndEmptyObject(checker, ty) : ty;
      // `getSpreadType` maps over a union, and
      // `resolveStructuredTypeMembers(moduleType).members` of a union is empty, so
      // there's no `default` either.
      if (spreads && isUnion(checker, left)) return b.shape.moved();
      if (spreads) {
        const members = checkerMembers(checker, left);
        if (members !== null) {
          for (const prop of members.resolved.shape.props) {
            let prop2: Pinned<Prop> = prop.cloneIn();
            if (withDefault) {
              // `getSpreadType(ty, { default })`: the spreadable properties, and the
              // synthesized `default` wins.
              if (prop2.name === KNOWN_default || !isSpreadableProperty(checker, prop2)) continue;
              // `getSpreadSymbol`: a copy is writable, and a write-only property
              // isn't copied.
              if ((prop2.flags & PROP_FLAGS_WRITE_ONLY) !== 0) {
                prop2 = new Prop(
                  prop2.name,
                  (prop2.flags & PROP_FLAGS_OPTIONAL) >>> 0,
                  /* source */ copyOf(TYPE_ID_UNDEFINED, [prop2], false),
                  MAPPER_ID_IDENTITY,
                  /* nameType */ TYPE_ID_BLANK,
                );
              } else if ((prop2.flags & PROP_FLAGS_READONLY) !== 0) {
                // A readonly property (an `export const`) is recreated too, with
                // its declarations but without a parent.
                const ty = typeOfProp(checker, prop2, MAPPER_ID_IDENTITY);
                const source = copyOf(ty, [prop2], false);
                forgetSeparateKey(checker, prop2);
                prop2.source = source;
                prop2.mapper = MAPPER_ID_IDENTITY;
              }
              prop2.flags = (prop2.flags & ~PROP_FLAGS_READONLY) >>> 0;
            }
            composeMapperOfProp(checker, prop2, members.mapper);
            b.add(prop2);
          }
          // `getUnionIndexInfos`: `{ default }` has no index signature, so the result of
          // spreading with it has none.
          if (!withDefault) {
            for (const info of structured(checker, members).indexInfos()) {
              const value = instantiate(checker, info.value, members.mapper);
              b.shape.index.push(
                new IndexInfo(info.key, value, info.readonly, info.isEnumNumberIndexInfo, info.declaration, info.components),
              );
            }
          }
        }
      }
      // `createDefaultPropertyWrapperForModule`
      if (withDefault) {
        b.add(
          new Prop(
            /* name */ KNOWN_default,
            /* flags */ 0,
            { kind: PropSourceKind.Type, value: ty },
            MAPPER_ID_IDENTITY,
            /* nameType */ TYPE_ID_BLANK,
          ),
        );
      }
      break;
    }
    case OriginKind.GlobalThis: {
      // The globals declared with `var` and `function`. `let`, `const` and `class` don't become properties.
      const globalThis = checker.files.globalThisSymbol;
      const all = checker.files.globals.entries.all();
      for (const [name, sym] of all) {
        if (isReservedMemberName(check_Atoms(checker).bytes(name)) || isAmbientModuleSymbol(checker, sym)) continue;
        // The alias target determines whether it's a value. The symbol itself
        // determines its scoping.
        if (
          symbolIsValue(checker, sym) &&
          (checker.files.flags(sym) & (SYM_FLAGS_BLOCK_SCOPED_VARIABLE | SYM_FLAGS_CLASS | SYM_FLAGS_ENUM)) === 0
        ) {
          // `globalThisSymbol` is created with `CheckFlagsReadonly`.
          const flags = sym.equals(globalThis) ? PROP_FLAGS_READONLY : 0;
          b.add(new Prop(name, flags, { kind: PropSourceKind.Symbol, value: sym }, MAPPER_ID_IDENTITY, /* nameType */ TYPE_ID_BLANK));
        }
      }
      break;
    }
    case OriginKind.Mapped:
      break;
  }
  const isContained = (i: usize): boolean => {
    const all: Lasting<[usize, usize][]> = [contained[0], contained[1]];
    return all.some(x => i >= x[0] && i < x[1]);
  };
  getNamedMembers(checker, b.shape.props, isContained, ranges.all());
  return b.shape.moved();
}

/**
 * `core.Every(p.Declarations, ast.IsAmbientModule)` for a value module: only `declare module "name"` and
 * `declare global` declare it.
 */
function isAmbientModuleSymbol(self: Checker, sym: Sym): boolean {
  const files = self.files;
  if ((files.flags(sym) & SYM_FLAGS_VALUE_MODULE) === 0) return false;
  const decls = files.declsOf(sym);
  if (listDeref<[FileId, Decl]>(decls).length === 0) return false;
  const all = listDeref<[FileId, Decl]>(decls);
  let found: boolean = true;
  for (const [file, decl] of all) {
    if (decl.kind === DeclKind.Module) {
      const module = decl.value;
      const list = files.hir(file).modules;
      if ((list !== null ? list.all() : [])[module].name.kind !== ModuleNameKind.Ident) continue;
    }
    found = false;
    break;
  }
  return found;
}

/**
 * `symbolIsValue`: a value itself, or an alias whose resolution chain reaches a value with no
 * type-only step before it (`getSymbolFlagsEx`, `excludeTypeOnlyMeanings`). An alias that
 * doesn't resolve is an error, and an error symbol has every meaning, including value.
 */
export function symbolIsValue(self: Checker, sym: Sym): boolean {
  "use inline";
  const flags = getSymbolFlagsEx(self, sym);
  // `resolveAlias` reports why it finds no target.
  if (flags === 0x7fffffff) checkTargetOfAliasSymbol(self, sym);
  return (flags & SYM_FLAGS_VALUE) !== 0;
}

/**
 * `PropFlags` of an export of a module, namespace or enum. Constants and enum members are read-only
 * (`isReadonlySymbol`). An alias's target isn't considered. An expando assignment (`f.name = value`) takes its
 * modifiers from JSDoc (`getDeclarationModifierFlagsFromSymbol`).
 */
function exportFlags(self: Checker, export_: Sym): PropFlags {
  const own = self.files.flags(export_);
  let flags: PropFlags = 0;
  if (((own & SYM_FLAGS_VARIABLE) !== 0 && (own & SYM_FLAGS_CONST) !== 0) || (own & SYM_FLAGS_ENUM_MEMBER) !== 0)
    flags = (flags | PROP_FLAGS_READONLY) >>> 0;
  if ((own & SYM_FLAGS_ASSIGNMENT) !== 0) {
    const valueDeclaration = self.files.valueDeclaration(export_);
    if (valueDeclaration !== null && valueDeclaration[1].kind === DeclKind.Expando) {
      const file = valueDeclaration[0];
      const first = getValueOfDecl(valueDeclaration[1]);
      const modifiers = fileInJsdocModifiersOf(checkerHir(self, file), first);
      if ((modifiers & FLAGS_READONLY) !== 0) flags = (flags | PROP_FLAGS_READONLY) >>> 0;
      if (declaringClassOfSymbol(self, export_) !== null) {
        if ((modifiers & FLAGS_PRIVATE) !== 0) flags = (flags | PROP_FLAGS_PRIVATE) >>> 0;
        else flags = (flags & ~PROP_FLAGS_PRIVATE) >>> 0;
        if ((modifiers & FLAGS_PROTECTED) !== 0) flags = (flags | PROP_FLAGS_PROTECTED) >>> 0;
        else flags = (flags & ~PROP_FLAGS_PROTECTED) >>> 0;
      }
    }
  }
  return flags;
}

export function exportsInOrder(self: Checker, sym: Sym): Vec<[SemaAtom, Sym]> {
  "use inline";
  const all = pinned(self.files.exports(sym));
  sharedSortByKey<[SemaAtom, Sym], Sym>(all.all(), e => e[1], symCmp);
  return all.moved();
}

/**
 * `lateBindMember` for `f[key] = value`: it declares the property named by the type of `key`,
 * together with the `f.name = value` declarations of that name. A key whose type isn't usable
 * as a property name declares nothing. `this[key] = value` in a class declares a static
 * property, even in an instance member, because `getResolvedMembersOrExportsOfSymbol` only
 * binds these declarations for the exports.
 */
function addLateBoundExpandos(self: Checker, b: Pinned<Builder>, owner: Sym): void {
  const files = self.files;
  const all = files.export(owner, assignment_declaration);
  if (all === null) return;
  // `checkObjectLiteral` uses the exports as the binder left them.
  if ((files.flags(owner) & SYM_FLAGS_OBJECT_LITERAL) !== 0) return;
  const decls = listDeref<[FileId, Decl]>(files.declsOf(all));
  for (const [file, decl] of decls) {
    if (decl.kind === DeclKind.Expando || decl.kind === DeclKind.ThisProperty) {
      const e = decl.value;
      const kind = checkerHir(self, file).exprs[e].kind;
      if (kind.kind === ExprKindTag.Assign) {
        const target = kind.target;
        const exprKind = fileInCheckedKind(checkerHir(self, file), target);
        if (exprKind.kind === ExprKindTag.Index) {
          const name = declaredMemberName(self, file, { kind: PropKeyKind.Computed, value: exprKind.index });
          if (name !== null && !b.has(name)) {
            const decls = listDeref<[FileId, Decl]>(declarationsOfMember(self, file, decl));
            if (decls.length > 0) {
              const of = decls[0][0];
              const first = decls[0][1];
              b.add(
                new Prop(
                  name,
                  /* flags */ 0,
                  { kind: PropSourceKind.Symbol, value: files.sym(of, checkerBound(self, of).symbolOfDeclaration(first)) },
                  MAPPER_ID_IDENTITY,
                  /* nameType */ TYPE_ID_BLANK,
                ),
              );
            }
          }
        }
      }
    }
  }
}

/**
 * Extends `shape`, the shape of a function or of an object literal with its members, with
 * `getExportsOfSymbol(owner)`, which are declared by assignments. The result is in
 * `getNamedMembers` order.
 */
export function withExpandos(self: Checker, shape: Pinned<Shape>, file: FileId, owner: SymbolId): Shape {
  // Fast path: every function expression and object literal gets here.
  if (symbolIdIsNone(owner) || tableIdIsNone(checkerBound(self, file).symbol(owner).exports)) return shape.moved();
  const b = pinned(Builder.of(shape));
  const before = b.shape.props.length;
  const owner2 = self.files.sym(file, owner);
  addNamespaceExports(self, b, owner2);
  addLateBoundExpandos(self, b, owner2);
  if (b.shape.props.length > before) getNamedMembers(self, b.shape.props, given => true, []);
  return b.shape.moved();
}

/**
 * Adds the properties declared by `this.name = value` in JavaScript that have no other
 * declaration.
 */
function addThisProperties(self: Checker, b: Pinned<Builder>, file: FileId, class_: ClassId, isStatic: boolean): void {
  // Fast path: every class gets here.
  if (!checkerHir(self, file).isJs) return;
  const bound = checkerBound(self, file);
  const files = self.files;
  const of = bound.symbol(bound.classSymbol[class_]);
  const all = bound.table(isStatic ? of.exports : of.members);
  for (const [name, symbol] of all) {
    const sym = files.sym(file, symbol);
    const valueDeclaration = files.valueDeclaration(sym);
    if (valueDeclaration !== null && valueDeclaration[1].kind === DeclKind.ThisProperty) {
      const of2 = valueDeclaration[0];
      const first = getValueOfDecl(valueDeclaration[1]);
      if (!b.has(name)) {
        // `getDeclarationModifierFlagsFromSymbol`: the modifiers of `symbol.ValueDeclaration`.
        const modifiers = fileInJsdocModifiersOf(checkerHir(self, of2), first);
        let flags: PropFlags = 0;
        if ((modifiers & FLAGS_READONLY) !== 0) flags = (flags | PROP_FLAGS_READONLY) >>> 0;
        else flags = (flags & ~PROP_FLAGS_READONLY) >>> 0;
        if ((modifiers & FLAGS_PRIVATE) !== 0) flags = (flags | PROP_FLAGS_PRIVATE) >>> 0;
        else flags = (flags & ~PROP_FLAGS_PRIVATE) >>> 0;
        if ((modifiers & FLAGS_PROTECTED) !== 0) flags = (flags | PROP_FLAGS_PROTECTED) >>> 0;
        else flags = (flags & ~PROP_FLAGS_PROTECTED) >>> 0;
        b.add(new Prop(name, flags, { kind: PropSourceKind.Symbol, value: sym }, MAPPER_ID_IDENTITY, /* nameType */ TYPE_ID_BLANK));
      }
    }
  }
}

/** Adds the values exported by a namespace merged with a function, class or enum. */
function addNamespaceExports(self: Checker, b: Pinned<Builder>, sym: Sym): void {
  const all = exportsInOrder(self, sym).all();
  for (const [name, export_] of all) {
    // `mergeSymbol` resolves an alias that a late-bound symbol is merged into.
    const isNonLocalAlias = self.files.isNonLocalAlias(export_);
    let export2: Sym | null;
    if (isNonLocalAlias) {
      const container = self.files.canonical(sym);
      export2 = resolvedExportOfAlias(self, container, name, export_);
    } else {
      export2 = export_;
    }
    if (export2 === null) continue;
    // The static members are left to `addMembers`, their assignments to `this` to
    // `addThisProperties`.
    // `combineSymbolTables`: the table keeps an early-bound symbol, whether or not the
    // late-bound one of that name merges with it.
    const i = b.position(name);
    const isFree =
      i === null ||
      holdsFor(
        b.shape.props.room[i].source,
        source => source.kind === PropSourceKind.Symbol && self.files.symbol(source.value).name === computed,
      );
    let holds: boolean = symbolIsValue(self, export2) && isFree;
    if (holds) {
      holds = !listDeref<[FileId, Decl]>(self.files.declsOf(export2)).every(([, x2]) => {
        return x2.kind === DeclKind.Member || x2.kind === DeclKind.ThisProperty;
      });
    }
    if (holds) {
      b.add(
        new Prop(
          name,
          exportFlags(self, export2),
          { kind: PropSourceKind.Symbol, value: export2 },
          MAPPER_ID_IDENTITY,
          /* nameType */ TYPE_ID_BLANK,
        ),
      );
    }
  }
}

/**
 * `createTupleTargetType`, and the members `resolveObjectTypeMembers` inherits from `Array`,
 * in which `this` is the tuple, or the type that represents it.
 */
function buildTupleShape(self: Checker, this_: TypeId, elems: Lasting<TypeId[]>, flags: Lasting<Wide[]>, readonly: boolean): Shape {
  const b = pinned(Builder.newIn());
  const fixed = fixedLength(flags);
  const elements = pinned(roomy<[u32, u32]>(fixed, 64));
  for (let i = 0; i < fixed; i++) {
    const ty = flags[i].and(ELEM_FLAGS_OPTIONAL).equals(ELEM_FLAGS_OPTIONAL) ? optionalProperty(self, elems[i]) : elems[i];
    elements.push([ty, numberName(self, i)]);
  }
  // `getNamedMembers` sorts the members without a declaration by name: "0", "1", "10", "2", .., "length".
  let next: usize | null = fixed > 0 ? 0 : null;
  const next2 = (): usize | null => {
    const current = next;
    if (current === null) return null;
    let x: usize | null;
    if (current === 0) {
      x = fixed > 1 ? 1 : null;
    } else if (current * 10 < fixed) {
      x = current * 10;
    } else {
      let prefix: usize = current;
      while (prefix % 10 === 9 || prefix + 1 >= fixed) prefix = Math.trunc(prefix / 10);
      x = prefix > 0 ? prefix + 1 : null;
    }
    next = x;
    return current;
  };
  for (let i = next2(); i !== null; i = next2()) {
    const optional = flags[i].and(ELEM_FLAGS_OPTIONAL).equals(ELEM_FLAGS_OPTIONAL);
    const [ty, name] = elements.room[i];
    // `getLiteralTypeFromProperty`: synthesized without a declaration or a `nameType`,
    // it is keyed by the string "0".
    b.add(
      new Prop(
        name,
        (PROP_FLAGS_STRING_NAME | (optional ? PROP_FLAGS_OPTIONAL : 0) | (readonly ? PROP_FLAGS_READONLY : 0)) >>> 0,
        { kind: PropSourceKind.Type, value: ty },
        MAPPER_ID_IDENTITY,
        /* nameType */ TYPE_ID_BLANK,
      ),
    );
  }
  let length: TypeId;
  if (fixed === flags.length) {
    // `createTupleTargetType`: the minimum length is the number of required elements,
    // regardless of their positions.
    let count = 0;
    for (const flag of flags) {
      if (!flag.and(ELEM_FLAGS_REQUIRED).equals(ELEM_FLAGS_REQUIRED)) continue;
      count++;
    }
    const end = fixed + 1;
    const lengths = pinned(new Vec<u32>(64));
    lengths.reserve(Math.max(end - count, 0));
    for (let i = count; i < end; i++) lengths.push(numberLiteral(self, i, false));
    length = checkerUnion(self, lengths.all());
  } else {
    length = TYPE_ID_NUMBER;
  }
  b.add(
    new Prop(
      /* name */ atomLength,
      readonly ? PROP_FLAGS_READONLY : 0,
      { kind: PropSourceKind.Type, value: length },
      MAPPER_ID_IDENTITY,
      /* nameType */ TYPE_ID_BLANK,
    ),
  );
  const array = tupleBaseType(self, elems, flags, readonly);
  const heir = check_Data(self, array).it.kind === TypeDataKind.Ref ? this_ : null;
  const own = b.shape.props.length;
  inherit(self, b, array, heir);
  // `getNamedMembers`: members without a declaration come last. The inherited ones are in order.
  rotate(b.shape.props.room, 0, b.shape.props.length, own);
  return b.shape.moved();
}

/** `getTupleBaseType` */
function tupleBaseType(self: Checker, elems: Lasting<TypeId[]>, flags: Lasting<Wide[]>, readonly: boolean): TypeId {
  const element = tupleElementUnion(self, elems, flags);
  return arrayAs(self, element, readonly, FIRST_REQUEST_NONE);
}

/** `createNormalizedTupleType`, starting with its first step: `[A, ...(X | Y)]` is `[A, ...X] | [A, ...Y]`. */
function distributedTuple(self: Checker, elems: Lasting<TypeId[]>, flags: Lasting<Wide[]>, readonly: boolean): TypeId {
  const ref: Gc<Ref<[usize, usize]>> = new Ref<[usize, usize]>([0, elems.length]);
  const from = ref.value[0];
  const end = ref.value[1];
  let i: usize | null = null;
  for (let item = from; item < end; item++) {
    if (flags[item].and(ELEM_FLAGS_VARIADIC).equals(ELEM_FLAGS_VARIADIC) && isUnion(self, elems[item])) {
      i = item;
      break;
    }
  }
  if (i === null) return normalizedTuple(self, elems, flags, readonly);
  const variantElems = pinned(vecCopied(elems));
  const all = pinned(new Vec<u32>());
  for (const part of check_Parts(self, elems[i])) {
    variantElems.room[i] = part;
    all.push(distributedTuple(self, variantElems.all(), flags, readonly));
  }
  return checkerUnion(self, all.all());
}

/** The union of the element types of the tuple. */
export function tupleElementUnion(self: Checker, elems: Lasting<TypeId[]>, flags: Lasting<Wide[]>): TypeId {
  "use inline";
  const arity = Math.min(elems.length, flags.length);
  return elementTypeOfSlice(self, subarray(elems, 0, arity), flags, 0, 0, false) ?? TYPE_ID_NEVER;
}

function signaturesIdentical(self: Checker, a: SigId, b: SigId): boolean {
  "use inline";
  return ternaryHolds(
    compareSignaturesIdentical(self, a, b, PartialMatch.No, IgnoreThisTypes.No, IgnoreReturnTypes.No, compareTypesIdentical),
  );
}

/**
 * `isMixinConstructorType` for a type whose construct signatures are `sigs`: one signature,
 * without type parameters, whose only parameter is `...args: any[]`.
 */
export function isMixinConstructorType(self: Checker, sigs: Lasting<SigId[]>): boolean {
  if (sigs.length !== 1) return false;
  const sig = sigs[0];
  // The number of declared parameters is known without resolving their types.
  const decl = sigDecl(self, sig);
  if (decl !== null && checkerHir(self, decl[0]).fns[decl[1]].params.len !== 1) return false;
  if (listDeref<TypeId>(sigTypeParams(self, sig)).length !== 0) return false;
  const params = sigParams(self, sig);
  const all = listDeref<SigParam>(params);
  if (all.length !== 1) return false;
  const param = all[0];
  return param.rest && (isAny(self, param.ty) || arrayElement(self, param.ty) === TYPE_ID_ANY);
}

/**
 * `findMixins`: the construct signatures of each member of an intersection, and which members
 * are mixin constructors whose signatures are dropped.
 */
function findMixins(self: Checker, parts: Lasting<TypeId[]>): [Pinned<Vec<List<SigId>>>, Pinned<Vec<boolean>>] {
  const constructors = pinned(new Vec<List<SigId>>(80));
  const isMixin = pinned(new Vec<boolean>(64));
  for (const part of parts) {
    const sigs = signatures(self, part, true);
    isMixin.push(isMixinConstructorType(self, listDeref<SigId>(sigs)));
    constructors.push(sigs);
  }
  const all = constructors.all();
  let count = 0;
  for (const item of all) {
    if (listDeref<SigId>(item).length === 0) continue;
    count++;
  }
  const isMixinAll = isMixin.all();
  let count2 = 0;
  for (const item of isMixinAll) {
    if (!item) continue;
    count2++;
  }
  // If all constructor types are mixin constructors, the first one remains a constructor.
  if (count > 0 && count === count2) {
    const all = isMixin.all();
    const first = positionFrom(0, all.length, i => all[i]);
    if (first !== null) isMixin.room[first] = false;
  }
  return [constructors, isMixin];
}

/**
 * `resolveStructuredTypeMembers`, for the signatures and the index signatures of `ty`.
 *
 * For an intersection they aren't in `members`, which only has its properties.
 * `getPropertyOfType` and `getPropertiesOfType` go from constituent to constituent, and only
 * `resolveIntersectionTypeMembers` compares the constituents' signatures, which resolves the
 * types in them. A union keeps them separate in the same way (`signatures`,
 * `unionAsObject`).
 */
export function structuredMembers(self: Checker, ty: TypeId): Members | null {
  const tyData = check_Data(self, ty);
  if (tyData.it.kind !== TypeDataKind.Intersection) {
    // The members of a substitution type are those of an intersection.
    const tyMembers = checkerMembers(self, ty);
    if (tyMembers === null) return null;
    return structured(self, tyMembers);
  }
  const parts = tyData.it.value;
  // They're cached as the members of a separate object type, because the shape under the key
  // `ty` has the properties, which are far more numerous.
  const known = self.p.intersectionObjects.get(self.task, ty);
  if (known !== null) return checkerMembers(self, known);
  const q: Query = { kind: QueryKind.Shape, value: ty };
  const built2 = provisionallyCachedShape(self, q);
  let built: Built;
  if (built2 !== null) {
    built = built2;
  } else if (!enter(self, q)) {
    built = provisionalShape(self, Shape.newIn());
  } else {
    const shape = pinned(resolveIntersectionTypeMembers(self, ty, parts));
    const stored = leave(self, q);
    if (!(stored instanceof ThrownTaskOpen)) {
      const object = synth(self, shape);
      const objectsTable = self.p.intersectionObjects;
      const objectsTableObject = objectsTable.insert(self.task, ty, object, stored);
      return checkerMembers(self, objectsTableObject);
    }
    built = cacheShapeProvisionally(self, q, shape);
  }
  return new Members(built.resolved, MAPPER_ID_IDENTITY);
}

/**
 * The properties of the intersection `ty`. `mayWait` means the caller is `membersForAName`, which handles the
 * result as described at `leaveUnlisted`.
 */
export function propertiesOfIntersection(self: Checker, ty: TypeId, parts: Lasting<TypeId[]>, mayWait: boolean): Built {
  const shapeHandle = self.p.shapes.handle(self.task, ty);
  if (shapeHandle !== null) return new Built(self.p.shapes.at(self.task, shapeHandle), shapeHandle);
  const unlistedIntersection = listUnlistedIntersection(self, ty);
  if (unlistedIntersection !== null) {
    const [shape, stored] = unlistedIntersection;
    return cacheShape(self, ty, shape, stored);
  }
  const q: Query = { kind: QueryKind.Properties, value: ty };
  const built = provisionallyCachedShape(self, q);
  if (built !== null) return built;
  // The members of a constituent can depend on the properties of the whole.
  if (!enter(self, q)) {
    const base = pinned(Shape.newIn());
    return provisionalShape(
      self,
      new Shape(
        base.symbolDeclaredAt,
        base.symbol,
        base.props.moved(),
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
        /* propertiesOf */ ty,
        base.singleSignatureArguments,
        base.hasNoInstantiableSymbol,
        base.patternAt,
        base.constructedBy,
        base.mapper,
      ),
    );
  }
  const counters = nonCacheableMark(self);
  const [shape, waiting] = buildIntersectionShape(self, ty, parts, mayWait);
  // A constituent whose members are in place doesn't have all of them yet.
  const cacheableMark = nonCacheableMark(self);
  const isInPlace = !(cacheableMark[0] === counters[0] && cacheableMark[1] === counters[1]);
  const stored = leave(self, q);
  if (waiting !== null && !(stored instanceof ThrownTaskOpen)) {
    if (!isInPlace) return leaveUnlisted(self, ty, shape, waiting, stored);
  }
  const shape2 = waiting !== null ? pinned(listProperties(Resolved.new(shape), waiting.all())) : shape;
  if (!(stored instanceof ThrownTaskOpen) && isInPlace) return provisionalShape(self, shape2);
  if (!(stored instanceof ThrownTaskOpen)) return cacheShape(self, ty, shape2, stored);
  if (!(stored instanceof ThrownTaskOpen)) unreachable();
  return cacheShapeProvisionally(self, q, shape2);
}

/** True if `func`, declared as `symbol`, is a method with a late-bound name. */
export function isLateBoundFunction(self: Checker, file: FileId, func: FnId, symbol: SymbolId): boolean {
  const data = checkerHir(self, file).data(checkerHir(self, file).node<FnId>(func, fnIdToNode));
  if (data.kind === NodeDataKind.Member) {
    return isLateBound(self, file, data.value);
  }
  if (data.kind === NodeDataKind.Prop) {
    const p = data.value;
    const key = checkerHir(self, file).props[p].key;
    return checkerBound(self, file).symbol(symbol).name === computed && declaredMemberName(self, file, key) !== null;
  }
  return false;
}

/** `structuredMembers` of the type that `members` belongs to. */
export function structured(self: Checker, members: Members): Members {
  "use inline";
  const intersection = members.resolved.shape.getPropertiesOf();
  if (intersection !== null) return structuredMembers(self, intersection) ?? members;
  return members;
}

/**
 * The members of `constituent`, which is part of the intersection `whole`, with the type they were read from and,
 * if they're the common members of a union, that union. The third value is the type `members` was called with,
 * unless they're the members of a tuple with a different `this`.
 */
function membersOfConstituent(self: Checker, whole: TypeId, constituent: TypeId): [TypeId, TypeId | null, TypeId, Members | null] {
  const part = apparentType(self, constituent);
  // `getPropertiesOfType`, `getIndexInfosOfType`, `getSignaturesOfType`: for a union, the
  // members common to all its constituents.
  const union = isUnion(self, part) ? part : null;
  const part2 = union !== null ? unionAsObject(self, union) : part;
  // `getTypeWithThisArgument`: `this` in a member of a constituent is the whole
  // intersection, unless the constituent specifies its own, as the apparent type of a
  // type variable does.
  let queriedType: u32;
  let members: Members | null;
  if (check_IsDeferred(self, constituent)) {
    queriedType = part2;
    members = membersOfApparentType(self, constituent, part2);
  } else {
    const typeAndMembers = typeAndMembersWithThis(self, part2, whole);
    queriedType = typeAndMembers[0];
    members = typeAndMembers[1];
  }
  return [part2, union, queriedType, members];
}

/** `resolveIntersectionTypeMembers` */
function resolveIntersectionTypeMembers(self: Checker, whole: TypeId, parts: Lasting<TypeId[]>): Shape {
  const shape = pinned(Shape.newIn());
  const [constructors, isMixin]: [Pinned<Vec<List<SigId>>>, Pinned<Vec<boolean>>] = findMixins(self, parts);
  const hasMixins = isMixin.all().some(other => other === true);
  for (let at = 0; at < parts.length; at++) {
    const constituent = parts[at];
    const typeId = membersOfConstituent(self, whole, constituent);
    if (typeId[3] === null) continue;
    const union = typeId[1];
    const members = typeId[3];
    // The apparent type of a type variable can be an intersection.
    const members2 = structured(self, members);
    let call: List<SigId>;
    let construct: List<SigId>;
    if (union !== null) {
      call = signatures(self, union, false);
      construct = signatures(self, union, true);
    } else {
      call = { kind: ListKind.Permanent, value: members2.callSignatures() };
      construct = { kind: ListKind.Permanent, value: members2.constructSignatures() };
    }
    // A signature identical to an existing one isn't added.
    for (const sig of listDeref<SigId>(call)) {
      const sig2 = instantiateSig(self, sig, members2.mapper);
      if (!shape.call.all().some(x => signaturesIdentical(self, x, sig2))) shape.call.push(sig2);
    }
    // A mixin constructor doesn't contribute a construct signature. Its return type becomes
    // part of the return types of the other members' signatures.
    if (!isMixin.room[at]) {
      for (const sig of listDeref<SigId>(construct)) {
        let sigId: SigId = instantiateSig(self, sig, members2.mapper);
        if (hasMixins) {
          // `includeMixinType`
          const mixed = pinned(roomy<u32>(parts.length));
          const end = parts.length;
          for (let other = 0; other < end; other++) {
            if (other === at) mixed.push(sigReturn(self, sigId));
            else if (isMixin.room[other]) mixed.push(sigReturn(self, listDeref<SigId>(constructors.room[other])[0]));
          }
          const ret = intersection(self, mixed.all());
          sigId = checkerTypes(self).internSig({ kind: SigDataKind.WithReturn, sig: sigId, ret });
        }
        if (!shape.construct.all().some(x => signaturesIdentical(self, x, sigId))) shape.construct.push(sigId);
      }
    }
    // `appendIndexInfo`
    for (const info of members2.indexInfos()) {
      const value = instantiate(self, info.value, members2.mapper);
      const indexInfos = shape.index.all();
      let existing: One<IndexInfo> | null = null;
      for (let i = 0; i < indexInfos.length; i++) {
        if (indexInfos[i].key === info.key) {
          existing = oneOf<IndexInfo>(indexInfos, i);
          break;
        }
      }
      if (existing !== null) {
        const value2 = intersection(self, [existing[0].value, value]);
        const readonly = existing[0].readonly && info.readonly;
        existing[0] = IndexInfo.new(info.key, value2, readonly);
      } else {
        shape.index.push(new IndexInfo(info.key, value, info.readonly, info.isEnumNumberIndexInfo, info.declaration, info.components));
      }
    }
  }
  return shape.moved();
}

/**
 * `getPropertiesOfUnionOrIntersectionType`: `createUnionOrIntersectionProperty` for each name.
 * See `structuredMembers`.
 *
 * With `mayWait`, the properties may stay unlisted (see `unlisted`). If they do, the constituents are returned
 * too, and the shape has only the properties whose name several constituents share.
 */
function buildIntersectionShape(
  self: Checker,
  whole: TypeId,
  parts: Lasting<TypeId[]>,
  mayWait: boolean,
): [Pinned<Shape>, Pinned<Records<Constituent>> | null] {
  const properties = pinned(IntersectionBuilder.newIn());
  let waiting: Pinned<Records<Constituent>> | null = mayWait ? new Records<Constituent>(256) : null;
  const all = pinned(constituentsWithThis(self, whole, parts)).all();
  for (const [thisArgument, constituent] of all) {
    const typeId = membersOfConstituent(self, thisArgument, constituent);
    if (typeId[3] === null) continue;
    const part = typeId[0];
    const union = typeId[1];
    const queriedType = typeId[2];
    const members = typeId[3];
    const partData = check_Data(self, part);
    const isModule =
      partData.it.kind === TypeDataKind.Anon &&
      (partData.it.origin.kind === OriginKind.Module || partData.it.origin.kind === OriginKind.Namespace);
    // The properties a module lists aren't the same as the ones a lookup finds in it.
    if (isModule) {
      const waiting2 = waiting;
      waiting = null;
      if (waiting2 !== null) properties.addAll(waiting2.all());
    }
    if (waiting !== null) {
      waiting.push(instantiateConstituent(self, queriedType, members));
    } else {
      properties.b.reserve(members.resolved.shape.props.length);
      for (const prop of members.resolved.shape.props) {
        // `getPropertyOfTypeEx(t, name, .., false)`
        if (isModule && isTypeOnlyMember(self, part, prop.name)) continue;
        const own = pinned(prop.cloneIn());
        instantiateProp(self, own, members.mapper);
        properties.add(own);
      }
    }
    // Whether it has signatures determines which global types' properties it gets.
    let call: u32 | null;
    let construct: u32 | null;
    if (union !== null) {
      const all = listDeref<SigId>(signatures(self, union, false));
      const sigId = all.length > 0 ? all[0] : null;
      const all2 = listDeref<SigId>(signatures(self, union, true));
      const sigId2 = all2.length > 0 ? all2[0] : null;
      call = sigId;
      construct = sigId2;
    } else {
      const firstSignatures = members.firstSignatures();
      call = firstSignatures[0];
      construct = firstSignatures[1];
    }
    const all2: Lasting<[Pinned<Vec<u32>>, u32 | null][]> = [
      [properties.b.shape.call, call],
      [properties.b.shape.construct, construct],
    ];
    for (const [all, partSignature] of all2) {
      if (all.length === 0 && partSignature !== null) all.push(instantiateSig(self, partSignature, members.mapper));
    }
  }
  let waiting3: Pinned<Records<Constituent>> | null;
  if (waiting !== null && mayStayUnlisted(self, whole, waiting.all())) {
    waiting3 = properties.addShared(waiting.all()) ? waiting : null;
  } else if (waiting !== null) {
    properties.addAll(waiting.all());
    waiting3 = null;
  } else {
    waiting3 = null;
  }
  return [combineProperties(self, whole, properties), waiting3];
}

/** The tail of `createUnionOrIntersectionProperty`, run for each name. */
function combineProperties(self: Checker, whole: TypeId, properties: Pinned<IntersectionBuilder>): Shape {
  const b = pinned(properties.b.moved());
  const lists = pinned(properties.lists.moved());
  b.shape.propertiesOf = whole;
  const membersSeen = pinned(HashSet.default2<[Sym, PropFlags], typeof OfSymAndPropFlags>(OfSymAndPropFlags));
  const all = b.shape.props.all();
  const props = lists.all();
  const count = Math.min(all.length, props.length);
  for (let i = 0; i < count; i++) {
    const prop = all[i];
    const list = props[i];
    // `propSet` contains each symbol once. The constituents gave the same member different mappers.
    membersSeen.places.clear();
    membersSeen.all.length = 0;
    list.retain(it => {
      const source = it.source;
      if (source.kind === PropSourceKind.Symbol) {
        const sym = source.value;
        if (isUninstantiatedMember(self, it, sym)) return membersSeen.insert([sym, (it.flags & ~PROP_FLAGS_OF_INHERITANCE) >>> 0]);
      }
      return true;
    });
    if (list.length > 1) {
      // Optional if every property, method or accessor among them is. A variable of a
      // module or of `globalThis` isn't considered.
      const found = list.all().every(item => {
        const source = item.source;
        if (source.kind === PropSourceKind.Symbol && !isMemberSymbol(self, source.value)) return true;
        return (item.flags & PROP_FLAGS_OPTIONAL) !== 0;
      });
      if (found) prop.flags = (prop.flags | PROP_FLAGS_OPTIONAL) >>> 0;
      else prop.flags = (prop.flags & ~PROP_FLAGS_OPTIONAL) >>> 0;
      // The type is the intersection of their types, and such a variable's type has no
      // `undefined`.
      const listFound = list.all().every(item => {
        const source = item.source;
        return !(source.kind === PropSourceKind.Symbol && !isMemberSymbol(self, source.value));
      });
      const hasVariable = !listFound;
      let withoutOptionality: boolean = hasVariable;
      if (!withoutOptionality) {
        const flag = PROP_FLAGS_WITHOUT_OPTIONALITY as u32;
        withoutOptionality = list.all().every(x => (x.flags & flag) >>> 0 === flag);
      }
      if (found && withoutOptionality) prop.flags = (prop.flags | PROP_FLAGS_WITHOUT_OPTIONALITY) >>> 0;
      else prop.flags = (prop.flags & ~PROP_FLAGS_WITHOUT_OPTIONALITY) >>> 0;
      const flag = PROP_FLAGS_READONLY as u32;
      if (list.all().every(x => (x.flags & flag) >>> 0 === flag)) prop.flags = (prop.flags | PROP_FLAGS_READONLY) >>> 0;
      else prop.flags = (prop.flags & ~PROP_FLAGS_READONLY) >>> 0;
      const flag2 = PROP_FLAGS_METHOD as u32;
      if (list.all().every(x => (x.flags & flag2) >>> 0 === flag2)) prop.flags = (prop.flags | PROP_FLAGS_METHOD) >>> 0;
      else prop.flags = (prop.flags & ~PROP_FLAGS_METHOD) >>> 0;
      // Private if one is, else public if one is, else protected (`getDeclarationModifierFlagsFromSymbol`).
      const private_ = list.all().some(x => (x.flags & PROP_FLAGS_PRIVATE) !== 0);
      if (private_) prop.flags = (prop.flags | PROP_FLAGS_PRIVATE) >>> 0;
      else prop.flags = (prop.flags & ~PROP_FLAGS_PRIVATE) >>> 0;
      let holds = !private_;
      if (holds) {
        const flag = PROP_FLAGS_PROTECTED as u32;
        holds = list.all().every(x => (x.flags & flag) >>> 0 === flag);
      }
      if (holds) prop.flags = (prop.flags | PROP_FLAGS_PROTECTED) >>> 0;
      else prop.flags = (prop.flags & ~PROP_FLAGS_PROTECTED) >>> 0;
      if (
        list.all().some(x => {
          const kind = PROP_FLAGS_ACCESSOR | PROP_FLAGS_READONLY | PROP_FLAGS_WRITE_ONLY;
          const p = list.room[0];
          // An accessor only if all are, and all have the same combination of getter and
          // setter.
          const kind2 = PROP_FLAGS_ACCESSOR | PROP_FLAGS_READONLY | PROP_FLAGS_WRITE_ONLY;
          return (
            ((x.flags & PROP_FLAGS_ACCESSOR) !== 0 ? (x.flags & kind) >>> 0 : 0) !==
            ((p.flags & PROP_FLAGS_ACCESSOR) !== 0 ? (p.flags & kind2) >>> 0 : 0)
          );
        })
      ) {
        prop.flags = (prop.flags & ~(PROP_FLAGS_ACCESSOR | PROP_FLAGS_WRITE_ONLY)) >>> 0;
      }
      forgetSeparateKey(self, prop);
      prop.source = { kind: PropSourceKind.Intersected, first: whole, second: arenaBoxFrom_134(list) } as PropSource;
      prop.mapper = MAPPER_ID_IDENTITY;
      setModifiersOfValueDeclaration(self, prop);
    }
  }
  return b.shape.moved();
}

/**
 * `tryMergeUnionOfObjectTypeAndEmptyObject`: `{ a: T } | {}`, which is what `cond ? { a } : {}` and `cond && { a }` are,
 * spreads like `{ a?: T }`.
 */
export function tryMergeUnionOfObjectTypeAndEmptyObject(self: Checker, ty: TypeId): TypeId {
  if (!isUnion(self, ty)) return ty;
  let object: TypeId | null = null;
  let empty: TypeId | null = null;
  for (const part of check_Parts(self, ty)) {
    if (isEmptyObjectType(self, part)) {
      if (empty === null) empty = part;
    } else if (!((isPrimitive(self, part) && part !== TYPE_ID_VOID && !isSymbolLike(self, part)) || isKind(self, part, INDEX))) {
      const old = object;
      object = part;
      if (old !== null) return ty;
    }
  }
  if (object === null) return empty ?? TYPE_ID_EMPTY_OBJECT;
  // `getPropertiesOfType`, `getIndexInfosOfType`: whatever the single member is, even a type
  // parameter, its `getReducedApparentType` is used. For a union that means the members
  // common to all its constituents.
  const owner = reducedApparentTypeAsObject(self, object);
  if (owner === TYPE_ID_BLANK) return ty;
  const shape = pinned(Shape.newIn());
  // A type that isn't an object type has nothing to copy.
  const members = checkerMembers(self, owner);
  if (members !== null) {
    for (const prop of members.resolved.shape.props) {
      if ((prop.flags & (PROP_FLAGS_PRIVATE | PROP_FLAGS_PROTECTED)) !== 0 || !isSpreadableProperty(self, prop)) continue;
      let ty: TypeId;
      if ((prop.flags & PROP_FLAGS_WRITE_ONLY) !== 0) {
        ty = TYPE_ID_UNDEFINED;
      } else {
        const ty2 = typeOfProp(self, prop, members.mapper);
        ty = optionalProperty(self, ty2);
      }
      const flags = (PROP_FLAGS_OPTIONAL | nameFlagOfCopy(self, owner, prop, true)) >>> 0;
      shape.props.push(
        new Prop(prop.name, flags, /* source */ copyOf(ty, [prop], false), MAPPER_ID_IDENTITY, nameTypeOfCopy(self, owner, prop)),
      );
    }
    for (const info of structured(self, members).indexInfos()) {
      const value = instantiate(self, info.value, members.mapper);
      shape.index.push(new IndexInfo(info.key, value, info.readonly, info.isEnumNumberIndexInfo, info.declaration, info.components));
    }
  }
  shape.literal = Literalness.Literal;
  return synth(self, shape);
}

/**
 * `getLiteralTypeFromProperty` of a copy of `prop`, a property of `owner`. Returns
 * `STRING_NAME` if its name looks numeric but is a string. `isNewSymbol` means the copy is a new
 * symbol (`getSpreadSymbol`) with the original's `nameType` but without its declaration, so a
 * name declared as `1` is keyed by "1".
 */
export function nameFlagOfCopy(self: Checker, owner: TypeId, prop: Pinned<Prop>, isNewSymbol: boolean): PropFlags {
  if ((prop.flags & PROP_FLAGS_STRING_NAME) !== 0) return PROP_FLAGS_STRING_NAME;
  if (!isNumericName(self, prop.name)) return 0;
  // A `nameType` is stored for a late-bound name (`lateBindMember`), and in an object literal
  // for any computed name (`checkObjectLiteral`).
  const source = prop.source;
  let isExplicit: boolean;
  if (source.kind === PropSourceKind.Symbol) {
    const sym = source.value;
    const valueDeclaration = self.files.valueDeclaration(sym);
    done2: {
      if (valueDeclaration !== null && valueDeclaration[1].kind === DeclKind.Member) {
        const file = valueDeclaration[0];
        const m = getValueOfDecl(valueDeclaration[1]);
        if (checkerHir(self, file).members[m].key.kind === PropKeyKind.Name) {
          isExplicit = true;
          break done2;
        }
      }
      isExplicit = false;
    }
  } else if (source.kind === PropSourceKind.Literal) {
    const { first: file, second: literalProp } = source;
    const hir = checkerHir(self, file);
    isExplicit = hir.props[literalProp].key.kind === PropKeyKind.Name;
    if (isExplicit) {
      const all = cowDeref_U8s(hir.text);
      const at = hir.props[literalProp].pos;
      isExplicit = !(at < all.length && all[at] === ch("["));
    }
  } else {
    isExplicit = false;
  }
  if (isNewSymbol && isExplicit) return PROP_FLAGS_STRING_NAME;
  const ty = keyTypeOfProp(self, owner, prop);
  if (ty !== null && isStringLike(self, ty)) return PROP_FLAGS_STRING_NAME;
  return 0;
}

/** `isNonGenericObjectType` */
function isNonGenericObjectType(self: Checker, ty: TypeId): boolean {
  return isObjectType(self, ty) && !(isMappedType(self, ty) && isGeneric(self, ty));
}

/** True if `prop`'s symbol has `SymbolFlagsFunction`: a function that a module or namespace exports. */
function isFunctionSymbolProperty(self: Checker, prop: Pinned<Prop>): boolean {
  const source = prop.source;
  if (source.kind === PropSourceKind.Symbol) {
    const symbol = source.value;
    if ((self.files.flags(symbol) & SYM_FLAGS_FUNCTION) !== 0) return true;
  }
  return false;
}

/** `getSpreadType`: `{ ...left, ...right }` */
export function spread(self: Checker, left: TypeId, right: TypeId): TypeId {
  "use inline";
  return getSpreadType(self, left, right, false, new Ref<u32>(0), null);
}

/**
 * `getSpreadSymbol(prop, readonly)` for `prop`, a property of a type whose members have the
 * mapper `mapper`.
 * When it returns `prop` itself, the type of a declared, mapped or reverse mapped symbol is
 * left unresolved, since it may be the one being resolved:
 * `class C { x = f({ ...new C() }) }`. `getWidenedType` and `regularTypeOfObjectLiteral`
 * resolve it at the point where tsgo calls `getTypeOfSymbol` for every property.
 */
export function getSpreadSymbol(self: Checker, prop: Pinned<Prop>, mapper: MapperId, options: SpreadSymbolOptions): Prop {
  const { owner, ownerIsGeneric, readonly, resolves } = options;
  const isSetonlyAccessor = (prop.flags & PROP_FLAGS_WRITE_ONLY) !== 0;
  const isSameSymbol = !isSetonlyAccessor && readonly === isReadonlySymbol(self, prop);
  let flags: PropFlags = ((prop.flags & PROP_FLAGS_OPTIONAL) | nameFlagOfCopy(self, owner, prop, !isSameSymbol)) >>> 0;
  if (readonly) flags = (flags | PROP_FLAGS_READONLY) >>> 0;
  else flags = (flags & ~PROP_FLAGS_READONLY) >>> 0;
  if (isSameSymbol) {
    // A method stays a method, and an accessor stays an accessor.
    flags = (flags | (prop.flags & (PROP_FLAGS_METHOD | PROP_FLAGS_ACCESSOR))) >>> 0;
    if (isFunctionSymbolProperty(self, prop)) flags = (flags | PROP_FLAGS_METHOD) >>> 0;
    const source = prop.source;
    const isResolvedOnDemand =
      source.kind === PropSourceKind.Symbol || source.kind === PropSourceKind.Mapped || source.kind === PropSourceKind.ReverseMapped;
    if (!resolves && isResolvedOnDemand) {
      const composedMapper = composedMapperOfProp(self, prop, mapper);
      let composed: MapperId = composedMapper[0];
      const isSeparateKey = composedMapper[1];
      // `Types.objectFlags` finds the type variables of such a property in its mapper. The members of a
      // type literal in a generic declaration have none in theirs, and a key that's stored separately
      // (`Types.separateKey`) isn't in the mapper either.
      const mapping = checkerTypes(self).mapping(composed);
      if (!ownerIsGeneric || mapping.some(x => hasTypeVariables(self, x[1]))) {
        const readWith = PROP_FLAGS_WITHOUT_OPTIONALITY | PROP_FLAGS_WIDEN | PROP_FLAGS_REGULAR;
        let nameType: TypeId = nameTypeOfCopy(self, owner, prop);
        if (isSeparateKey && nameType === TYPE_ID_BLANK) nameType = prop.nameType;
        else if (isSeparateKey) composed = mapperOfProp(self, prop);
        return new Prop(
          prop.name,
          (flags | (prop.flags & readWith)) >>> 0,
          propSourceCloneIn(prop.source),
          /* mapper */ composed,
          nameType,
        );
      }
    }
  }
  const ty = isSetonlyAccessor ? TYPE_ID_UNDEFINED : typeOfProp(self, prop, mapper);
  return new Prop(prop.name, flags, /* source */ copyOf(ty, [prop], isSameSymbol), MAPPER_ID_IDENTITY, nameTypeOfCopy(self, owner, prop));
}

/**
 * The constituents of the intersection `whole`, each with the type that's `this` in its members. A type variable
 * whose constraint is an intersection with a tuple is replaced by the constituents of that intersection. `this` in
 * their members is the type variable, which the members of the constraint itself can't express, because a tuple has
 * no slot for it.
 */
function constituentsWithThis(self: Checker, whole: TypeId, parts: Lasting<TypeId[]>): Vec<[TypeId, TypeId]> {
  const constituents = pinned(new Vec<[u32, u32]>(64));
  for (const part of parts) {
    if (check_IsDeferred(self, part)) {
      const apparent = apparentType(self, part);
      const apparentData = check_Data(self, apparent);
      if (apparentData.it.kind === TypeDataKind.Intersection) {
        const members = apparentData.it.value;
        if (hasTuple(self, members)) {
          for (const member of members) {
            constituents.push([part, member]);
          }
          continue;
        }
      }
    }
    constituents.push([whole, part]);
  }
  return constituents.moved();
}

function hasTuple(self: Checker, types: Lasting<TypeId[]>): boolean {
  "use inline";
  return types.some(x => isTuple(self, x));
}

/** The members of the union `ty` in the order `mapType` visits them. */
function membersInMapTypeOrder(self: Checker, ty: TypeId, members: Pinned<Vec<TypeId>>): void {
  const unionOrigin = checkerOrigin(self, ty);
  const typeIds = unionOrigin.kind === UnionOriginKind.Union ? unionOrigin.value : check_Parts(self, ty);
  for (const member of typeIds) {
    if (isUnion(self, member)) membersInMapTypeOrder(self, member, members);
    else members.push(member);
  }
}

/**
 * `getSpreadType`. `readonly` is set in a const context. For `rank`, see `Shape.spreadRank`. `symbol` is given in
 * the last call for an object literal. See `withSymbolOfLiteral`.
 */
export function getSpreadType(
  self: Checker,
  left: TypeId,
  right: TypeId,
  readonly: boolean,
  rank: Ref<u32>,
  symbol: SymbolOfSpread | null,
): TypeId {
  if (isAny(self, left) || isAny(self, right)) {
    if (left === TYPE_ID_BLANK || right === TYPE_ID_BLANK) return TYPE_ID_BLANK;
    return TYPE_ID_ANY;
  }
  if (left === TYPE_ID_UNKNOWN || right === TYPE_ID_UNKNOWN) return TYPE_ID_UNKNOWN;
  if (typeIdIsNever(left)) return right;
  if (typeIdIsNever(right)) return left;
  const left2 = tryMergeUnionOfObjectTypeAndEmptyObject(self, left);
  if (isUnion(self, left2)) {
    if (!checkCrossProductUnion(self, [left2, right])) return TYPE_ID_ERROR;
    const members = pinned(new Vec<u32>());
    membersInMapTypeOrder(self, left2, members);
    const spread = mappedList<u32, u32>(members.all(), item => getSpreadType(self, item, right, readonly, rank, symbol));
    return checkerUnion(self, spread.all());
  }
  const right2 = tryMergeUnionOfObjectTypeAndEmptyObject(self, right);
  if (isUnion(self, right2)) {
    if (!checkCrossProductUnion(self, [left2, right2])) return TYPE_ID_ERROR;
    const members = pinned(new Vec<u32>());
    membersInMapTypeOrder(self, right2, members);
    const spread = mappedList<u32, u32>(members.all(), item => getSpreadType(self, left2, item, readonly, rank, symbol));
    return checkerUnion(self, spread.all());
  }
  // Booleans, numbers, bigints, strings, enums, `object` and `keyof T` add nothing, so the result is `left`
  // itself.
  const isNullishOrSymbol = isNullish(self, right2) || isSymbolLike(self, right2);
  if ((isPrimitive(self, right2) && !isNullishOrSymbol) || right2 === TYPE_ID_OBJECT || isKind(self, right2, INDEX)) return left2;
  if (isGenericObjectType(self, left2) || isGenericObjectType(self, right2)) {
    if (isEmptyObjectType(self, left2)) return right2;
    // `T & { a: string }` and `{ b: string }` make `T & { a: string, b: string }`.
    const data2 = check_Data(self, left2);
    if (data2.it.kind === TypeDataKind.Intersection) {
      const parts = data2.it.value;
      const all = parts;
      if (all.length > 0) {
        const last = all[all.length - 1];
        const others = subarray(all, 0, all.length - 1);
        if (isNonGenericObjectType(self, last) && isNonGenericObjectType(self, right2)) {
          const parts = pinned(vecCopied<u32>(others));
          parts.push(getSpreadType(self, last, right2, readonly, rank, symbol));
          return intersection(self, parts.all());
        }
      }
    }
    return intersection(self, [left2, right2]);
  }
  const copiesRightAlone = left2 === TYPE_ID_EMPTY_OBJECT && rank.value === 0 && symbol === null && canKeepCopiesOfTypesBySpread(self);
  if (copiesRightAlone) {
    const kept = self.copiesOfTypesBySpread.get([right2, readonly]);
    if (kept !== null) {
      rank.value = (rank.value + 1) >>> 0;
      return kept;
    }
  }
  const mark = markOfWhatACopyBySpreadRead(self);
  const ty = isNullish(self, left2) ? TYPE_ID_EMPTY_OBJECT : reducedApparentTypeAsObject(self, left2);
  const l = checkerMembers(self, typeIdIsNever(ty) ? TYPE_ID_EMPTY_OBJECT : ty);
  // `getPropertiesOfType`, `getIndexInfosOfType`: `null`, `undefined` and `void` have no members, so spreading
  // one of them copies the other side without its index signatures. `never`, which the apparent type can reduce
  // to, has no members either.
  const ty2 = isNullish(self, right2) ? TYPE_ID_EMPTY_OBJECT : reducedApparentTypeAsObject(self, right2);
  const r = checkerMembers(self, typeIdIsNever(ty2) ? TYPE_ID_EMPTY_OBJECT : ty2);
  if (!(l !== null && r !== null)) return TYPE_ID_BLANK;
  const b = pinned(Builder.newIn());
  b.reserve(l.resolved.shape.props.length + r.resolved.shape.props.length);
  // The result of spreading into a JSX attributes type is still a JSX attributes type
  // (`objectFlags`).
  const it = check_Data(self, left2).it;
  const leftIsJsx = it.kind === TypeDataKind.Synth && it.value.literal === Literalness.JsxAttributes;
  const it2 = check_Data(self, right2).it;
  const rightIsJsx = it2.kind === TypeDataKind.Synth && it2.value.literal === Literalness.JsxAttributes;
  // Properties declared in the literal itself remain marked as such
  // (`shouldCheckAsExcessProperty`): on the left in the accumulated spread result, or in the
  // run that follows a generic spread (`lastLeft`), on the right in a run of properties
  // between spreads.
  let leftIsAccumulated = leftIsJsx;
  if (!leftIsAccumulated) {
    const it = check_Data(self, left2).it;
    done3: {
      if (it.kind === TypeDataKind.Synth) {
        const shape = it.value;
        const literal = shape.literal;
        if (literal === Literalness.WithSpread || literal === Literalness.Written) {
          leftIsAccumulated = true;
          break done3;
        }
      }
      leftIsAccumulated = false;
    }
  }
  let rightIsDeclaredInLiteral = rightIsJsx;
  if (!rightIsDeclaredInLiteral) {
    const again = check_Data(self, right2);
    const it = again.it;
    rightIsDeclaredInLiteral = it.kind === TypeDataKind.Synth && it.value.literal === Literalness.Written;
  }
  // `getSpreadSymbol` returns the same symbol, so the synthesized JSX children property keeps
  // the declaration that makes it count as declared in the element.
  const leftIsGeneric = hasTypeVariables(self, left2);
  const rightIsGeneric = hasTypeVariables(self, right2);
  for (const prop of l.resolved.shape.props) {
    if (!isSpreadableProperty(self, prop)) continue;
    // `skippedPrivateMembers`, and `members[leftProp.Name] != nil`: `getSpreadSymbol` isn't called for the
    // property on the left. If the one on the right is optional, the left property itself holds the position
    // for the symbol that the loop below creates from the two.
    const later = r.resolved.prop(prop.name);
    if (later !== null) {
      if ((later.flags & (PROP_FLAGS_PRIVATE | PROP_FLAGS_PROTECTED)) !== 0) continue;
      if (isSpreadableProperty(self, later)) {
        if ((later.flags & PROP_FLAGS_OPTIONAL) !== 0) b.add(prop.cloneIn());
        continue;
      }
    }
    // `getSpreadSymbol`: a write-only property reads as `undefined`. It's recreated, and so is a property whose
    // readonly-ness differs from the result's.
    const isRecreated = (prop.flags & PROP_FLAGS_WRITE_ONLY) !== 0 || ((prop.flags & PROP_FLAGS_READONLY) !== 0) !== readonly;
    if (
      leftIsAccumulated &&
      !isRecreated &&
      (prop.source.kind === PropSourceKind.Literal || (prop.flags & (PROP_FLAGS_JSX_CHILDREN | PROP_FLAGS_DECLARED_IN_LITERAL)) !== 0)
    ) {
      b.add(prop.cloneIn());
      continue;
    }
    const options: SpreadSymbolOptions = new SpreadSymbolOptions(
      /* owner */ left2,
      /* ownerIsGeneric */ leftIsGeneric,
      readonly,
      /* resolves */ false,
    );
    b.add(getSpreadSymbol(self, prop, l.mapper, options));
  }
  for (const prop of r.resolved.shape.props) {
    // `skippedPrivateMembers`: it hides the existing property of that name, and isn't
    // copied itself.
    if ((prop.flags & (PROP_FLAGS_PRIVATE | PROP_FLAGS_PROTECTED)) !== 0) {
      b.remove(prop.name);
      continue;
    }
    if (!isSpreadableProperty(self, prop)) continue;
    const isWriteOnly = (prop.flags & PROP_FLAGS_WRITE_ONLY) !== 0;
    const isRecreated = isWriteOnly || ((prop.flags & PROP_FLAGS_READONLY) !== 0) !== readonly;
    const isMerged = (prop.flags & PROP_FLAGS_OPTIONAL) !== 0 && b.has(prop.name);
    const holds =
      rightIsDeclaredInLiteral &&
      !isRecreated &&
      !isMerged &&
      (prop.source.kind === PropSourceKind.Literal || (prop.flags & (PROP_FLAGS_JSX_CHILDREN | PROP_FLAGS_DECLARED_IN_LITERAL)) !== 0);
    if (holds) {
      b.remove(prop.name);
      b.addNew(prop.cloneIn());
      continue;
    }
    let copy_: Pinned<Prop>;
    done3: {
      if (isMerged) {
        const leftProp = l.resolved.prop(prop.name);
        if (leftProp !== null) {
          let ty: TypeId = isWriteOnly ? TYPE_ID_UNDEFINED : typeOfProp(self, prop, r.mapper);
          // `leftType := c.getTypeOfSymbol(leftProp)`: of the property itself, which for a
          // set-only accessor isn't the `undefined` that `getSpreadSymbol` gives its copy.
          const leftTy = typeOfProp(self, leftProp, l.mapper);
          // It's recreated, and named like the one on the left.
          const named = nameFlagOfCopy(self, left2, leftProp, true);
          const nameType = nameTypeOfCopy(self, left2, leftProp);
          const flags = ((leftProp.flags & PROP_FLAGS_OPTIONAL) | named) >>> 0;
          // `getSpreadType`: the type on the left, or the type on the right when that
          // property is present.
          const leftPresent = removeMissingOrUndefinedType(self, leftTy);
          const present = removeMissingOrUndefinedType(self, ty);
          ty = leftPresent === present ? leftTy : unionReduced(self, [leftTy, present]);
          copy_ = new Prop(prop.name, flags, /* source */ copyOf(ty, [leftProp, prop], false), MAPPER_ID_IDENTITY, nameType);
          break done3;
        }
      }
      // `rightType := c.getTypeOfSymbol(rightProp)`, for a property that the left has too.
      const earlier = l.resolved.prop(prop.name);
      const replaces = earlier !== null && isSpreadableProperty(self, earlier);
      const options: SpreadSymbolOptions = new SpreadSymbolOptions(
        /* owner */ right2,
        /* ownerIsGeneric */ rightIsGeneric,
        readonly,
        /* resolves */ replaces,
      );
      copy_ = getSpreadSymbol(self, prop, r.mapper, options);
    }
    const i = b.position(prop.name);
    if (i !== null && (prop.flags & PROP_FLAGS_OPTIONAL) !== 0) {
      b.shape.props.room[i].become(copy_);
    } else {
      // A later property goes last.
      if (i !== null) b.remove(prop.name);
      b.addNew(copy_);
    }
  }
  getNamedMembers(self, b.shape.props, given => true, []);
  // `getIndexInfoWithReadonly`
  if (left2 === TYPE_ID_EMPTY_OBJECT) {
    for (const info of structured(self, r).indexInfos()) {
      const value = instantiate(self, info.value, r.mapper);
      b.shape.index.push(
        new IndexInfo(
          info.key,
          value,
          readonly,
          info.isEnumNumberIndexInfo && info.readonly === readonly,
          info.declaration,
          info.components,
        ),
      );
    }
  } else if (structured(self, l).indexInfos().length !== 0) {
    for (const info of unionIndexInfos(self, [left2, right2]).all()) {
      b.shape.index.push(new IndexInfo(info.key, info.value, readonly, info.isEnumNumberIndexInfo, info.declaration, info.components));
    }
  }
  b.shape.literal = leftIsJsx || rightIsJsx ? Literalness.JsxAttributes : Literalness.WithSpread;
  b.shape.createdFrom = [left2, right2];
  b.shape.spreadRank = rank.value;
  rank.value = (rank.value + 1) >>> 0;
  if (symbol !== null) symbol.putOn(b.shape);
  const made = synth(self, b.shape.moved());
  if (copiesRightAlone) {
    const markOfWhatACopyBySpreadRead2 = markOfWhatACopyBySpreadRead(self);
    const pair = mark[1];
    const pair2 = markOfWhatACopyBySpreadRead2[1];
    if (
      mark[0] === markOfWhatACopyBySpreadRead2[0] &&
      pair[0] === pair2[0] &&
      pair[1] === pair2[1] &&
      mark[2] === markOfWhatACopyBySpreadRead2[2] &&
      mark[3] === markOfWhatACopyBySpreadRead2[3] &&
      canKeepCopiesOfTypesBySpread(self)
    )
      self.copiesOfTypesBySpread.insert([right2, readonly], made);
  }
  return made;
}

/**
 * False while `members` may answer with less than a type's whole members: an instantiation or a composition of
 * members is under way, or the members of some type are being resolved (see `shapeMemoBound`: one of its ways,
 * declared index signatures in progress, raises no count). `copiesOfTypesBySpread` is neither read nor
 * written then.
 */
function canKeepCopiesOfTypesBySpread(self: Checker): boolean {
  const holds =
    self.instantiationDepth === 0 &&
    self.indexInfosInInstantiation.length === 0 &&
    self.unresolvedMembers.length === 0 &&
    self.declaredIndexInfosInProgress.length === 0 &&
    self.anonymousMembersInPlace.length === 0 &&
    self.membersResolvedBeforeBaseTypes.length === 0 &&
    self.baseTypesSoFar.length === 0 &&
    self.inheriting.length === 0 &&
    self.lateBinding.length === 0 &&
    self.provisional.rows.keys.length === 0 &&
    !hasLinksOfInstantiatedSymbols(self) &&
    self.neverInProgress.length === 0 &&
    !self.stack.all().some(x => x.kind === QueryKind.Shape);
  return holds;
}

/**
 * Unchanged over a computation that made no query and read nothing provisional: members of a type in progress
 * are handed out in front of any query, and raise `cycles` and `membersInPlaceHits`, not `work`. What is
 * answered for the time being without any of the three (the limit of instantiation in its reporting arm among
 * them) holds its result back in the task.
 */
function markOfWhatACopyBySpreadRead(self: Checker): [u64, [u64, u64], u64, u64] {
  "use inline";
  return [self.work, nonCacheableMark(self), self.membersInPlaceHits, self.task.getHeldBack()];
}

/** The type of `prop`, which was found in a type whose mapper is `outer`. */
export function typeOfProp(self: Checker, prop: Pinned<Prop>, outer: MapperId): TypeId {
  let addsUndefined: boolean = false;
  let ownMapper: MapperId = prop.mapper;
  // `base` is `links.resolvedType` of the instantiated symbol: the mapper has been applied.
  let hasResolvedType: boolean = false;
  const source = prop.source;
  let base: TypeId;
  switch (source.kind) {
    case PropSourceKind.Type:
      base = source.value;
      break;
    case PropSourceKind.Copy:
      base = source.first;
      break;
    case PropSourceKind.ReverseMapped:
      base = typeOfReverseMappedProp(self, source.first, prop.name);
      break;
    case PropSourceKind.Mapped: {
      const { first: of, second: stripsOptional } = source;
      // `getTypeOfMappedSymbol` instantiates the template with `prop.mapper` before it adjusts for optionality.
      ownMapper = MAPPER_ID_IDENTITY;
      base = typeOfMappedProp(self, of, prop, stripsOptional);
      break;
    }
    case PropSourceKind.Literal: {
      const file = source.first;
      base = typeOfLiteralProp(self, file, source.second);
      break;
    }
    case PropSourceKind.Symbol: {
      const sym = source.value;
      const optionality = PROP_FLAGS_OPTIONAL | PROP_FLAGS_WITHOUT_OPTIONALITY;
      addsUndefined = (prop.flags & optionality) >>> 0 === PROP_FLAGS_OPTIONAL;
      const linkedType: TypeId | null = !hasLinksOfInstantiatedSymbols(self) ? null : linkOfInstantiatedSymbol(self, prop, sym, outer);
      hasResolvedType = linkedType !== null;
      if (linkedType !== null) {
        base = linkedType;
      } else {
        const work = self.work;
        const targetType = typeOfSymbol(self, sym);
        if (self.work !== work) assignResolvedTypeOfInstantiatedSymbol(self, prop, sym, outer, targetType, work);
        base = targetType;
      }
      break;
    }
    case PropSourceKind.Intersected: {
      const whole = source.first;
      const parts = source.second;
      base = typeOfIntersectedProp(self, prop, whole, parts);
      break;
    }
  }
  const isChanged = OBJECT_FLAGS_COULD_CONTAIN_TYPE_VARIABLES | OBJECT_FLAGS_HAS_OTHER_INSTANTIATION;
  const isInstantiated2 =
    !hasResolvedType &&
    (checkerTypes(self).objectFlags(base) & isChanged) !== 0 &&
    holdsFor(
      prop.source,
      source =>
        source.kind !== PropSourceKind.Symbol || ((prop.flags & PROP_FLAGS_THISLESS) === 0 && !isThislessForThisMapper(self, source.value)),
    );
  let ty: TypeId;
  if (isInstantiated2) {
    // `getTypeOfInstantiatedSymbol`: for an inherited member, the mapper of the base type
    // that `resolveObjectTypeMembers` has instantiated.
    const mapper = composeForMember(self, prop, ownMapper, outer);
    ty = typeOfInstantiatedSymbol(self, base, mapper);
  } else {
    ty = base;
  }
  let ty2: TypeId;
  if ((prop.flags & (PROP_FLAGS_WIDEN | PROP_FLAGS_REGULAR)) === 0) {
    ty2 = ty;
  } else if ((prop.flags & PROP_FLAGS_WIDEN) !== 0) {
    const widened = getWidenedType(self, ty);
    ty2 = widenedTypeOfLiteralMember(self, prop, widened);
  } else {
    ty2 = regularTypeOfResolvedObjectLiteral(self, ty);
  }
  if (addsUndefined) return cachedOptionalProperty(self, ty2);
  return ty2;
}

function typeOfIntersectedProp(self: Checker, prop: Pinned<Prop>, whole: TypeId, parts: Lasting<Pinned<Prop>[]>): TypeId {
  "use noinline";
  const key = prop.name;
  const known = self.p.intersectedProps.get(self.task, [whole, key]);
  if (known !== null) return known;
  const scope = beginScope(self);
  const types = pinned(new Vec<u32>(64));
  const wholeIsUnion = isUnion(self, whole);
  const grown = typesOfPropertyOfGrownUnion(self, whole, prop, parts);
  if (grown !== null) {
    types.add([grown[0], grown[1]]);
  } else {
    done2: {
      if (grown === null) {
        const left = typeOfPropertyOfUnionLessAMember(self, whole, prop);
        if (left !== null) {
          types.push(left);
          break done2;
        }
      }
      for (const part of parts) {
        const ty = typeOfProp(self, part, MAPPER_ID_IDENTITY);
        const single = parts[0];
        const typesSingle: TypeId | null = types.length > 0 ? types.room[0] : null;
        if (wholeIsUnion || !isMergedInstantiation([single, typesSingle], [part, ty])) types.push(ty);
      }
    }
  }
  let all: TypeId;
  if (wholeIsUnion) {
    all = checkerUnion(self, types.all());
  } else if (types.length === 1) {
    const only = types.room[0];
    // An intersection of one aliased intersection would lose the alias.
    all = only;
  } else {
    all = intersection(self, types.all());
  }
  const stored = endScopeByCounters(self, scope);
  if (!(stored instanceof ThrownTaskOpen)) {
    self.p.intersectedProps.insert(self.task, [whole, key], all, stored);
  }
  return all;
}

function typeOfPropertyOfUnionLessAMember(self: Checker, whole: TypeId, prop: Pinned<Prop>): TypeId | null {
  const loss = self.unionsLessAMember.lookUp(whole);
  if (loss === undefined) return null;
  if (loss.name !== prop.name) return null;
  const key = loss.from;
  const propKey = prop.name;
  const soFar = self.p.intersectedProps.get(self.task, [key, propKey]);
  if (soFar === null) return null;
  const soFarData = check_Data(self, soFar);
  if (soFarData.it.kind !== TypeDataKind.Union) return null;
  const members = soFarData.it.value;
  const literals = STRING_LITERAL | NUMBER_LITERAL | BIGINT_LITERAL;
  if (
    members.length !== check_Parts(self, loss.from).length ||
    (checkerTypes(self).memberFlags(soFar) & ~literals) !== 0 ||
    checkerTypes(self).hasFreshLiteral(soFar) ||
    !containsType(self, members, loss.key)
  )
    return null;
  return filter(self, soFar, (given, m) => m !== loss.key);
}

/**
 * For `prop`, the property of the union `whole` that combines `parts`: the type of that property of the union that
 * `whole` has grown from (`Growth`), and the type of the part that has come with the new member. Their union is the
 * union of the types of `parts`: all of them are object types, which no reduction of literal types touches.
 */
function typesOfPropertyOfGrownUnion(
  self: Checker,
  whole: TypeId,
  prop: Pinned<Prop>,
  parts: Lasting<Pinned<Prop>[]>,
): [TypeId, TypeId] | null {
  const growth = self.grownUnions.lookUp(whole);
  if (growth === undefined) return null;
  // Each member has a part of its own, at its own place. What stands for the members that lack the name comes last.
  if ((prop.flags & (PROP_FLAGS_READ_PARTIAL | PROP_FLAGS_WRITE_PARTIAL)) !== 0 || parts.length !== check_Parts(self, whole).length)
    return null;
  const key = growth.from;
  const propKey = prop.name;
  const soFar = self.p.intersectedProps.get(self.task, [key, propKey]);
  if (soFar === null) return null;
  // They're in the order of their flags.
  const soFarParts = check_Parts(self, soFar);
  if (soFarParts.length < 2) return null;
  const first = soFarParts[0];
  const last = soFarParts[soFarParts.length - 1];
  if (checkerFlags(self, first) !== OBJECT || checkerFlags(self, last) !== OBJECT || hasNamedUnions(self, soFar)) return null;
  const added = typeOfProp(self, parts[growth.at], MAPPER_ID_IDENTITY);
  return checkerFlags(self, added) === OBJECT ? [soFar, added] : null;
}

/**
 * `m.MapsThisOnly() && isThisless(symbol)`: true if `instantiateSymbol` returns `sym`, a member of a class or
 * interface, unchanged. `m` is the mapper of `resolveObjectTypeMembers`, whose sources are the type parameters of
 * the class or interface, including the outer ones, and its `this` type. Without a `this` type there's no mapper
 * (`resolveClassOrInterfaceMembers`).
 */
export function isThislessForThisMapper(self: Checker, sym: Sym): boolean {
  const knownThisless = self.thislessMembers.get(sym);
  if (knownThisless !== null) return knownThisless;
  const scope = beginScope(self);
  const isThisless = computeIsThislessForThisMapper(self, sym);
  // `hasThisType` returns false for an interface it's in the middle of examining, and a container whose
  // computed names are being bound has only its early-bound members.
  const result = endScopeByCounters(self, scope);
  if (!(result instanceof ThrownTaskOpen) && self.thisTypesInProgress.length === 0 && self.lateBinding.length === 0)
    self.thislessMembers.insert(sym, isThisless);
  return isThisless;
}

function computeIsThislessForThisMapper(self: Checker, sym: Sym): boolean {
  const valueDeclaration = self.files.valueDeclaration(sym);
  if (!(valueDeclaration !== null && valueDeclaration[1].kind === DeclKind.Member)) return false;
  const file = valueDeclaration[0];
  const m = getValueOfDecl(valueDeclaration[1]);
  const { hir, bound } = treesOfAnyFile(self, file);
  const item = bound.memberOwner[m];
  let typeParams: Span<TypeParamId>;
  let owner: u32;
  switch (item.kind) {
    case MemberOwnerKind.Class: {
      const c = item.value;
      typeParams = hir.classes[c].typeParams;
      owner = bound.classSymbol[c];
      break;
    }
    case MemberOwnerKind.Interface: {
      const i = item.value;
      typeParams = hir.interfaces[i].typeParams;
      owner = bound.interfaceSymbol[i];
      break;
    }
    case MemberOwnerKind.TypeLiteral: {
      const literal = item.value;
      // Its mapper has the same sources in every instantiation.
      const declared = typeFromNode(self, file, literal);
      const it = check_Data(self, declared).it;
      return it.kind === TypeDataKind.Anon && checkerMapsThisOnly(self, it.mapper) && isThisless(self, sym);
    }
    case MemberOwnerKind.None:
      return false;
  }
  if (!typeParams.isEmpty() || symbolIdIsNone(owner)) return false;
  const owner2 = self.files.sym(file, owner);
  return (
    (isThisless(self, sym) || !checkerHasThisType(self, owner2)) && listDeref<TypeId>(outerTypeParamsOfSymbol(self, owner2)).length === 0
  );
}

/** `isThisless`, for a member of a class, an interface or a type literal. */
function isThisless(self: Checker, sym: Sym): boolean {
  const declarations = declarationsOfProperty(self, sym);
  const all = listDeref<[FileId, Decl]>(declarations);
  if (!(all.length === 1 && all[0][1].kind === DeclKind.Member)) return false;
  const file = all[0][0];
  const m = getValueOfDecl(all[0][1]);
  const hir = checkerHir(self, file);
  const member = hir.members[m];
  // `isThislessVariableLikeDeclaration`
  const kind = member.kind;
  if (kind === MemberKind.Property && typeNodeIdIsSome(member.ty)) return isThislessType(hir, member.ty);
  if (kind === MemberKind.Property) return exprIdIsNone(member.init);
  return errorsUnusedIsThisless(hir, m);
}

/** `optionalProperty`, cached per type. */
export function cachedOptionalProperty(self: Checker, ty: TypeId): TypeId {
  const known = self.p.optionalProperties.get(self.task, ty);
  if (known !== null) return known;
  const scope = beginScope(self);
  const optional = optionalProperty(self, ty);
  // Whether it's stored is decided below.
  const ended = endScopeAs(self, scope, false);
  // `union` runs further queries for members of these kinds on every call, so the result isn't cached.
  const runsQueries = mayBeReduced(self, ty) || isSomeTypeOfKind(self, ty, TEMPLATE_LITERAL | STRING_MAPPING);
  if (!runsQueries && !(ended instanceof ThrownTaskOpen)) {
    self.p.optionalProperties.insert(self.task, ty, optional, ended);
  }
  return optional;
}

/** `GetErrorRangeForNode` of `declaration`: for a property declaration or signature, its name. */
export function spanOfUntypedProperty(self: Checker, file: FileId, declaration: UntypedProperty): [FileId, u32, u32] {
  if (declaration.kind === UntypedPropertyKind.Member) {
    const member = declaration.value;
    const hir = checkerHir(self, file);
    const end = endOfMemberName(self, file, member);
    const start = startOfErrorRange(hir, hir.members[member].namePos, end);
    return [file, start, end];
  }
  const e = declaration.value;
  return [file, startInsideParentheses(self, file, e), endInsideParentheses(self, file, e)];
}

/** `reportImplicitAny` for a property whose type resolves to `ty`. */
function reportImplicitAny(self: Checker, file: FileId, declaration: UntypedProperty, ty: TypeId): void {
  const noImplicitAny = moduleOptions(self, file).noImplicitAny;
  if ((checkerHir(self, file).isJs && !isCheckJs(self, file)) || (!noImplicitAny && !capturesSuggestions(self))) return;
  const isCall =
    declaration.kind === UntypedPropertyKind.Assignment && checkerHir(self, file).exprs[declaration.value].kind.kind !== ExprKindTag.Assign;
  // `case KindBinaryExpression, KindPropertyDeclaration, KindPropertySignature`. A call expression takes the default case.
  const code = !isCall && noImplicitAny ? 7008 : !isCall && !noImplicitAny ? 7045 : isCall && noImplicitAny ? 7005 : 7043;
  const at = spanOfUntypedProperty(self, file, declaration);
  // `DeclarationNameToString(GetNameOfDeclaration(declaration))`
  let name: Pinned<Buf> | null;
  switch (declaration.kind) {
    case UntypedPropertyKind.Member:
      if (at[1] !== at[2]) {
        name = sourceText(self, file, at[1], at[2]);
        break;
      }
      name = null;
      break;
    case UntypedPropertyKind.Assignment:
      name = nameOfAssignmentDeclaration(self, file, declaration.value);
      break;
  }
  const name2 = name ?? pinned(Buf.ofText("(Missing)"));
  const diagnostic = pinned(
    newDiagnostic(self, at, code, [
      { kind: ArgKind.Bytes, value: name2.bytes() },
      { kind: ArgKind.Type, value: ty },
    ]),
  );
  addErrorOrSuggestion(self, noImplicitAny, diagnostic);
}

/**
 * `filterType(ty, flags &^ TypeFlagsNullable != 0) == neverType`: `ty` is `never`, or a union of `null` and
 * `undefined` only. `void` isn't nullable, and `any` passes the filter.
 */
function isAllNullOrUndefined(self: Checker, ty: TypeId): boolean {
  "use inline";
  return typeIdIsNever(ty) || isEveryTypeOfKind(self, ty, NULLABLE);
}

/**
 * `isConstructorDeclaredThisProperty` for the symbol in `file` whose `Declarations` are
 * `declarations`.
 */
export function isConstructorDeclaredThisProperty(
  self: Checker,
  file: FileId,
  declarations: Lasting<[FileId, Decl][]>,
): ThisAssignmentDeclaration {
  const hir = checkerHir(self, file);
  let typeAnnotation: TypeNodeId = TYPE_NODE_ID_NONE;
  for (const declaration of declarations) {
    const e = assignmentDeclarationIn(file, declaration);
    if (e === null) return { kind: ThisAssignmentDeclarationKind.None };
    const kind = hir.exprs[e].kind;
    if (kind.kind !== ExprKindTag.Assign) return { kind: ThisAssignmentDeclarationKind.None };
    const target = kind.target;
    let declarationKind = assignmentDeclarationKind(hir, e).kind !== JsDeclarationKindTag.ThisProperty;
    if (!declarationKind) {
      const kind = fileInCheckedKind(hir, target);
      declarationKind = kind.kind === ExprKindTag.Index && !isStringOrNumericLiteralLike(hir, kind.index);
    }
    if (declarationKind) return { kind: ThisAssignmentDeclarationKind.None };
    const annotation = fileInJsdocType(hir, { kind: JsDocTypeOwnerKind.Assign, value: e });
    if (typeNodeIdIsSome(annotation)) typeAnnotation = annotation;
  }
  if (declarations.length === 0) return { kind: ThisAssignmentDeclarationKind.None };
  if (typeNodeIdIsSome(typeAnnotation)) return { kind: ThisAssignmentDeclarationKind.Typed, value: typeAnnotation };
  const constructor_ = getDeclaringConstructor(self, file, declarations);
  return constructor_ !== null
    ? { kind: ThisAssignmentDeclarationKind.Constructor, value: constructor_ }
    : { kind: ThisAssignmentDeclarationKind.Method };
}

/**
 * `getWidenedTypeForAssignmentDeclaration` for the symbol `name` whose `Declarations` are
 * `declarations` and whose `ValueDeclaration` is `valueDeclaration`, in `file`.
 */
export function getWidenedTypeForAssignmentDeclaration(
  self: Checker,
  file: FileId,
  name: SemaAtom,
  declarations: Lasting<[FileId, Decl][]>,
  valueDeclaration: ExprId,
): TypeId {
  const kind = isConstructorDeclaredThisProperty(self, file, declarations);
  let resolved: TypeId | null;
  switch (kind.kind) {
    case ThisAssignmentDeclarationKind.None:
      resolved = null;
      break;
    case ThisAssignmentDeclarationKind.Typed: {
      const annotation = kind.value;
      resolved = typeFromNode(self, file, annotation);
      break;
    }
    case ThisAssignmentDeclarationKind.Constructor: {
      const func = kind.value;
      // `getFlowTypeOfProperty`: the walk starts from the inherited type, or from `undefinedType`.
      const f = (c: Checker): TypeId | null => {
        const class_ = classOfThisProperty(c, file, valueDeclaration);
        if (class_ === null) return null;
        return typeOfPropertyInBaseClass(c, file, class_, name);
      };
      const initial = f(self) ?? TYPE_ID_UNDEFINED;
      const first: UntypedProperty = { kind: UntypedPropertyKind.Assignment, value: valueDeclaration };
      resolved = self.flowTypeInConstructorFrom(file, func, name, initial, first);
      break;
    }
    case ThisAssignmentDeclarationKind.Method: {
      const f = (c: Checker): TypeId | null => {
        const class_ = classOfThisProperty(c, file, valueDeclaration);
        if (class_ === null) return null;
        return typeOfPropertyInBaseClass(c, file, class_, name);
      };
      resolved = f(self);
      break;
    }
  }
  const isMethodOnly = kind.kind === ThisAssignmentDeclarationKind.Method;
  let ty: TypeId;
  if (resolved !== null) {
    ty = resolved;
  } else {
    const types = pinned(roomy<u32>(declarations.length));
    const listed = pinned(HashSet.default2<TypeId, typeof OfTypesTypeId>(OfTypesTypeId));
    let declared: TypeId | null = null;
    for (let i = 0; i < declarations.length; i++) {
      const declaration = declarations[i];
      const fileId = assignmentDeclaration(declaration);
      if (fileId === null) continue;
      const [of, e] = fileId;
      // An assignment that the build has folded away stores nothing, and what it names may not be in the program: `if (process.env.NODE_ENV === "production") module.exports = require(a); else module.exports = require(b);`
      if (isDeadExpression(self, of, e)) continue;
      const hir = checkerHir(self, of);
      // `declaration.Type()`: the first annotated declaration decides.
      const annotation = fileInJsdocType(hir, { kind: JsDocTypeOwnerKind.Assign, value: e });
      if (typeNodeIdIsSome(annotation)) {
        declared = typeFromNode(self, of, annotation);
        break;
      }
      // `getAssignmentDeclarationInitializerType`
      const kind = hir.exprs[e].kind;
      let assigned: TypeId;
      if (kind.kind === ExprKindTag.Assign) {
        const { target, value } = kind;
        if (
          assignmentDeclarationKind(hir, e).kind === JsDeclarationKindTag.ThisProperty &&
          containsSameNamedThisProperty(self, of, target, value)
        )
          continue;
        assigned = typeOfAssignmentDeclaration(self, of, e, value);
      } else if (kind.kind === ExprKindTag.Call) {
        const call = kind.value;
        const range = hir.calls[call].args.range();
        const ids = hir.ids;
        const [rangeFrom, to] = range;
        const from2 = rangeFrom + 2;
        if (from2 < to) {
          const descriptor = exprIdFrom(ids[from2]);
          assigned = typeFromPropertyDescriptor(self, of, descriptor);
        } else {
          continue;
        }
      } else {
        continue;
      }
      // "We ignore initial assignments of undefined to CommonJS exports when there are multiple assignment declarations"
      const isIgnored =
        i === 0 &&
        declarations.length > 1 &&
        typeIdIsUndefined(assigned) &&
        assignmentDeclarationKind(hir, e).kind === JsDeclarationKindTag.ExportsProperty;
      if (isIgnored) continue;
      if (!isListed(types.all(), listed, assigned)) types.push(assigned);
    }
    if (declared !== null) {
      ty = declared;
    } else if (types.length === 0) {
      ty = TYPE_ID_ANY;
    } else {
      const all = checkerUnion(self, types.all());
      // A property that's only assigned in methods also includes `undefinedOrMissingType` under
      // strictNullChecks.
      if (isMethodOnly) ty = optionalProperty(self, all);
      else ty = all;
    }
  }
  const ty2 = checkerWidened(self, ty);
  // "report an all-nullable or empty union as an implicit any in JS files"
  if (checkerHir(self, file).isJs && isAllNullOrUndefined(self, ty2)) {
    // `checkBinaryExpression` requests the type of the symbol an assignment declares, but
    // `checkCallExpression` doesn't request it for `Object.defineProperty(f, "name", d)`.
    const found = declarations.some(item => {
      const declaration = assignmentDeclaration(item);
      return declaration === null || checkerHir(self, declaration[0]).exprs[declaration[1]].kind.kind !== ExprKindTag.Call;
    });
    if (!found && !self.isEmitting && !isReportedInTimeOnRequest(self, file)) {
      // A single checker would already have collected `file`'s diagnostics. Nothing is
      // stored, so the task of a file that requests this in time evaluates it and
      // reports.
      markTaintedFrom(self, Math.max(self.frames.length - 1, 0));
      return TYPE_ID_ANY;
    }
    const valueDeclaration2: UntypedProperty = { kind: UntypedPropertyKind.Assignment, value: valueDeclaration };
    reportImplicitAny(self, file, valueDeclaration2, TYPE_ID_ANY);
    return TYPE_ID_ANY;
  }
  return ty2;
}

/** `getThisClassAndSymbolTable`: the class whose member contains `e`, an assignment to `this.name`. */
export function classOfThisProperty(self: Checker, file: FileId, e: ExprId): ClassId | null {
  const bound = checkerBound(self, file);
  const func = thisContainer(self, file, e);
  if (func === null) return null;
  let member: MemberId;
  if (!(func instanceof ThrownClassIdAndBool)) {
    const owner = bound.fns[func].owner;
    if (owner.kind === FnOwnerKind.Member) member = owner.value;
    else return null;
  } else {
    const class_ = func.error[0];
    return class_;
  }
  const item = bound.memberOwner[member];
  if (item.kind === MemberOwnerKind.Class) return item.value;
  return null;
}

/**
 * `getTypeOfPropertyInBaseClass`: the type of the property `name` in the first base type of `class`.
 * `getDeclaringClass` is the instance type, even for a static property.
 */
export function typeOfPropertyInBaseClass(self: Checker, file: FileId, class_: ClassId, name: SemaAtom): TypeId | null {
  const all = listDeref<TypeId>(baseTypes(self, classSym(self, file, class_)));
  if (all.length === 0) return null;
  const base = all[0];
  return typeOfPropertyOfType(self, base, name);
}

/**
 * `getTypeOfPropertyOfType`: unlike in a property access, no index signature substitutes for a
 * missing property, and `any` has no properties.
 */
export function typeOfPropertyOfType(self: Checker, ty: TypeId, name: SemaAtom): TypeId | null {
  if (hasAnyFlag(self, ty)) return null;
  const declaredProperty = findDeclaredProperty(self, ty, name, Access.Read);
  if (declaredProperty instanceof ThrownTypesTypeId) return null;
  return declaredProperty;
}

/**
 * `getTypeOfPropertyOrIndexSignatureOfType`, plus which of the two it found. A property that
 * only an index signature provides may be missing.
 */
function typeOfPropertyOrIndexSignature(self: Checker, ty: TypeId, name: SemaAtom): [TypeId, Found] | null {
  if (hasAnyFlag(self, ty)) return null;
  const found = findProperty(self, ty, ty, name, Access.Read);
  if (found === null) return null;
  const typeId: [TypeId, Found] = found[1] === Found.ByIndex ? [optionalProperty(self, found[0]), Found.ByIndex] : found;
  return typeId;
}

export function typeOfPropertyOrIndexSignatureOfType(self: Checker, ty: TypeId, name: SemaAtom): TypeId | null {
  "use inline";
  const typeId = typeOfPropertyOrIndexSignature(self, ty, name);
  if (typeId === null) return null;
  return typeId[0];
}

/**
 * `containsSameNamedThisProperty`: true if `value`, the right side of `target = value`, mentions `target` outside
 * of nested function-like nodes.
 */
function containsSameNamedThisProperty(self: Checker, file: FileId, target: ExprId, value: ExprId): boolean {
  const hir = checkerHir(self, file);
  const within = hir.node<ExprId>(value, exprIdToNode);
  if (exprIdIsNone(value) || kindIsFunctionLike(hir.withKind(within))) return false;
  const reference = pinned(self.referenceOf(file, target));
  // Lowering numbers expressions in post-order and lowers `target` before `value`, so this range is the subtree of `value`.
  const from = (target + 1) >>> 0;
  const end = value + 1;
  return anyFrom(
    from,
    end,
    i =>
      self.matches(reference, i) &&
      within === hir.findAncestor(hir.node<ExprId>(i, exprIdToNode), n => n === within || kindIsFunctionLike(hir.withKind(n))),
  );
}

/** `getTypeFromPropertyDescriptor` */
function typeFromPropertyDescriptor(self: Checker, file: FileId, descriptor: ExprId): TypeId {
  const ty = typeOfExpr(self, file, descriptor);
  const value2 = typeOfPropertyOfType(self, ty, KNOWN_value);
  if (value2 !== null) return value2;
  const getter = typeOfPropertyOfType(self, ty, KNOWN_get);
  if (getter !== null) {
    const sig = singleCallSignature(self, getter);
    if (sig !== null) return sigReturn(self, sig);
  }
  const setter = typeOfPropertyOfType(self, ty, KNOWN_set);
  if (setter !== null) {
    const sig = singleCallSignature(self, setter);
    if (sig !== null) return typeOfFirstParameter(self, sig);
  }
  return TYPE_ID_ANY;
}

/**
 * `isReadonlyAssignmentDeclaration`: true if `e` is `Object.defineProperty(f, "name", descriptor)` with a
 * descriptor that has a `value` and isn't `writable`, or has neither a `value` nor a `set`.
 */
function isReadonlyAssignmentDeclaration(self: Checker, file: FileId, e: ExprId): boolean {
  const hir = checkerHir(self, file);
  const kind = hir.exprs[e].kind;
  if (kind.kind !== ExprKindTag.Call) return false;
  const call = kind.value;
  const range = hir.calls[call].args.range();
  const ids = hir.ids;
  const [rangeFrom, to] = range;
  const from2 = rangeFrom + 2;
  if (from2 >= to) return false;
  const descriptor = exprIdFrom(ids[from2]);
  const ty = typeOfExpr(self, file, descriptor);
  if (typeOfPropertyOfType(self, ty, KNOWN_value) === null) return typeOfPropertyOfType(self, ty, KNOWN_set) === null;
  const apparent = reducedApparentType(self, ty);
  const ref = propRef(self, apparent, atomWritable);
  if (ref === null) return true;
  const [writable, mapper] = ref;
  // The type of the property is `boolean`. Its initializer distinguishes `false` from `true`.
  const source = writable.source;
  const writable2 =
    source.kind === PropSourceKind.Literal && checkerHir(self, source.first).props[source.second].kind === PropKind.Init
      ? typeOfExpr(self, source.first, checkerHir(self, source.first).props[source.second].value)
      : typeOfProp(self, writable, mapper);
  if (writable2 === TYPE_ID_FALSE || writable2 === TYPE_ID_FRESH_FALSE) return true;
  return false;
}

/** `isReadonlySymbol`. `PropFlags.READONLY` covers everything but its last line. */
export function isReadonlySymbol(self: Checker, prop: Pinned<Prop>): boolean {
  "use inline";
  return (prop.flags & PROP_FLAGS_READONLY) !== 0 || hasReadonlyAssignmentDeclaration(self, prop);
}

/**
 * `isReadonlySymbol`: `core.Some(symbol.Declarations, c.isReadonlyAssignmentDeclaration)`. A
 * symbol derived from others has their declarations, as in `declaredProperties`.
 */
function hasReadonlyAssignmentDeclaration(self: Checker, prop: Pinned<Prop>): boolean {
  const source = prop.source;
  let declared: Lasting<Pinned<Prop>[]>;
  matched: {
    let declared2: Lasting<Pinned<Prop>[]>;
    switch (source.kind) {
      case PropSourceKind.Symbol: {
        const sym = source.value;
        const flags = self.files.flags(sym);
        if ((flags & SYM_FLAGS_ASSIGNMENT) !== 0) {
          return callsAmongAssignmentsOfSymbol(self, sym)
            .all()
            .some(x => {
              const file = x[0];
              return isReadonlyAssignmentDeclaration(self, file, x[1]);
            });
        }
        // `Object.defineProperty(exports, "name", descriptor)`
        if ((flags & SYM_FLAGS_FUNCTION_SCOPED_VARIABLE) === 0) return false;
        const found = listDeref<[FileId, Decl]>(self.files.declsOf(sym)).some(([file, decl]) => {
          const decl2 = decl;
          return decl2.kind === DeclKind.ExportsProperty && isReadonlyAssignmentDeclaration(self, file, decl2.value);
        });
        return found;
      }
      case PropSourceKind.Type:
      case PropSourceKind.Literal:
        return false;
      case PropSourceKind.Copy: {
        const declared = source.second;
        declared2 = declared;
        break;
      }
      case PropSourceKind.Intersected: {
        const declared = source.second;
        declared2 = declared;
        break;
      }
      case PropSourceKind.ReverseMapped: {
        const declared = source.second;
        declared2 = declared;
        break;
      }
      case PropSourceKind.Mapped:
        declared = prop.declaredByModifiersProperty();
        break matched;
    }
    declared = declared2;
  }
  return declared.some(x => hasReadonlyAssignmentDeclaration(self, x));
}

/** `getAssignmentDeclarationInitializerType` for `declaration`, an assignment of `value` that declares a property. */
function typeOfAssignmentDeclaration(self: Checker, file: FileId, declaration: ExprId, value: ExprId): TypeId {
  const hir = checkerHir(self, file);
  const declarationKind = assignmentDeclarationKind(hir, declaration);
  const isExport =
    declarationKind.kind === JsDeclarationKindTag.ModuleExports || declarationKind.kind === JsDeclarationKindTag.ExportsProperty;
  // `GetRightMostAssignedExpression`, which steps through compound assignments too.
  let rightmost: ExprId = value;
  for (;;) {
    const kind = hir.exprs[rightmost].kind;
    if (!(isExport && kind.kind === ExprKindTag.Assign)) break;
    rightmost = kind.value;
  }
  // `checkExpressionCached` for an export. For any other kind `checkExpressionForMutableLocation`,
  // which leaves `flowLoopStack` as it is.
  const ty = isExport ? typeOfExpr(self, file, rightmost) : withFlowLoopsVisible(self, c => typeOfExpr(c, file, rightmost));
  const it = check_Data(self, ty).it;
  let ty2: TypeId;
  if (isExport) {
    ty2 = regular(self, ty);
  } else {
    if (
      it.kind === TypeDataKind.Anon &&
      it.origin.kind === OriginKind.ObjectLiteral &&
      it.origin.part4.kind === ObjectLiteralCheckKind.ForParent &&
      it.origin.first === file &&
      it.origin.second === value
    ) {
      const of = it.origin.first;
      const literal = it.origin.second;
      const { third: isJsLiteral, part3: inConstContext, part5: objectFlags, part6: isFresh } = it.origin;
      const mapper = it.mapper;
      // `checkExpressionForMutableLocation` doesn't go through `checkExpressionCached`, so an
      // object literal gets a separate type.
      ty2 = intern(
        self,
        new Held({
          kind: TypeDataKind.Anon,
          origin: {
            kind: OriginKind.ObjectLiteral,
            first: of,
            second: literal,
            third: isJsLiteral,
            part3: inConstContext,
            part4: { kind: ObjectLiteralCheckKind.ForAssignmentDeclaration },
            part5: objectFlags,
            part6: isFresh,
          },
          mapper,
        }),
      );
    } else {
      ty2 = ty;
    }
  }
  if (isEmptyArrayLiteralType(self, ty2) && !hasParentWithTypeAnnotation(self, file, declaration)) {
    const anyArray = arrayOf(self, TYPE_ID_ANY);
    reportImplicitAny(self, file, { kind: UntypedPropertyKind.Assignment, value: declaration }, anyArray);
    return anyArray;
  }
  // `checkExpressionForMutableLocation`: an asserted expression has the asserted type, and a
  // literal type is preserved where a literal type is expected.
  if (isExport) return ty2;
  const kind = hir.exprs[value].kind;
  if (kind.kind === ExprKindTag.As || kind.kind === ExprKindTag.AsConst) return ty2;
  const expected = contextualType(self, file, value, 0);
  return widenLiteralForContext(self, ty2, expected);
}

/** `hasParentWithTypeAnnotation(node.Symbol())` for the assignment `node`. */
function hasParentWithTypeAnnotation(self: Checker, file: FileId, node: ExprId): boolean {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const files = self.files;
  // The parent of an export is the file.
  const symbol = bound.symbols.get(bound.symbolOfExpr(node));
  if (symbol === null) return false;
  // `symbol.Parent.ValueDeclaration`
  let function_: Node;
  if (symbol.name === computed && bound.isExpandoDeclaration(node)) {
    // `bindAnonymousDeclaration`: `symbol.Parent = b.container.Symbol()`. `Symbol.parent`
    // is that of the late-bound symbol.
    function_ = hir.findAncestor(hir.parent(hir.node<ExprId>(node, exprIdToNode)), it => isContainer(hir.withKind(it)));
  } else {
    const parent = bound.symbols.get(symbol.parent);
    const decl = parent !== null ? (parent.valueDeclaration < parent.decls.length ? parent.decls[parent.valueDeclaration] : null) : null;
    function_ = decl !== null ? hir.node<Decl>(decl, declToNode) : NODE_NONE;
  }
  if (nodeIsNone(function_)) return false;
  const withKind = hir.withKind(function_);
  if (!(withKind === Kind.FunctionExpression || withKind === Kind.ArrowFunction)) return false;
  // `getSymbolOfNode(function.Parent)`
  const data = hir.data(hir.parent(function_));
  let declaration: Decl;
  switch (data.kind) {
    case NodeDataKind.VarDecl: {
      const d = data.value;
      declaration = { kind: DeclKind.Var, value: hir.varDecls[d].pat };
      break;
    }
    case NodeDataKind.Param: {
      const p = data.value;
      declaration = { kind: DeclKind.Param, value: hir.params[p].pat };
      break;
    }
    case NodeDataKind.Member:
      declaration = { kind: DeclKind.Member, value: data.value };
      break;
    case NodeDataKind.Prop:
      declaration = { kind: DeclKind.Property, value: data.value };
      break;
    case NodeDataKind.Stmt:
      declaration = { kind: DeclKind.ExportExpr, value: data.value };
      break;
    case NodeDataKind.Expr: {
      const e = data.value;
      const kind = hir.exprs[e].kind;
      const declarationKind = assignmentDeclarationKind(hir, e);
      if (kind.kind === ExprKindTag.Fn) {
        const outer = kind.value;
        declaration = { kind: DeclKind.Fn, value: outer };
      } else if (declarationKind.kind === JsDeclarationKindTag.ModuleExports) {
        declaration = { kind: DeclKind.ModuleExports, value: e };
      } else if (declarationKind.kind === JsDeclarationKindTag.ExportsProperty) {
        declaration = { kind: DeclKind.ExportsProperty, value: e };
      } else {
        declaration = { kind: DeclKind.Expando, value: e };
      }
      break;
    }
    default:
      return false;
  }
  const possiblyAnnotated = bound.symbolOfDeclaration(declaration);
  const boundSymbol = bound.symbols.get(possiblyAnnotated);
  let valueDeclaration: [FileId, Decl] | null;
  if (boundSymbol !== null && boundSymbol.name === computed) {
    // `getLateBoundSymbol`
    valueDeclaration = valueDeclarationOfProperty(self, files.sym(file, possiblyAnnotated));
  } else if (boundSymbol !== null) {
    valueDeclaration = files.valueDeclaration(files.sym(file, possiblyAnnotated));
  } else {
    // `Bound` doesn't have an export's symbol, or the symbol of an object literal member
    // that's its only declaration.
    const decl = declaration as Decl;
    switch (decl.kind) {
      case DeclKind.Property:
        valueDeclaration = [file, declaration];
        break;
      case DeclKind.ModuleExports:
      case DeclKind.ExportsProperty:
        valueDeclaration = bound.commonjsIndicator !== null ? [file, declaration] : null;
        break;
      case DeclKind.ExportExpr: {
        const s = decl.value;
        const kind = hir.stmts[s].kind;
        valueDeclaration = kind.kind === StmtKindTag.ExportDefault || kind.kind === StmtKindTag.ExportAssign ? [file, declaration] : null;
        break;
      }
      default:
        valueDeclaration = null;
    }
  }
  return valueDeclaration !== null && typeNodeIdIsSome(typeNodeOfDeclaration(self, valueDeclaration[0], valueDeclaration[1]));
}

/**
 * `getTypeOfSymbol(prop)`, then `getWriteTypeOfSymbol(prop)`.
 * `createUnionOrIntersectionProperty` requests both, in that order, for every symbol it
 * combines.
 */
export function typeAndWriteTypeOfProp(self: Checker, prop: Pinned<Prop>): [TypeId, TypeId] {
  const before = nonCacheableMark(self);
  const ty = typeOfProp(self, prop, MAPPER_ID_IDENTITY);
  // FOR SPEED: for these, `writeTypeOfProp` would request the type once more, where tsgo reads
  // `links.resolvedType`. That request recomputes a type that isn't final, so in that case `writeTypeOfProp`
  // is still called.
  const writeTypeFollowsFromType = (prop.flags & PROP_FLAGS_ACCESSOR) === 0 && prop.source.kind !== PropSourceKind.Intersected;
  if (writeTypeFollowsFromType) {
    const cacheableMark = nonCacheableMark(self);
    if (cacheableMark[0] === before[0] && cacheableMark[1] === before[1]) {
      const isOptional = (prop.flags & PROP_FLAGS_OPTIONAL) !== 0;
      return [ty, removeMissingType(self, ty, isOptional)];
    }
  }
  return [ty, writeTypeOfProp(self, prop, MAPPER_ID_IDENTITY)];
}

/**
 * `typeAndWriteTypeOfProp` for `prop` with `instantiation` applied, or for `prop` unchanged if it's `null`.
 *
 * FOR SPEED, the copy that's queried omits the symbols the property takes its declarations from. A property of
 * `Omit<React.HTMLAttributes<T>, K>` has one, in its own list. Only `writeTypeOfProp` reads them, and only for
 * an accessor.
 */
export function typesOfInstantiatedProp(self: Checker, prop: Pinned<Prop>, instantiation: PropInstantiation | null): [TypeId, TypeId] {
  if (instantiation === null) return typeAndWriteTypeOfProp(self, prop);
  const canDropParts = (prop.flags & PROP_FLAGS_ACCESSOR) === 0;
  const propSource = prop.source;
  let source: PropSource;
  matched: {
    switch (propSource.kind) {
      case PropSourceKind.Mapped:
        if (propSource.third !== null) {
          const { first: of, second: strips } = propSource;
          if (canDropParts) {
            source = { kind: PropSourceKind.Mapped, first: of, second: strips, third: null };
            break matched;
          }
        }
        break;
      case PropSourceKind.Copy: {
        const ty = propSource.first;
        const hasValueDeclaration = propSource.third;
        if (canDropParts) {
          source = { kind: PropSourceKind.Copy, first: ty, second: arenaBoxEmpty<Pinned<Prop>>(), third: hasValueDeclaration };
          break matched;
        }
        break;
      }
      case PropSourceKind.ReverseMapped: {
        const of = propSource.first;
        if (canDropParts) {
          source = { kind: PropSourceKind.ReverseMapped, first: of, second: arenaBoxEmpty<Pinned<Prop>>() };
          break matched;
        }
        break;
      }
    }
    source = propSourceCloneIn(propSource);
  }
  const copy_ = pinned(new Prop(prop.name, prop.flags, source, prop.mapper, prop.nameType));
  propInstantiationApplyTo(instantiation, copy_);
  return typeAndWriteTypeOfProp(self, copy_);
}

/**
 * Adds the positions of `member`'s properties whose name one of `others` also has. For each pair of members, the
 * names of the one with fewer properties are looked up in the other.
 */
function addPositionsOfSharedNames(member: Members, others: Lasting<Members[]>, positions: Pinned<Vec<u64>>): void {
  const props = member.resolved.shape.props;
  for (const other of others) {
    const otherProps = other.resolved.shape.props;
    if (otherProps.length < props.length) {
      for (const prop of otherProps) {
        const position = member.resolved.position(prop.name);
        if (position !== null) positionSetInsert(positions, position);
      }
    } else {
      for (let position = 0; position < props.length; position++) {
        const prop = props[position];
        if (other.resolved.prop(prop.name) !== null) positionSetInsert(positions, position);
      }
    }
  }
}

/**
 * `getWriteTypeOfSymbol`: the type that may be assigned to `prop`, which was found in a type
 * whose mapper is `outer`.
 */
export function writeTypeOfProp(self: Checker, prop: Pinned<Prop>, outer: MapperId): TypeId {
  // `links.writeType`, falling back to `links.resolvedType`.
  // `createUnionOrIntersectionProperty` has `writeTypes` as soon as one constituent's write
  // type differs from its type.
  const propSource = prop.source;
  if (propSource.kind === PropSourceKind.Intersected) {
    const whole = propSource.first;
    const parts = propSource.second;
    const types = pinned(new Vec<u32>(64));
    let hasWriteTypes: boolean = false;
    // `writeTypes` has no `indexTypes`.
    for (const part of parts) {
      if ((part.flags & PROP_FLAGS_WRITE_PARTIAL) !== 0) continue;
      const [ty, writeType]: [TypeId, TypeId] = typeAndWriteTypeOfProp(self, part);
      hasWriteTypes ||= writeType !== ty;
      types.push(writeType);
    }
    if (!hasWriteTypes) return typeOfProp(self, prop, outer);
    const ty = isUnion(self, whole) ? checkerUnion(self, types.all()) : intersection(self, types.all());
    const mapper = compose(self, prop.mapper, outer);
    return instantiate(self, ty, mapper);
  }
  // The symbol itself, if `getSpreadSymbol` returned it unchanged.
  const source2 = prop.source;
  let source: PropSource;
  if (source2.kind === PropSourceKind.Copy && source2.third) {
    const declared = source2.second;
    if (declared.length === 1) {
      const only = declared[0];
      source = only.source;
    } else {
      source = prop.source;
    }
  } else {
    source = source2;
  }
  // `SymbolFlagsProperty` is tested before `SymbolFlagsAccessor`, and a property shares one
  // symbol with the accessors of its name.
  let isProperty2: boolean = (prop.flags & PROP_FLAGS_ACCESSOR) === 0;
  if (!isProperty2) {
    const symFlags =
      source.kind === PropSourceKind.Symbol
        ? flagsOfProperty(self, source.value)
        : source.kind === PropSourceKind.Literal
          ? flagsOfLiteralMember(self, source.first, source.second)
          : 0;
    isProperty2 = (symFlags & SYM_FLAGS_PROPERTY) !== 0;
  }
  if (isProperty2) {
    // `removeMissingType`: the missing type of an optional property can't be assigned to
    // it.
    const ty = typeOfProp(self, prop, outer);
    return removeMissingType(self, ty, (prop.flags & PROP_FLAGS_OPTIONAL) !== 0);
  }
  // `getAnnotatedAccessorTypeNode(setter)` of `getWriteTypeOfAccessors`, and the start of the
  // name of `setter`.
  let annotation: [FileId, TypeNodeId, u32] | null;
  if (source.kind === PropSourceKind.Symbol) {
    const sym = source.value;
    const members = pinned(membersOfSymbol(self, sym));
    let left = members.all();
    let found: [u32, Member] | null = null;
    for (;;) {
      const left2 = left;
      if (left2.length === 0) break;
      left = subarray(left2, 1);
      const x = left2[0];
      const f = x[0];
      const member = checkerHir(self, f).members[x[1]];
      if (member.kind === MemberKind.Setter) {
        found = [f, member];
        break;
      }
    }
    if (found !== null) {
      const [f, setter] = found;
      const hir = checkerHir(self, f);
      const func = hir.fns[setter.func];
      const node = func.effectiveSetAccessorTypeAnnotationNode(hir);
      annotation = [f, node, setter.namePos];
    } else {
      // `IsAutoAccessorPropertyDeclaration`
      let left = members.all();
      let member: [u32, Member] | null = null;
      for (;;) {
        const left2 = left;
        if (left2.length === 0) break;
        left = subarray(left2, 1);
        const x = left2[0];
        const f = x[0];
        const member2 = checkerHir(self, f).members[x[1]];
        if (member2.kind === MemberKind.Property) {
          member = [f, member2];
          break;
        }
      }
      const fileId = member !== null ? ((member[1].flags & FLAGS_ACCESSOR) !== 0 ? member : null) : null;
      if (fileId !== null) {
        const property = fileId[1];
        annotation = [fileId[0], property.ty, property.namePos];
      } else {
        annotation = null;
      }
    }
  } else if (source.kind === PropSourceKind.Literal) {
    const { first: file, second: p } = source;
    // The shape stores the getter.
    const hir = checkerHir(self, file);
    const setter = accessorOfLiteral(self, file, p, PropKind.Setter);
    if (setter !== null) {
      const kind = hir.exprs[hir.props[setter].value].kind;
      if (kind.kind === ExprKindTag.Fn) {
        const func = kind.value;
        const node = hir.fns[func].effectiveSetAccessorTypeAnnotationNode(hir);
        annotation = [file, node, hir.props[setter].pos];
      } else {
        annotation = null;
      }
    } else {
      annotation = null;
    }
  } else {
    annotation = null;
  }
  // "Absent an explicit setter type annotation we use the read type of the accessor."
  if (!(annotation !== null && typeNodeIdIsSome(annotation[1]))) return typeOfProp(self, prop, outer);
  const [file, node, namePos] = annotation;
  const ty = writeTypeOfAccessors(self, prop, [file, node], namePos);
  const mapper = composeForMember(self, prop, prop.mapper, outer);
  return instantiate(self, ty, mapper);
}

/**
 * `getWriteTypeOfAccessors` for the accessors `prop`, whose setter has the annotation
 * `annotation` and its name at `namePos`.
 */
function writeTypeOfAccessors(self: Checker, prop: Pinned<Prop>, annotation: [FileId, TypeNodeId], namePos: u32): TypeId {
  // `links.writeType` is either the annotation's type, which is cached with its node, or
  // `any` for an entry here.
  const circular = self.p.circularWriteTypes;
  if (circular.get(self.task, annotation) !== null) return TYPE_ID_ANY;
  const [file, node] = annotation;
  const q: Query = { kind: QueryKind.WriteType, first: file, second: node };
  if (!enter(self, q)) {
    if (self.foundCycle) return TYPE_ID_ERROR;
    return TYPE_ID_BLANK;
  }
  const writeType = typeFromNode(self, file, node);
  leave(self, q);
  if (!self.leftACycle) return writeType;
  const stored = cycleResult(self);
  self.p.circularWriteTypes.insert(self.task, annotation, true, stored);
  const name = pinned(propToString(self, prop));
  const diagnostic = pinned(
    newDiagnostic(self, [file, namePos, endOfNameAt(self, file, namePos)], 2502, [{ kind: ArgKind.Bytes, value: name.bytes() }]),
  );
  addDiagnosticOf(self, q, diagnostic);
  return TYPE_ID_ANY;
}

/**
 * `getTypeOfSymbol(member.Symbol)`, if `member` is `symbol.ValueDeclaration`. For a later
 * declaration, the type of just that declaration (`getWidenedTypeForVariableLikeDeclaration`),
 * which isn't cached.
 */
export function typeOfMemberDeclaration(self: Checker, file: FileId, member: MemberId): TypeId {
  if (symbolIdIsSome(checkerBound(self, file).memberSymbol[member])) {
    const sym = symbolOfMember(self, file, member);
    const valueDeclaration = valueDeclarationOfProperty(self, sym);
    if (
      valueDeclaration !== null &&
      valueDeclaration[0] === file &&
      equalsDecl(valueDeclaration[1], { kind: DeclKind.Member, value: member })
    )
      return typeOfSymbol(self, sym);
  }
  return typeOfMembersUncached(self, [[file, member]]);
}

/** `symbol.Flags&(SymbolFlagsGetAccessor|SymbolFlagsSetAccessor) != 0` */
function hasGetOrSetAccessor(self: Checker, members: Lasting<[FileId, MemberId][]>): boolean {
  return members.some(([f, m]) => {
    const kind = checkerHir(self, f).members[m].kind;
    return kind === MemberKind.Getter || kind === MemberKind.Setter;
  });
}

/** `widenTypeForVariableLikeDeclaration`, for what `getFlowTypeInConstructor` or `getFlowTypeInStaticBlocks` returns. */
function widenFlowTypeOfProperty(self: Checker, ty: TypeId): TypeId {
  "use inline";
  const ty2 = check_Data(self, ty).it.kind === TypeDataKind.UniqueSymbol ? TYPE_ID_SYMBOL : ty;
  return getWidenedType(self, ty2);
}

function flowContainersOfClass(checker: Checker, file: FileId, class_: ClassId): FlowContainers {
  const x = checker.flowContainersOfClasses.lookUp([file, class_]);
  if (x !== undefined) return x.clone();
  const hir = checkerHir(checker, file);
  const self = hir.classes[class_].members;
  const from = self.start;
  const end = (self.start + self.len) >>> 0;
  let constructor_: u32 | null = null;
  for (let i = from; i < end; i++) {
    const m = memberIdFrom(i);
    if (hir.members[m].kind === MemberKind.Constructor && hir.fns[hir.members[m].func].body.kind !== FnBodyKind.None) {
      constructor_ = m;
      break;
    }
  }
  const self2 = hir.classes[class_].members;
  const fromStart = self2.start;
  const end2 = (self2.start + self2.len) >>> 0;
  const all: Pinned<Vec<MemberId>> = new Vec<u32>();
  for (let i = fromStart; i < end2; i++) {
    const m = memberIdFrom(i);
    if (!(hir.members[m].kind === MemberKind.StaticBlock && fnIdIsSome(hir.members[m].func))) continue;
    all.push(m);
  }
  const flowContainers = new FlowContainers(constructor_, Rc.of<Lasting<MemberId[]>, Lasting<MemberId[]>>(all.all()));
  checker.flowContainersOfClasses.insert([file, class_], flowContainers.clone());
  return flowContainers;
}

export function typeOfMembersUncached(self: Checker, members: Lasting<[FileId, MemberId][]>): TypeId {
  const [file, first] = members[0];
  const hir = checkerHir(self, file);
  const member = hir.members[first];
  const kind = member.kind;
  switch (kind) {
    case MemberKind.Property:
      if (!hasGetOrSetAccessor(self, members)) {
        // `getTypeOfSymbol` checks for an accessor first, and `PropertyExcludes` lets a
        // property share one symbol with the accessors of its name.
        // `reportErrors`: set when the caller is `getTypeOfSymbol`. For just a later
        // declaration, the call is `getWidenedTypeForVariableLikeDeclaration(node, false)`.
        const valueDeclaration: Decl = { kind: DeclKind.Member, value: first };
        const symbol = checkerBound(self, file).symbolOfDeclaration(valueDeclaration);
        let reportsErrors: boolean = members.length > 1;
        if (!reportsErrors) {
          const valueDeclaration2 = self.files.valueDeclaration(self.files.sym(file, symbol));
          reportsErrors =
            valueDeclaration2 === null || (valueDeclaration2[0] === file && equalsDecl(valueDeclaration2[1], valueDeclaration));
        }
        const valueDeclaration2: UntypedProperty = { kind: UntypedPropertyKind.Member, value: first };
        // `getTypeOfAccessors`:
        // `core.Find(symbol.Declarations, ast.IsAutoAccessorPropertyDeclaration)`
        // determines the type.
        const found =
          members.find(item => (checkerHir(self, item[0]).members[item[1]].flags & FLAGS_ACCESSOR) >>> 0 === FLAGS_ACCESSOR) ?? null;
        const [file2, first2]: [FileId, MemberId] = found ?? [file, first];
        const hir2 = checkerHir(self, file2);
        const member = hir2.members[first2];
        const owner = checkerBound(self, file2).memberOwner[first2];
        // For any other property a `unique symbol` is a `symbol`.
        const uniqueSymbolName = isValidEsSymbolDeclaration(self, file2, first2) ? nameOfUniqueSymbol(member) : null;
        if (typeNodeIdIsSome(member.ty)) {
          const hasUniqueKeyword = hir2.types[member.ty].kind.kind === TypeNodeKindTag.UniqueSymbol;
          if (uniqueSymbolName !== null) {
            // `isGlobalSymbolConstructor`: compared by symbol, so
            // `declare global { interface SymbolConstructor }` counts and an interface of that name in a
            // module or namespace doesn't.
            let inSymbolConstructor: boolean;
            if (
              owner.kind === MemberOwnerKind.Interface &&
              isText(check_Atoms(self).bytes(hir2.interfaces[owner.value].name), "SymbolConstructor")
            ) {
              const i = owner.value;
              const own = checkerBound(self, file2).interfaceSymbol[i];
              inSymbolConstructor =
                symbolIdIsSome(own) && globalTypeSymbol(self, hir2.interfaces[i].name)?.equals(self.files.sym(file2, own)) === true;
            } else {
              inSymbolConstructor = false;
            }
            if (inSymbolConstructor) {
              // `widenTypeForVariableLikeDeclaration`: there `symbol` is equivalent
              // to `unique symbol`, unless the property may be undefined as well.
              const mayBeUndefined = (member.flags & FLAGS_OPTIONAL) !== 0 && self.p.files.options.strictNullChecks;
              if (hasUniqueKeyword || (!mayBeUndefined && typeFromNode(self, file2, member.ty) === TYPE_ID_SYMBOL)) {
                // `Symbol.iterator` and the like are keyed only by their name, so
                // that they map to `known::sym_iterator`.
                return intern(
                  self,
                  new Held({
                    kind: TypeDataKind.UniqueSymbol,
                    symbol: { kind: UniqueSymbolDeclarationKind.SymbolConstructor },
                    name: uniqueSymbolName,
                  }),
                );
              }
            } else if (hasUniqueKeyword) {
              const symbol2 = uniqueSymbolDeclaration(self, file2, first2, uniqueSymbolName);
              return intern(self, new Held({ kind: TypeDataKind.UniqueSymbol, symbol: symbol2, name: uniqueSymbolName }));
            }
          }
          return typeFromNode(self, file2, member.ty);
        }
        if (exprIdIsSome(member.init)) {
          // `checkCallExpression`: `Symbol()` creates a unique symbol for the declaration
          // it initializes.
          if (uniqueSymbolName !== null && isSymbolOrSymbolForCall(self, file2, member.init)) {
            const symbol2: UniqueSymbolDeclaration = {
              kind: UniqueSymbolDeclarationKind.Member,
              first: file2,
              second: first2,
            };
            return intern(self, new Held({ kind: TypeDataKind.UniqueSymbol, symbol: symbol2, name: uniqueSymbolName }));
          }
          const ty = typeOfDeclarationInitializer(self, file2, member.init);
          // `widenTypeForVariableLikeDeclaration`: a `unique symbol` belongs to the
          // declaration it was created for. For any other it is a `symbol`.
          const ty2 = check_Data(self, ty).it.kind === TypeDataKind.UniqueSymbol ? TYPE_ID_SYMBOL : ty;
          const ty3 = (member.flags & FLAGS_READONLY) !== 0 ? ty2 : widenLiteral(self, ty2);
          // `widenTypeInferredFromInitializer`
          const any_ = implicitAnyOfEmptyLiteral(self, file2, ty3);
          if (any_ !== null) {
            if (owner.kind !== MemberOwnerKind.None) {
              reportImplicitAny(self, file2, { kind: UntypedPropertyKind.Member, value: first2 }, any_);
            }
            return any_;
          }
          const widened = getWidenedType(self, ty3);
          // `widenTypeForVariableLikeDeclaration`
          if (reportsErrors && moduleOptions(self, file2).noImplicitAny && reportErrorsFromWidening(self, ty3)) {
            reportImplicitAny(self, file2, { kind: UntypedPropertyKind.Member, value: first2 }, widened);
          }
          return widened;
        }
        // `getTypeForVariableLikeDeclaration`: when an implicit `any` is an error, the
        // assignments to it are inspected first.
        if (followsUntypedVariables(self, file2)) {
          if (owner.kind === MemberOwnerKind.Class) {
            const c = owner.value;
            const key = member.key;
            if (!(key.kind === PropKeyKind.Computed && isDynamicName(hir2, key.value))) {
              const name = declaredMemberName(self, file2, member.key);
              if (name !== null) {
                // `declaration.Symbol()` is the binder's symbol, and no reference and no
                // property of a base class is named `InternalSymbolNameComputed`.
                // `getTypeOfPropertyInBaseClass`, for a property with its own `declare` modifier.
                const inherited =
                  fileInFindModifier(hir2, member.modifiers, FLAGS_AMBIENT) !== null
                    ? typeOfPropertyInBaseClass(self, file2, c, name)
                    : null;
                // `getFlowTypeOfProperty`: the walk starts from the inherited type, or from `undefinedType`.
                const initial = inherited ?? TYPE_ID_UNDEFINED;
                let hasFlowContainer: boolean = false;
                if ((member.flags & FLAGS_STATIC) === 0) {
                  const constructor_ = flowContainersOfClass(self, file2, c).constructor_;
                  if (constructor_ !== null) {
                    hasFlowContainer = true;
                    const ty = self.flowTypeInConstructorFrom(file2, hir2.members[constructor_].func, name, initial, valueDeclaration2);
                    if (ty !== null) return widenFlowTypeOfProperty(self, ty);
                  }
                } else {
                  // `getFlowTypeInStaticBlocks`: the first static block whose flow type is
                  // more than null or undefined.
                  const staticBlocks = flowContainersOfClass(self, file2, c).staticBlocks;
                  for (const block of staticBlocks.it.value) {
                    hasFlowContainer = true;
                    const ty = self.flowTypeInConstructorFrom(file2, hir2.members[block].func, name, initial, valueDeclaration2);
                    if (ty !== null) return widenFlowTypeOfProperty(self, ty);
                  }
                }
                // The inherited type is the type of the property only in a class without a constructor or static blocks.
                if (!hasFlowContainer && inherited !== null) return inherited;
              }
            }
          }
        }
        // `widenTypeForVariableLikeDeclaration`,
        // `declarationBelongsToPrivateAmbientMember`. A property with a `declare` modifier
        // is ambient by itself. `bindClassLikeDeclaration`: a static `prototype` shares one
        // symbol with the `prototype` of the class, whose type is
        // `getTypeOfPrototypeProperty`.
        let isExempt: boolean;
        if (owner.kind === MemberOwnerKind.Class) {
          const c = owner.value;
          const isAmbient =
            (hir2.classes[c].flags & FLAGS_AMBIENT) !== 0 || (member.flags & FLAGS_AMBIENT) !== 0 || hir2.kind === FileKind.Declaration;
          const holds = isAmbient && ((member.flags & FLAGS_PRIVATE) !== 0 || member.key.kind === PropKeyKind.Private);
          isExempt =
            holds || ((member.flags & FLAGS_STATIC) !== 0 && equalsPropKey(member.key, { kind: PropKeyKind.Name, value: prototype }));
        } else if (owner.kind === MemberOwnerKind.None) {
          isExempt = true;
        } else {
          isExempt = false;
        }
        if (reportsErrors && !isExempt) reportImplicitAny(self, file2, { kind: UntypedPropertyKind.Member, value: first2 }, TYPE_ID_ANY);
        return TYPE_ID_ANY;
      }
      break;
    case MemberKind.Method: {
      const members2 = pinned(new Vec<[u32, u32]>());
      for (const member of members) {
        if (checkerHir(self, member[0]).members[member[1]].kind !== MemberKind.Method) continue;
        members2.push(member);
      }
      const all = members2.all();
      const decls = pinned(new Vec<[u32, u32]>(64));
      for (let item = 0; item < all.length; item++) {
        const allItem = all[item];
        const f = allItem[0];
        if (!!(item > 0 && members2.room[item - 1][0] === f && isImplementationAfter(self, f, members2.room[item - 1][1], allItem[1])))
          continue;
        const f2 = allItem[0];
        decls.push([f2, checkerHir(self, f2).members[allItem[1]].func]);
      }
      const scope = checkerBound(self, file).fns[member.func].scope;
      const parent = checkerBound(self, file).scopes[scope].parent;
      // `getObjectTypeInstantiation` calls `isTypeParameterPossiblyReferenced` on every
      // declaration of the symbol, the implementation of overloads included.
      const all2 = members2.all();
      const declarations = pinned(new Vec<[u32, u32]>());
      declarations.reserve(all2.length);
      for (const item of all2) {
        const f = item[0];
        declarations.push([f, checkerHir(self, f).members[item[1]].func]);
      }
      const mapper = identityMapperForFns(self, file, parent, declarations.all());
      return internKey(self, { kind: TypeKeyKind.Fns, decls: decls.all(), mapper });
    }
    case MemberKind.Getter:
    case MemberKind.Setter:
      break;
    default:
      return TYPE_ID_BLANK;
  }
  const result = members.find(item => checkerHir(self, item[0]).members[item[1]].kind === MemberKind.Getter) ?? null;
  const getter: [FileId, FnId] | null = result !== null ? [result[0], checkerHir(self, result[0]).members[result[1]].func] : null;
  // `getTypeOfAccessors`: an annotation is resolved from its type node, without
  // resolving the function.
  if (getter !== null) {
    const [f, func] = getter;
    if (typeNodeIdIsSome(checkerHir(self, f).fns[func].ret)) return typeFromNode(self, f, checkerHir(self, f).fns[func].ret);
  }
  // A getter without an annotation next to a setter with one has the setter's type.
  const membersResult = members.find(item => checkerHir(self, item[0]).members[item[1]].kind === MemberKind.Setter) ?? null;
  if (membersResult !== null) {
    const [f, setter] = membersResult;
    const hir2 = checkerHir(self, f);
    const node = hir2.fns[hir2.members[setter].func].effectiveSetAccessorTypeAnnotationNode(hir2);
    if (typeNodeIdIsSome(node)) return typeFromNode(self, f, node);
  }
  if (getter !== null) {
    const [f, func] = getter;
    // `getTypeOfAccessors` calls `getReturnTypeFromBody` directly. The return type of the getter's
    // signature is a separate resolution (`getReturnTypeOfSignature`), so a cycle through the property
    // doesn't mark it.
    return returnTypeOfFnUncached(self, f, func, 0);
  }
  // The initializer of a setter's parameter doesn't determine the property's type.
  return TYPE_ID_ANY;
}

/**
 * `isValidESSymbolDeclaration` for the member `m`: a property that is `readonly` in an
 * interface or a type literal, `static readonly` in a class, regardless of its name.
 */
export function isValidEsSymbolDeclaration(self: Checker, file: FileId, m: MemberId): boolean {
  const member = checkerHir(self, file).members[m];
  const holds =
    member.kind === MemberKind.Property &&
    (member.flags & FLAGS_READONLY) !== 0 &&
    ((member.flags & FLAGS_STATIC) !== 0 || checkerBound(self, file).memberOwner[m].kind !== MemberOwnerKind.Class);
  return holds;
}

/**
 * The `name` of the `TypeData.UniqueSymbol` that `member` declares. `propertyNameOfType`
 * builds a property name from it that `keyTypeOfName` parses, so it must not contain `@`.
 */
export function nameOfUniqueSymbol(member: Member): SemaAtom {
  "use inline";
  return propKeyName(member.key) ?? computed;
}

/**
 * `getESSymbolLikeTypeForNode` caches one `unique symbol` per symbol: among the declarations
 * of the property `name` in the class or interface that contains the member `m`, the first one
 * annotated `unique symbol` represents all.
 */
export function uniqueSymbolDeclaration(self: Checker, file: FileId, m: MemberId, name: SemaAtom): UniqueSymbolDeclaration {
  const member = checkerHir(self, file).members[m];
  const own: UniqueSymbolDeclaration = { kind: UniqueSymbolDeclarationKind.Member, first: file, second: m };
  const symbol = symbolOfMemberOwner(self, file, m);
  if (symbol === null) return own;
  for (const [f, decl] of listDeref<[FileId, Decl]>(self.files.declsOf(symbol))) {
    const hir = checkerHir(self, f);
    const members = declMembersOfClassOrInterface(decl, hir);
    if (members === null) continue;
    const from = members.start;
    const end = (members.start + members.len) >>> 0;
    let first: u32 | null = null;
    for (let i = from; i < end; i++) {
      const other2 = memberIdFrom(i);
      const other = hir.members[other2];
      const holds =
        other.kind === MemberKind.Property &&
        propKeyName(other.key) === name &&
        ((other.flags & FLAGS_STATIC) !== 0) === ((member.flags & FLAGS_STATIC) !== 0) &&
        typeNodeIdIsSome(other.ty) &&
        hir.types[other.ty].kind.kind === TypeNodeKindTag.UniqueSymbol;
      if (holds) {
        first = other2;
        break;
      }
    }
    if (first !== null) return { kind: UniqueSymbolDeclarationKind.Member, first: f, second: first };
  }
  return own;
}

/** `links.uniqueESSymbolType` of the `const` named `name` that `pat` declares. */
export function uniqueSymbolOfVariable(self: Checker, file: FileId, pat: PatId, name: SemaAtom): TypeId {
  const variable = self.files.sym(file, checkerBound(self, file).patSymbol[pat]);
  const symbol: UniqueSymbolDeclaration = { kind: UniqueSymbolDeclarationKind.Variable, value: variable };
  return intern(self, new Held({ kind: TypeDataKind.UniqueSymbol, symbol, name }));
}

/**
 * `getESSymbolLikeTypeForNode` of the declaration `call` initializes: its unique symbol if `isValidESSymbolDeclaration`,
 * otherwise `symbol`.
 */
export function getEsSymbolLikeTypeForNode(self: Checker, file: FileId, call: ExprId): TypeId {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const parentOfExpr = bound.parentOfExpr(call);
  if (parentOfExpr.kind === ParentKind.VarInit) {
    const d = parentOfExpr.value;
    const decl = hir.varDecls[d];
    const stmt = bound.varStmt[d];
    const kind = hir.pats[decl.pat].kind;
    if (kind.kind !== PatKindTag.Ident) return TYPE_ID_SYMBOL;
    const name = kind.value;
    let holds: boolean = decl.kind !== VarKind.Const || stmtIdIsNone(stmt) || hir.stmts[stmt].kind.kind !== StmtKindTag.Var;
    if (!holds) {
      const parentOfStmt = bound.parentOfStmt(stmt);
      done3: {
        if (parentOfStmt.kind === ParentKind.Stmt) {
          const parent = parentOfStmt.value;
          if (stmtIdIsSome(parent)) {
            const kind = hir.stmts[parent].kind;
            if (kind.kind === StmtKindTag.For && kind.init === stmt) {
              holds = true;
              break done3;
            }
          }
        }
        holds = false;
      }
    }
    if (holds) return TYPE_ID_SYMBOL;
    return uniqueSymbolOfVariable(self, file, decl.pat, name);
  }
  if (parentOfExpr.kind === ParentKind.MemberInit) {
    const m = parentOfExpr.value;
    if (hir.members[m].init === call) {
      const member = hir.members[m];
      if (!isValidEsSymbolDeclaration(self, file, m)) return TYPE_ID_SYMBOL;
      const name = nameOfUniqueSymbol(member);
      const holds = typeNodeIdIsSome(member.ty) && hir.types[member.ty].kind.kind === TypeNodeKindTag.UniqueSymbol;
      const symbol: UniqueSymbolDeclaration = holds
        ? uniqueSymbolDeclaration(self, file, m, name)
        : { kind: UniqueSymbolDeclarationKind.Member, first: file, second: m };
      return intern(self, new Held({ kind: TypeDataKind.UniqueSymbol, symbol, name }));
    }
  }
  return TYPE_ID_SYMBOL;
}

/**
 * `isSymbolOrSymbolForCall`: `Symbol()` or `Symbol.for()`, resolved to the global value of
 * that name.
 */
export function isSymbolOrSymbolForCall(self: Checker, file: FileId, e: ExprId): boolean {
  const hir = checkerHir(self, file);
  const kind = hir.exprs[e].kind;
  if (kind.kind !== ExprKindTag.Call) return false;
  const call = kind.value;
  // A parenthesized expression is neither a property access nor an identifier.
  const left = hir.calls[call].callee;
  const exprKind = fileInCheckedKind(hir, left);
  const left2 =
    exprKind.kind === ExprKindTag.Dot && !isParenthesized(hir, left) && isText(check_Atoms(self).bytes(exprKind.name), "for")
      ? exprKind.obj
      : left;
  if (!!isParenthesized(hir, left2)) return false;
  const kind2 = hir.exprs[left2].kind;
  if (!(kind2.kind === ExprKindTag.Ident && kind2.value === KNOWN_Symbol)) return false;
  const global = self.files.global(KNOWN_Symbol, SYM_FLAGS_VALUE);
  if (global !== null) {
    const identifier = resolveIdentifier(self, file, left2, KNOWN_Symbol, true);
    const sym = global as Sym | null | ThrownU32;
    return identifier instanceof ThrownU32
      ? sym instanceof ThrownU32 && identifier.error === sym.error
      : !(sym instanceof ThrownU32) && (identifier === null || sym === null ? identifier === null && sym === null : identifier.equals(sym));
  }
  return false;
}

/**
 * The apparent type of `ty` for a property access: the wrapper of a primitive, the constraint
 * of a type parameter.
 */
export function apparentType(self: Checker, ty: TypeId): TypeId {
  "use inline";
  if (isPlainObjectType(self, ty)) return ty;
  const flags = checkerFlags(self, ty);
  if ((flags & TF_UNION) !== 0 && (flags & BOOLEAN) === 0) return ty;
  return apparentTypeOfOther(self, ty, flags);
}

/** `ObjectFlags.HAS_ONLY_OWN_APPARENT_TYPES` */
export function hasOnlyOwnApparentTypes(self: Checker, ty: TypeId): boolean {
  const flags = checkerTypes(self).objectFlags(ty);
  return (flags & OBJECT_FLAGS_HAS_ONLY_OWN_APPARENT_TYPES) !== 0;
}

/** `apparentType` for a type whose apparent type may differ from it. */
function apparentTypeOfOther(self: Checker, ty: TypeId, flags: u32): TypeId {
  // An unconstrained type parameter has the base constraint `unknown`. The original type is passed as the `this`
  // argument (`getTypeWithThisArgument`, `getApparentTypeOfIntersectionType`), so in inherited members `this` is
  // `ty` itself.
  let ty2: TypeId;
  if ((flags & (INSTANTIABLE_NON_PRIMITIVE | INDEX)) !== 0) {
    const constraint = baseConstraint(self, ty);
    ty2 = typeWithThisArgument(self, constraint, ty);
  } else {
    ty2 = ty;
  }
  const it = check_Data(self, ty2).it;
  let wrapper: SemaAtom;
  matched: {
    switch (it.kind) {
      case TypeDataKind.Anon:
        if (it.origin.kind === OriginKind.Mapped) return apparentTypeOfMapped(self, ty2);
        break;
      case TypeDataKind.Intersection: {
        const members = it.value;
        // FOR SPEED, an intersection of types that are their own apparent types is left
        // unchanged: `getTypeWithThisArgument` gives them the `this` argument and nothing else,
        // and `buildIntersectionShape` passes that.
        if (hasOnlyOwnApparentTypes(self, ty2)) return ty2;
        const apparent = apparentTypeOfIntersectionType(self, ty2, ty);
        // References that could have become one type and haven't are left unchanged too. So is an intersection
        // with a tuple, which has no slot for the `this` argument: the members are those of the constituents'
        // apparent types either way (`membersOfConstituent`).
        const isUnchanged2 =
          isIntersection(self, apparent) &&
          holdsFor(checkerTypes(self).canBecomeOneReference(members) || members.some(x => isTuple(self, x)), it => it);
        if (isUnchanged2) return ty2;
        // Among the constraints that `apparent` consists of, a tuple would be one of its members.
        const it2 = check_Data(self, apparent).it;
        if (it2.kind === TypeDataKind.Intersection) {
          const constraints = it2.value;
          if (hasTuple(self, constraints)) return apparentTypeWithTupleConstraints(self, members, apparent, ty) ?? apparent;
        }
        return apparent;
      }
      case TypeDataKind.Intrinsic:
        switch (it.value) {
          case Intrinsic.String:
            wrapper = KNOWN_String;
            break matched;
          case Intrinsic.Number:
            wrapper = KNOWN_Number;
            break matched;
          case Intrinsic.BigInt:
            wrapper = KNOWN_BigInt;
            break matched;
          case Intrinsic.Symbol:
            wrapper = KNOWN_Symbol;
            break matched;
        }
        break;
      case TypeDataKind.StringLit:
      case TypeDataKind.Template:
      case TypeDataKind.StringMapping:
        wrapper = KNOWN_String;
        break matched;
      case TypeDataKind.EnumLit:
        if (it.value.kind === EnumValueKind.String) {
          wrapper = KNOWN_String;
          break matched;
        }
        if (it.value.kind === EnumValueKind.Number) {
          wrapper = KNOWN_Number;
          break matched;
        }
        break;
      case TypeDataKind.NumberLit:
      case TypeDataKind.Enum:
        wrapper = KNOWN_Number;
        break matched;
      case TypeDataKind.BoolLit:
        wrapper = KNOWN_Boolean;
        break matched;
      case TypeDataKind.Union:
        if (checkerIsBoolean(self, ty2)) {
          wrapper = KNOWN_Boolean;
          break matched;
        }
        break;
      case TypeDataKind.BigIntLit:
        wrapper = KNOWN_BigInt;
        break matched;
      case TypeDataKind.UniqueSymbol:
        // `unknown` has no properties, not even those every object has, except without
        // strictNullChecks.
        wrapper = KNOWN_Symbol;
        break matched;
    }
    if (ty2 === TYPE_ID_OBJECT) return TYPE_ID_EMPTY_OBJECT;
    if (ty2 === TYPE_ID_UNKNOWN && !self.p.files.options.strictNullChecks) return TYPE_ID_EMPTY_OBJECT;
    return ty2;
  }
  return plainGlobalRef(self, wrapper);
}

/** `resolvedBaseConstraint`, with `unknown` for a type that has no constraint. */
export function baseConstraint(self: Checker, ty: TypeId): TypeId {
  return resolvedBaseConstraint(self, ty) ?? TYPE_ID_UNKNOWN;
}

/**
 * `getResolvedBaseConstraint(ty, nil)`: the widest type `ty` can be, with no type parameter at
 * the top level. `null` means `noConstraintType` or `circularConstraintType`.
 */
export function resolvedBaseConstraint(self: Checker, ty: TypeId): TypeId | null {
  // FOR SPEED: most requests are for a type parameter or a `this` type whose constraint is known. This is the
  // path they take through `nextBaseConstraint`.
  const tyData = check_Data(self, ty);
  if (
    (tyData.it.kind === TypeDataKind.TypeParam || tyData.it.kind === TypeDataKind.ThisParam) &&
    self.unresolvedRenamedParams.all.length === 0
  ) {
    const constraint = knownConstraint(self, ty);
    if (constraint !== null) {
      const known = constraint[0];
      return known;
    }
  }
  // A union or intersection has its own `resolvedBaseConstraint`, with or without type variables.
  const data2 = check_Data(self, ty);
  if (!(data2.it.kind === TypeDataKind.Union || data2.it.kind === TypeDataKind.Intersection) && checkerIsOwnBaseConstraint(self, ty))
    return ty;
  // A call from outside starts a new stack.
  const outerStack = pinned(self.constraintStack.taken());
  const result = nextBaseConstraint(self, ty);
  self.constraintStack.become(outerStack);
  return result;
}

/**
 * FOR SPEED: true if `computeBaseConstraint` returns `ty` unchanged, decided without an entry
 * in `constraints`. Among types without type variables, it only changes a string mapping type
 * such as `Uppercase<string>`, which becomes `string`, and therefore anything built from one.
 */
function checkerIsOwnBaseConstraint(self: Checker, ty: TypeId): boolean {
  "use inline";
  return !hasTypeVariables(self, ty) && !containsStringMapping(self, ty);
}

/**
 * True if `ty` is a string mapping type, or a template literal type, union or intersection
 * that contains one.
 */
function containsStringMapping(self: Checker, ty: TypeId): boolean {
  const tyData = check_Data(self, ty);
  let types: Lasting<TypeId[]>;
  switch (tyData.it.kind) {
    case TypeDataKind.StringMapping:
      return true;
    case TypeDataKind.Template: {
      const types = tyData.it.types;
      return types.some(x => containsStringMapping(self, x));
    }
    case TypeDataKind.Union:
      types = tyData.it.value;
      break;
    case TypeDataKind.Intersection:
      types = tyData.it.value;
      break;
    default:
      return false;
  }
  return types.some(x => containsStringMapping(self, x));
}

/**
 * `ConstrainedType.resolvedBaseConstraint` of `ty`: the entry in `constraintsOfThisTask`, falling back to
 * `Program.constraints`. Anything computed from the former is also valid only for this task. It comes first so
 * that the answer doesn't change in the middle of a file when another task publishes its own.
 */
export function knownConstraint(self: Checker, ty: TypeId): [TypeId | null, boolean] | null {
  "use inline";
  if (self.constraintsOfThisTask.rows.keys.length === 0) return self.p.constraints.get(self.task, ty);
  const finish = self.constraintsOfThisTask.find(ty);
  if (finish === null) return self.p.constraints.get(self.task, ty);
  const taskLocal = self.constraintsOfThisTask.rows.values.room[finish];
  self.constraintCuts = wrapU64(self.constraintCuts + 1n);
  self.task.holdBack();
  return taskLocal;
}

/** Records that `getResolvedBaseConstraint` hit its depth limit and stopped recursing. */
function cutConstraintShort(self: Checker): void {
  "use inline";
  self.constraintCuts = wrapU64(self.constraintCuts + 1n);
  self.task.holdBack();
}

/**
 * `t.resolvedBaseConstraint = constraint`, without the flag. `cuts` is the value of `constraintCuts` when the
 * computation began.
 */
function storeConstraint(self: Checker, ty: TypeId, constraint: TypeId | null, cuts: u64, stored: Stored): void {
  if (self.task.commits() && self.constraintCuts !== cuts) {
    self.constraintsOfThisTask.findOrInsert(ty, [constraint, false]);
    return;
  }
  // A task that starts from an outer type reaches this one at a greater depth, and may be cut short where this
  // task wasn't.
  self.p.constraints.insertForEveryTask(self.task, ty, [constraint, false], stored);
}

/**
 * `getNextBaseConstraint`: `resolvedBaseConstraint` as part of the constraint computation in
 * progress.
 */
export function nextBaseConstraint(self: Checker, ty: TypeId): TypeId | null {
  // `computeBaseConstraint` of a type parameter assigns `tp.constraint`.
  if (self.unresolvedRenamedParams.all.length !== 0) self.unresolvedRenamedParams.remove(ty);
  const data = check_Data(self, ty);
  const isUnionOrIntersection = data.it.kind === TypeDataKind.Union || data.it.kind === TypeDataKind.Intersection;
  if (isUnionOrIntersection) {
    const constraint = knownConstraint(self, ty);
    if (constraint !== null) {
      const known = constraint[0];
      return known;
    }
  }
  const isOwnBaseConstraint = checkerIsOwnBaseConstraint(self, ty);
  if (isOwnBaseConstraint && !isUnionOrIntersection && !isObjectKind(data)) return ty;
  // `getBaseConstraintOfType`: the kinds that have one.
  const again = data;
  let mayHaveConstraint: boolean;
  switch (again.it.kind) {
    case TypeDataKind.TypeParam:
    case TypeDataKind.ThisParam:
    case TypeDataKind.Marker:
    case TypeDataKind.IndexedAccess:
    case TypeDataKind.Cond:
    case TypeDataKind.Keyof:
    case TypeDataKind.Union:
    case TypeDataKind.Intersection:
    case TypeDataKind.Template:
    case TypeDataKind.StringMapping:
    case TypeDataKind.Substitution:
      mayHaveConstraint = true;
      break;
    case TypeDataKind.Tuple: {
      const flags = again.it.flags;
      // `isGenericTupleType`
      mayHaveConstraint = flags.some(x => x.and(ELEM_FLAGS_VARIADIC).equals(ELEM_FLAGS_VARIADIC));
      break;
    }
    default:
      mayHaveConstraint = false;
  }
  if (isOwnBaseConstraint || !mayHaveConstraint) {
    const isObjectType = !mayHaveConstraint && isObjectKind(data);
    const depth = self.constraintStack.length;
    if (isObjectType) {
      // `getBaseConstraintOfType` doesn't resolve an object type.
      if (depth === 0) return ty;
      const constraint = knownConstraint(self, ty);
      if (constraint !== null) {
        const known = constraint[0];
        return known;
      }
    } else if (!isUnionOrIntersection) {
      return ty;
    }
    // `getResolvedBaseConstraint`: a `StructuredType` is a `ConstrainedType`, so the depth test applies to it,
    // and `resolvedBaseConstraint` caches `noConstraintType` or the type itself from the first visit on.
    let isCut2 = depth >= 10;
    if (isCut2) {
      isCut2 = depth >= 50;
      if (!isCut2) {
        const identity = recursionIdentity(self, ty);
        isCut2 = self.constraintStack.all().some(other => other[0] === identity[0] && other[1] === identity[1] && other[2] === identity[2]);
      }
    }
    const heldBack2 = self.task.getHeldBack();
    const cuts = self.constraintCuts;
    let result: TypeId | null;
    if (isCut2) {
      cutConstraintShort(self);
      result = null;
    } else if (isObjectType) {
      result = ty;
    } else {
      const identity = recursionIdentity(self, ty);
      self.constraintStack.push(identity);
      const baseConstraint = computeBaseConstraint(self, ty);
      if (self.constraintStack.length > 0) self.constraintStack.pop();
      result = baseConstraint;
    }
    // It's stored no matter what's in progress.
    storeConstraint(self, ty, result, cuts, storedSince(heldBack2));
    return result;
  }
  const constraint = knownConstraint(self, ty);
  if (constraint !== null) {
    const known = constraint[0];
    return known;
  }
  // What is stored about a node or a symbol is found by whoever requests it next, so it must not depend on whether lowering
  // requested it first.
  let answersLowering = self.answersLowering;
  if (answersLowering) {
    const again2 = data;
    answersLowering = again2.it.kind === TypeDataKind.Cond;
  }
  if (answersLowering && !self.stack.all().some(x => querySyntax(x) !== null) && hasCostlyBaseConstraint(self, ty)) {
    cutConstraintShort(self);
    return null;
  }
  const raw = provisional(self, { kind: QueryKind.Constraint, value: ty });
  if (raw !== null) return raw !== 0n ? (int(raw & 0xffffffffn) - 1) >>> 0 : null;
  if (!enter(self, { kind: QueryKind.Constraint, value: ty })) {
    // `pushTypeResolution` marks every entry from the start of the cycle to the top of the
    // stack, regardless of the kind of type. Callers call
    // `hasNonCircularBaseConstraint` while these entries are still on the stack.
    const from = self.resolutionStart;
    const lastPosition = lastPositionFrom(from, self.stack.length, i =>
      equalsQuery(self.stack.room[i], { kind: QueryKind.Constraint, value: ty }),
    );
    if (lastPosition !== null) {
      const i = lastPosition + from;
      if (!self.eager.all().some(x => x > i)) {
        const end = self.stack.length;
        for (let j = i; j < end; j++) {
          const item = self.stack.room[j];
          if (item.kind === QueryKind.Constraint) {
            const t = item.value;
            if (!self.constraintsMarkedCircular.all().includes(t)) self.constraintsMarkedCircular.push(t);
          }
        }
      }
    }
    return null;
  }
  // `computeBaseConstraint(getSimplifiedType(t, false))`: `{ [P in K]: E }[X]` is `E` with
  // `X` substituted for `P` before anything is replaced by its constraint.
  // The recursion goes at least 10 levels deep and at most 50, and from level 10 on it stops
  // at an instantiation of the same declaration as an earlier level. The cutoff depends on
  // the enclosing chain, and `resolvedBaseConstraint` caches the result anyway.
  const identity = recursionIdentity(self, ty);
  const depth = self.constraintStack.length;
  const continues =
    depth < 10 ||
    (depth < 50 &&
      !self.constraintStack.all().some(other => other[0] === identity[0] && other[1] === identity[1] && other[2] === identity[2]));
  self.constraintStack.push(identity);
  const cuts = self.constraintCuts;
  let result: TypeId | null;
  if (continues) {
    const simplified = checkerSimplified(self, ty, false);
    result = computeBaseConstraint(self, simplified);
  } else {
    cutConstraintShort(self);
    result = null;
  }
  if (self.constraintStack.length > 0) self.constraintStack.pop();
  const stored = leave(self, { kind: QueryKind.Constraint, value: ty });
  // `!popTypeResolution()`: any resolution can close the cycle, and `resolvedBaseConstraint`
  // is then cached as `circularConstraintType`.
  // `constraintsMarkedCircular` is filled when `enter` fails, in which case the frame
  // itself isn't marked.
  const all = self.constraintsMarkedCircular.all();
  const marked = positionFrom(0, all.length, i => all[i] === ty);
  if (self.leftACycle || marked !== null) {
    if (check_Data(self, ty).it.kind === TypeDataKind.TypeParam && !self.circularConstraintOrigins.all().some(x => x[0] === ty)) {
      const current = self.eager.length === 0 ? (currentNode(self) ?? self.currentSourceElement) : null;
      self.circularConstraintOrigins.push([ty, current]);
    }
    // Another frame of `ty` can be in progress below a `resolutionStart` barrier. Its
    // first read was a miss, so it learns of the cycle at its own `leave`. The mark stays
    // for that frame too.
    const isInFlight = check_IsInFlight(self, { kind: QueryKind.Constraint, value: ty });
    if (marked !== null && !isInFlight) {
      self.constraintsMarkedCircular.swapRemoveNumber(marked);
    } else if (marked === null && isInFlight) {
      self.constraintsMarkedCircular.push(ty);
    }
    // The flag waits for the commit. A result that follows from it must too: a task that finds the result has no reason
    // to evaluate the constraint, so it wouldn't come around to it.
    self.task.stopWritingImmediately();
    // The value of an inner evaluation above a `resolutionStart` barrier stays, if one was stored. It gets the flag.
    const known = knownConstraint(self, ty);
    const known2 = known !== null ? known[0] : null;
    const i = self.constraintsOfThisTask.find(ty);
    if (i !== null) self.constraintsOfThisTask.rows.values.room[i] = [self.constraintsOfThisTask.rows.values.room[i][0], true];
    else self.p.constraints.rewrite(self.task, ty, [known2, true], newStored());
    return null;
  }
  if (!(stored instanceof ThrownTaskOpen) && check_IsInFlight(self, { kind: QueryKind.Constraint, value: ty })) {
    // An outer frame of `ty` may give the entry the flag.
    storeConstraint(self, ty, result, cuts, storedHeldBack(stored));
  } else {
    if (!(stored instanceof ThrownTaskOpen)) {
      storeConstraint(self, ty, result, cuts, stored);
    } else {
      if (!(stored instanceof ThrownTaskOpen)) unreachable();
      const raw: u64 = result !== null ? u64(result) + 1n : 0n;
      cacheProvisionally(self, { kind: QueryKind.Constraint, value: ty }, raw);
    }
  }
  return result;
}

/** `computeBaseConstraint`, with `constraintStack` as its `stack`. */
function computeBaseConstraint(self: Checker, t: TypeId): TypeId | null {
  const it = check_Data(self, t).it;
  let types: Lasting<TypeId[]>;
  switch (it.kind) {
    case TypeDataKind.ThisParam:
      // `isThisType`
      return constraintFromTypeParam(self, t);
    case TypeDataKind.TypeParam:
    case TypeDataKind.Marker: {
      const constraint = constraintFromTypeParam(self, t);
      if (constraint === null) return null;
      return nextBaseConstraint(self, constraint);
    }
    case TypeDataKind.Union:
      types = it.value;
      break;
    case TypeDataKind.Intersection:
      types = it.value;
      break;
    case TypeDataKind.IndexedAccess: {
      const { obj, index, undefined_ } = it;
      const template = substituteIndexedMapped(self, obj, index);
      if (template !== null) return nextBaseConstraint(self, template);
      const baseObject = nextBaseConstraint(self, obj);
      const baseIndex = nextBaseConstraint(self, index);
      if (baseObject === null) return null;
      if (baseIndex === null) return null;
      // `t.accessFlags`: read under noUncheckedIndexedAccess, a value from an index
      // signature may be missing.
      const found = indexedAccessFlagged(self, baseObject, baseIndex, undefined_, null);
      if (found === null) return null;
      // The result is resolved in turn. If it's `t` itself, the constraint is circular.
      const found2 = nextBaseConstraint(self, found);
      if (found2 === null) return null;
      return !check_IsDeferred(self, found2) ? found2 : null;
    }
    case TypeDataKind.Keyof: {
      const of = it.value;
      // The keys of a generic mapped type with an `as` clause whose constraint isn't
      // declared with `keyof` are its name type.
      const origin = mappedOrigin(self, of);
      if (origin !== null) {
        const [file, node] = origin;
        if (isGenericMappedType(self, of) && typeNodeIdIsSome(mappedDecl(self, file, node).nameTy)) {
          const modifiersSource = mappedModifiersSource(self, file, node);
          if (!(modifiersSource !== null && modifiersSource[1])) {
            const names = getIndexTypeForMappedType(self, of, 0);
            return nextBaseConstraint(self, names);
          }
        }
      }
      return checkerUnion(self, GET_INDEX_TYPE_EX_TABLE);
    }
    case TypeDataKind.Template: {
      const texts = it.texts;
      const types = it.types;
      const constraints = pinned(roomy<u32>(types.length));
      for (const s of types) {
        const baseConstraint = nextBaseConstraint(self, s);
        if (baseConstraint !== null) constraints.push(baseConstraint);
      }
      return constraints.length === types.length ? templateType(self, texts, constraints.all()) : TYPE_ID_STRING;
    }
    case TypeDataKind.StringMapping: {
      const { what: kind, ty } = it;
      const constraint = nextBaseConstraint(self, ty);
      return constraint !== null && constraint !== ty ? stringMapping(self, kind, constraint) : TYPE_ID_STRING;
    }
    case TypeDataKind.Cond:
      return constraintOfConditional(self, t);
    case TypeDataKind.Substitution: {
      const both = substitutionIntersection(self, it.base, it.constraint);
      return nextBaseConstraint(self, both);
    }
    case TypeDataKind.Tuple: {
      const flags = it.flags;
      const readonly = it.readonly;
      if (flags.some(x => x.and(ELEM_FLAGS_VARIADIC).equals(ELEM_FLAGS_VARIADIC))) {
        // A variadic element is replaced by its constraint only if that consists of arrays and
        // tuples with no variadic element of their own.
        const elems = typeArguments(self, t);
        const newElems = pinned(roomy<u32>(elems.length));
        const count = Math.min(elems.length, flags.length);
        for (let i = 0; i < count; i++) {
          const elem = elems[i];
          const flag = flags[i];
          let newElem: TypeId = elem;
          if (flag.and(ELEM_FLAGS_VARIADIC).equals(ELEM_FLAGS_VARIADIC) && check_Data(self, elem).it.kind === TypeDataKind.TypeParam) {
            const constraint = nextBaseConstraint(self, elem);
            if (
              constraint !== null &&
              constraint !== elem &&
              everyType(self, constraint, (c, n) => isArrayOrTuple(c, n) && !isGenericTupleType(c, n))
            )
              newElem = constraint;
          }
          newElems.push(newElem);
        }
        return distributedTuple(self, newElems.all(), flags, readonly);
      }
      return t;
    }
    default:
      return t;
  }
  const constraints = pinned(roomy<u32>(types.length));
  for (const s of types) {
    const baseConstraint = nextBaseConstraint(self, s);
    if (baseConstraint !== null) constraints.push(baseConstraint);
  }
  if (isSameList<u32>(constraints.all(), types, (x, y) => x === y)) return t;
  const again = check_Data(self, t);
  if (again.it.kind === TypeDataKind.Union) return constraints.length === types.length ? checkerUnion(self, constraints.all()) : null;
  return constraints.length !== 0 ? intersection(self, constraints.all()) : null;
}

/** The property `name` of an object type, an intersection, or the wrapper type of a primitive. */
export function propRef(self: Checker, ty: TypeId, name: SemaAtom): [Pinned<Prop>, MapperId] | null {
  if (self.classMembersByName.isOn && recentMembersOf(self, ty) === null) {
    const answer = propertyOfUnlistedClass(self, ty, name, true);
    if (answer !== undefined) return answer;
  }
  let members: Members;
  if (isIntersection(self, ty)) {
    const members2 = membersForAName(self, ty);
    if (members2 !== null) members = members2;
    else return propertyOfUnlistedIntersection(self, ty, name, true);
  } else {
    const tyMembers = checkerMembers(self, ty);
    if (tyMembers === null) return null;
    members = tyMembers;
  }
  const prop = members.resolved.prop(name);
  if (prop === null) return null;
  if (isTypeOnlyMember(self, ty, name)) return null;
  return [prop, members.mapper];
}

/**
 * The apparent type of an intersection of `members`, some of which are type variables constrained to a tuple or
 * to an intersection with one. `this` in the members of their constraint is the type variable, for which a tuple has
 * no slot, so the type variable itself is the constituent (`constituentsWithThis`). `null` if there's no such type
 * variable, or if `apparent`, where they are replaced by their constraints, reduces to `never`: the reduction doesn't
 * compare the properties of a constraint like `["a"] & { 0: 1 }` in a type variable.
 */
function apparentTypeWithTupleConstraints(
  self: Checker,
  members: Lasting<TypeId[]>,
  apparent: TypeId,
  thisArgument: TypeId,
): TypeId | null {
  let hasTupleConstraint: boolean = false;
  let hasIntersectionConstraint: boolean = false;
  const parts = pinned(roomy<u32>(members.length));
  for (const member of members) {
    const part = typeWithThisArgumentEx(self, member, thisArgument, true);
    const isTupleVariable =
      check_IsDeferred(self, member) &&
      holdsFor(check_Data(self, part), data2 =>
        data2.it.kind === TypeDataKind.Intersection ? hasTuple(self, data2.it.value) : isTuple(self, part),
      );
    hasTupleConstraint ||= isTupleVariable;
    const more = isTupleVariable && isIntersection(self, part);
    hasIntersectionConstraint ||= more;
    parts.push(isTupleVariable ? member : part);
  }
  if (!hasTupleConstraint || (hasIntersectionConstraint && reduced(self, apparent) === TYPE_ID_NEVER)) return null;
  return intersection(self, parts.all());
}

/**
 * `getPropertyOfTypeEx`: true if `ty` is the object type of a module that has `name` only
 * through `export type *`. It's listed among the properties, but a lookup doesn't find it, and
 * nothing substitutes for it.
 */
export function isTypeOnlyMember(self: Checker, ty: TypeId, name: SemaAtom): boolean {
  "use inline";
  return checkerTypes(self).isModuleObject(ty) && isTypeOnlyMemberOfModule(self, ty, name);
}

function isTypeOnlyMemberOfModule(self: Checker, ty: TypeId, name: SemaAtom): boolean {
  "use noinline";
  const it = check_Data(self, ty).it;
  if (it.kind === TypeDataKind.Anon && (it.origin.kind === OriginKind.Module || it.origin.kind === OriginKind.Namespace)) {
    const module =
      it.origin.kind === OriginKind.Module ? it.origin.value : it.origin.kind === OriginKind.Namespace ? it.origin.module : unreachable();
    if (self.files.isTypeOnlyStarExport(module, name)) return true;
  }
  return false;
}

/**
 * `getSymbolOfDeclaration(member)`. A late-bound symbol is identified by the symbol the binder
 * gave the first of its declarations.
 */
export function symbolOfMember(self: Checker, file: FileId, m: MemberId): Sym {
  const own: Decl = { kind: DeclKind.Member, value: m };
  let of: u32;
  let first: Decl;
  if (checkerHir(self, file).members[m].key.kind === PropKeyKind.Computed) {
    const declarations = declarationsOfMember(self, file, own);
    const all = listDeref<[FileId, Decl]>(declarations);
    const decl: [u32, Decl] = all.length > 0 ? all[0] : [file, own];
    of = decl[0];
    first = decl[1];
  } else {
    of = file;
    first = own;
  }
  return self.files.sym(of, checkerBound(self, of).symbolOfDeclaration(first));
}

/**
 * True if `sym` is a member of a class, interface or type literal, or a parameter property, as
 * opposed to an export of a module, namespace or enum.
 */
export function isMemberSymbol(self: Checker, sym: Sym): boolean {
  const valueDeclaration = self.files.valueDeclaration(sym);
  if (
    valueDeclaration !== null &&
    (valueDeclaration[1].kind === DeclKind.Member ||
      valueDeclaration[1].kind === DeclKind.ParameterProperty ||
      valueDeclaration[1].kind === DeclKind.Expando ||
      valueDeclaration[1].kind === DeclKind.ThisProperty)
  )
    return true;
  return false;
}

/** `symbol.Declarations` of a property's symbol. */
export function declarationsOfProperty(self: Checker, sym: Sym): List<[FileId, Decl]> {
  return mergedSymbolOfProperty(self, sym)[2];
}

/** `symbol.ValueDeclaration` of a property's symbol. */
export function valueDeclarationOfProperty(self: Checker, sym: Sym): [FileId, Decl] | null {
  return mergedSymbolOfProperty(self, sym)[1];
}

/**
 * True if `symbol.ValueDeclaration` is an assignment. A property declared after
 * `this.name = value` shares one symbol with it, and determines its type.
 */
export function isDeclaredByAssignment(self: Checker, sym: Sym): boolean {
  "use inline";
  const valueDeclaration = valueDeclarationOfProperty(self, sym);
  if (valueDeclaration !== null && (valueDeclaration[1].kind === DeclKind.Expando || valueDeclaration[1].kind === DeclKind.ThisProperty))
    return true;
  return false;
}

/** The `symbol.Declarations` that are assignments. */
export function assignmentsOfSymbol(self: Checker, sym: Sym): Vec<[FileId, ExprId]> {
  const all = listDeref<[FileId, Decl]>(declarationsOfProperty(self, sym));
  const vec = pinned(new Vec<[u32, u32]>(64));
  for (const [file, decl] of all) {
    const fileId: [FileId, ExprId] | null =
      decl.kind === DeclKind.Expando || decl.kind === DeclKind.ThisProperty ? [file, decl.value] : null;
    if (fileId === null) continue;
    vec.push(fileId);
  }
  return vec.moved();
}

/**
 * The `assignmentsOfSymbol` that are calls, like `Object.defineProperty(f, "name", descriptor)`. One name may be
 * assigned to at thousands of places, and each of them asks.
 */
function callsAmongAssignmentsOfSymbol(self: Checker, sym: Sym): Vec<[FileId, ExprId]> {
  const declarations = declarationsOfProperty(self, sym);
  let permanent: Sym | null = null;
  if (declarations.kind === ListKind.Permanent) {
    const declarationsPermanent = declarations.value;
    if (declarationsPermanent.length > 4) permanent = sym;
  }
  const permanent2 = permanent;
  if (permanent2 !== null) {
    const fileIds = self.callsAmongAssignments.get(permanent2);
    if (fileIds !== null) return fileIds.clone();
  }
  const all = listDeref<[FileId, Decl]>(declarations);
  const calls = pinned(new Vec<[u32, u32]>(64));
  for (const [file, decl] of all) {
    let fileId: [FileId, ExprId] | null;
    if (decl.kind === DeclKind.Expando && checkerHir(self, file).exprs[decl.value].kind.kind === ExprKindTag.Call) {
      fileId = [file, decl.value];
    } else if (decl.kind === DeclKind.ThisProperty && checkerHir(self, file).exprs[decl.value].kind.kind === ExprKindTag.Call) {
      fileId = [file, decl.value];
    } else {
      fileId = null;
    }
    if (fileId === null) continue;
    calls.push(fileId);
  }
  if (permanent2 !== null) self.callsAmongAssignments.insert(permanent2, calls.clone());
  return calls.moved();
}

/** The `symbol.Declarations` that are members of classes, interfaces and type literals. */
export function membersOfSymbol(self: Checker, sym: Sym): Vec<[FileId, MemberId]> {
  return membersAmong(listDeref(declarationsOfProperty(self, sym)));
}

/** `symbol.Flags` of a property's symbol. */
export function flagsOfProperty(self: Checker, sym: Sym): SymFlags {
  return mergedSymbolOfProperty(self, sym)[0];
}

/** `prop.ValueDeclaration` */
export function valueDeclarationOfProp(self: Checker, prop: Pinned<Prop>): [FileId, Decl] | null {
  const source = prop.source;
  if (source.kind === PropSourceKind.Symbol) {
    const sym = source.value;
    return self.files.valueDeclaration(sym);
  }
  if (source.kind === PropSourceKind.Literal) {
    const file = source.first;
    return [file, { kind: DeclKind.Property, value: source.second }];
  }
  const declaration = valueDeclaration(prop);
  if (declaration === null) return null;
  if (declaration.kind === PropSourceKind.Symbol) {
    const sym = declaration.value;
    return self.files.valueDeclaration(sym);
  }
  if (declaration.kind === PropSourceKind.Literal) {
    const file = declaration.first;
    return [file, { kind: DeclKind.Property, value: declaration.second }];
  }
  return null;
}

/**
 * `ValueDeclaration`: the source that locates the declaration of `prop`. `null` if it's
 * synthesized, or if it represents properties of the members of an intersection that are
 * declared in several places (`createUnionOrIntersectionProperty`), not counting synthesized
 * ones.
 */
export function valueDeclaration(prop: Pinned<Prop>): PropSource | null {
  const source = prop.source;
  switch (source.kind) {
    case PropSourceKind.Type:
      // `addMemberForKeyTypeWorker` links `Declarations` to a mapped property, never a `ValueDeclaration`.
      return null;
    case PropSourceKind.Mapped:
      return null;
    case PropSourceKind.Copy:
      if (!source.third) return null;
      if (source.third as boolean) {
        const of = source.second;
        let found: PropSource | null = null;
        for (const item of of) {
          const declaration = valueDeclaration(item);
          if (declaration !== null) {
            found = declaration;
            break;
          }
        }
        return found;
      }
      break;
    case PropSourceKind.ReverseMapped:
      return null;
    case PropSourceKind.Intersected: {
      const parts = source.second;
      const prop = propWithSharedValueDeclaration(parts);
      if (prop === null) return null;
      return valueDeclaration(prop);
    }
  }
  return source;
}

/**
 * `createUnionOrIntersectionProperty`: the first of `props` that has the `ValueDeclaration` of
 * the property combined from them. `null` if none has one, or they have different ones.
 */
export function propWithSharedValueDeclaration(props: Lasting<Pinned<Prop>[]>): Pinned<Prop> | null {
  let left = props;
  let first: Pinned<Prop> | null = null;
  for (;;) {
    const left2 = left;
    if (left2.length === 0) break;
    left = subarray(left2, 1);
    const prop = left2[0];
    if (valueDeclaration(prop) === null) continue;
    first = prop;
    break;
  }
  if (first === null) return null;
  let holds: boolean = true;
  for (;;) {
    const left2 = left;
    if (left2.length === 0) break;
    left = subarray(left2, 1);
    const prop = left2[0];
    if (valueDeclaration(prop) === null) continue;
    const declaration = valueDeclaration(prop);
    const propSource = valueDeclaration(first);
    if (
      !(declaration === null || propSource === null
        ? declaration === null && propSource === null
        : equalsPropSource(declaration, propSource))
    ) {
      holds = false;
      break;
    }
  }
  return holds ? first : null;
}

/**
 * `getDeclarationModifierFlagsFromSymbol` and `isReadonlySymbol` for a property created by
 * `createUnionOrIntersectionProperty`. If it has a `ValueDeclaration`, that declaration's modifiers count, not the
 * constituents'. A mapped type's property has none.
 */
export function setModifiersOfValueDeclaration(self: Checker, prop: Pinned<Prop>): void {
  if (valueDeclaration(prop) === null) return;
  const modifiers = getDeclarationModifierFlagsFromSymbolEx(self, prop, false);
  if ((modifiers & FLAGS_PRIVATE) !== 0) prop.flags = (prop.flags | PROP_FLAGS_PRIVATE) >>> 0;
  else prop.flags = (prop.flags & ~PROP_FLAGS_PRIVATE) >>> 0;
  if ((modifiers & FLAGS_PROTECTED) !== 0) prop.flags = (prop.flags | PROP_FLAGS_PROTECTED) >>> 0;
  else prop.flags = (prop.flags & ~PROP_FLAGS_PROTECTED) >>> 0;
  // The modifier only counts on a `SymbolFlagsProperty`.
  if ((modifiers & FLAGS_READONLY) !== 0 && (prop.flags & PROP_FLAGS_ACCESSOR) === 0) prop.flags = (prop.flags | PROP_FLAGS_READONLY) >>> 0;
}

/**
 * The source of a property of type `ty` that has the `Declarations` of the properties `of`,
 * concatenated.
 * With `preservesValueDeclaration` it also has the `ValueDeclaration` and `Parent` of the
 * first one (`createSymbolWithType`, and where `getSpreadSymbol` returns the symbol itself),
 * not just the `Declarations` (the symbols `getSpreadSymbol` and `getSpreadType` recreate).
 */
export function copyOf(ty: TypeId, of: Lasting<Pinned<Prop>[]>, preservesValueDeclaration: boolean): PropSource {
  const declared = pinned(declaredProperties(of));
  if (declared.length === 0) return { kind: PropSourceKind.Type, value: ty };
  const hasValueDeclaration = preservesValueDeclaration && valueDeclaration(of[0]) !== null;
  const declared2 = arenaBoxFromIterIn(declared);
  return { kind: PropSourceKind.Copy, first: ty, second: declared2, third: hasValueDeclaration };
}

/**
 * The symbols whose `Declarations` the properties `of` have, concatenated. None of them is
 * synthesized, a copy, `Intersected` or `Mapped`.
 */
export function declaredProperties(of: Lasting<Pinned<Prop>[]>): Vec<Pinned<Prop>> {
  "use inline";
  const declared = pinned(new Vec<Pinned<Prop>>(64));
  for (const item of of) addDeclared(item, declared);
  return declared.moved();
}

function addDeclared(prop: Pinned<Prop>, declared: Pinned<Vec<Pinned<Prop>>>): void {
  const source = prop.source;
  let parts: Lasting<Pinned<Prop>[]>;
  switch (source.kind) {
    case PropSourceKind.Type:
      return;
    case PropSourceKind.Copy: {
      const sourceParts = source.second;
      parts = sourceParts;
      break;
    }
    case PropSourceKind.Intersected: {
      const sourceParts = source.second;
      parts = sourceParts;
      break;
    }
    case PropSourceKind.ReverseMapped: {
      const sourceParts = source.second;
      parts = sourceParts;
      break;
    }
    case PropSourceKind.Mapped: {
      const declaring = prop.declaredByModifiersProperty();
      for (const item of declaring) declared.push(item.cloneIn());
      return;
    }
    default: {
      const base = pinned(prop.cloneIn());
      declared.push(new Prop(base.name, base.flags, base.source, MAPPER_ID_IDENTITY, base.nameType));
      return;
    }
  }
  for (const part of parts) addDeclared(part, declared);
}

/**
 * The symbol of `literalProp`, an object literal member or JSX attribute, with the type `ty`. For
 * when the member is checked differently from how `typeOfLiteralProp` checks it.
 */
export function literalMemberOfType(file: FileId, literalProp: PropId, name: SemaAtom, ty: TypeId): Prop {
  "use inline";
  const prop = pinned(
    new Prop(
      name,
      /* flags */ 0,
      { kind: PropSourceKind.Literal, first: file, second: literalProp },
      MAPPER_ID_IDENTITY,
      /* nameType */ TYPE_ID_BLANK,
    ),
  );
  prop.source = copyOf(ty, [prop], true);
  return prop.moved();
}

/** True if `ty` is an intersection that reduces to `never`. */
export function isNeverIntersection(self: Checker, ty: TypeId): boolean {
  "use inline";
  return isIntersection(self, ty) && isEmptyIntersection(self, ty);
}

/** `isNeverIntersection` for an intersection. */
function isEmptyIntersection(self: Checker, ty: TypeId): boolean {
  "use inline";
  const known = self.p.neverIntersections.get(self.task, ty);
  if (known !== null) return known;
  return examineIntersection(self, ty);
}

function examineIntersection(self: Checker, ty: TypeId): boolean {
  "use noinline";
  // `ObjectFlagsIsNeverIntersectionComputed` is set before the properties are examined, so a recursive query gets `false`.
  const inProgress = self.neverInProgress;
  const all = inProgress.all();
  const at = positionFrom(0, all.length, i => all[i] === ty);
  if (at !== null) {
    // `neverInProgressFrom` only has an entry for the first occurrence of each type.
    let count = 0;
    for (let item = 0; item < at; item++) {
      const inProgressItem = inProgress.room[item];
      if (!!subarray(inProgress.room, 0, item).includes(inProgressItem)) continue;
      count++;
    }
    closeCycleAbove(self, self.neverInProgressFrom.room[count]);
    return false;
  }
  const beganAt = self.work;
  const scope = beginScope(self);
  self.neverInProgress.push(ty);
  self.neverInProgressFrom.push(self.stack.length);
  // `getPropertiesOfUnionOrIntersectionType` requests each member's properties. For an
  // instantiable member that goes through `getReducedApparentType`, so its base constraint is
  // resolved here, along with any errors and cycles that causes.
  const listedNow = pinned(new Vec<u32>(64));
  const unionsNow = pinned(new Vec<u32>(64));
  const tyData = check_Data(self, ty);
  if (tyData.it.kind === TypeDataKind.Intersection) {
    const members = tyData.it.value;
    let hasUnion: boolean = false;
    for (const member of members) {
      if (isInstantiable(self, member)) {
        const apparent = apparentType(self, member);
        const more = isUnion(self, apparent);
        hasUnion ||= more;
      }
    }
    // A union's properties are created when they're listed, each with the types of the properties it combines,
    // whether or not another member has the name. The members are listed in order, and each name is immediately
    // looked up in all of them. So in `Partial<T> & T`, and in `{ a: 1 } & T & Partial<T>`, the mapped type has
    // its (still empty) members in place while the constraint of `T` is listed.
    if (hasUnion) {
      const all = members;
      const apparent = pinned(new Vec<u32>(64));
      apparent.reserve(all.length);
      for (const item of all) {
        apparent.push(apparentType(self, item));
      }
      const checked = pinned(HashSet.default2<SemaAtom, typeof OfU32>(OfU32));
      let hasResolvedTheOthers: boolean = false;
      for (const current of apparent.all()) {
        const listed = isUnion(self, current) ? unionAsObject(self, current) : current;
        const currentMembers = checkerMembers(self, listed);
        if (currentMembers === null) continue;
        const props = currentMembers.resolved.shape.props;
        // FOR SPEED. Thousands of intersections have the same few unions among their constraints.
        const all = apparent.all();
        let found: boolean = true;
        for (const item of all) {
          let isUnion2 = !isUnion(self, item);
          if (!isUnion2) {
            isUnion2 = self.listedInUnions.has([listed, item]);
          }
          if (!isUnion2) {
            found = false;
            break;
          }
        }
        listedNow.push(listed);
        if (!hasResolvedTheOthers && props.length !== 0) {
          hasResolvedTheOthers = true;
          for (const other of apparent.all()) {
            if (!isUnion(self, other)) checkerMembers(self, other);
          }
        }
        if (found) continue;
        for (const prop of props) {
          if (!checked.insert(prop.name)) continue;
          for (const other of apparent.all()) {
            if (isUnion(self, other)) unionProperty(self, other, prop.name);
          }
        }
      }
      for (const item of apparent.all()) {
        if (!isUnion(self, item)) continue;
        unionsNow.push(item);
      }
    }
  }
  // `isNeverReducedProperty`
  let isNever = hasPropertyInSeveralMembers(self, ty);
  if (isNever) {
    switch (mayHaveNeverReducedProperty(self, ty, false)) {
      case NeverReduced.No:
        isNever = false;
        break;
      case NeverReduced.Yes:
        isNever = true;
        break;
      default:
        isNever = whyNeverIntersection(self, ty) !== null;
        break;
    }
  }
  self.neverInProgress.length > 0 ? self.neverInProgress.pop() : null;
  self.neverInProgressFrom.length > 0 ? self.neverInProgressFrom.pop() : null;
  const result = endScopeByCounters(self, scope);
  if (!(result instanceof ThrownTaskOpen)) {
    const stored: Stored = result as u64;
    // Every property that was requested is stored.
    for (const listed of listedNow.all()) {
      for (const item of unionsNow.all()) {
        self.listedInUnions.insert([listed, item]);
      }
    }
    return self.p.neverIntersections.insert(self.task, ty, isNever, stored);
  }
  if (result instanceof ThrownTaskOpen && !hasMemberWithThisType(self, ty)) {
    // `ObjectFlagsIsNeverIntersectionComputed` stays set.
    const stored: Stored | null = storedInCycleSince(self, beganAt);
    if (stored !== null) return self.p.neverIntersections.insert(self.task, ty, isNever, stored);
    return isNever;
  }
  return isNever;
}

/**
 * `getReducedType(getApparentType(ty))` for an intersection `ty` whose properties
 * `getReducedType(ty)` is examining. `getApparentTypeOfIntersectionType` passes `ty` to its
 * classes, interfaces and tuples as the `this` argument and takes the apparent type of the
 * other members. If that changes a member, the result is a different intersection with its own
 * `ObjectFlagsIsNeverIntersectionComputed`. Its properties are created, which requests the
 * types of the properties that several members have once more. In any other state those all
 * have their types already, which is why one type represents both intersections here.
 */
export function reduceApparentTypeOfIntersectionInProgress(self: Checker, ty: TypeId): void {
  "use cold";
  const all = self.neverInProgress.all();
  let count = 0;
  for (const item of all) {
    if (item !== ty) continue;
    count++;
  }
  if (count !== 1) return;
  const tyData = check_Data(self, ty);
  if (tyData.it.kind !== TypeDataKind.Intersection) return;
  const parts = tyData.it.value;
  const isAnotherType = hasMemberWithThisType(self, ty) || parts.some(x => apparentType(self, x) !== x);
  if (!isAnotherType) return;
  // With a member whose apparent type is a union, like `U extends A | B`, the result is a union of intersections.
  // Each is reduced when the union is, and none of them lists the properties of `A | B`.
  const hasUnion = parts.some(x => {
    const apparent = apparentType(self, x);
    return isUnion(self, apparent);
  });
  if (hasUnion) return;
  self.neverInProgress.push(ty);
  if (hasPropertyInSeveralMembers(self, ty)) mayHaveNeverReducedProperty(self, ty, true);
  if (self.neverInProgress.length > 0) self.neverInProgress.pop();
}

/**
 * `getPropertiesOfUnionOrIntersectionType(ty)` for an intersection `ty` whose properties
 * `getReducedType(ty)` is examining. `resolvedProperties` isn't set yet and the property being
 * created isn't in `propertyCache`, so `createUnionOrIntersectionProperty` requests the types
 * of the symbols it combines once more.
 */
export function createPropertiesOfIntersectionInProgress(self: Checker, ty: TypeId): void {
  "use cold";
  const all = self.neverInProgress.all();
  let count = 0;
  for (const item of all) {
    if (item !== ty) continue;
    count++;
  }
  if (count !== 1) return;
  self.neverInProgress.push(ty);
  if (hasPropertyInSeveralMembers(self, ty)) mayHaveNeverReducedProperty(self, ty, false);
  if (self.neverInProgress.length > 0) self.neverInProgress.pop();
}

/**
 * FOR SPEED: true if two members of the intersection `ty` may have a property with the same
 * name. If not, every property of `ty` comes from one member (`singleProp` of
 * `createUnionOrIntersectionProperty`), and `isNeverReducedProperty` is false for all of them.
 * This is decided without building the shape of `ty` or, in `T & {}`, the base constraint of
 * `T`. Most intersections with a type parameter never need them, and every task would compute
 * them separately.
 */
function hasPropertyInSeveralMembers(self: Checker, ty: TypeId): boolean {
  const tyData = check_Data(self, ty);
  if (tyData.it.kind !== TypeDataKind.Intersection) return false;
  const parts = tyData.it.value;
  // `keyof T & keyof U & string`: the apparent type of each is `String`, `Number`, `Symbol`
  // .. or a union of them (`getApparentType`). Two kinds of primitive reduce to `never` when
  // the intersection is created, so the remaining members share a wrapper type, and a
  // property of that wrapper combined with the same property on the other side isn't `never`.
  const isWrapperLike = STRING_LIKE | NUMBER_LIKE | BIGINT_LIKE | BOOLEAN_LIKE | ES_SYMBOL_LIKE | INDEX;
  if (parts.every(x => (checkerFlags(self, x) & isWrapperLike) !== 0)) return false;
  // The members that have properties. FOR SPEED, there's no set of all the names, since each
  // member has its own index.
  const seen = pinned(new Vec<Members>(64));
  const unions = pinned(new Vec<u32>(64));
  const all = parts;
  let count = 0;
  for (const item of all) {
    if (!check_IsDeferred(self, item)) continue;
    count++;
  }
  // Members whose apparent type needs no resolution come first.
  const all2: Lasting<boolean[]> = [false, true];
  for (const isDeferred of all2) {
    // One member is left, and the others have no property for it to share.
    if (isDeferred && count === 1 && seen.length === 0) return false;
    for (const part of parts) {
      if (check_IsDeferred(self, part) !== isDeferred) continue;
      const part2 = apparentType(self, part);
      if (isUnion(self, part2)) {
        unions.push(part2);
      } else {
        const members = membersForReduction(self, part2, ty);
        if (members !== null && members.resolved.shape.props.length !== 0) {
          if (seen.all().some(x => members.resolved.sharesANameWith(x.resolved))) return true;
          seen.push(members);
        }
      }
    }
  }
  if (unions.length === 0) return false;
  if (unions.length === 1) {
    const union = unions.room[0];
    return seen.all().some(x => {
      return x.resolved.shape.props.some(x => unionProperty(self, union, x.name) !== null);
    });
  }
  return true;
}

/**
 * FOR SPEED: decides whether `isNeverReducedProperty` is true for some property of the intersection `ty`. It looks
 * at the properties that two members share, read the way `buildIntersectionShape` reads them, without building
 * the shape. Most intersections are never queried for anything else, and a shape has a copy of every property of
 * every member. The product of two unions of 170 object types with a discriminant is 28,900 intersections, nearly
 * all empty.
 *
 * `isDiscriminantWithNeverType` needs a property that some member X has without `?`, with
 * `CheckFlagsNonUniformAndLiteral`. If for every other member with that property its type and X's are the same, or
 * neither is a literal type, then no type is a literal type, or X's is one and all are the same.
 * `isConflictingPrivateProperty` needs a property that is private in some member.
 *
 * `getReducedType` creates every property of `ty` first, and `createUnionOrIntersectionProperty` resolves the
 * types of all the symbols that it combines, in `compareProperties` or in its last loop. One of them may be in the
 * middle of being resolved: ``class C { x? = `${this}` as const }``. So no pair is skipped, and the search doesn't
 * stop at the first pair that decides the answer, not even when nothing is in progress. The result is stored, and
 * a member whose resolution starts later and needs this reduction would read it, whereas tsgo would have started
 * that resolution from here and closed the cycle in the reduction of the apparent type:
 * `f(null! as C & { x?: 1 }); class C { x? = { a: f(null! as C & { x?: 1 }) } }`
 *
 * `isApparent` means this is for `getApparentType(ty)`, in whose classes `this` is `ty`. In the classes of `ty`
 * itself, `this` is the class (`resolveTypeReferenceMembers`), so `p?: this["z"]` of `C` requests `C["z"]` first
 * and `ty["z"]` in the reduction of the apparent type.
 */
function mayHaveNeverReducedProperty(self: Checker, ty: TypeId, isApparent: boolean): NeverReduced {
  const tyData = check_Data(self, ty);
  if (tyData.it.kind !== TypeDataKind.Intersection) return NeverReduced.No;
  const parts = tyData.it.value;
  const all = pinned(new Vec<Members>(64));
  for (const constituent of parts) {
    const part = apparentType(self, constituent);
    // `getPropertiesOfType(current)` lists the properties of a constraint that is a union, and so creates them all.
    const part2 = isUnion(self, part) ? unionAsObject(self, part) : part;
    const members = check_IsDeferred(self, constituent)
      ? membersOfApparentType(self, constituent, part2)
      : isApparent
        ? membersWithThis(self, part2, ty)
        : membersForReduction(self, part2, ty);
    if (members !== null) all.push(members);
  }
  // The names in the order of `getPropertiesOfUnionOrIntersectionType`, and for each the members
  // in order. `createUnionOrIntersectionProperty` compares every symbol with the first
  // (`singleProp`, `firstType`), so the cost is linear in the number of members:
  // `JSX.IntrinsicElements[keyof JSX.IntrinsicElements]` in a parameter has hundreds.
  let needsShape: boolean = false;
  // The types of the symbols of each property that may be a discriminant of type `never`, in the order of the properties.
  const discriminants = pinned(new Vec<[Pinned<Vec<u32>>, u32 | null]>(64));
  // Whether the members are the same as in `ty`'s shape, where each has `ty` as `this`
  // (`membersOfConstituent`). Computed lazily.
  let isShapeOfWhole: boolean | null = isApparent ? true : null;
  // Replaces `propSet` of `combineProps` once it has `LONG_PROP_LIST` entries. It gets those entries and all
  // later ones.
  const longPropSet = pinned(HashSet.default2<PropOfConstituent, typeof OfPropOfConstituent>(OfPropOfConstituent));
  const examine = (c: Checker, prop: Pinned<Prop>, combined: Combined, scope: Scope | null): void => {
    // `prop` is the first property with a name. `combined` and `scope` are what `combineProps` returned for it.
    const { types, some, every, isNonUniform, hasLiteral, hasNonMemberSymbol } = combined;
    if (scope === null) return;
    // `createUnionOrIntersectionProperty` resolves the type of a property made of two
    // symbols immediately, and defers it for more than two (`CheckFlagsDeferredType`).
    let resolvedType: TypeId | null = null;
    let isNew: boolean = false;
    if (types.length === 2) {
      if (isShapeOfWhole === null) {
        const found = parts.every(item => {
          const part = apparentType(c, item);
          return (
            check_IsDeferred(c, item) ||
            isUnion(c, part) ||
            (check_Data(c, part).it.kind !== TypeDataKind.Tuple && typeWithThisArgument(c, part, ty) === part)
          );
        });
        isShapeOfWhole = found;
      }
      const isWholeShape = isShapeOfWhole!;
      const known = isWholeShape ? c.p.intersectedProps.get(c.task, [ty, prop.name]) : null;
      isNew = isWholeShape && known === null;
      resolvedType = known ?? intersection(c, types.all());
    }
    const endScope = endScopeByCounters(c, scope);
    if (!(endScope instanceof ThrownTaskOpen) && resolvedType !== null && isNew) {
      c.p.intersectedProps.insert(c.task, [ty, prop.name], resolvedType, endScope);
    }
    const mayBeDiscriminant = (every & PROP_FLAGS_OPTIONAL) === 0 && isNonUniform && hasLiteral;
    if ((some & PROP_FLAGS_PRIVATE) !== 0 || (mayBeDiscriminant && hasNonMemberSymbol)) {
      needsShape = true;
      return;
    }
    if (mayBeDiscriminant) {
      discriminants.push([pinned(vecCopied<u32>(types.all())), resolvedType]);
      return;
    }
  };
  // FOR SPEED, a name that no later member has is skipped, since there's nothing to combine it with.
  const holders = pinned(new Vec<[Members, Pinned<Prop>]>(160));
  const types = pinned(new Vec<u32>(64));
  if (all.length > FEW) {
    const names = SharedNames.of(all.all());
    noteNamesOfConstituents(self, ty, names);
    // Taken out of the checker while in use. See check/sibling_intersections.rs.
    const mayReuse = mayReuseForSiblings(self);
    let siblingIntersections: Pinned<SiblingIntersections> | null;
    if (mayReuse) {
      const old = self.siblingIntersections;
      self.siblingIntersections = null as Pinned<SiblingIntersections> | null;
      siblingIntersections = old;
    } else {
      siblingIntersections = null;
    }
    let memo = siblingIntersections;
    const numbers = memo !== null ? pinned(memo.numbersOf(all.all())) : pinned(new Vec<u32>());
    let start: usize = 0;
    for (const end of names.ends.all()) {
      const nameHolders = subarray(names.holders.room, start, end);
      start = end;
      if (nameHolders.length <= 1) continue;
      holders.length = 0;
      for (let i = 1; i < nameHolders.length; i++) {
        const nameHolder = nameHolders[i];
        const member = all.room[nameHolder[0]];
        holders.push([member, member.resolved.shape.props[nameHolder[1]]]);
      }
      const x = nameHolders[0];
      const member = all.room[x[0]];
      const first = member.resolved.shape.props[x[1]];
      if (memo !== null && !areFactsUsable(self, memo)) memo = null as Pinned<SiblingIntersections> | null;
      const facts: Pinned<FactsOfName> | null = memo !== null ? FactsOfName.new(memo, numbers.all(), nameHolders) : null;
      const [combined, scope] = combineProps(self, [member, first], holders.all(), longPropSet, types, facts);
      examine(self, first, combined, scope);
    }
    if (memo !== null) self.siblingIntersections = memo;
  } else {
    const seen = pinned(HashSet.default2<SemaAtom, typeof OfU32>(OfU32));
    // The positions of a member's properties that need to be examined.
    const shared = pinned(new Vec<u64>(64));
    const memberss = all.all();
    for (let at = 0; at < memberss.length; at++) {
      const member = memberss[at];
      const rest = subarray(all.room, at + 1, all.length);
      const props = member.resolved.shape.props;
      positionSetReset(shared, props.length);
      addPositionsOfSharedNames(member, rest, shared);
      const sharedAll = shared.all();
      for (let part = 0; part < sharedAll.length; part++) {
        const word = sharedAll[part];
        const iterator: Pinned<BitsOfWord> = new BitsOfWord(word);
        for (let next: usize | null = iterator.next(); next !== null; next = iterator.next()) {
          const position = part * 64 + next;
          const prop = props[position];
          // With two members, only the first gets here, and all its names are new.
          if (all.length > 2 && !seen.insert(prop.name)) continue;
          holders.length = 0;
          for (const later of rest) {
            const other = later.resolved.prop(prop.name);
            if (other !== null) holders.push([later, other]);
          }
          const [combined, scope] = combineProps(self, [member, prop], holders.all(), longPropSet, types, null);
          examine(self, prop, combined, scope);
        }
      }
    }
  }
  if (needsShape) return NeverReduced.NeedsShape;
  // `isDiscriminantWithNeverType`, as in `whyNeverIntersection`.
  const discriminantsAll = discriminants.all();
  for (const [types, resolvedType] of discriminantsAll) {
    const all = types.all();
    if (
      !all.some(x => typeIdIsNever(x) && x !== TYPE_ID_UNIQUE_LITERAL) &&
      typeIdIsNever(resolvedType !== null ? resolvedType : intersection(self, types.all()))
    )
      return NeverReduced.Yes;
  }
  return NeverReduced.No;
}

/**
 * `isInstantiation && compareProperties(singleProp, prop, compareTypesEqual)`: true if `prop` is an instantiation of
 * the same symbol as `single` and has the same type. `typeOfSingle` is `null` if `prop` is `single`.
 */
function isMergedInstantiation(given: [Pinned<Prop>, TypeId | null], given2: [Pinned<Prop>, TypeId]): boolean {
  const [single, typeOfSingle] = given;
  const [prop, ty] = given2;
  const holds = typeOfSingle === ty && single.source.kind === PropSourceKind.Symbol;
  return holds && equalsPropSource(single.source, prop.source) && ((single.flags ^ prop.flags) & ~PROP_FLAGS_OF_INHERITANCE) === 0;
}

/**
 * The part of `createUnionOrIntersectionProperty` that looks at each symbol. `prop` is the first property with a
 * name, and belongs to `member`. `holders` has the later members that have the name, each with its property.
 * `longPropSet` and `types` are scratch space. `facts` covers `prop`, then the properties in `holders`. See
 * check/sibling_intersections.rs.
 *
 * Also returns the scope it begins before it requests the first type, or `null` if there's only one symbol.
 */
function combineProps(
  self: Checker,
  given: [Members, Pinned<Prop>],
  holders: Lasting<[Members, Pinned<Prop>][]>,
  longPropSet: Pinned<HashSet<PropOfConstituent, typeof OfPropOfConstituent>>,
  types: Pinned<Vec<TypeId>>,
  facts: Pinned<FactsOfName> | null,
): [Combined, Scope | null] {
  const [member, prop] = given;
  // The properties `buildIntersectionShape` ignores when it decides whether the property is optional.
  // `singleProp` is `prop`, instantiated. With the identity mapper that's `prop` itself.
  let singleInstantiation: PropInstantiation | null = null;
  let typeOfSingle: TypeId | null = null;
  let some: PropFlags = prop.flags;
  let every: PropFlags = prop.flags;
  let isNonUniform: boolean = false;
  let hasLiteral: boolean = false;
  types.length = 0;
  const source = prop.source;
  let hasNonMemberSymbol: boolean = source.kind === PropSourceKind.Symbol && !isMemberSymbol(self, source.value);
  // `propSet`: a symbol that several members have is considered once.
  const propSet = pinned(new Vec<PropOfConstituent>(64));
  longPropSet.places.clear();
  longPropSet.all.length = 0;
  let scope: Scope | null = null;
  const count = holders.length;
  for (let i = 0; i < count; i++) {
    const nth = 1 + i;
    const [later, other] = holders[i];
    // The same property under the same mapper is the same property, whatever the mapper
    // turns it into.
    if (prop === other && member.mapper === later.mapper) continue;
    if (isSameUninstantiatedMember(self, prop, other)) continue;
    // FOR SPEED, neither is copied for the comparison, because a union's property contains a property of each
    // constituent.
    const instantiation = instantiationOfPropWithFacts(self, facts, nth, other, later.mapper);
    if (singleInstantiation === null && member.mapper !== MAPPER_ID_IDENTITY) {
      singleInstantiation = instantiationOfPropWithFacts(self, facts, 0, prop, member.mapper);
    }
    // The same property reached through two paths.
    const isSame =
      singleInstantiation !== null
        ? propInstantiationYieldsSamePropAs(instantiation, other, singleInstantiation, prop)
        : propInstantiationMakes(instantiation, prop, other);
    if (isSame) continue;
    let firstType: TypeId;
    if (typeOfSingle !== null) {
      firstType = typeOfSingle;
    } else {
      scope = beginScope(self);
      const first = typeOfPropWithFacts(self, facts, 0, prop, singleInstantiation);
      hasLiteral = first.isLiteral;
      typeOfSingle = first.ty;
      types.push(first.ty);
      firstType = first.ty;
    }
    const laterSymbol: PropOfConstituent = new PropOfConstituent(other, later.mapper);
    if (facts !== null) {
      if (!facts.addSymbol(nth, laterSymbol)) continue;
    } else if (propSet.length < LONG_PROP_LIST) {
      if (propSet.all().some(other => other.eq(laterSymbol))) continue;
      propSet.push(laterSymbol);
    } else {
      if (longPropSet.all.length === 0) {
        for (const value of propSet.all()) longPropSet.insert(value);
      }
      if (!longPropSet.insert(laterSymbol)) continue;
    }
    const otherInstantiation = later.mapper !== MAPPER_ID_IDENTITY ? instantiation : null;
    const second = typeOfPropWithFacts(self, facts, nth, other, otherInstantiation);
    if (isMergedInstantiation([prop, firstType], [other, second.ty])) continue;
    types.push(second.ty);
    const source = other.source;
    const x = source.kind === PropSourceKind.Symbol && !isMemberSymbol(self, source.value);
    hasNonMemberSymbol ||= x;
    some = (some | other.flags) >>> 0;
    every = (every & other.flags) >>> 0;
    isNonUniform ||= second.ty !== firstType;
    hasLiteral ||= second.isLiteral;
  }
  const combined = new Combined(types, some, every, isNonUniform, hasLiteral, hasNonMemberSymbol);
  return [combined, scope];
}

/**
 * True if `this` is an intersection that `getApparentTypeOfIntersectionType` passes to one of its members as the `this`
 * argument.
 */
function hasMemberWithThisType(self: Checker, this_: TypeId): boolean {
  const data2 = check_Data(self, this_);
  if (data2.it.kind !== TypeDataKind.Intersection) return false;
  const parts = data2.it.value;
  return parts.some(x => {
    return check_Data(self, x).it.kind === TypeDataKind.Tuple || typeWithThisArgument(self, x, this_) !== x;
  });
}

/** True for an intersection, or a type with `ObjectFlagsContainsIntersections`. */
export function mayBeReduced(self: Checker, ty: TypeId): boolean {
  const flags = checkerTypes(self).objectFlags(ty);
  return (flags & OBJECT_FLAGS_MAY_BE_REDUCED) !== 0;
}

/** `ty` without the intersections that reduce to `never`. */
export function reduced(self: Checker, ty: TypeId): TypeId {
  "use inline";
  if (mayBeReduced(self, ty)) return reducedMembers(self, ty);
  return ty;
}

/** `reduced` for an intersection or a union with one among its members. */
function reducedMembers(self: Checker, ty: TypeId): TypeId {
  const get2 = self.p.neverIntersections.get(self.task, ty);
  if (get2 !== null && get2) return TYPE_ID_NEVER;
  if (get2 !== null && !get2) return ty;
  const it = check_Data(self, ty).it;
  if (it.kind === TypeDataKind.Intersection && examineIntersection(self, ty)) return TYPE_ID_NEVER;
  if (it.kind === TypeDataKind.Union) {
    const members = it.value;
    return reducedUnion(self, ty, members);
  }
  return ty;
}

function reducedUnion(self: Checker, ty: TypeId, members: Lasting<TypeId[]>): TypeId {
  "use noinline";
  const known = self.reducedUnions.get2(ty);
  if (known !== null) return known;
  const before = nonCacheableMark(self);
  // The first intersection computes the facts, the second finds that recomputing them leaves no trace,
  // and only the third saves work.
  let found: u32 | null = null;
  let count = 0;
  for (const member of members) {
    const it = check_Data(self, member).it;
    if (!(it.kind === TypeDataKind.Intersection && it.value.length > FEW)) continue;
    if (!(count++ >= 2)) continue;
    found = member;
    break;
  }
  const hasThree = found !== null;
  const facts: Pinned<SiblingIntersections> | null = hasThree ? factsForSiblings(self) : null;
  const outer = self.siblingIntersections;
  self.siblingIntersections = facts;
  // `getReducedUnionType` builds a union of the remaining members. Unlike `filterType`, it drops the
  // origin, so `A | (X & Y)` is printed as the members of the alias `A`.
  const kept = pinned(new Vec<u32>(64));
  for (const member of members) if (!isNeverIntersection(self, member)) kept.push(member);
  const reduced = kept.length === members.length ? ty : checkerUnion(self, kept.all());
  self.siblingIntersections = outer;
  // A member that's being reduced counts as not `never` for now, and doesn't change any counter.
  const cacheableMark = nonCacheableMark(self);
  if (cacheableMark[0] === before[0] && cacheableMark[1] === before[1] && !members.some(x => self.neverInProgress.all().includes(x)))
    self.reducedUnions.insert(ty, reduced);
  return reduced;
}

/** The type of `ty.name`. `null` if there's no such property. */
export function typeOfProperty(self: Checker, ty: TypeId, name: SemaAtom): TypeId | null {
  "use inline";
  const typeId = propertyType(self, ty, ty, name, Access.Read);
  return typeId !== null ? typeId[0] : null;
}

/**
 * The type of `ty.name` where it's only assigned: the target of `=`, of a destructuring
 * assignment, of `for..of`.
 */
export function writeTypeOfProperty(self: Checker, ty: TypeId, name: SemaAtom): TypeId | null {
  "use inline";
  const typeId = propertyType(self, ty, ty, name, Access.Written);
  return typeId !== null ? typeId[0] : null;
}

/**
 * `prop` or `indexInfo` of `checkPropertyAccessExpressionOrQualifiedName`: the type, and which of the two it
 * belongs to.
 */
export function propertyType(
  self: Checker,
  leftType: TypeId,
  apparentType: TypeId,
  name: SemaAtom,
  access: Access,
): [TypeId, Found] | null {
  const property = findProperty(self, leftType, apparentType, name, access);
  if (property === null) return null;
  const [ty, how] = property;
  // `noUncheckedIndexedAccess`: a value read through an index signature may be missing.
  const mayBeMissing = how === Found.ByIndex && access === Access.Read && self.p.files.options.noUncheckedIndexedAccess;
  return [mayBeMissing ? withMissing(self, ty) : ty, how];
}

/**
 * `checkPropertyAccessExpressionOrQualifiedName`: the type of the property `name` of
 * `apparentType`, or failing that of the applicable index signature, and which of the two it
 * is.
 */
function findProperty(self: Checker, leftType: TypeId, apparentType: TypeId, name: SemaAtom, access: Access): [TypeId, Found] | null {
  const result = findDeclaredProperty(self, apparentType, name, access);
  if (!(result instanceof ThrownTypesTypeId)) return [result, Found.Property];
  const apparent = result.error;
  // `!ast.IsPrivateIdentifier(right)`: no index signature substitutes for the `#x` of a class. And nothing is
  // written through an index signature of a type parameter's constraint.
  const holds =
    check_Atoms(self).isPrivateSymbolName(name) ||
    (access !== Access.Read && check_Data(self, leftType).it.kind !== TypeDataKind.ThisParam && isGenericObjectType(self, leftType));
  if (holds) return null;
  const members = membersForIndexInfos(self, apparent);
  if (members === null) return null;
  const info = applicableIndexInfoForName(self, members, name);
  if (info === null) return null;
  return [info.value, Found.ByIndex];
}

/** The type of the property `name` of `apparentType` itself, or the reduced apparent type that has none. */
function findDeclaredProperty(self: Checker, apparentType: TypeId, name: SemaAtom, access: Access): TypeId | ThrownTypesTypeId {
  const isPlainObject = isPlainObjectType(self, apparentType);
  if (!isPlainObject && isAny(self, apparentType)) return apparentType;
  const skips = isPlainObject && isConstEnumObjectByRecord(self, apparentType);
  const propertyOfTypeEx = getPropertyOfTypeEx(self, apparentType, name, skips);
  if (propertyOfTypeEx !== null) {
    const [prop, mapper] = propertyOfTypeEx;
    return access === Access.Written ? writeTypeOfProp(self, prop, mapper) : typeOfProp(self, prop, mapper);
  }
  const apparent = reducedApparentType(self, apparentType);
  if (isAny(self, apparent)) return apparent;
  return new ThrownTypesTypeId(apparent);
}

/**
 * `getRestTypeOfTupleType` of the apparent type of `ty`, if that is a tuple: the type of its
 * elements from the first non-fixed one on, `undefined` if all are fixed.
 */
export function beyondFixedElements(self: Checker, ty: TypeId): TypeId | null {
  const apparent = apparentType(self, ty);
  const apparentData = check_Data(self, apparent);
  if (apparentData.it.kind !== TypeDataKind.Tuple) return null;
  const flags = apparentData.it.flags;
  const elems = typeArguments(self, apparent);
  const fixed = fixedLength(flags);
  return fixed < flags.length ? tupleElementUnion(self, subarray(elems, fixed), subarray(flags, fixed)) : TYPE_ID_UNDEFINED;
}

/** `isConstEnumObjectType` */
export function isConstEnumObject(self: Checker, ty: TypeId): boolean {
  "use inline";
  // This runs for every expression. Most have a type that isn't an object type, which can be read from a column.
  if (!checkerTypes(self).isPlainObject(ty)) return false;
  return isConstEnumObjectByRecord(self, ty);
}

function isConstEnumObjectByRecord(self: Checker, ty: TypeId): boolean {
  "use noinline";
  const it = check_Data(self, ty).it;
  if (it.kind === TypeDataKind.Anon && it.origin.kind === OriginKind.EnumObject) {
    const sym = it.origin.value;
    const all = listDeref<[FileId, Decl]>(self.files.declsOf(sym));
    let found: boolean = false;
    for (const [f, d] of all) {
      if (d.kind === DeclKind.Enum) {
        const id = d.value;
        const list = checkerHir(self, f).enums;
        if (((list !== null ? list.all() : [])[id].flags & FLAGS_CONST) >>> 0 === FLAGS_CONST) {
          found = true;
          break;
        }
      }
    }
    if (found) return true;
  }
  return false;
}

/** `getPropertyOfType` */
export function getPropertyOfType(self: Checker, ty: TypeId, name: SemaAtom): [Pinned<Prop>, MapperId] | null {
  return getPropertyOfTypeEx(self, ty, name, false);
}

/**
 * The type to pass to `getPropertyOfTypeEx` for `getPropertyOfTypeEx(apparentType, ..)`,
 * where `apparentType` is `getApparentType(ty)`. `getPropertyOfTypeEx` takes the apparent
 * type once more, which matters because the apparent type of a `T & {}` is `string`, not
 * `String`. For a type variable's apparent type that changes nothing, but the apparent type
 * doesn't tell what `this` is in a tuple type. `getPropertyOfTypeEx` gets that from the
 * variable, or from the intersection whose members have become one tuple type.
 */
export function apparentTypeOrTypeVariable(self: Checker, ty: TypeId, apparentType: TypeId): TypeId {
  "use inline";
  if (check_IsDeferred(self, ty) || (ty !== apparentType && isIntersection(self, ty) && isTuple(self, apparentType))) return ty;
  return apparentType;
}

/** `getPropertyOfTypeEx` */
export function getPropertyOfTypeEx(
  self: Checker,
  ty: TypeId,
  name: SemaAtom,
  skipObjectFunctionPropertyAugment: boolean,
): [Pinned<Prop>, MapperId] | null {
  const isOwnApparentType = isPlainObjectType(self, ty);
  const apparent = isOwnApparentType ? ty : reducedApparentTypeOfOther(self, ty);
  const recent = recentMembersOf(self, apparent) ?? storedMembers(self, apparent);
  if (recent === null && self.classMembersByName.isOn) {
    const answer = propertyOfUnlistedClass(self, apparent, name, skipObjectFunctionPropertyAugment);
    if (answer !== undefined) return answer;
  }
  const recent2 = recent !== null && self.unresolvedMembers.length === 0 ? recent : null;
  let members: Members | null;
  if (isOwnApparentType) {
    members = recent2 ?? checkerMembers(self, apparent);
  } else {
    const kind = checkerFlags(self, apparent);
    if ((kind & TF_UNION) !== 0) {
      return propertyOfHolder(self, { kind: PropertyHolderKind.Union, value: apparent }, name, skipObjectFunctionPropertyAugment);
    }
    if ((kind & TF_INTERSECTION) !== 0) {
      const listed = membersForAName(self, apparent);
      if (check_IsDeferred(self, ty)) {
        const found = propertyOfOnlyTupleConstituent(self, ty, apparent, name);
        if (found !== null) return found;
      }
      if (listed === null) {
        return propertyOfHolder(self, { kind: PropertyHolderKind.Unlisted, value: apparent }, name, skipObjectFunctionPropertyAugment);
      }
      members = listed;
    } else if (recent2 !== null && (ty === apparent || !isTuple(self, apparent))) {
      members = recent2;
    } else {
      members = membersOfApparentType(self, ty, apparent);
    }
  }
  if (members === null) return null;
  const found: [Pinned<Prop>, MapperId] | null = propertyOfMembers(self, apparent, members, name, skipObjectFunctionPropertyAugment);
  // `getNamedMembers` resolves the aliases that a module exports once `resolved.members` has the exports.
  if (found === null) {
    const apparentData = check_Data(self, apparent);
    if (apparentData.it.kind === TypeDataKind.Anon && apparentData.it.origin.kind === OriginKind.Module) {
      const module = apparentData.it.origin.value;
      if (check_IsInFlight(self, { kind: QueryKind.Shape, value: apparent })) {
        const export_ = self.files.export(module, name);
        if (export_ !== null && symbolIsValue(self, export_)) {
          const shape = pinned(Shape.newIn());
          shape.props.push(
            new Prop(
              name,
              exportFlags(self, export_),
              { kind: PropSourceKind.Symbol, value: export_ },
              MAPPER_ID_IDENTITY,
              /* nameType */ TYPE_ID_BLANK,
            ),
          );
          const resolved = provisionalShape(self, shape).resolved;
          const prop = resolved.prop(name);
          return prop !== null ? [prop, MAPPER_ID_IDENTITY] : null;
        }
      }
    }
  }
  return found;
}

function propertyOfMembers(
  self: Checker,
  apparent: TypeId,
  members: Members,
  name: SemaAtom,
  skipObjectFunctionPropertyAugment: boolean,
): [Pinned<Prop>, MapperId] | null {
  if (isTypeOnlyMember(self, apparent, name)) return null;
  const prop = members.resolved.prop(name);
  if (prop !== null) return [prop, members.mapper];
  if (skipObjectFunctionPropertyAugment) return null;
  return propertyInType(self, apparent, members, name);
}

/**
 * Returns the property `name` of the tuple in the intersection `apparent`, if no other constituent has that property.
 * `createUnionOrIntersectionProperty` returns such a property as it is. `apparent` is the apparent type of the type
 * variable `ty`, so `this` is `ty` in each constituent. A tuple has no slot for that, and in the intersection's own
 * members its `this` is the intersection.
 */
function propertyOfOnlyTupleConstituent(self: Checker, ty: TypeId, apparent: TypeId, name: SemaAtom): [Pinned<Prop>, MapperId] | null {
  const apparentData = check_Data(self, apparent);
  if (apparentData.it.kind !== TypeDataKind.Intersection) return null;
  const parts = apparentData.it.value;
  const tuple = parts.find(item => isTuple(self, item)) ?? null;
  if (tuple === null) return null;
  const members = membersWithThis(self, tuple, ty);
  if (members === null) return null;
  const prop = members.resolved.prop(name);
  if (prop === null) return null;
  for (const part of parts) if (part !== tuple && getPropertyOfType(self, part, name) !== null) return null;
  return [prop, members.mapper];
}

/** The part of `getPropertyOfTypeEx(ty, ..)` that doesn't depend on the name. */
function propertyHolder(self: Checker, ty: TypeId): PropertyHolder {
  "use inline";
  const apparent = reducedApparentType(self, ty);
  return holderOfApparentType(self, ty, apparent);
}

/**
 * `propertyHolder` for a member of a union. `isListed` means every name that the union's members have will be
 * looked up in the union.
 */
export function propertyHolderOfMember(self: Checker, ty: TypeId, isListed: boolean): PropertyHolder {
  if (isListed) return propertyHolder(self, ty);
  return propertyHolderForAName(self, ty);
}

/**
 * The identity `UnionPropertyBuilder.symbols` uses for `prop`, a property of `of`: its address. An intersection
 * has one property per name, but that property has no address until the properties are listed, so it's identified
 * by the intersection instead. The two can't collide, because no address is odd.
 */
export function identityOfOwnProperty(self: Checker, of: TypeId, prop: Pinned<Prop>): Pinned<Prop> | null {
  "use inline";
  if (isIntersection(self, of)) {
    return madeUpFor(MADE_UP_2, int(u64(of * 2) | 1n), () =>
      pinned(new Prop(/* name */ 0, /* flags */ 0, { kind: PropSourceKind.Type, value: 0 }, /* mapper */ 0, /* nameType */ 0)),
    );
  }
  return prop;
}

/**
 * `identityOfOwnProperty` for a property that `propertyOfHolder(holder, ..)` found, which belongs to the type
 * or to a global type whose properties the type has.
 */
export function identityOfFoundProperty(self: Checker, holder: PropertyHolder, prop: Pinned<Prop>): Pinned<Prop> | null {
  const address: Pinned<Prop> | null = prop;
  if (holder.kind === PropertyHolderKind.Members) {
    const { first: of, second: members } = holder;
    if (members.resolved.shape.props.some(other => other === address)) return identityOfOwnProperty(self, of, prop);
  }
  if (holder.kind === PropertyHolderKind.Unlisted) {
    const of = holder.value;
    if (isOwnPropertyOfIntersection(self, of, prop)) return identityOfOwnProperty(self, of, prop);
  }
  return address;
}

/** `propertyHolder`, for a caller that looks up one name in it. */
function propertyHolderForAName(self: Checker, ty: TypeId): PropertyHolder {
  "use inline";
  const apparent = reducedApparentType(self, ty);
  if (isIntersection(self, apparent)) {
    const members = membersForAName(self, apparent);
    if (members !== null) return { kind: PropertyHolderKind.Members, first: apparent, second: members };
    return { kind: PropertyHolderKind.Unlisted, value: apparent };
  }
  return holderOfApparentType(self, ty, apparent);
}

export function propertyHolderForEveryName(self: Checker, ty: TypeId): PropertyHolder | null {
  const apparent = reducedApparentType(self, ty);
  const dependsOnName =
    check_IsDeferred(self, ty) || isIntersection(self, apparent) || check_Data(self, apparent).it.kind === TypeDataKind.Ref;
  return !dependsOnName ? holderOfApparentType(self, ty, apparent) : null;
}

/** `apparent` is `getReducedApparentType(ty)`. */
function holderOfApparentType(self: Checker, ty: TypeId, apparent: TypeId): PropertyHolder {
  "use inline";
  if (isUnion(self, apparent)) return { kind: PropertyHolderKind.Union, value: apparent };
  const members = membersOfApparentType(self, ty, apparent);
  if (members !== null) return { kind: PropertyHolderKind.Members, first: apparent, second: members };
  return { kind: PropertyHolderKind.Nothing };
}

/** The rest of `getPropertyOfTypeEx`. */
export function propertyOfHolder(
  self: Checker,
  holder: PropertyHolder,
  name: SemaAtom,
  skipObjectFunctionPropertyAugment: boolean,
): [Pinned<Prop>, MapperId] | null {
  "use inline";
  switch (holder.kind) {
    case PropertyHolderKind.Union: {
      const apparent = holder.value;
      // `getPropertyOfUnionOrIntersectionType`: "We need to filter out partial properties in union types"
      const prop = unionPropertyEx(self, apparent, name, skipObjectFunctionPropertyAugment);
      if (prop === null) return null;
      return (prop.flags & PROP_FLAGS_READ_PARTIAL) === 0 ? [prop, MAPPER_ID_IDENTITY] : null;
    }
    case PropertyHolderKind.Members: {
      const { first: apparent, second: members } = holder;
      return propertyOfMembers(self, apparent, members, name, skipObjectFunctionPropertyAugment);
    }
    case PropertyHolderKind.Unlisted: {
      const apparent = holder.value;
      return propertyOfUnlistedIntersection(self, apparent, name, skipObjectFunctionPropertyAugment);
    }
    case PropertyHolderKind.Nothing:
      return null;
  }
}

/**
 * The members with the index signatures `getIndexInfosOfType(ty)` returns: for a union, those
 * that `resolveUnionTypeMembers` has set.
 */
export function membersForIndexInfos(self: Checker, ty: TypeId): Members | null {
  if (isPlainObjectType(self, ty)) return structuredMembers(self, ty);
  const ty2 = reducedApparentTypeOfOther(self, ty);
  if (check_Data(self, ty2).it.kind !== TypeDataKind.Union) return structuredMembers(self, ty2);
  // A request while the union is being resolved resolves it again, with the index signatures
  // its constituents have at that point.
  return resolveUnionTypeMembers(self, ty2, c => {
    const parts = check_Parts(c, ty2);
    const base = pinned(Shape.newIn());
    return new Shape(
      base.symbolDeclaredAt,
      base.symbol,
      base.props.moved(),
      base.call.moved(),
      base.construct.moved(),
      vecFromIterIn<IndexInfo, Pinned<Vec<IndexInfo>>>(unionIndexInfos(c, parts)),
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
    );
  });
}

/** `getApplicableIndexInfoForName` */
export function applicableIndexInfoForName(self: Checker, members: Members, name: SemaAtom): IndexInfo | null {
  const members2 = structured(self, members);
  if (members2.indexInfos().length === 0) return null;
  const keyType = check_Atoms(self).isSymbolName(name) ? TYPE_ID_SYMBOL : stringLiteral(self, name, false);
  return applicableIndexInfo(self, members2, keyType);
}

/**
 * `findIndexInfo`, with the value type instantiated for `members`: the index signature with
 * exactly that key type. `string` is applicable to `string & {}` but isn't the same type.
 */
export function findIndexInfo(self: Checker, members: Members, keyType: TypeId): IndexInfo | null {
  const members2 = structured(self, members);
  const found = members2.indexInfos().find(item => item.key === keyType) ?? null;
  if (found === null) return null;
  return new IndexInfo(
    found.key,
    instantiate(self, found.value, members2.mapper),
    found.readonly,
    found.isEnumNumberIndexInfo,
    found.declaration,
    found.components,
  );
}

/** `findApplicableIndexInfo`, with the value type instantiated for `members`. */
export function applicableIndexInfo(self: Checker, members: Members, keyType: TypeId): IndexInfo | null {
  const members2 = structured(self, members);
  // The string index signature applies only if no other does.
  let stringIndexInfo: IndexInfo | null = null;
  const applicable = pinned(new Vec<IndexInfo>(112));
  for (const info of members2.indexInfos()) {
    if (info.key === TYPE_ID_STRING) stringIndexInfo = info;
    else if (isApplicableIndexType(self, keyType, info.key)) applicable.push(info);
  }
  let found: IndexInfo;
  if (applicable.length === 0) {
    if (!(stringIndexInfo !== null && isApplicableIndexType(self, keyType, TYPE_ID_STRING))) return null;
    found = stringIndexInfo;
  } else if (applicable.length === 1) {
    const only = applicable.room[0];
    found = only;
  } else {
    // Together they form one index signature without a declaration. It is readonly only if
    // all of them are.
    const indexInfos = applicable.all();
    const types = pinned(new Vec<u32>(64));
    types.reserve(indexInfos.length);
    for (const indexInfo of indexInfos) types.push(instantiate(self, indexInfo.value, members2.mapper));
    const isReadonly = applicable.all().every(x => x.readonly);
    return IndexInfo.new(TYPE_ID_UNKNOWN, intersection(self, types.all()), isReadonly);
  }
  return new IndexInfo(
    found.key,
    instantiate(self, found.value, members2.mapper),
    found.readonly,
    found.isEnumNumberIndexInfo,
    found.declaration,
    found.components,
  );
}

/** `isApplicableIndexType` */
export function isApplicableIndexType(self: Checker, source: TypeId, target: TypeId): boolean {
  if (isAssignable(self, source, target) || (target === TYPE_ID_STRING && isAssignable(self, source, TYPE_ID_NUMBER))) return true;
  if (target !== TYPE_ID_NUMBER) return false;
  if (isNumericStringType(self, source)) return true;
  const it = check_Data(self, source).it;
  const holds =
    it.kind === TypeDataKind.StringLit && isNumericName(self, it.value)
      ? true
      : it.kind === TypeDataKind.EnumLit && it.value.kind === EnumValueKind.String && isNumericName(self, it.value.value)
        ? true
        : false;
  return holds;
}

/** `numericStringType`: `${number}` */
function isNumericStringType(self: Checker, ty: TypeId): boolean {
  const it = check_Data(self, ty).it;
  if (it.kind === TypeDataKind.Template) {
    const texts = it.texts;
    const types = it.types;
    if (isSameList(types, [TYPE_ID_NUMBER], (x, y) => x === y) && texts.every(x => x === empty)) return true;
  }
  return false;
}

/** `isNumericLiteralName`: the name round-trips through a number and back to a string. */
export function isNumericName(self: Checker, name: SemaAtom): boolean {
  return check_Atoms(self).isNumericName(name);
}

/** The call or construct signatures of `ty`. */
export function signatures(self: Checker, ty: TypeId, construct: boolean): List<SigId> {
  const storedSignatures = construct ? self.p.constructSignatures.get(self.task, ty) : self.p.callSignatures.get(self.task, ty);
  if (storedSignatures !== null) return { kind: ListKind.Permanent, value: storedSignatures };
  return signaturesOnCacheMiss(self, ty, construct);
}

function signaturesOnCacheMiss(self: Checker, ty: TypeId, construct: boolean): List<SigId> {
  "use noinline";
  const scope = beginScope(self);
  const signatures = pinned(signaturesUncached(self, ty, construct));
  const ended = endScopeByCounters(self, scope);
  // A type whose members are in place doesn't have its signatures yet (`shapeMemoOr`).
  if (self.declaredIndexInfosInProgress.length === 0 && !(ended instanceof ThrownTaskOpen)) {
    const signatures2 = arenaBoxFrom_134(signatures);
    const known = construct
      ? self.p.constructSignatures.insertRef(self.task, ty, signatures2, ended)[1]
      : self.p.callSignatures.insertRef(self.task, ty, signatures2, ended)[1];
    return { kind: ListKind.Permanent, value: known };
  }
  return { kind: ListKind.Own, value: signatures.all() };
}

/**
 * `resolveUnionTypeMembers`: the call signatures, the construct signatures and the index
 * signatures of the union `ty` are resolved together, by the first request for any of them.
 * For `meanwhile`, see `shapeMemoOr`.
 */
function resolveUnionTypeMembers(self: Checker, ty: TypeId, meanwhile: (a: Checker) => Pinned<Shape>): Members {
  const built = shapeMemoOr(
    self,
    ty,
    c => {
      const grown = membersOfGrownUnion(c, ty);
      if (grown !== null) return grown;
      // `t.Types()` are in the order of `CompareTypes`.
      const parts = check_Parts(c, ty);
      const base = pinned(Shape.newIn());
      return new Shape(
        base.symbolDeclaredAt,
        base.symbol,
        base.props.moved(),
        /* call */ vecFromIterIn<SigId, Pinned<Vec<SigId>>>(signaturesOfUnion(c, parts, false)),
        /* construct */ vecFromIterIn<SigId, Pinned<Vec<SigId>>>(signaturesOfUnion(c, parts, true)),
        vecFromIterIn<IndexInfo, Pinned<Vec<IndexInfo>>>(unionIndexInfos(c, parts)),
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
      );
    },
    meanwhile,
  );
  return new Members(built.resolved, MAPPER_ID_IDENTITY);
}

/**
 * What `resolveUnionTypeMembers` sets for a union that has grown by a member (`Growth`), made of what it has set for
 * the union that `ty` has grown from, where that is one call signature that combines one of each member, without type
 * parameters and `this` types, and the new member has one that matches. `null`: `resolveUnionTypeMembers` makes it.
 */
function membersOfGrownUnion(self: Checker, ty: TypeId): Pinned<Shape> | null {
  const growth = self.grownUnions.lookUp(ty);
  if (growth === undefined) return null;
  const unionTypeMembers = resolvedUnionTypeMembers(self, growth.from);
  if (unionTypeMembers === null) return null;
  const soFar = unionTypeMembers.resolved;
  if (!(soFar.shape.call.length === 1 && soFar.shape.construct.length === 0 && soFar.shape.index.length === 0)) return null;
  const combined = soFar.shape.call[0];
  const sig = checkerTypes(self).sig(combined);
  if (!(sig.kind === SigDataKind.Synth && sig.value.ret === TYPE_ID_BLANK && sig.value.this_ === null && sig.value.isUnion)) return null;
  const typeParams = sig.value.typeParams;
  const params = sig.value.params;
  const of = sig.value.of;
  const fewer = check_Parts(self, growth.from);
  // The signature that is cloned comes first in `of`, whichever member has it: only where that's the first member are
  // they in the order of the members. The first member without a construct signature ends the search for those.
  if (
    growth.at === 0 ||
    typeParams.length !== 0 ||
    of.length !== fewer.length ||
    !isSameList<u32>(listDeref<SigId>(signatures(self, fewer[0], false)), [of[0]], (x, y) => x === y) ||
    listDeref<SigId>(signatures(self, fewer[0], true)).length !== 0
  )
    return null;
  const x = listDeref<SigId>(signatures(self, growth.added, false));
  if (x.length !== 1) return null;
  const added = x[0];
  const isFunction = isGlobalRef(self, growth.added, KNOWN_Function, 0);
  if (isFunction !== null || of.includes(added)) return null;
  const matching = findMatchingSignature(self, [added], of[0], PartialMatch.No, IgnoreReturnTypes.Yes);
  if (matching === null || sigThisType(self, added) !== null) return null;
  const all = pinned(vecCopied(of));
  all.insert(growth.at, added);
  const combined2 = checkerTypes(self).internSynthSig(
    new SynthSig(
      /* typeParams */ arenaBoxEmpty<TypeId>(),
      check_List(self, params),
      /* ret */ TYPE_ID_BLANK,
      /* this_ */ null,
      /* of */ check_List<SigId>(self, all.all()),
      /* isUnion */ true,
    ),
  );
  self.grownSignatures.insert(combined2, [combined, added]);
  // `getUnionIndexInfos`
  const apparent = apparentType(self, growth.added);
  structuredMembers(self, apparent);
  const base = pinned(Shape.newIn());
  return new Shape(
    base.symbolDeclaredAt,
    base.symbol,
    base.props.moved(),
    /* call */ vecFromIterIn2<u32>([combined2]),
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
  );
}

/**
 * The members that `resolveUnionTypeMembers` has set for the union `ty`
 * (`ObjectFlagsMembersResolved`). Resolves nothing.
 */
export function resolvedUnionTypeMembers(self: Checker, ty: TypeId): Members | null {
  const resolved = self.p.shapes.get(self.task, ty);
  if (resolved === null) return null;
  return new Members(resolved, MAPPER_ID_IDENTITY);
}

function signaturesUncached(self: Checker, ty: TypeId, construct: boolean): Vec<SigId> {
  const [declared, mapper] = uninstantiatedSignatures(self, ty, construct);
  const instantiated = pinned(roomy<u32>(declared.length));
  for (const item of declared) instantiated.push(instantiateSig(self, item, mapper));
  return instantiated.moved();
}

/**
 * The call or construct signatures of `ty`, and the mapper that `signatures` instantiates each of them with.
 * Instantiating a signature doesn't change its declaration.
 */
export function uninstantiatedSignatures(self: Checker, ty: TypeId, construct: boolean): [Lasting<SigId[]>, MapperId] {
  // `getReducedApparentType`: an intersection that reduces to `never` has no signatures.
  const isOwnApparentType = isPlainObjectType(self, ty);
  const ty2 = isOwnApparentType ? ty : reducedApparentTypeOfOther(self, ty);
  // `resolveUnionTypeMembers`: cached per union. Combining the signatures of many members is
  // quadratic in them.
  if (!isOwnApparentType && isUnion(self, ty2)) {
    const members = resolveUnionTypeMembers(self, ty2, c => Shape.newIn());
    const shape = members.resolved.shape;
    if (construct) return [shape.construct, MAPPER_ID_IDENTITY];
    return [shape.call, MAPPER_ID_IDENTITY];
  }
  const members = structuredMembers(self, ty2);
  if (members !== null && construct) return [members.constructSignatures(), members.mapper];
  if (members !== null && !construct) return [members.callSignatures(), members.mapper];
  return [[], MAPPER_ID_IDENTITY];
}

/** `getUnionSignatures`, over the signatures of each of `parts`. */
function signaturesOfUnion(self: Checker, parts: Lasting<TypeId[]>, construct: boolean): Vec<SigId> {
  const lists = pinned(roomy<Pinned<Vec<u32>>>(parts.length));
  for (const part of parts) {
    // `unknownSignature`: `Function` itself is callable without arguments, and returns
    // the error type.
    const holds = !construct && isSomeAnd(isGlobalRef(self, part, KNOWN_Function, 0), isGlobalRef2 => isGlobalRef2.length === 0);
    const sigs = holds
      ? pinned(
          vecOf<u32>([
            checkerTypes(self).internSynthSig(
              new SynthSig(
                /* typeParams */ arenaBoxEmpty<TypeId>(),
                /* params */ arenaBoxEmpty<SigParam>(),
                /* ret */ TYPE_ID_ERROR,
                /* this_ */ null,
                /* of */ arenaBoxEmpty<SigId>(),
                /* isUnion */ true,
              ),
            ),
          ]),
        )
      : pinned(listIntoVec<SigId>(signatures(self, part, construct)));
    if (sigs.length === 0) return new Vec<u32>();
    lists.push(sigs);
  }
  const sigs = pinned(unionSignatures(self, lists.all()));
  if (sigs.length === 0 && !construct) return arrayMemberCallSignatures(self, parts);
  return sigs.moved();
}

/**
 * `getArrayMemberCallSignatures`: a method of `A[] | B[]` whose signatures can't be unified is
 * called as the method of `(A | B)[]`. `parts` are the members of the method's union type.
 */
function arrayMemberCallSignatures(self: Checker, parts: Lasting<TypeId[]>): Vec<SigId> {
  let method: SemaAtom | null | undefined = undefined;
  const elements = pinned(roomy<u32>(parts.length));
  let readonly: boolean = false;
  for (const part of parts) {
    // An instantiation of a member of the global `Array` or `ReadonlyArray`, the same in all.
    const partData = check_Data(self, part);
    if (partData.it.kind !== TypeDataKind.Fns) return new Vec<u32>();
    const { decls, mapper } = partData.it;
    const all = decls;
    if (all.length === 0) return new Vec<u32>();
    const file = all[0][0];
    const func = all[0][1];
    const hir = checkerHir(self, file);
    const bound = checkerBound(self, file);
    const boundOwner = bound.fns[func].owner;
    if (boundOwner.kind !== FnOwnerKind.Member) return new Vec<u32>();
    const member = boundOwner.value;
    // `isArrayOrTupleSymbol(t.symbol.Parent)`, `isReadonlyArraySymbol(t.symbol.Parent)`
    const owner = symbolOfMemberOwner(self, file, member);
    if (owner === null) return new Vec<u32>();
    const isReadonly = globalTypeOfArity(self, ReadonlyArray, 1)?.equals(owner) === true;
    if (!isReadonly && globalTypeOfArity(self, KNOWN_Array, 1)?.equals(owner) !== true) return new Vec<u32>();
    const name = declaredMemberName(self, file, hir.members[member].key);
    let holds = name === null;
    if (!holds) {
      if (method === undefined) method = name;
      holds = defined(method) !== name;
    }
    if (holds) return new Vec<u32>();
    // The type argument for the type parameter of the array in that member.
    const list = pinned(localTypeParamsOfSymbol(self, owner));
    if (list.length !== 1) return new Vec<u32>();
    const param = list.room[0];
    const element = checkerTypes(self).map(mapper, param);
    if (element !== null && element !== param) elements.push(element);
    else return new Vec<u32>();
    readonly ||= isReadonly;
  }
  if (!(method !== undefined && method !== null)) return new Vec<u32>();
  const element = checkerUnion(self, elements.all());
  const array = arrayAs(self, element, readonly, FIRST_REQUEST_NONE);
  const method2 = typeOfProperty(self, array, method);
  if (method2 !== null) return listIntoVec<SigId>(signatures(self, method2, false));
  return new Vec<u32>();
}

/**
 * `getUnionSignatures`: the signatures of a union type, from the signature lists of its
 * members.
 */
export function unionSignatures(self: Checker, lists: Lasting<Pinned<Vec<SigId>>[]>): Vec<SigId> {
  // If all lists are equal each signature is used as is, except one whose parameters match
  // those of an earlier one.
  if (lists.every(x => isSameList<u32>(x.all(), lists[0].all(), (x, y) => x === y))) {
    const result = pinned(roomy<u32>(lists[0].length));
    for (const sig of lists[0].all()) {
      const earlier = findMatchingSignature(self, result.all(), sig, PartialMatch.No, IgnoreReturnTypes.Yes);
      if (earlier === null) result.push(sig);
    }
    return result.moved();
  }
  const result = pinned(new Vec<u32>());
  let indexWithOverloads: usize = 0;
  let countWithOverloads: i32 = 0;
  for (let i = 0; i < lists.length; i++) {
    const list = lists[i];
    if (list.length > 1) {
      indexWithOverloads = i;
      countWithOverloads = (countWithOverloads + 1) | 0;
    }
    for (const sig of list.all()) {
      // Only signatures whose parameters don't match a result yet.
      const earlier = findMatchingSignature(self, result.all(), sig, PartialMatch.No, IgnoreReturnTypes.Yes);
      if (earlier !== null) continue;
      const matching = findMatchingSignatures(self, lists, sig, i);
      if (matching === null) continue;
      if (matching.length === 1) {
        result.push(sig);
        continue;
      }
      // `this` must satisfy the `this` type of every one of them.
      const requiredThisTypes = pinned(new Vec<u32>());
      for (const m of matching.all()) {
        const thisType = sigThisType(self, m);
        if (thisType !== null) requiredThisTypes.push(thisType);
      }
      const this_ = requiredThisTypes.length === 0 ? null : intersection(self, requiredThisTypes.all());
      const params = sigParams(self, sig);
      const of = pinned(vecOf<u32>([sig]));
      // `createUnionSignature`: a clone of `sig`, which comes first.
      for (const item of matching.all()) {
        if (item === sig) continue;
        of.push(item);
      }
      result.push(
        checkerTypes(self).internSynthSig(
          new SynthSig(
            /* typeParams */ arenaBoxEmpty<TypeId>(),
            check_List(self, listDeref<SigParam>(params)),
            /* ret */ TYPE_ID_BLANK,
            this_,
            check_List<SigId>(self, of.all()),
            /* isUnion */ true,
          ),
        ),
      );
    }
  }
  if (result.length !== 0 || countWithOverloads > 1) return result.moved();
  // No signature matches in all members. If at most one member has overloads, each overload
  // is combined with the signatures of the others.
  const results = pinned(lists[indexWithOverloads].clone());
  for (let i = 0; i < lists.length; i++) {
    const list = lists[i];
    if (i === indexWithOverloads) continue;
    const sig = list.room[0];
    const typeParams = sigTypeParams(self, sig);
    if (listDeref<TypeId>(typeParams).length !== 0) {
      const sigOuterMapper = outerMapperOfSig(self, sig);
      for (const r of results.all()) {
        const others = sigTypeParams(self, r);
        if (listDeref<TypeId>(others).length === 0) continue;
        const otherOuterMapper = outerMapperOfSig(self, r);
        if (
          !typeParametersIdenticalWithOuterMappers(
            self,
            listDeref<TypeId>(typeParams),
            sigOuterMapper,
            listDeref<TypeId>(others),
            otherOuterMapper,
          )
        )
          return new Vec<u32>();
      }
    }
    const all = results.all();
    for (let i2 = 0; i2 < all.length; i2++) {
      const next = combineMemberSignatures(self, all[i2], sig, true);
      all[i2] = next;
    }
  }
  return results.moved();
}

/** `findMatchingSignatures` */
function findMatchingSignatures(
  self: Checker,
  lists: Lasting<Pinned<Vec<SigId>>[]>,
  sig: SigId,
  listIndex: usize,
): Pinned<Vec<SigId>> | null {
  if (listDeref<TypeId>(sigTypeParams(self, sig)).length !== 0) {
    // For a generic signature only an identical one matches, and it is taken from the first
    // list.
    if (listIndex > 0) return null;
    for (let i = 1; i < lists.length; i++) {
      if (findMatchingSignature(self, lists[i].all(), sig, PartialMatch.No, IgnoreReturnTypes.No) === null) return null;
    }
    return vecOf<u32>([sig]);
  }
  const result = pinned(roomy<u32>(lists.length));
  const listed = pinned(HashSet.default2<SigId, typeof OfSigId>(OfSigId));
  for (let i = 0; i < lists.length; i++) {
    const list = lists[i];
    let matching: SigId;
    if (i === listIndex) {
      matching = sig;
    } else {
      const exact = findMatchingSignature(self, list.all(), sig, PartialMatch.No, IgnoreReturnTypes.Yes);
      if (exact !== null) {
        matching = exact;
      } else {
        // Failing that, one with fewer parameters matches.
        const matchingSignature = findMatchingSignature(self, list.all(), sig, PartialMatch.Yes, IgnoreReturnTypes.Yes);
        if (matchingSignature === null) return null;
        matching = matchingSignature;
      }
    }
    if (!isListed<SigId, typeof OfSigId>(result.all(), listed, matching)) result.push(matching);
  }
  return result;
}

/** `findMatchingSignature` */
function findMatchingSignature(
  self: Checker,
  list: Lasting<SigId[]>,
  sig: SigId,
  partialMatch: PartialMatch,
  ignoreReturnTypes: IgnoreReturnTypes,
): SigId | null {
  const compareTypes = partialMatch === PartialMatch.Yes ? compareTypesSubtypeOf : compareTypesIdentical;
  return (
    list.find(item =>
      ternaryHolds(compareSignaturesIdentical(self, item, sig, partialMatch, IgnoreThisTypes.No, ignoreReturnTypes, compareTypes)),
    ) ?? null
  );
}

/** `compareTypesIdentical` */
export function compareTypesIdentical(self: Checker, s: TypeId, t: TypeId): Ternary {
  return ternaryOf(isIdentical(self, s, t));
}

/** `compareTypesSubtypeOf` */
function compareTypesSubtypeOf(self: Checker, s: TypeId, t: TypeId): Ternary {
  return ternaryOf(isSubtype(self, s, t));
}

/** `compareSignaturesIdentical` */
export function compareSignaturesIdentical(
  self: Checker,
  source: SigId,
  target: SigId,
  partialMatch: PartialMatch,
  ignoreThisTypes: IgnoreThisTypes,
  ignoreReturnTypes: IgnoreReturnTypes,
  compareTypes: (a: Checker, b: TypeId, c: TypeId) => Ternary,
): Ternary {
  if (source === target) return TERNARY_TRUE;
  // `isMatchingSignature`
  let sp: List<SigParam> = sigParamsForComparison(self, source);
  let tp: List<SigParam> = sigParamsForComparison(self, target);
  const ref = new Ref<List<SigParam>>(sp);
  const sourceLeast = minArgumentCountForComparison(self, source, ref);
  sp = ref.value;
  const ref2 = new Ref<List<SigParam>>(tp);
  const targetLeast = minArgumentCountForComparison(self, target, ref2);
  tp = ref2.value;
  const sameShape =
    parameterCount(self, listDeref<SigParam>(sp)) === parameterCount(self, listDeref<SigParam>(tp)) &&
    sourceLeast === targetLeast &&
    hasEffectiveRestParameter(self, listDeref<SigParam>(sp)) === hasEffectiveRestParameter(self, listDeref<SigParam>(tp));
  if (!sameShape && !(partialMatch === PartialMatch.Yes && sourceLeast <= targetLeast)) return TERNARY_FALSE;
  const sourceTypeParams = sigTypeParams(self, source);
  const targetTypeParams = sigTypeParams(self, target);
  if (listDeref<TypeId>(sourceTypeParams).length !== listDeref<TypeId>(targetTypeParams).length) return TERNARY_FALSE;
  let sourceOuterMapper: u32;
  let targetOuterMapper: u32;
  if (listDeref<TypeId>(targetTypeParams).length === 0) {
    sourceOuterMapper = MAPPER_ID_IDENTITY;
    targetOuterMapper = MAPPER_ID_IDENTITY;
  } else {
    sourceOuterMapper = outerMapperOfSig(self, source);
    targetOuterMapper = outerMapperOfSig(self, target);
  }
  if (!listEq(sourceTypeParams, targetTypeParams) || sourceOuterMapper !== targetOuterMapper) {
    // The constraint and the default of a declared type parameter are instantiated in the
    // same step in which it is renamed.
    const renaming = mapperFrom(self, listDeref<TypeId>(sourceTypeParams), listDeref<TypeId>(targetTypeParams));
    const pairs = pinned(vecCopied<[u32, u32]>(checkerTypes(self).mapping(sourceOuterMapper)));
    const all = listDeref<TypeId>(sourceTypeParams);
    const all2 = listDeref<TypeId>(targetTypeParams);
    const count = Math.min(all.length, all2.length);
    for (let i = 0; i < count; i++) {
      pairs.push([all[i], all2[i]]);
    }
    const renamingAsDeclared = checkerTypes(self).mapper(pairs);
    const all3 = listDeref<TypeId>(sourceTypeParams);
    const all4 = listDeref<TypeId>(targetTypeParams);
    const count2 = Math.min(all3.length, all4.length);
    for (let i = 0; i < count2; i++) {
      const s = all3[i];
      const t = all4[i];
      if (s === t && sourceOuterMapper === targetOuterMapper) continue;
      const sourceMapper = isDeclaredTypeParam(self, s) ? renamingAsDeclared : renaming;
      const targetMapper = isDeclaredTypeParam(self, t) ? targetOuterMapper : MAPPER_ID_IDENTITY;
      const a = constraintOrUnknownFromTypeParam(self, s);
      const a2 = instantiate(self, a, sourceMapper);
      const b = constraintOrUnknownFromTypeParam(self, t);
      const b2 = instantiate(self, b, targetMapper);
      if (!ternaryHolds(compareTypes(self, a2, b2))) return TERNARY_FALSE;
      // `getDefaultOrUnknownFromTypeParameter`
      const a3 = defaultOfTypeParam(self, s) ?? TYPE_ID_UNKNOWN;
      const a4 = instantiate(self, a3, sourceMapper);
      const b3 = defaultOfTypeParam(self, t) ?? TYPE_ID_UNKNOWN;
      const b4 = instantiate(self, b3, targetMapper);
      if (!ternaryHolds(compareTypes(self, a4, b4))) return TERNARY_FALSE;
    }
    if (!listEq(sourceTypeParams, targetTypeParams))
      source = withOwnTypeParams(self, source, listDeref<TypeId>(sourceTypeParams), listDeref<TypeId>(targetTypeParams));
  }
  let ternary: Ternary = TERNARY_TRUE;
  if (ignoreThisTypes === IgnoreThisTypes.No) {
    const s = sigThisType(self, source);
    const t = sigThisType(self, target);
    if (s !== null && t !== null) {
      const ref = new Ref<u8>(ternary);
      ref.value = ternaryBitandAssign(ref.value, compareTypes(self, s, t));
      ternary = ref.value;
    }
  }
  const sp2 = sigParams(self, source);
  const tp2: List<SigParam> = tp;
  let sp3: List<SigParam> = sp2 as List<SigParam>;
  let tp3: List<SigParam> = tp2 as List<SigParam>;
  const params = sp3;
  const x = params.kind === ListKind.Own;
  const params2 = tp3;
  const x2 = params2.kind === ListKind.Own;
  const end = parameterCount(self, listDeref<SigParam>(tp3));
  for (let i = 0; i < end; i++) {
    // `getTypeAtPosition` pushes the type resolution of the parameter, the source's first.
    // Whatever `sigParams` couldn't store, it computed behind its barrier (`eager`).
    if (ternaryHolds(ternary) && x) sp3 = sigParamsUpTo(self, source, i + 1);
    if (ternaryHolds(ternary) && x2) tp3 = sigParamsUpTo(self, target, i + 1);
    const s = paramTypeAt(self, listDeref<SigParam>(sp3), i) ?? TYPE_ID_ANY;
    const t = paramTypeAt(self, listDeref<SigParam>(tp3), i) ?? TYPE_ID_ANY;
    if (!ternaryHolds(ternary)) return ternary;
    const ref = new Ref<u8>(ternary);
    ref.value = ternaryBitandAssign(ref.value, compareTypes(self, t, s));
    ternary = ref.value;
  }
  if (ignoreReturnTypes === IgnoreReturnTypes.Yes || !ternaryHolds(ternary)) return ternary;
  const s = sigPredicate(self, source);
  const t = sigPredicate(self, target);
  if (s === null && t === null) {
    const s2 = sigReturn(self, source);
    const t2 = sigReturn(self, target);
    return ternaryBitand(ternary, compareTypes(self, s2, t2));
  }
  if (s !== null && t !== null && s.param === t.param && s.asserts === t.asserts) {
    // `compareTypePredicatesIdentical`
    const a = s.ty;
    const b = t.ty;
    if (a !== null && b !== null) return ternaryBitand(ternary, compareTypes(self, a, b));
    if (a === null && b === null) return ternary;
    return TERNARY_FALSE;
  }
  return TERNARY_FALSE;
}

/** `getConstraintOrUnknownFromTypeParameter`: a circular constraint is used as written. */
function constraintOrUnknownFromTypeParam(self: Checker, param: TypeId): TypeId {
  "use inline";
  return constraintOfTypeParam(self, param) ?? constraintFromTypeParam(self, param) ?? TYPE_ID_UNKNOWN;
}

/**
 * The mapper for the outer type parameters of `sig` at the type where it was found. The type
 * parameters of a method are already instantiated with it (`cloneTypeParameter`). A class's
 * type parameters, which are also those of its construct signatures, aren't recreated, so
 * their constraints and defaults are read through this mapper.
 */
export function outerMapperOfSig(self: Checker, sig: SigId): MapperId {
  const sig2 = checkerTypes(self).sig(sig);
  switch (sig2.kind) {
    case SigDataKind.Decl:
      return sig2.mapper;
    case SigDataKind.Construct:
      return sig2.mapper;
    case SigDataKind.DefaultConstruct:
      return sig2.mapper;
    case SigDataKind.WithReturn: {
      const inner = sig2.sig;
      return outerMapperOfSig(self, inner);
    }
    case SigDataKind.Synth: {
      const of = sig2.value.of;
      // The type parameters of a union signature are those of the first constituent signature
      // that has any.
      for (const part of of) if (listDeref<TypeId>(sigTypeParams(self, part)).length !== 0) return outerMapperOfSig(self, part);
      return MAPPER_ID_IDENTITY;
    }
  }
}

/**
 * True if `param` is a declared type parameter, not a clone created for the type where its
 * signature was found.
 */
function isDeclaredTypeParam(self: Checker, param: TypeId): boolean {
  "use inline";
  const paramData = check_Data(self, param);
  if (paramData.it.kind === TypeDataKind.TypeParam && paramData.it.third === MAPPER_ID_IDENTITY) return true;
  return false;
}

/** `compareTypeParametersIdentical` */
export function typeParametersIdentical(self: Checker, source: Lasting<TypeId[]>, target: Lasting<TypeId[]>): boolean {
  return typeParametersIdenticalWithOuterMappers(self, source, MAPPER_ID_IDENTITY, target, MAPPER_ID_IDENTITY);
}

/**
 * The same for the type parameters of signatures whose outer type parameters are mapped by
 * `sourceOuterMapper` and `targetOuterMapper`.
 */
function typeParametersIdenticalWithOuterMappers(
  self: Checker,
  source: Lasting<TypeId[]>,
  sourceOuterMapper: MapperId,
  target: Lasting<TypeId[]>,
  targetOuterMapper: MapperId,
): boolean {
  if (source.length !== target.length) return false;
  // The constraint of a declared type parameter is instantiated in the same step in which it
  // is renamed.
  const renaming = mapperFrom(self, target, source);
  const pairs = pinned(vecCopied(checkerTypes(self).mapping(targetOuterMapper)));
  const count = Math.min(target.length, source.length);
  for (let i = 0; i < count; i++) pairs.push([target[i], source[i]]);
  const renamingAsDeclared = checkerTypes(self).mapper(pairs);
  const count2 = Math.min(source.length, target.length);
  for (let i = 0; i < count2; i++) {
    const s = source[i];
    const t = target[i];
    if (s === t && sourceOuterMapper === targetOuterMapper) continue;
    const sc = constraintOrUnknownFromTypeParam(self, s);
    const sc2 = isDeclaredTypeParam(self, s) ? instantiate(self, sc, sourceOuterMapper) : sc;
    const tc = constraintOrUnknownFromTypeParam(self, t);
    const tc2 = instantiate(self, tc, isDeclaredTypeParam(self, t) ? renamingAsDeclared : renaming);
    if (!isIdentical(self, sc2, tc2)) return false;
  }
  return true;
}

/** `combineUnionOrIntersectionParameters`. Each parameter is a new symbol with a name and no declaration. */
function combineUnionOrIntersectionParameters(
  self: Checker,
  left: Lasting<SigParam[]>,
  right: Lasting<SigParam[]>,
  isUnion: boolean,
): Vec<SigParam> {
  const leftCount = parameterCount(self, left);
  const rightCount = parameterCount(self, right);
  let longestCount: usize;
  let longest: Lasting<SigParam[]>;
  let shorter: Lasting<SigParam[]>;
  if (leftCount >= rightCount) {
    longestCount = leftCount;
    longest = left;
    shorter = right;
  } else {
    longestCount = rightCount;
    longest = right;
    shorter = left;
  }
  const eitherHasRest = hasEffectiveRestParameter(self, left) || hasEffectiveRestParameter(self, right);
  const needsExtraRest = eitherHasRest && !hasEffectiveRestParameter(self, longest);
  // `minArgumentCount`: the greater of the two as declared, where a rest parameter counts as
  // zero, tuple or not. Here the optionality of the parameters determines the minimum
  // argument count.
  const least = Math.max(minArgs(left), minArgs(right));
  const params = pinned(roomy<SigParam>(longestCount + 1));
  for (let i = 0; i < longestCount; i++) {
    // `tryGetTypeAtPosition`: a missing parameter counts as `unknown`.
    const a = paramTypeAt(self, longest, i) ?? TYPE_ID_UNKNOWN;
    const b = paramTypeAt(self, shorter, i) ?? TYPE_ID_UNKNOWN;
    const combined = isUnion ? intersection(self, [a, b]) : checkerUnion(self, [a, b]);
    const isRest = eitherHasRest && !needsExtraRest && i === longestCount - 1;
    const leftName = i < leftCount ? parameterNameAtPosition(self, left, i) : empty;
    const rightName = i < rightCount ? parameterNameAtPosition(self, right, i) : empty;
    const name = leftName === rightName || rightName === empty ? leftName : leftName === empty ? rightName : empty;
    const name2 = name === empty ? check_Atoms(self).intern(bytesNear(`arg${i}`)) : name;
    const ty = isRest ? arrayOf(self, combined) : combined;
    const optional = !isRest && i >= least;
    const isRequiredRest = isRest && i < least;
    params.push(new SigParam(name2, ty, optional, isRest, isRequiredRest, /* declaration */ null));
  }
  if (needsExtraRest) {
    const element = paramTypeAt(self, shorter, longestCount) ?? TYPE_ID_ANY;
    const name = args;
    const ty = arrayOf(self, element);
    params.push(new SigParam(name, ty, /* optional */ false, /* rest */ true, /* isRequiredRest */ false, /* declaration */ null));
  }
  return params.moved();
}

/**
 * `combineUnionOrIntersectionMemberSignatures`: for a union, parameters are intersected and
 * return types are unioned. For an intersection it's the reverse.
 */
export function combineMemberSignatures(self: Checker, left: SigId, right: SigId, isUnion: boolean): SigId {
  const leftTypeParams = sigTypeParams(self, left);
  const rightTypeParams = sigTypeParams(self, right);
  // `composite.signatures` has `right` unchanged, because `sigReturn` applies `paramMapper`.
  const right2 =
    listDeref<TypeId>(leftTypeParams).length !== 0 &&
    listDeref<TypeId>(rightTypeParams).length !== 0 &&
    !listEq(leftTypeParams, rightTypeParams)
      ? withOwnTypeParams(self, right, listDeref<TypeId>(rightTypeParams), listDeref<TypeId>(leftTypeParams))
      : right;
  const typeParams = listDeref<TypeId>(leftTypeParams).length === 0 ? rightTypeParams : leftTypeParams;
  const lp = sigParams(self, left);
  const rp = sigParams(self, right2);
  let lp2 = lp;
  let rp2 = rp;
  // `tryGetTypeAtPosition` pushes the type resolution of every parameter. Whatever
  // `sigParams` couldn't store, it computed behind its barrier (`eager`).
  if (lp2.kind === ListKind.Own) lp2 = sigParamsUpTo(self, left, USIZE_MAX);
  if (rp2.kind === ListKind.Own) rp2 = sigParamsUpTo(self, right2, USIZE_MAX);
  const params = pinned(combineUnionOrIntersectionParameters(self, listDeref<SigParam>(lp2), listDeref<SigParam>(rp2), isUnion));
  // `combineUnionOrIntersectionThisParam`: like a parameter.
  const l = sigThisType(self, left);
  const r = sigThisType(self, right2);
  const this_ = l !== null && r !== null ? (isUnion ? intersection(self, [l, r]) : checkerUnion(self, [l, r])) : (l ?? r);
  // `left.composite != nil && left.composite.isUnion`, regardless of `isUnion`.
  const sig = checkerTypes(self).sig(left);
  let of: Pinned<Vec<SigId>>;
  done: {
    if (sig.kind === SigDataKind.Synth && sig.value.isUnion) {
      const members = sig.value.of;
      if (members.length > 1) {
        of = vecCopied<u32>(members);
        break done;
      }
    }
    of = vecOf<u32>([left]);
  }
  of.push(right);
  return checkerTypes(self).internSynthSig(
    new SynthSig(
      check_List<TypeId>(self, listDeref<TypeId>(typeParams)),
      check_List(self, params.all()),
      /* ret */ TYPE_ID_BLANK,
      this_,
      check_List<SigId>(self, of.all()),
      isUnion,
    ),
  );
}

/** `GetContainerFlags(node)&ContainerFlagsIsContainer != 0` for a node of that kind. */
function isContainer(kind: Kind): boolean {
  let holds: boolean = kindIsFunctionLike(kind) || kindIsClassLike(kind);
  if (!holds) {
    switch (kind) {
      case Kind.EnumDeclaration:
      case Kind.ObjectLiteralExpression:
      case Kind.TypeLiteral:
      case Kind.JsxAttributes:
      case Kind.InterfaceDeclaration:
      case Kind.ModuleDeclaration:
      case Kind.TypeAliasDeclaration:
      case Kind.JSTypeAliasDeclaration:
      case Kind.MappedType:
      case Kind.SourceFile:
      case Kind.ClassStaticBlockDeclaration:
        holds = true;
        break;
      default:
        holds = false;
    }
  }
  return holds;
}

/**
 * `declaration` as an assignment or `Object.defineProperty` call, with its file. `null` if it's
 * neither.
 */
export function assignmentDeclaration(given: [FileId, Decl]): [FileId, ExprId] | null {
  const [file, declaration] = given;
  if (
    declaration.kind === DeclKind.Expando ||
    declaration.kind === DeclKind.ThisProperty ||
    declaration.kind === DeclKind.ModuleExports ||
    declaration.kind === DeclKind.ExportsProperty
  ) {
    return [file, declaration.value];
  }
  return null;
}

/** `assignment_declaration`, if it's in `file`. */
function assignmentDeclarationIn(file: FileId, declaration: [FileId, Decl]): ExprId | null {
  "use inline";
  const fileId = assignmentDeclaration(declaration);
  if (fileId === null) return null;
  const [of, e] = fileId;
  if (of === file) return e;
  return null;
}

/** The `declarations` that are members of classes, interfaces and type literals. */
export function membersAmong(declarations: Lasting<[FileId, Decl][]>): Vec<[FileId, MemberId]> {
  const all = pinned(new Vec<[u32, u32]>(64));
  for (const [file, decl] of declarations) {
    const fileId: [FileId, MemberId] | null = decl.kind === DeclKind.Member ? [file, decl.value] : null;
    if (fileId === null) continue;
    all.push(fileId);
  }
  return all.moved();
}

/** The facts `createUnionOrIntersectionProperty` gathers about the symbols it combines. */
class Combined implements Value {
  constructor(
    /** The types of the distinct symbols, in member order. Empty if there's only one symbol. */
    readonly types: Pinned<Vec<TypeId>>,
    /** The flags that at least one symbol has. */
    readonly some: PropFlags,
    /** The flags that all symbols have. */
    readonly every: PropFlags,
    readonly isNonUniform: boolean,
    readonly hasLiteral: boolean,
    /** `buildIntersectionShape` ignores one of the symbols when it decides whether the property is optional. */
    readonly hasNonMemberSymbol: boolean,
  ) {}
}

/** The result of `Checker.mayHaveNeverReducedProperty`. */
const enum NeverReduced {
  No,
  Yes,
  /** Only the intersection's shape can tell, because a property is private in a member, or isn't a member symbol. */
  NeedsShape,
}

export class OfPropOfConstituent {
  static hashOne(self: PropOfConstituent): u64 {
    "use inline";
    return self.hashOne();
  }

  static eq(propOfConstituent: PropOfConstituent, other: PropOfConstituent): boolean {
    "use inline";
    return propOfConstituent.eq(other);
  }
}
