"use on demand";
"use among threads";
import { Buf, concat } from "../../../rust/buf.ts";
import { type Bytes, cut, isText } from "../../../rust/bytes.ts";
import { Ref, holdsFor, isSomeAnd, unreachable } from "../../../rust/core.ts";
import { anyFrom, lastPositionFrom, positionFrom } from "../../../rust/lists.ts";
import { floatIn } from "../../../rust/rare.ts";
import { Records, recordsMade, recordsOver } from "../../../rust/records.ts";
import { Vec, isSameList, pinned, roomy, vecCopied } from "../../../rust/vec.ts";
import { Wide } from "../../../rust/wide.ts";
import { isUtf8 } from "../../../simd/utf8.ts";
import { bitOf, int, latin1, letters, subarray, u64, wrapU64 } from "dough";
import {
  ListKind,
  MAX_SERIALIZATION_LEVEL,
  beginFlowLoopCheck,
  checkerUnion,
  filter,
  intersection,
  isValidSpreadType,
  keepUntilChecked,
  mapType,
  mapperOfObjectLiteralType,
  singleCallSignature,
  symbolDeclarationOfObjectType,
  typeOfThisParameter,
  unionReduced,
} from "../../ahead.ts";
import "../../common/answers.ts";
import { OfFileIdAndExprId, type OfFileIdAndPropId } from "../../common/manuals.ts";
import { vecFromIterIn2 } from "../../model/alloc.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { Rc } from "../../model/alloc/rcs/rc.ts";
import { Held } from "../../model/held.ts";
import "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import {
  ATOM_NONE,
  AsyncGenerator,
  AsyncIterable,
  AsyncIterableIterator,
  AsyncIterator,
  AsyncIteratorObject,
  Awaited,
  Extract,
  IterableIterator,
  IteratorObject,
  KNOWN_Array,
  KNOWN_Generator,
  KNOWN_Iterable,
  KNOWN_Iterator,
  KNOWN_Promise,
  KNOWN_String,
  KNOWN_arguments,
  KNOWN_default,
  KNOWN_then,
  KNOWN_undefined,
  KNOWN_value,
  OfU32,
  Omit,
  ReadonlyArray,
  type SemaAtom,
  __proto__,
  atomIsSome,
  done as atomDone,
  empty,
  export_equals,
  exports,
  next as atomNext,
  sym_async_iterator,
  sym_iterator,
} from "../atom.ts";
import {
  type Decl,
  DeclKind,
  FnOwnerKind,
  MemberOwnerKind,
  type Parent,
  ParentKind,
  PatParentKind,
  SYM_FLAGS_ACCESSOR,
  SYM_FLAGS_ALIAS,
  SYM_FLAGS_ASSIGNMENT,
  SYM_FLAGS_CLASS,
  SYM_FLAGS_CLASS_MEMBER,
  SYM_FLAGS_ENUM,
  SYM_FLAGS_ENUM_MEMBER,
  SYM_FLAGS_FUNCTION,
  SYM_FLAGS_MODULE_EXPORTS,
  SYM_FLAGS_NAMESPACE,
  SYM_FLAGS_PROPERTY,
  SYM_FLAGS_TYPE,
  SYM_FLAGS_TYPE_ALIAS,
  SYM_FLAGS_VALUE,
  SYM_FLAGS_VALUE_MODULE,
  SYM_FLAGS_VARIABLE,
  type ScopeId,
  type SymFlags,
  ThrownSymFlags,
  UNREACHABLE,
  declMembersOfClassOrInterface,
  equalsDecl,
  equalsPatParent,
  getValueOfDecl,
  patParentHasDotDotDotToken,
  patParentHasTypeAnnotation,
  patParentInitializer,
  scopeIdIsSome,
  symbolIdIsNone,
  symbolIdIsSome,
} from "../bind/index.ts";
import {
  followsUntypedVariables,
  followsVariablesThatStartEmpty,
  hasOnlyDefaultAtRunTime,
  isMadeByLoader,
  isNonStrictFileInStrictProgram,
  keepsUniqueSymbol,
  moduleOptions,
  noUncheckedIndexedAccessAt,
} from "./aot/compiled-file.ts";
import { checkComputedPropertyName, checkExpression, isOptionalInAssignParameterType } from "./check-source-file.ts";
import {
  IncludePatternInType,
  ReportErrors,
  contextualParamType,
  contextualSignature,
  contextualType,
  declaredOrContextualReturnType,
  getContextuallyTypedParameterType,
  impliedByPattern,
  instantiateContextualType,
  isGivenToWhatHasNoDeclaration,
  isOwnContextualSignature,
  isResolvingReturnType,
  restoreRechecked,
  setRecheckedAside,
  takesContext,
  typeFromBindingElement,
} from "./context.ts";
import {
  declaredType,
  defaultConstructBaseSig,
  identityMapper,
  identityMapperWithAdopted,
  isInstantiating,
  isOptionalCallSignatureOf,
  paramTypeAt,
  paramTypeOfFullSignature,
  sigDecl,
  sigParamsWithFirst,
  sigReturn,
  sigThisType,
  typeFromNode,
  typeOfParameterAskedFor,
  typeReference,
} from "./decl.ts";
import { enclosingScopeOfPat } from "./enclosing-declaration.ts";
import {
  errorAndMaybeSuggestAwait,
  errorRangeOfDeclaration,
  reportUnresolvedEntityName,
  spanOfParenthesizedExpr,
  startInsideParentheses,
} from "./errors.ts";
import { declarationNameAt, reducedApparentType } from "./errors-access.ts";
import { spanOfAliasDeclaration } from "./errors-aliases.ts";
import {
  checkTypeAssignableToAndOptionallyElaborate,
  returnTypeFromAnnotation,
  unwrapReturnType,
  valueDeclarationOfVariableName,
} from "./errors-assign.ts";
import { spanOfSignatureDeclaration } from "./errors-call.ts";
import { commonjsValueDeclaration, reportCircularAccessors, reportCircularReturnType } from "./errors-circular.ts";
import { isCheckedNoLaterThan } from "./errors-duplicates.ts";
import { identifierOfSignatureParameter, isNameOfAType, isPrivateWithinAmbient } from "./errors-implicit.ts";
import { checkRightHandSideOfForOf } from "./errors-iteration.ts";
import { isCheckJs } from "./errors-js.ts";
import { checkExportSymbolOfAlias } from "./errors-modules.ts";
import { rootDeclaration, rootPattern } from "./errors-names-and-exports.ts";
import { isImmediatelyInvoked } from "./errors-order.ts";
import { getContainingFunction } from "./errors-statements.ts";
import { checkTypeAssignableTo, checkTypeAssignableToEx, reportDiagnostic } from "./explain-relation.ts";
import {
  cacheTypesOfExprsInCycle,
  cachedTypeOfExpr,
  checkExpressionCachedEx,
  checkExpressionEx,
  checkExpressionUncached,
  contextuallyCheckFunctionExpressionOrObjectLiteralMethod,
  hasJsLiteralFlag,
  isConstContext,
  isContextSensitiveFunctionOrMethod,
  isParameterTypeUnassigned,
  isValidConstAssertionArgument,
  maybeTypeOfKind,
  quickTypeOfExpr,
  symbolOfIdentifier,
  takeCachedInCycle,
  typeOfExpr,
} from "./expr.ts";
import type { Checker } from "./flow.ts";
import { getPropertyNameForPropertyNameNode } from "./grammarchecks.ts";
import {
  CHECK_MODE_REST_BINDING_ELEMENT,
  CHECK_MODE_SKIP_GENERIC_FUNCTIONS,
  type CheckMode,
  type Provisional,
  type Query,
  type QueryFrame,
  QueryKind,
  areReachableOnlyByImporters,
  arrayElement,
  arrayOf,
  atoms as check_Atoms,
  beginRecheck,
  beginScope,
  cacheProvisionally,
  checkerBound,
  checkerHir,
  checkerTypes,
  createPromiseReturnType,
  cycleResult,
  data as check_Data,
  earlyRead,
  endRecheck,
  endScope,
  endScopeByCounters,
  enter,
  equalsQuery,
  everyType,
  fresh,
  generatorOf,
  getGlobalSymbol,
  globalRef,
  globalTypeOfArity,
  hasAnyFlag,
  hasTypeVariables,
  incompleteFlowResult,
  innermostInFlight,
  intern,
  internKey,
  interruptions,
  isAny,
  isArray,
  isArrayOrTuple,
  isBelowStaleResolution,
  isDeferred,
  isFreshLiteral,
  isGlobalRef,
  isInFlight,
  isNullish,
  isParameterBeingAssigned,
  isPrimitive,
  isRechecking,
  isRequestedEagerly,
  isResolution,
  isResolving,
  isStackLow,
  isStringLike,
  isTuple,
  isTypeVariable,
  isUnion,
  isUnit,
  leave,
  leaveWithoutPop,
  markTaintedFrom,
  nonCacheableMark,
  noteResult,
  noteUnassignedType,
  numberLiteral,
  optional,
  optionalProperty,
  parts as check_Parts,
  promiseOf,
  provisional,
  querySyntax,
  readonlyArrayOf,
  regular,
  retryTooDeepQuery,
  someType,
  storedInCycle,
  stringLiteral,
  synth,
  taintFrom,
  tuple,
  typeParam,
  widenLiteral,
} from "./index.ts";
import { sliceTuple } from "./infer.ts";
import { instantiate, instantiateResultOfSig } from "./instantiate.ts";
import { declarationsOfMember, declarationsOfSymbolOfCheckedDeclaration, mergedSymbolOfProperty } from "./late-bound.ts";
import {
  type AccessNode,
  AccessNodeKind,
  composeMapperOfProp,
  getFirstOfAccessNode,
  indexTypeOfType,
  indexedAccessOfBindingElement,
  isGeneric,
  isGenericIndexType,
  isGenericObjectType,
  keyTypeOfName,
  keyTypeOfProp,
  keyof,
  nameTypeOfCopy,
} from "./mapped.ts";
import { prepareQueryForFn, prepareQueryForPat } from "./order.ts";
import { nameOfAssignmentDeclaration } from "./print.ts";
import { ThrownTaskOpen } from "./records.ts";
import {
  baseConstraintOf,
  baseConstraintOrType,
  isAssignable,
  isEmptyObjectType,
  isFreshObjectLiteralKind,
  isGenericTupleType,
  isInstantiable,
  isObjectLiteralKind,
  isSubtype,
  minArgumentCountFor,
  propertyInType,
} from "./relate.ts";
import { errorSpanOfDeclaration, spanOfToken } from "./related.ts";
import {
  SpreadSymbolOptions,
  apparentType,
  assignmentDeclaration,
  baseConstraint,
  baseConstructorTypeOfClass,
  checkerMembers,
  copyOf,
  declaredProperties,
  getNamedMembers,
  getPropertyOfType,
  getPropertyOfTypeEx,
  getSpreadSymbol,
  getTypeOfPrototypeProperty,
  getWidenedTypeForAssignmentDeclaration,
  isConstEnumObject,
  isNumericName,
  isPrototypeSymbol,
  isSpreadableProperty,
  isSymbolOrSymbolForCall,
  mayBeReduced,
  memberName,
  membersAmong,
  numberName,
  propRef,
  reduced as shapeReduced,
  resolveSpreadSymbolsOfWidenedLiteral,
  signatures as shapeSignatures,
  structured,
  symbolOfMember,
  tupleElementUnion,
  typeArguments,
  typeOfMembersUncached,
  typeOfProp,
  uniqueSymbolOfVariable,
  valueDeclarationOfProp,
} from "./shape.ts";
import { isSomeTypeOfKind } from "./shortcuts.ts";
import { cachedReturnType } from "./signature-links.ts";
import {
  type Arg,
  ArgKind,
  Reported,
  TypeNotIterable,
  addDeferredDiagnostic,
  addDiagnostic,
  addDiagnosticOf,
  errorAt,
  isReportedInTime,
  logReportedInCycle,
  logReportedInFlowLoop,
  newDiagnostic,
  newDiagnosticChain,
  settleReportedWithoutEntry,
  takeReportedFrom,
} from "./sink.ts";
import { endInsideParentheses, endOfMemberName, endOfNameAt, endOfParam, endOfPat, endOfProp, endOfTokenAt } from "./spans.ts";
import { type Stored, newStored } from "./task.ts";
import {
  type ClassId,
  EXPR_ID_NONE,
  type ExprId,
  type ExprKind,
  ExprKindTag,
  FLAGS_AMBIENT,
  FLAGS_ASYNC,
  FLAGS_EXPORT,
  FLAGS_GENERATOR,
  FLAGS_MISSING_BODY,
  FLAGS_OPTIONAL,
  FLAGS_READONLY,
  FLAGS_REST,
  FN_ID_NONE,
  FileKind,
  FnBodyKind,
  type FnId,
  FnKind,
  JsDocTypeOwnerKind,
  MemberKind,
  type NameId,
  NameKind,
  PAT_ID_NONE,
  type ParamId,
  type PatId,
  PatKindTag,
  type PropId,
  type PropKey,
  PropKeyKind,
  PropKind,
  ResolutionMode,
  type Span,
  StmtKindTag,
  TYPE_NODE_ID_NONE,
  type TypeNodeId,
  TypeNodeKindTag,
  type VarDeclId,
  VarKind,
  exprIdFrom,
  exprIdIsNone,
  exprIdIsSome,
  fileInIsInJsdoc,
  fileInIsInWith,
  fileInJsdocType,
  fnIdIsNone,
  fnIdIsSome,
  isParenthesized,
  isPrivateNameAt,
  memberIdFrom,
  paramIdFrom,
  paramIdIsSome,
  patElemIdFrom,
  patIdIsNone,
  patPropIdFrom,
  propIdFrom,
  propKeyName,
  stmtIdFrom,
  stmtIdIsSome,
  typeNodeIdIsNone,
  typeNodeIdIsSome,
  typeParamIdFrom,
} from "../hir.ts";
import { fileInCheckedKind } from "../hir/expr-flags.ts";
import {
  type FileInInArena,
  Kind,
  type Node,
  NodeDataKind,
  exprIdToNode,
  kindIsAccessExpression,
  kindIsClassLike,
  kindIsFunctionLike,
  paramIdToNode,
  patIdToNode,
} from "../node.ts";
import { EntityNameLookup, type FileId, Sym, type UsageImporter, type UsageMode, aliasLikeExpression } from "../program.ts";
import { ThrownU32AndMemberId } from "../records.ts";
import "../table.ts";
import {
  ACCESS_FLAGS_ALLOW_MISSING,
  ACCESS_FLAGS_EXPRESSION_POSITION,
  type AccessFlags,
  BIGINT,
  BIGINT_LITERAL,
  BOOLEAN_LITERAL,
  ELEM_FLAGS_OPTIONAL,
  ELEM_FLAGS_REST,
  ELEM_FLAGS_VARIADIC,
  ES_SYMBOL,
  FollowIsBound,
  INDEX,
  INSTANTIABLE_NON_PRIMITIVE,
  IndexInfo,
  Literalness,
  MAPPER_ID_IDENTITY,
  type MapperId,
  NUMBER,
  NUMBER_LITERAL,
  OBJECT_FLAGS_CONTAINS_OBJECT_OR_ARRAY_LITERAL,
  OBJECT_FLAGS_CONTAINS_WIDENING_TYPE,
  OBJECT_FLAGS_NON_INFERRABLE_TYPE,
  OBJECT_FLAGS_REQUIRES_WIDENING,
  OfTypesTypeId,
  OriginKind,
  PROP_FLAGS_ACCESSOR,
  PROP_FLAGS_METHOD,
  PROP_FLAGS_OPTIONAL,
  PROP_FLAGS_PRIVATE,
  PROP_FLAGS_PROTECTED,
  PROP_FLAGS_READONLY,
  PROP_FLAGS_REGULAR,
  PROP_FLAGS_WIDEN,
  PROP_FLAGS_WRITE_ONLY,
  Prop,
  PropSourceKind,
  STRING,
  STRING_LITERAL,
  STRING_MAPPING,
  Shape,
  SigDataKind,
  type SigId,
  type SigParam,
  TEMPLATE_LITERAL,
  TYPE_ID_ANY,
  TYPE_ID_AUTO,
  TYPE_ID_BLANK,
  TYPE_ID_EMPTY_OBJECT,
  TYPE_ID_ERROR,
  TYPE_ID_FALSE,
  TYPE_ID_IMPLICIT_NEVER,
  TYPE_ID_MISSING,
  TYPE_ID_NEVER,
  TYPE_ID_NULL,
  TYPE_ID_NULL_WIDENING,
  TYPE_ID_NUMBER,
  TYPE_ID_STRING,
  TYPE_ID_SYMBOL,
  TYPE_ID_TRUE,
  TYPE_ID_UNDEFINED,
  TYPE_ID_UNDEFINED_WIDENING,
  TYPE_ID_UNKNOWN,
  TYPE_ID_VOID,
  TYPE_VARIABLE,
  TypeArgumentsKind,
  TypeDataKind,
  type TypeId,
  TypeKeyKind,
  UNDEFINED,
  UNIQUE_ES_SYMBOL,
  followIsBoundToUnimportedFile_TypesTypeId2,
  literalnessIsOfPattern,
  literalnessWidened,
  typeArgumentsActual,
  typeIdIsNever,
  typeIdIsNull,
  typeIdIsUndefined,
} from "../types.ts";
import { type List, isListed, listDefault, listDeref } from "../util.ts";

export class CheckerAsEntityNameLookup extends EntityNameLookup {
  constructor(readonly it: Checker) {
    super();
  }

  getSymbol(a: Sym | null, b: u32): Sym | null {
    return checkerEntityNameLookupGetSymbol(this.it, a, b);
  }

  resolveAlias(a: Sym): Sym | null {
    return checkerEntityNameLookupResolveAlias(this.it, a);
  }
}

const BUILTIN: [Bytes, Bytes, Bytes, Bytes] = [
  letters("ArrayIterator"),
  letters("MapIterator"),
  letters("SetIterator"),
  letters("StringIterator"),
];

const ITERATION_TYPES_OF_GLOBAL_REFERENCE_TABLE: Lasting<Bytes[]> = [BUILTIN[0], BUILTIN[1], BUILTIN[2], BUILTIN[3]];

const TYPE_NOT_ITERABLE_ERROR_TABLE: Lasting<u32[]> = [TYPE_ID_ANY, TYPE_ID_ANY, TYPE_ID_ANY];

export function equalsAliasTarget(aliasTarget: AliasTarget, aliasTarget2: AliasTarget): boolean {
  switch (aliasTarget.kind) {
    case AliasTargetKind.Symbol:
      return aliasTarget2.kind === AliasTargetKind.Symbol && aliasTarget.value.equals(aliasTarget2.value);
    case AliasTargetKind.Property:
      return (
        aliasTarget2.kind === AliasTargetKind.Property &&
        aliasTarget.first === aliasTarget2.first &&
        aliasTarget.second === aliasTarget2.second &&
        aliasTarget.third === aliasTarget2.third
      );
    case AliasTargetKind.Unknown:
      return aliasTarget2.kind === AliasTargetKind.Unknown;
  }
}

/** `WideningContext` */
export class WideningContext implements Value {
  constructor(
    public parent: usize | null,
    public propertyName: SemaAtom,
    public siblings: Pinned<Rc<Lasting<TypeId[]>, Lasting<TypeId[]>>> | null,
    public resolvedProperties: Pinned<Rc<Lasting<Pinned<Prop>[]>, Lasting<Pinned<Prop>[]>>> | null,
    readonly childContexts: Inline<Pinned<HashMap<SemaAtom, usize, typeof OfU32>>>,
    readonly widenedTypes: Inline<Pinned<HashMap<TypeId, TypeId, typeof OfTypesTypeId>>>,
  ) {}

  moved(): WideningContext {
    return new WideningContext(
      this.parent,
      this.propertyName,
      this.siblings,
      this.resolvedProperties,
      this.childContexts.moved(),
      this.widenedTypes.moved(),
    );
  }

  become(this: Pinned<WideningContext>, other: WideningContext): void {
    this.parent = other.parent;
    this.propertyName = other.propertyName;
    this.siblings = other.siblings;
    this.resolvedProperties = other.resolvedProperties;
    this.childContexts.become(other.childContexts);
    this.widenedTypes.become(other.widenedTypes);
  }
}

/** The result of `resolveAlias`. */
export const enum AliasTargetKind {
  Symbol,
  /**
   * A property, which has no `Sym`: its owner type (`never` if it has none), its name, and its
   * type if finding the property already resolved it. The type is `null` if `resolveAlias`
   * doesn't request it. See `typeOfAliasTarget`.
   */
  Property,
  /** `unknownSymbol` */
  Unknown,
}
export type AliasTarget =
  | { readonly kind: AliasTargetKind.Symbol; readonly value: Sym }
  | { readonly kind: AliasTargetKind.Property; readonly first: TypeId; readonly second: SemaAtom; readonly third: TypeId | null }
  | { readonly kind: AliasTargetKind.Unknown };

function aliasTargetFrom(symbol: Sym): AliasTarget {
  return { kind: AliasTargetKind.Symbol, value: symbol };
}

export function aliasTargetSymbol(self: AliasTarget): Sym | null {
  "use inline";
  if (self.kind === AliasTargetKind.Symbol) return self.value;
  return null;
}

export function checkerEntityNameLookupGetSymbol(self: Checker, tableSymbol: Sym | null, meaning: SymFlags): Sym | null {
  return getSymbol(self, tableSymbol, meaning);
}

function checkerEntityNameLookupResolveAlias(self: Checker, alias: Sym): Sym | null {
  "use inline";
  const files = self.files;
  const target = files.resolveAlias(alias);
  if (files.hasSymbolToCombine(alias) || (target === null && files.mayBePropertyOfExportEquals(alias)))
    return aliasTargetByTypes(self, alias) ?? target;
  return target;
}

const enum WideningKind {
  FunctionReturn,
  GeneratorNext,
  GeneratorYield,
}

/**
 * The type `reportCircularityError` returns for a declaration whose type annotation is
 * `annotation`.
 */
function circularityErrorType(annotation: TypeNodeId): TypeId {
  "use inline";
  if (typeNodeIdIsSome(annotation)) return TYPE_ID_ERROR;
  return TYPE_ID_ANY;
}

/**
 * True if `getTypeOfSymbol` calls `getTypeOfVariableOrParameterOrProperty` for a symbol with
 * `flags` and `valueDeclaration`. It tests for an accessor first, and neither
 * `getTypeOfAccessors` nor `getTypeOfAlias` assigns or reports anything when `pushTypeResolution`
 * fails.
 */
function isVariableOrProperty(flags: SymFlags, valueDeclaration: [FileId, Decl] | null): boolean {
  "use inline";
  return (
    (flags & SYM_FLAGS_ACCESSOR) === 0 &&
    ((flags & (SYM_FLAGS_VARIABLE | SYM_FLAGS_PROPERTY)) !== 0 ||
      (valueDeclaration !== null && (valueDeclaration[1].kind === DeclKind.Expando || valueDeclaration[1].kind === DeclKind.ThisProperty)))
  );
}

export class IterationTypes implements Value {
  constructor(
    readonly yielded: TypeId,
    readonly returned: TypeId,
    readonly next: TypeId,
  ) {}
}

/**
 * `IterationTypes`: the yield type, the return type and the next type. Any of them may be missing.
 * If all are missing, the type isn't iterable.
 */
export class Iter3 implements Value {
  constructor(
    readonly y: TypeId | null,
    readonly r: TypeId | null,
    readonly n: TypeId | null,
  ) {}

  static default(): Iter3 {
    return new Iter3(null, null, null);
  }

  hasTypes(): boolean {
    "use inline";
    return this.y !== null || this.r !== null || this.n !== null;
  }

  /**
   * `IterationTypes{c.anyType, c.anyType, c.anyType}`, whichever kind of `any` `found` is,
   * except that an unresolved type stays unresolved.
   */
  static any(found: TypeId): Iter3 {
    "use inline";
    const ty = found === TYPE_ID_BLANK ? found : TYPE_ID_ANY;
    return new Iter3(ty, ty, ty);
  }
}

/** `IterationUse` */
export const enum IterationUse {
  Element,
  ForOf,
  ForAwaitOf,
  Spread,
  Destructuring,
  /** `IterationUseForOf` from `getExplicitTypeOfSymbol`, which passes no `errorNode`. */
  ForOfInFlow,
  /** `IterationUseForAwaitOf` from `getExplicitTypeOfSymbol`, which passes no `errorNode`. */
  ForAwaitOfInFlow,
  /**
   * `IterationUseDestructuring` from `getTypeOfDestructuredArrayElement`,
   * `getTypeOfDestructuredSpreadExpression` and the rest element of a destructuring pattern in
   * `checkArrayLiteral`, which pass no `errorNode`.
   */
  DestructuringInFlow,
  YieldStar,
  AsyncYieldStar,
  GeneratorReturnType,
  AsyncGeneratorReturnType,
}

function iterationUseYieldStar(isAsync: boolean): IterationUse {
  "use inline";
  if (isAsync) return IterationUse.AsyncYieldStar;
  return IterationUse.YieldStar;
}

/** `IterationUseAllowsSyncIterablesFlag` */
function iterationUseAllowsSync(self: IterationUse): boolean {
  return self !== IterationUse.AsyncGeneratorReturnType;
}

/** `IterationUseAllowsAsyncIterablesFlag` */
function iterationUseAllowsAsync(self: IterationUse): boolean {
  "use inline";
  if (
    self === IterationUse.ForAwaitOf ||
    self === IterationUse.ForAwaitOfInFlow ||
    self === IterationUse.AsyncYieldStar ||
    self === IterationUse.AsyncGeneratorReturnType
  )
    return true;
  return false;
}

/** `IterationUseForOfFlag`, which always comes with `IterationUseAllowsStringInputFlag`. */
function iterationUseIsForOf(self: IterationUse): boolean {
  "use inline";
  if (
    self === IterationUse.ForOf ||
    self === IterationUse.ForAwaitOf ||
    self === IterationUse.ForOfInFlow ||
    self === IterationUse.ForAwaitOfInFlow
  )
    return true;
  return false;
}

/** `use & IterationUseCacheFlags` */
function iterationUseCacheFlags(self: IterationUse): u8 {
  return bitOf(iterationUseAllowsSync(self)) | (bitOf(iterationUseAllowsAsync(self)) << 1) | (bitOf(iterationUseIsForOf(self)) << 2);
}

/** No caller in tsgo passes an `errorNode` with it. */
function iterationUseHasNoErrorNode(self: IterationUse): boolean {
  return iterationUseCodeForSentType(self) === null;
}

/** The error code reported when `next` doesn't accept the sent type. `null` if nothing is sent. */
function iterationUseCodeForSentType(self: IterationUse): u32 | null {
  switch (self) {
    case IterationUse.ForOf:
    case IterationUse.ForAwaitOf:
      return 2763;
    case IterationUse.Spread:
      return 2764;
    case IterationUse.Destructuring:
      return 2765;
    case IterationUse.YieldStar:
    case IterationUse.AsyncYieldStar:
      return 2766;
    default:
      return null;
  }
}

/** The message of `reportTypeNotIterableError`. */
function typeNotIterableCode(allowsAsync: boolean): u32 {
  "use inline";
  if (allowsAsync) return 2504;
  return 2488;
}

const enum IteratorMethod {
  Next,
  Return,
  Throw,
}

/** The type of `sym` as a value. */
export function typeOfSymbol(self: Checker, sym: Sym): TypeId {
  const view = self.task.getView();
  const snapshot = view !== null && self.task.file !== sym.file ? view.snapshotWithoutHiddenCommits(sym.file) : null;
  if (snapshot !== null) {
    const known = self.recentSymbolTypes.get(sym, snapshot);
    if (known !== null) return known;
  }
  const known = self.p.symbolTypes.get(self.task, sym);
  if (known !== null) {
    if (snapshot !== null) self.recentSymbolTypes.put(sym, snapshot, known);
    return known;
  }
  return resolveTypeOfSymbol(self, sym);
}

function resolveTypeOfSymbol(self: Checker, sym: Sym): TypeId {
  "use noinline";
  for (;;) {
    const ty = resolveTypeOfSymbolOnce(self, sym);
    if (self.unwindTo !== self.stack.length || !retryTooDeepQuery(self, { kind: QueryKind.Symbol, value: sym })) return ty;
    const known = self.p.symbolTypes.get(self.task, sym);
    if (known !== null) return known;
  }
}

/** Inlined, because a separate stack frame would add one frame per variable in a chain. */
function resolveTypeOfSymbolOnce(self: Checker, sym: Sym): TypeId {
  "use inline";
  let valueDeclaration = self.files.valueDeclaration(sym);
  // A parameter property has the type of its parameter, which is a separate query, unless it's one symbol with
  // an accessor: `getTypeOfSymbol` tests for an accessor first.
  const decl: [u32, Decl] | null = valueDeclaration;
  if (decl !== null && decl[1].kind === DeclKind.ParameterProperty) {
    const file = decl[0];
    const p = getValueOfDecl(decl[1]);
    if ((self.files.flags(sym) & SYM_FLAGS_ACCESSOR) === 0) {
      const scope = beginScope(self);
      const ty = typeOfParam(self, file, p);
      // Cached here once it's cached there, because every `this.x` queries it. The cached value is copied,
      // because `ty` can be provisional while the final type is stored.
      const pat = checkerHir(self, file).params[p].pat;
      const get2 = self.p.patTypes.get(self.task, [file, pat]);
      const cached = get2 !== null ? get2[0] : null;
      const result = endScope(self, scope);
      if (!(result instanceof ThrownTaskOpen) && cached !== null) {
        const stored: Stored = result as u64;
        self.p.symbolTypes.insert(self.task, sym, cached, stored);
      }
      return ty;
    }
  }
  // This comes before the query is entered, because `lateBindMember` resolves the names of
  // the other members, which may re-enter this query.
  const tableFlags = self.files.flags(sym);
  let flags: SymFlags = tableFlags;
  const members = pinned(new Vec<[u32, u32]>(64));
  const declarations = listDefault<[FileId, Decl]>();
  let members2 = members as Pinned<Vec<[u32, u32]>>;
  let declarations2 = declarations as List<[FileId, Decl]>;
  if ((flags & SYM_FLAGS_CLASS_MEMBER) !== 0) {
    const mergedSymbol: [SymFlags, [FileId, Decl] | null, List<[FileId, Decl]>] = mergedSymbolOfProperty(self, sym);
    const lhs = mergedSymbol[0];
    const mergedSymbolLhs: [FileId, Decl] | null = mergedSymbol[1];
    const lhs2: List<[FileId, Decl]> = mergedSymbol[2];
    flags = lhs;
    valueDeclaration = mergedSymbolLhs;
    declarations2 = lhs2;
    members2 = membersAmong(listDeref<[FileId, Decl]>(declarations2));
    const known = self.p.symbolTypes.get(self.task, sym);
    if (known !== null) return known;
    // `getTypeOfVariableOrParameterOrPropertyWorker`, "Handle prototype property": before
    // `pushTypeResolution`, and after the test for an accessor in `getTypeOfSymbol`.
    if ((flags & SYM_FLAGS_ACCESSOR) === 0 && isPrototypeSymbol(self, sym)) {
      const class_ = self.files.parentOfSymbol(sym);
      if (class_ !== null) return getTypeOfPrototypeProperty(self, class_);
    }
  }
  // `getSymbol` and `symbolIsValue` find an alias by `getSymbolFlags`, which resolves it, so
  // it has its `aliasTarget` before `getTypeOfAlias` pushes a resolution. Nothing finds
  // `export=` that way (`resolveExportByName`).
  if (
    (flags & SYM_FLAGS_ALIAS) !== 0 &&
    (flags & SYM_FLAGS_VALUE) === 0 &&
    self.files.symbol(sym).name !== export_equals &&
    !isResolving(self, { kind: QueryKind.Symbol, value: sym })
  ) {
    resolveAlias(self, sym);
    const known = self.p.symbolTypes.get(self.task, sym);
    if (known !== null) return known;
  }
  // `checkCallExpression` checks the descriptor of
  // `Object.defineProperty(f, "name", descriptor)` before anything requests the type of
  // `name`: the text `reportNonexistentProperty` prints for an access in the descriptor
  // starts the resolution.
  let inReport = self.reportingNonexistent.length !== 0;
  if (inReport) {
    const decl: [u32, Decl] | null = valueDeclaration;
    done: {
      if (decl !== null && decl[1].kind === DeclKind.Expando) {
        const file = decl[0];
        const e = getValueOfDecl(decl[1]);
        if (checkerHir(self, file).exprs[e].kind.kind === ExprKindTag.Call) {
          inReport = true;
          break done;
        }
      }
      inReport = false;
    }
  }
  if (inReport) {
    const query: Query = { kind: QueryKind.Symbol, value: sym } as Query;
    if (subarray(self.stack.room, self.resolutionStart, self.stack.length).some(other => equalsQuery(other, query)))
      return typeOfCircularSymbol(self, sym, flags, valueDeclaration, null);
  }
  const raw = provisional(self, { kind: QueryKind.Symbol, value: sym });
  if (raw !== null) return int(raw & 0xffffffffn);
  if (!enter(self, { kind: QueryKind.Symbol, value: sym })) {
    if (!self.foundCycle) {
      // `getTypeOfFuncClassEnumModule` has no guard against re-entry. For a class whose
      // base expression refers to it, `getBaseConstructorTypeOfClass` finds the cycle,
      // and the reference has the type of the class without a base type variable.
      const from = Math.min(self.resolutionStart, self.stack.length);
      if ((self.files.flags(sym) & SYM_FLAGS_CLASS) !== 0) {
        const query: Query = { kind: QueryKind.Symbol, value: sym } as Query;
        if (subarray(self.stack.room, from, self.stack.length).some(other => equalsQuery(other, query))) {
          const ty = typeOfClassValue(self, sym);
          if (!self.foundCycle) return ty;
          // `links.resolvedType`
          const stored = cycleResult(self);
          return self.p.symbolTypes.insert(self.task, sym, ty, stored);
        }
      }
      return TYPE_ID_BLANK;
    }
    const ty = typeOfCircularSymbol(self, sym, flags, valueDeclaration, null);
    const ty2 = cacheCircularityErrorType(self, sym, flags, valueDeclaration, ty);
    const decl: [u32, Decl] | null = valueDeclaration;
    if (decl !== null && (decl[1].kind === DeclKind.Var || decl[1].kind === DeclKind.Param)) {
      const file = decl[0];
      const pat = getValueOfDecl(decl[1]);
      reportCircularityErrorOfPat(self, { kind: QueryKind.Pat, first: file, second: pat }, file, pat);
    } else if (isVariableOrProperty(flags, valueDeclaration)) {
      const all = listDeref<[FileId, Decl]>(declarations2);
      const first = all.length > 0 ? all[0] : null;
      reportCircularityErrorOfProperty(self, sym, valueDeclaration, first, ty2);
    }
    return ty2;
  }
  // `checkExpressionCached` has no guard against re-entry, so the descriptor is checked again from the start.
  const resolutionStart = self.resolutionStart;
  if (inReport) self.resolutionStart = self.stack.length - 1;
  // `getTypeOfSymbol` tests for an accessor, then for a property, then for a method.
  const isProperty = (flags & SYM_FLAGS_PROPERTY) !== 0 && (flags & SYM_FLAGS_ACCESSOR) === 0;
  const decl2: [u32, Decl] | null = valueDeclaration;
  let ty: TypeId;
  done: {
    if (decl2 !== null && decl2[1].kind === DeclKind.Member) {
      const file = decl2[0];
      const m = getValueOfDecl(decl2[1]);
      if (isProperty && checkerHir(self, file).members[m].kind === MemberKind.Method) {
        // `getTypeOfVariableOrParameterOrPropertyWorker`, `case ast.KindMethodDeclaration`:
        // `checkObjectLiteralMethod` ends with `getTypeOfSymbol(getSymbolOfDeclaration(node))`.
        ty = typeOfSymbol(self, sym);
        break done;
      }
    }
    if (members2.length === 0) {
      ty = typeOfSymbolUncached(self, sym);
    } else {
      ty = typeOfMembersUncached(self, members2.all());
    }
  }
  self.resolutionStart = resolutionStart;
  // For `module` and `exports`, `getTypeOfVariableOrParameterOrPropertyWorker` returns
  // without `popTypeResolution`: only a `pushTypeResolution` that fails reports.
  const isModuleExports = (tableFlags & SYM_FLAGS_MODULE_EXPORTS) !== 0;
  const serial: u64 = self.frames.length > 0 ? self.frames.room[self.frames.length - 1].serial : 0n;
  // A stale entry above the alias hides it from `findResolutionCycleStartIndex`, so a nested
  // call may have resolved it too.
  const isHiddenAlias =
    (tableFlags & SYM_FLAGS_ALIAS) !== 0 && checkerHir(self, sym.file).isJs && isBelowStaleResolution(self, self.stack.length - 1);
  const isAliasInCycle =
    (tableFlags & SYM_FLAGS_ALIAS) !== 0 &&
    self.frames.length > 0 &&
    self.frames.room[self.frames.length - 1].circular &&
    checkerHir(self, sym.file).isJs;
  const left = isModuleExports ? leaveWithoutPop(self, sym) : leave(self, { kind: QueryKind.Symbol, value: sym });
  // In the cycle the alias had the error type.
  if (isAliasInCycle && !(left instanceof ThrownTaskOpen)) {
    // As in `cycleResult`.
    self.task.stopWritingImmediately();
    cacheTypesOfExprsInCycle(self, sym.file, serial);
  }
  if (self.leftACycle && !isModuleExports) {
    const ty2 = typeOfCircularSymbol(self, sym, flags, valueDeclaration, ty);
    const decl: [u32, Decl] | null = valueDeclaration;
    let isUnassigned: boolean;
    done3: {
      if (decl !== null && (decl[1].kind === DeclKind.Var || decl[1].kind === DeclKind.Param)) {
        const file = decl[0];
        const pat = getValueOfDecl(decl[1]);
        if (isDeferredToAssignParameterType(self, file, pat, ty2)) {
          isUnassigned = true;
          break done3;
        }
      }
      isUnassigned = false;
    }
    let storedType: TypeId;
    if (isUnassigned) {
      storedType = ty2;
    } else if ((tableFlags & SYM_FLAGS_ALIAS) !== 0) {
      // `getTypeOfAlias` assigns it regardless of what a nested call assigned.
      const stored = cycleResult(self);
      storedType = assignTypeOfAlias(self, sym, ty2, stored, serial);
    } else {
      const stored = cycleResult(self);
      storedType = self.p.symbolTypes.insert(self.task, sym, ty2, stored);
    }
    const all = listDeref<[FileId, Decl]>(declarations2);
    const first = all.length > 0 ? all[0] : null;
    if (valueDeclaration !== null && valueDeclaration[1].kind === DeclKind.Member && (flags & SYM_FLAGS_ACCESSOR) !== 0) {
      reportCircularAccessors(self, sym, members2.all());
    } else if (
      valueDeclaration !== null &&
      (valueDeclaration[1].kind === DeclKind.Member ||
        valueDeclaration[1].kind === DeclKind.Expando ||
        valueDeclaration[1].kind === DeclKind.ThisProperty)
    ) {
      reportCircularityErrorOfProperty(self, sym, valueDeclaration, first, ty2);
    } else if ((flags & SYM_FLAGS_ALIAS) !== 0 && (flags & SYM_FLAGS_VALUE) === 0) {
      reportCircularityErrorOfAlias(self, sym);
    } else if ((flags & (SYM_FLAGS_VARIABLE | SYM_FLAGS_PROPERTY)) !== 0) {
      reportCircularityErrorOfProperty(self, sym, valueDeclaration, first, ty2);
    }
    // The caller gets the same as below.
    if ((flags & SYM_FLAGS_ACCESSOR) !== 0 || (tableFlags & SYM_FLAGS_ALIAS) !== 0) return storedType;
    if (storedType !== ty2) noteUnassignedType(self);
    // Its next request reports the cycle.
    if (isUnassigned && self.serializationLevel >= MAX_SERIALIZATION_LEVEL && self.printingFloors.length > 0) {
      const floor = self.printingFloors.room[self.printingFloors.length - 1];
      markTaintedFrom(self, floor);
    }
    return ty2;
  }
  // `getTypeOfAccessors`: `links.resolvedType` is assigned only if it's nil, and the caller
  // gets that value. `getTypeOfVariableOrParameterOrProperty` returns its own.
  if ((flags & SYM_FLAGS_ACCESSOR) !== 0) {
    const known = self.p.symbolTypes.get(self.task, sym);
    if (known !== null) return known;
  }
  // As in `resolveTypeOfPat`.
  // `getTypeOfEnumMember` assigns `links.resolvedType` regardless of what a nested call
  // assigned.
  const decl3: [u32, Decl] | null = valueDeclaration;
  done3: {
    if (decl3 !== null && (decl3[1].kind === DeclKind.Var || decl3[1].kind === DeclKind.Param)) {
      const file = decl3[0];
      const pat = getValueOfDecl(decl3[1]);
      if (isDeferredToAssignParameterType(self, file, pat, ty)) {
        break done3;
      }
    }
    done4: {
      if (!(left instanceof ThrownTaskOpen)) {
        const stored: Stored = left as u64;
        if ((tableFlags & SYM_FLAGS_ENUM_MEMBER) !== 0) {
          self.p.symbolTypes.rewrite(self.task, sym, ty, stored);
          self.recentSymbolTypes.forget(sym);
          break done4;
        }
      }
      if (!(left instanceof ThrownTaskOpen)) {
        const stored: Stored = left as u64;
        if (self.p.symbolTypes.insert(self.task, sym, ty, stored) !== ty) {
          // So does `getTypeOfAlias`.
          if ((tableFlags & SYM_FLAGS_ALIAS) === 0 || assignTypeOfAlias(self, sym, ty, stored, serial) !== ty) noteUnassignedType(self);
        }
      } else {
        if (!(left instanceof ThrownTaskOpen)) unreachable();
        // As above. In JavaScript only if a nested call has assigned another type.
        if ((tableFlags & SYM_FLAGS_ALIAS) !== 0 && ty !== TYPE_ID_BLANK) {
          let hir2: boolean = !checkerHir(self, sym.file).isJs;
          if (!hir2) {
            const get2 = self.p.symbolTypes.get(self.task, sym);
            hir2 = get2 !== null && get2 !== ty;
          }
          if (hir2) {
            const stored: Stored | null = storedInCycle(self);
            if (stored !== null) return assignTypeOfAlias(self, sym, ty, stored, serial);
          }
        }
        const isPatternElement = isAssignedInCycle(self, valueDeclaration, ty);
        if (isPatternElement) {
          const stored: Stored | null = storedInCycle(self);
          if (stored !== null) {
            self.p.symbolTypes.insert(self.task, sym, ty, stored);
            return ty;
          }
        }
        const leftFrame = self.leftFrame;
        if (isPatternElement) {
          const stored = incompleteFlowResult(self, { kind: QueryKind.Symbol, value: sym });
          if (stored !== null) {
            self.p.symbolTypes.insert(self.task, sym, ty, stored);
            return ty;
          }
        }
        self.leftFrame = leftFrame;
        cacheProvisionally(self, { kind: QueryKind.Symbol, value: sym }, u64(ty));
        const assigned = self.p.symbolTypes.get(self.task, sym);
        if (assigned === null && (tableFlags & SYM_FLAGS_ALIAS) !== 0 && checkerHir(self, sym.file).isJs)
          self.provisionalAliases.insert(sym);
        if (assigned !== null && assigned !== ty && (!isHiddenAlias || assignTypeOfAlias(self, sym, ty, newStored(), serial) !== ty))
          noteUnassignedType(self);
      }
    }
  }
  return ty;
}

/**
 * `reportCircularityError`, where `popTypeResolution` finds the cycle. `at` is the range of
 * `symbol.ValueDeclaration`. `ty` is the result of `circularityErrorType` for it.
 * `isBareParameter` means it's a parameter without an initializer.
 */
export function reportCircularityError(
  self: Checker,
  owner: Query,
  at: [FileId, u32, u32],
  name: Arg,
  ty: TypeId,
  isBareParameter: boolean,
): void {
  let code: u32;
  if (ty === TYPE_ID_ERROR) code = 2502;
  else if (moduleOptions(self, at[0]).noImplicitAny && !isBareParameter) code = 7022;
  else return;
  const err = pinned(newDiagnostic(self, at, code, [name]));
  addDiagnosticOf(self, owner, err);
}

/**
 * `reportCircularityError(symbol)` in `getTypeOfVariableOrParameterOrPropertyWorker`, both
 * where `pushTypeResolution` fails and where `popTypeResolution` finds the cycle, for a `sym`
 * whose `valueDeclaration` isn't a variable, parameter or binding element. `first` is
 * `symbol.Declarations[0]`. `ty` is the type it returns.
 */
function reportCircularityErrorOfProperty(
  self: Checker,
  sym: Sym,
  valueDeclaration: [FileId, Decl] | null,
  first: [FileId, Decl] | null,
  ty: TypeId,
): void {
  "use cold";
  const owner: Query = { kind: QueryKind.Symbol, value: sym };
  if (valueDeclaration !== null && valueDeclaration[1].kind === DeclKind.Member) {
    const file = valueDeclaration[0];
    const member = getValueOfDecl(valueDeclaration[1]);
    const hir = checkerHir(self, file);
    const end = endOfMemberName(self, file, member);
    const start = hir.members[member].namePos;
    // `getNameOfSymbolAsWritten`: the name in the first declaration that has one. The default library's text
    // isn't stored.
    const name: Arg =
      first !== null && !(first[0] === file && equalsDecl(first[1], { kind: DeclKind.Member, value: member }))
        ? { kind: ArgKind.Sym, value: sym }
        : cowDeref_U8s(hir.text).length === 0
          ? { kind: ArgKind.Sym, value: sym }
          : { kind: ArgKind.Bytes, value: cut(cowDeref_U8s(hir.text), start, end) };
    reportCircularityError(self, owner, [file, start, end], name, ty, false);
    return;
  }
  if (valueDeclaration !== null && (valueDeclaration[1].kind === DeclKind.Expando || valueDeclaration[1].kind === DeclKind.ThisProperty)) {
    const file = valueDeclaration[0];
    const declaration = getValueOfDecl(valueDeclaration[1]);
    const sourceName = nameOfAssignmentDeclaration(self, file, declaration);
    const name: Arg =
      sourceName !== null ? { kind: ArgKind.Bytes, value: sourceName.bytes() } : { kind: ArgKind.Atom, value: self.files.symbol(sym).name };
    reportCircularityError(
      self,
      owner,
      [file, startInsideParentheses(self, file, declaration), endInsideParentheses(self, file, declaration)],
      name,
      ty,
      false,
    );
    return;
  }
  const at = spanOfExportValueDeclaration(self, sym);
  if (at !== null) reportCircularityError(self, owner, at, { kind: ArgKind.Sym, value: sym }, ty, false);
}

/**
 * `reportCircularityError` for the variable, parameter or binding element whose name is
 * `pat`.
 */
export function reportCircularityErrorOfPat(self: Checker, owner: Query, file: FileId, pat: PatId): void {
  const hir = checkerHir(self, file);
  // `symbolToString`: `DeclarationNameToString` of a pattern is its text.
  const kind = hir.pats[pat].kind;
  let name: Arg;
  switch (kind.kind) {
    case PatKindTag.Ident: {
      const name2 = kind.value;
      name = { kind: ArgKind.Atom, value: name2 };
      break;
    }
    case PatKindTag.Object:
    case PatKindTag.Array:
      name = { kind: ArgKind.Bytes, value: cut(cowDeref_U8s(hir.text), hir.pats[pat].pos, hir.pats[pat].end) };
      break;
    case PatKindTag.Missing:
      return;
  }
  // `GetErrorRangeForNode`: a parameter's range isn't its name. It begins at the parameter's
  // start, modifiers and `...` included.
  let isBareParameter: boolean;
  const x = checkerBound(self, file).patParent[pat];
  let start: u32;
  let end: u32;
  if (x.kind === PatParentKind.Param) {
    const p = x.value;
    isBareParameter = exprIdIsNone(hir.params[p].default_);
    start = hir.params[p].pos;
    end = endOfParam(self, file, p);
  } else {
    isBareParameter = false;
    start = hir.pats[pat].pos;
    end = endOfTokenAt(self, file, hir.pats[pat].pos);
  }
  const ty = circularityErrorType(typeAnnotationOfPat(self, file, pat));
  reportCircularityError(self, owner, [file, start, end], name, ty, isBareParameter);
}

/**
 * `getTypeOfAlias` assigns `links.resolvedType` regardless of what a nested call assigned. `serial` is that of the
 * frame of `alias`. Returns `links.resolvedType`.
 */
function assignTypeOfAlias(self: Checker, alias: Sym, ty: TypeId, stored: Stored, serial: u64): TypeId {
  "use cold";
  if (checkerHir(self, alias.file).isJs) {
    const assigned = self.p.symbolTypes.get(self.task, alias);
    if (assigned !== null && assigned !== ty) {
      if (self.provisionalAliases.find(alias) !== null) return assigned;
      // As in `cycleResult`.
      self.task.stopWritingImmediately();
      cacheTypesOfExprsInCycle(self, alias.file, serial);
    }
  }
  self.p.symbolTypes.rewrite(self.task, alias, ty, stored);
  self.recentSymbolTypes.forget(alias);
  return ty;
}

/**
 * The tail of `getTypeOfAlias`, where `popTypeResolution` finds the cycle:
 * `reportCircularityError(core.OrElse(exportSymbol, symbol))`.
 */
function reportCircularityErrorOfAlias(self: Checker, alias: Sym): void {
  const owner: Query = { kind: QueryKind.Symbol, value: alias };
  const files = self.files;
  const exportSymbol = targetOfAliasDeclaration(self, alias);
  if (exportSymbol.kind === AliasTargetKind.Property) {
    const { first: object, second: name } = exportSymbol;
    const prop = propertyOfAliasTarget(self, object, name);
    if (prop !== null) {
      const declaration = valueDeclarationOfProp(self, prop);
      if (declaration !== null && isCycleFoundInTime(self, declaration[0])) {
        reportCircularityErrorAt(self, owner, declaration, { kind: ArgKind.Prop, value: prop });
        return;
      }
    }
    return;
  }
  const symbol = aliasTargetSymbol(exportSymbol) ?? alias;
  const declaration = files.valueDeclaration(symbol) ?? files.declarationOfAliasSymbol(symbol);
  if (declaration !== null && isCycleFoundInTime(self, declaration[0])) reportCircularityErrorOfSymbol(self, owner, symbol);
}

/**
 * True if a single checker, which visits the files in program order, would find the cycle of
 * the frame `leave` has just popped before it collects `file`'s diagnostics. A file's check
 * reaches the same cycle only from a query that encloses all of it, so not from a query above
 * the lowest circular frame. `isReportedInTime` considers every frame.
 */
function isCycleFoundInTime(self: Checker, file: FileId): boolean {
  const all = self.frames.all();
  const start = positionFrom(0, all.length, i => all[i].circular);
  if (start === null) return true;
  const visited = self.task.file;
  if (visited === null || isCheckedNoLaterThan(self, visited, file)) return true;
  const to = start + 1;
  let found: boolean = false;
  for (let i = 0; i < to; i++) {
    const q = self.stack.room[i];
    const query = q;
    let holds: boolean;
    if (query.kind === QueryKind.AliasTarget) {
      const alias = query.value;
      // `checkAliasSymbol`
      holds = isCheckedNoLaterThan(self, alias.file, file);
    } else {
      const visited = querySyntax(q);
      holds = visited === null || isCheckedNoLaterThan(self, visited, file);
    }
    if (holds) {
      found = true;
      break;
    }
  }
  return found;
}

/** `reportCircularityError` */
function reportCircularityErrorOfSymbol(self: Checker, owner: Query, symbol: Sym): void {
  const files = self.files;
  const declaration = files.valueDeclaration(symbol);
  if (declaration !== null) {
    reportCircularityErrorAt(self, owner, declaration, { kind: ArgKind.Sym, value: symbol });
    return;
  }
  if ((files.flags(symbol) & SYM_FLAGS_ALIAS) !== 0) {
    const declarationOfAliasSymbol = files.declarationOfAliasSymbol(symbol);
    if (declarationOfAliasSymbol !== null) {
      const [file, node] = declarationOfAliasSymbol;
      const at = spanOfAliasDeclaration(self, new Sym(file, symbol.id), node);
      if (at !== null) {
        const diagnostic = pinned(newDiagnostic(self, at, 2303, [{ kind: ArgKind.Sym, value: symbol }]));
        addDiagnosticOf(self, owner, diagnostic);
      }
    }
  }
}

/**
 * `reportCircularityError` for a symbol that has the `ValueDeclaration` `declaration` and is
 * printed as `name`.
 */
function reportCircularityErrorAt(self: Checker, owner: Query, given: [FileId, Decl], name: Arg): void {
  const [file, declaration] = given;
  if (declaration.kind === DeclKind.Var || declaration.kind === DeclKind.Param) {
    const pat = declaration.value;
    reportCircularityErrorOfPat(self, owner, file, pat);
    return;
  }
  const errorRange = errorRangeOfDeclaration(self, file, declaration);
  if (errorRange === null) return;
  const [start, end] = errorRange;
  const ty = circularityErrorType(typeNodeOfDeclaration(self, file, declaration));
  const decl = declaration as Decl;
  const isBareParameter = decl.kind === DeclKind.ParameterProperty && exprIdIsNone(checkerHir(self, file).params[decl.value].default_);
  reportCircularityError(self, owner, [file, start, end], name, ty, isBareParameter);
}

/** `declaration.Type()` */
export function typeNodeOfDeclaration(self: Checker, file: FileId, declaration: Decl): TypeNodeId {
  const hir = checkerHir(self, file);
  switch (declaration.kind) {
    case DeclKind.Var: {
      const pat = declaration.value;
      return typeAnnotationOfPat(self, file, pat);
    }
    case DeclKind.Param: {
      const pat = declaration.value;
      return typeAnnotationOfPat(self, file, pat);
    }
    case DeclKind.ParameterProperty: {
      const p = declaration.value;
      return hir.params[p].ty;
    }
    case DeclKind.Fn: {
      const func = declaration.value;
      return hir.fns[func].ret;
    }
    case DeclKind.Member: {
      const m = declaration.value;
      if (fnIdIsSome(hir.members[m].func)) return hir.fns[hir.members[m].func].ret;
      const declarationM = declaration.value;
      return hir.members[declarationM].ty;
    }
    case DeclKind.Property: {
      const p = declaration.value;
      const kind = hir.props[p].kind;
      switch (kind) {
        case PropKind.Init:
        case PropKind.Shorthand:
          return fileInJsdocType(hir, { kind: JsDocTypeOwnerKind.Prop, value: p });
        case PropKind.Spread:
          return TYPE_NODE_ID_NONE;
      }
      if (exprIdIsNone(hir.props[p].value)) return TYPE_NODE_ID_NONE;
      switch (kind) {
        default: {
          const kind = hir.exprs[hir.props[p].value].kind;
          if (kind.kind === ExprKindTag.Fn) {
            const func = kind.value;
            return hir.fns[func].ret;
          }
          return TYPE_NODE_ID_NONE;
        }
      }
      break;
    }
    case DeclKind.ExportExpr: {
      const statement = declaration.value;
      return fileInJsdocType(hir, { kind: JsDocTypeOwnerKind.Export, value: statement });
    }
    case DeclKind.ModuleExports: {
      const assignment = declaration.value;
      return fileInJsdocType(hir, { kind: JsDocTypeOwnerKind.Assign, value: assignment });
    }
    case DeclKind.ExportsProperty: {
      const assignment = declaration.value;
      return fileInJsdocType(hir, { kind: JsDocTypeOwnerKind.Assign, value: assignment });
    }
    case DeclKind.Expando: {
      const assignment = declaration.value;
      return fileInJsdocType(hir, { kind: JsDocTypeOwnerKind.Assign, value: assignment });
    }
    case DeclKind.ThisProperty: {
      const assignment = declaration.value;
      return fileInJsdocType(hir, { kind: JsDocTypeOwnerKind.Assign, value: assignment });
    }
    default:
      return TYPE_NODE_ID_NONE;
  }
}

/**
 * The error range of `symbol.ValueDeclaration` for `export default e`, `export = e`, `module.exports = e`, `exports.a = e`, and for
 * the CommonJS variables `exports` and `module`, whose declaration is the source file (`declareCommonJSVariable`).
 */
function spanOfExportValueDeclaration(self: Checker, sym: Sym): [FileId, u32, u32] | null {
  const valueDeclaration = self.files.valueDeclaration(sym);
  if (valueDeclaration === null) return null;
  const [file, declaration] = valueDeclaration;
  const isExport =
    declaration.kind === DeclKind.ExportExpr ||
    declaration.kind === DeclKind.ModuleExports ||
    declaration.kind === DeclKind.ExportsProperty ||
    declaration.kind === DeclKind.CommonJsVariable;
  const errorRange = errorRangeOfDeclaration(self, file, declaration);
  if (errorRange === null) return null;
  const [start, end] = errorRange;
  return isExport ? [file, start, end] : null;
}

/**
 * The type of `sym`, which has `flags` and `valueDeclaration`, when the resolution of its
 * type depends on itself. `resolved` is the resolved type if `popTypeResolution` found the
 * cycle, or `null` if `pushTypeResolution` found it.
 */
function typeOfCircularSymbol(
  self: Checker,
  sym: Sym,
  flags: SymFlags,
  valueDeclaration: [FileId, Decl] | null,
  resolved: TypeId | null,
): TypeId {
  // `getTypeOfAlias`
  if ((flags & SYM_FLAGS_ALIAS) !== 0 && (flags & SYM_FLAGS_VALUE) === 0) return resolved ?? TYPE_ID_ERROR;
  // `getTypeOfAccessors`: `errorType` where `pushTypeResolution` finds the cycle, `anyType`
  // where `popTypeResolution` does.
  if ((flags & SYM_FLAGS_ACCESSOR) !== 0) return resolved !== null ? TYPE_ID_ANY : TYPE_ID_ERROR;
  // `symbol.ValueDeclaration.Type()`
  if (valueDeclaration !== null && valueDeclaration[1].kind === DeclKind.Member) {
    const [file, member] = valueDeclaration;
    return circularityErrorType(typeNodeOfDeclaration(self, file, member));
  }
  for (const [file, decl] of listDeref<[FileId, Decl]>(self.files.declsOf(sym))) {
    const hir = checkerHir(self, file);
    let annotation: TypeNodeId;
    switch (decl.kind) {
      case DeclKind.Var: {
        const pat = decl.value;
        annotation = typeAnnotationOfPat(self, file, pat);
        break;
      }
      case DeclKind.Param: {
        const pat = decl.value;
        annotation = typeAnnotationOfPat(self, file, pat);
        break;
      }
      case DeclKind.Member: {
        const m = decl.value;
        annotation = hir.members[m].ty;
        break;
      }
      case DeclKind.ExportExpr: {
        const stmt = decl.value;
        annotation = fileInJsdocType(hir, { kind: JsDocTypeOwnerKind.Export, value: stmt });
        break;
      }
      case DeclKind.Expando:
        annotation = fileInJsdocType(hir, { kind: JsDocTypeOwnerKind.Assign, value: decl.value });
        break;
      case DeclKind.ThisProperty:
        annotation = fileInJsdocType(hir, { kind: JsDocTypeOwnerKind.Assign, value: decl.value });
        break;
      case DeclKind.ModuleExports:
      case DeclKind.ExportsProperty: {
        const assignment = commonjsValueDeclaration(self, self.files.symbol(sym));
        if (assignment !== null) annotation = fileInJsdocType(hir, { kind: JsDocTypeOwnerKind.Assign, value: assignment });
        else annotation = TYPE_NODE_ID_NONE;
        break;
      }
      default:
        continue;
    }
    return circularityErrorType(annotation);
  }
  return TYPE_ID_ANY;
}

/**
 * `getTypeOfVariableOrParameterOrProperty` when `pushTypeResolution` fails: the type
 * `reportCircularityError` returns is assigned to `links.resolvedType`. The next request
 * doesn't reach `pushTypeResolution`, so a resolution that begins after this one isn't in the
 * cycle. In `const a = [g(), h()]`, where both functions return `a`, only `g` is.
 * `typeResolutionHasProperty` is also true for the resolution in progress.
 */
function cacheCircularityErrorType(self: Checker, sym: Sym, flags: SymFlags, valueDeclaration: [FileId, Decl] | null, ty: TypeId): TypeId {
  if (!isVariableOrProperty(flags, valueDeclaration)) return ty;
  if (valueDeclaration !== null && (valueDeclaration[1].kind === DeclKind.Var || valueDeclaration[1].kind === DeclKind.Param)) {
    const file = valueDeclaration[0];
    const pat = getValueOfDecl(valueDeclaration[1]);
    if (!cacheCircularityErrorTypeOfPat(self, file, pat, ty)) return ty;
  }
  const stored = cycleResult(self);
  noteResult(self, { kind: QueryKind.Symbol, value: sym });
  return self.p.symbolTypes.insert(self.task, sym, ty, stored);
}

/**
 * `cacheCircularityErrorType` for the name `pat`. Returns `false` without caching anything
 * for `isParameterOfContextSensitiveSignature`.
 */
export function cacheCircularityErrorTypeOfPat(self: Checker, file: FileId, pat: PatId, ty: TypeId): boolean {
  const declaration = rootDeclaration(checkerBound(self, file), pat);
  if (declaration.kind === PatParentKind.Param) {
    if (isParameterOfContextSensitiveSignature(self, file, declaration.value)) return false;
  }
  if (isInPatternAssignedUnknown(self, file, pat)) return false;
  noteCircularBeforeParameterSymbol(self, file, pat);
  const stored = cycleResult(self);
  noteResult(self, { kind: QueryKind.Pat, first: file, second: pat });
  noteResult(self, { kind: QueryKind.ParameterSymbol, first: file, second: pat });
  self.p.patTypes.insert(self.task, [file, pat], [ty, true], stored);
  return true;
}

/**
 * Called when `reportCircularityError` gives the name `pat` its type. See
 * `circularBeforeParameterSymbol`.
 */
function noteCircularBeforeParameterSymbol(self: Checker, file: FileId, pat: PatId): void {
  const declaration = rootDeclaration(checkerBound(self, file), pat);
  if (declaration.kind === PatParentKind.Param) {
    const p = declaration.value;
    if (isResolvedOnRequest(self, file, p) && !isParameterSymbolResolved(self, file, p)) {
      self.circularBeforeParameterSymbol.insert([file, pat]);
    }
  }
}

/** `isParameterOfContextSensitiveSignature`, where `GetRootDeclaration` is the parameter `p`. */
export function isParameterOfContextSensitiveSignature(self: Checker, file: FileId, p: ParamId): boolean {
  const bound = checkerBound(self, file);
  const func = bound.paramFn[p];
  const owner = bound.fns[func].owner;
  if (owner.kind === FnOwnerKind.Expr) {
    const owner2 = owner.value;
    if (isContextSensitiveFunctionOrMethod(self, file, func, owner2)) return true;
  }
  return false;
}

/** `declaration.Type()` of the variable declaration, parameter or binding element whose name is `pat`. */
export function typeAnnotationOfPat(self: Checker, file: FileId, pat: PatId): TypeNodeId {
  const x = checkerBound(self, file).patParent[pat];
  if (x.kind === PatParentKind.Var) {
    const d = x.value;
    return checkerHir(self, file).varDecls[d].ty;
  }
  if (x.kind === PatParentKind.Param) {
    const p = x.value;
    return checkerHir(self, file).params[p].ty;
  }
  return TYPE_NODE_ID_NONE;
}

function typeOfSymbolUncached(self: Checker, sym: Sym): TypeId {
  // `c.valueSymbolLinks.Get(c.undefinedSymbol).resolvedType = c.undefinedWideningType`
  if (sym.equals(self.files.undefinedSymbol)) return undefinedWidening(self);
  // `cloneTypeAsModuleType` assigns the type of the symbol it creates. A symbol created by
  // `combineValueAndTypeSymbols` has the type of the value.
  const aliasOfTransientSymbol = self.files.aliasOfTransientSymbol(sym);
  if (aliasOfTransientSymbol !== null) {
    const [alias, isCombined] = aliasOfTransientSymbol;
    let typeId: TypeId | null;
    if (isCombined) {
      const aliasSymbolFromVariable = symbolFromVariable(self, alias);
      const typeId2 =
        aliasSymbolFromVariable !== null
          ? typeOfAliasTarget(self, {
              kind: AliasTargetKind.Property,
              first: aliasSymbolFromVariable[0],
              second: aliasSymbolFromVariable[1],
              third: null,
            })
          : null;
      typeId = typeId2;
    } else {
      typeId = typeOfNamespaceImport(self, alias);
    }
    if (typeId !== null) return typeId;
  }
  const flags = self.files.flags(sym);
  // `getTypeOfSymbol`: the alias case comes last, so a local value declaration of the name
  // takes precedence.
  if ((flags & SYM_FLAGS_ALIAS) !== 0 && (flags & SYM_FLAGS_VALUE) === 0) return typeOfAlias(self, sym);
  // `getTypeOfVariableOrParameterOrPropertyWorker`: `exports` has the type of the module as
  // `require` returns it, and `module` contains it.
  if ((flags & SYM_FLAGS_MODULE_EXPORTS) !== 0) {
    if (self.files.symbol(sym).name === exports) {
      const module = self.files.fileSymbol(sym.file);
      return typeOfAliasTarget(self, resolveExternalModuleSymbol(self, module));
    }
    // `newAnonymousType(symbol, symbol.Members, ..)`
    const property = checkerBound(self, sym.file).moduleExportsProperty;
    const prop = pinned(
      new Prop(
        /* name */ exports,
        /* flags */ 0,
        { kind: PropSourceKind.Symbol, value: self.files.sym(sym.file, property) },
        MAPPER_ID_IDENTITY,
        /* nameType */ TYPE_ID_BLANK,
      ),
    );
    const base = pinned(Shape.newIn());
    return synth(
      self,
      new Shape(
        base.symbolDeclaredAt,
        base.symbol,
        vecFromIterIn2<Pinned<Prop>>([prop]),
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
  if ((flags & SYM_FLAGS_VARIABLE) !== 0) {
    for (const [file, decl] of listDeref<[FileId, Decl]>(self.files.declsOf(sym))) {
      if (decl.kind === DeclKind.Var || decl.kind === DeclKind.Param) {
        const pat = decl.value;
        return typeOfPat(self, file, pat);
      }
    }
  }
  const ty = typeOfAssignmentDeclarations(self, sym);
  if (ty !== null) return ty;
  if ((flags & SYM_FLAGS_CLASS) !== 0) return typeOfClassValue(self, sym);
  if ((flags & SYM_FLAGS_FUNCTION) !== 0) {
    let mapper: MapperId = MAPPER_ID_IDENTITY;
    for (const [file, decl] of listDeref<[FileId, Decl]>(self.files.declsOf(sym))) {
      if (decl.kind === DeclKind.Fn) {
        const f = decl.value;
        const scope = checkerBound(self, file).fns[f].scope;
        const parent = checkerBound(self, file).scopes[scope].parent;
        mapper = identityMapper(self, file, parent);
        // `checkFunctionExpressionOrObjectLiteralMethod`: the type of a function expression is the type of its symbol.
        if (checkerBound(self, file).fns[f].owner.kind === FnOwnerKind.Expr) {
          return internKey(self, { kind: TypeKeyKind.Fns, decls: [[file, f]], mapper });
        }
        break;
      }
    }
    return intern(self, new Held({ kind: TypeDataKind.Anon, origin: { kind: OriginKind.Function, value: sym }, mapper }));
  }
  if ((flags & SYM_FLAGS_ENUM) !== 0) {
    return intern(
      self,
      new Held({ kind: TypeDataKind.Anon, origin: { kind: OriginKind.EnumObject, value: sym }, mapper: MAPPER_ID_IDENTITY }),
    );
  }
  if ((flags & SYM_FLAGS_ENUM_MEMBER) !== 0) {
    const ty = declaredType(self, sym);
    return fresh(self, ty);
  }
  if ((flags & SYM_FLAGS_VALUE_MODULE) !== 0) {
    if (sym.equals(self.files.globalThisSymbol)) {
      return intern(self, new Held({ kind: TypeDataKind.Anon, origin: { kind: OriginKind.GlobalThis }, mapper: MAPPER_ID_IDENTITY }));
    }
    // Nothing is known about `declare module "m";`.
    if (self.files.isShorthandAmbientModuleSymbol(sym)) return TYPE_ID_ANY;
    if (self.p.aotSymbols.isBunModuleWithoutValues(sym)) return TYPE_ID_ANY;
    return intern(self, new Held({ kind: TypeDataKind.Anon, origin: { kind: OriginKind.Module, value: sym }, mapper: MAPPER_ID_IDENTITY }));
  }
  if ((flags & SYM_FLAGS_PROPERTY) !== 0) {
    for (const [file, decl] of listDeref<[FileId, Decl]>(self.files.declsOf(sym))) {
      if (decl.kind === DeclKind.ExportExpr) {
        const stmt = decl.value;
        const kind = checkerHir(self, file).stmts[stmt].kind;
        if (kind.kind === StmtKindTag.ExportDefault || kind.kind === StmtKindTag.ExportAssign) {
          const e = kind.value;
          // `declaration.Type()`
          const annotation = fileInJsdocType(checkerHir(self, file), { kind: JsDocTypeOwnerKind.Export, value: stmt });
          if (typeNodeIdIsSome(annotation)) return typeFromNode(self, file, annotation);
          // `checkExportAssignment` doesn't check the expression if the statement is misplaced.
          if (checkerBound(self, file).parentOfStmt(stmt).kind !== ParentKind.File) keepUntilChecked(self);
          // A literal type is preserved, except in a JSON file
          // (`getTypeOfVariableOrParameterOrPropertyWorker`).
          const hir = checkerHir(self, file);
          const isJson = hir.kind === FileKind.Json;
          // `len(statements) == 0`: the value of a text without a token is an object
          // literal at its end (`jsonText`).
          if (isJson) {
            const all = cowDeref_U8s(hir.text);
            if (hir.exprs[e].pos >= all.length) return TYPE_ID_EMPTY_OBJECT;
          }
          const ty = typeOfExpr(self, file, e);
          if (isJson || isMadeByLoader(self, file)) return checkerWidened(self, ty);
          return widenedForDeclaration(self, ty, null);
        }
      }
    }
  }
  // A symbol that isn't a value has the error type.
  if ((flags & SYM_FLAGS_VALUE) === 0) return TYPE_ID_ERROR;
  return TYPE_ID_BLANK;
}

/**
 * `getTypeOfVariableOrParameterOrPropertyWorker`, `case KindBinaryExpression, KindCallExpression`. `null` if
 * `symbol.ValueDeclaration` is neither.
 */
function typeOfAssignmentDeclarations(self: Checker, sym: Sym): TypeId | null {
  const files = self.files;
  // Fast path, since every class, function and enum gets here: late binding only adds to
  // symbols that assignments declare.
  let valueDeclaration: [u32, Decl] | null;
  let declarations: List<[FileId, Decl]>;
  if ((files.flags(sym) & SYM_FLAGS_ASSIGNMENT) !== 0) {
    const [, mergedSymbolValueDeclaration, mergedSymbolDeclarations] = mergedSymbolOfProperty(self, sym);
    valueDeclaration = mergedSymbolValueDeclaration;
    declarations = mergedSymbolDeclarations;
  } else {
    valueDeclaration = files.valueDeclaration(sym);
    declarations = files.declsOf(sym);
  }
  if (valueDeclaration === null) return null;
  const declaration = assignmentDeclaration(valueDeclaration);
  if (declaration === null) return null;
  const [file, valueDeclaration2] = declaration;
  return getWidenedTypeForAssignmentDeclaration(self, file, files.symbol(sym).name, listDeref(declarations), valueDeclaration2);
}

/** `getTypeOfAlias` */
function typeOfAlias(self: Checker, sym: Sym): TypeId {
  const targetSymbol = resolveAlias(self, sym);
  // `exportSymbol`: whatever it requests is resolved from here on, even if `resolveAlias` was
  // rejected. `reportCircularityErrorOfAlias` requests the symbol itself.
  targetOfAliasDeclaration(self, sym);
  if (targetSymbol.kind === AliasTargetKind.Unknown) checkExportSymbolOfAlias(self, sym);
  if (targetSymbol.kind === AliasTargetKind.Symbol) {
    const target = targetSymbol.value;
    if (target.equals(sym)) return TYPE_ID_ERROR;
  }
  return typeOfAliasTarget(self, targetSymbol);
}

/**
 * `resolveAlias`. `Files.aliasLinks` has `getTargetOfAliasDeclaration` as far as it can be
 * resolved by name. The part that needs types is added here.
 */
export function resolveAlias(self: Checker, alias: Sym): AliasTarget {
  return resolveAliasEx(self, alias, false);
}

/**
 * `getTargetOfAliasDeclaration(getDeclarationOfAliasSymbol(alias))` when `resolveAlias` isn't
 * the caller. It doesn't push a resolution, recomputes regardless of `aliasTarget`, and
 * doesn't resolve an alias it finds. `Unknown` means nil.
 */
function targetOfAliasDeclaration(self: Checker, alias: Sym): AliasTarget {
  return resolveAliasEx(self, alias, true);
}

/** For `dontResolveAlias`, see `targetOfAliasDeclaration`. */
function resolveAliasEx(self: Checker, alias: Sym, dontResolveAlias: boolean): AliasTarget {
  "use noinline";
  const files = self.files;
  let at = alias;
  // The aliases from `alias` to `at`. `resolveIndirectionAlias`: each is being resolved while
  // the next one is. They're only entered where a type is requested.
  const resolving = pinned(new Vec<Sym>(64));
  // Every alias in a cycle `isCircular`, so the walk ends.
  for (;;) {
    if ((files.flags(at) & SYM_FLAGS_ALIAS) === 0) {
      return { kind: AliasTargetKind.Symbol, value: at };
    }
    const links = files.aliasLinks(at);
    if (!dontResolveAlias) {
      if (links.isCircular) {
        return { kind: AliasTargetKind.Unknown };
      }
      resolving.push(at);
    }
    const module = moduleOfNamespaceImportOrExport(self, at);
    if (module !== null) {
      if (!enterAliasTargets(self, resolving.all())) {
        return { kind: AliasTargetKind.Unknown };
      }
      const created = resolveEsModuleSymbol(self, at, module);
      if (!leaveAliasTargets(self, resolving.all())) {
        return { kind: AliasTargetKind.Unknown };
      }
      if (created !== null) return created;
    }
    const target = targetOfModuleDefault(self, at, resolving.all());
    let immediateTarget: Sym | null;
    if (target !== null && target.kind === AliasTargetKind.Symbol) {
      immediateTarget = target.value;
    } else {
      if (target !== null) return target;
      immediateTarget = links.immediateTarget;
    }
    // `symbolFromVariable` of `getExternalModuleMember`, where the result depends on it:
    // the tables have no `symbolFromModule`, or one to combine it with.
    const combined = files.combinedSymbol(at);
    let symbolFromVariable: [TypeId, SemaAtom] | null = null;
    if (immediateTarget === null || combined !== null) {
      const imported = importedFromExportEquals(self, at);
      if (imported !== null) {
        const module = imported[0];
        const name = imported[1];
        if (!enterAliasTargets(self, resolving.all())) {
          return { kind: AliasTargetKind.Unknown };
        }
        const object = ownerOfExportedProperty(self, module, name);
        let typeOrNamespace: Sym | null;
        if (object !== null) {
          const f = (object2: TypeId): Sym | null => {
            const property: Sym | null = symbolDeclaringProperty(self, object2, name);
            if (property === null) return null;
            const x = dontResolveAlias || combined !== null;
            let symbol: Sym;
            if (x) {
              symbol = property;
            } else {
              const sym = aliasTargetSymbol(resolveSymbol_Sym(self, property));
              if (sym === null) return null;
              symbol = sym;
            }
            const symbol2: Sym = symbol;
            const isTypeOrNamespace = (files.flags(symbol2) & (SYM_FLAGS_TYPE | SYM_FLAGS_NAMESPACE)) !== 0;
            return isTypeOrNamespace ? symbol2 : null;
          };
          typeOrNamespace = f(object);
        } else {
          typeOrNamespace = null;
        }
        if (!leaveAliasTargets(self, resolving.all())) {
          return { kind: AliasTargetKind.Unknown };
        }
        // `combineValueAndTypeSymbols` returns such a `valueSymbol` unchanged.
        if (typeOrNamespace !== null) {
          const symbol = typeOrNamespace as Sym;
          return { kind: AliasTargetKind.Symbol, value: symbol };
        }
        symbolFromVariable = object !== null ? [object, name] : null;
      }
    }
    if (immediateTarget === null) {
      const symbolFromModule = syntheticDefaultFromModule(self, at, resolving.all());
      // `combineValueAndTypeSymbols`: the property is the value. The `default` that
      // `createDefaultPropertyWrapperForModule` creates is an alias without a
      // declaration. Combined with the `export =`, it resolves the way the `export =`
      // does.
      const typeId: [TypeId, SemaAtom] | null = symbolFromVariable;
      const symbolFromVariable2: [TypeId, SemaAtom] | null =
        typeId !== null && (symbolFromModule === null || !hasDefaultPropertyWrapper(self, typeId[0])) ? typeId : null;
      if (symbolFromVariable2 !== null) {
        const object = symbolFromVariable2[0];
        const name = symbolFromVariable2[1];
        return { kind: AliasTargetKind.Property, first: object, second: name, third: null };
      }
      if (symbolFromModule === null) return resolvedSymbolOfAliasLikeExpression(self, at, resolving.all());
      if (dontResolveAlias) {
        return { kind: AliasTargetKind.Symbol, value: symbolFromModule };
      }
      at = symbolFromModule as Sym;
      continue;
    }
    const next = immediateTarget as Sym;
    if (combined !== null && symbolFromVariable !== null) {
      return { kind: AliasTargetKind.Symbol, value: combined };
    }
    if (dontResolveAlias) {
      return { kind: AliasTargetKind.Symbol, value: next };
    }
    // As in `aliasTarget` of the symbol links: a target resolved while symbols were merged is the symbol that
    // existed at that time.
    if (next.equals(at) || !files.isNonLocalAlias(next)) {
      // `resolveIndirectionAlias`: `getMergedSymbol(resolveAlias(target))`.
      return { kind: AliasTargetKind.Symbol, value: at.equals(alias) ? next : files.canonical(next) };
    }
    at = next;
  }
}

/** `resolveSymbol` */
export function resolveSymbol(self: Checker, symbol: AliasTarget): AliasTarget {
  "use inline";
  if (symbol.kind === AliasTargetKind.Symbol) {
    const alias = symbol.value;
    if (self.files.isNonLocalAlias(alias)) return resolveAlias(self, alias);
  }
  return symbol;
}

/** `resolveSymbol` */
export function resolveSymbol_Sym(self: Checker, symbol: Sym): AliasTarget {
  const symbol2 = aliasTargetFrom(symbol);
  if (symbol2.kind === AliasTargetKind.Symbol) {
    const alias = symbol2.value;
    if (self.files.isNonLocalAlias(alias)) return resolveAlias(self, alias);
  }
  return symbol2;
}

/**
 * `resolveExternalModuleSymbol(module, false /*dontResolveAlias* /)`. `Files.moduleValue`
 * follows an `export =` past an `import * as ns` to what that imports, even where
 * `resolveESModuleSymbol` creates a symbol for `ns`.
 */
export function resolveExternalModuleSymbol(self: Checker, module: Sym): AliasTarget {
  const files = self.files;
  const equals = files.export(module, export_equals);
  if (equals !== null && files.isNonLocalAlias(equals)) {
    const target = resolveAlias(self, equals);
    if (target.kind === AliasTargetKind.Symbol) {
      const symbol = target.value;
      return { kind: AliasTargetKind.Symbol, value: files.canonical(symbol) };
    }
    return target;
  }
  return { kind: AliasTargetKind.Symbol, value: files.moduleValue(module) };
}

/** `getTypeOfSymbol` */
export function typeOfAliasTarget(self: Checker, symbol: AliasTarget): TypeId {
  switch (symbol.kind) {
    case AliasTargetKind.Symbol: {
      const symbol2 = symbol.value;
      return typeOfSymbol(self, symbol2);
    }
    case AliasTargetKind.Property:
      if (symbol.third !== null) return symbol.third;
      if (symbol.third === null) {
        const { first: object, second: name } = symbol;
        const propertyOfTypeEx = getPropertyOfTypeEx(self, object, name, true);
        if (propertyOfTypeEx !== null) {
          const [prop, mapper] = propertyOfTypeEx;
          return typeOfProp(self, prop, mapper);
        }
        return TYPE_ID_ERROR;
      }
      unreachable();
    case AliasTargetKind.Unknown:
      return TYPE_ID_ERROR;
  }
}

/**
 * The tail of `getTargetOfAliasLikeExpression`: in `export = e`, `export default e`,
 * `module.exports = e` and `exports.x = e`, an entity name `e` that `resolveEntityName`
 * doesn't resolve is an alias for the `resolvedSymbol` that checking `e` records. `alias` is
 * the last of the aliases in `resolving` (`enterAliasTargets`).
 */
function resolvedSymbolOfAliasLikeExpression(self: Checker, alias: Sym, resolving: Lasting<Sym[]>): AliasTarget {
  const declarationOfAliasSymbol = self.files.declarationOfAliasSymbol(alias);
  if (declarationOfAliasSymbol === null) return { kind: AliasTargetKind.Unknown };
  const [file, decl] = declarationOfAliasSymbol;
  const e = aliasLikeExpression(checkerHir(self, file), decl);
  if (e === null) return { kind: AliasTargetKind.Unknown };
  // `resolveAlias`: `e` is checked while every one of them is being resolved.
  if (!enterAliasTargets(self, resolving)) return { kind: AliasTargetKind.Unknown };
  const target = resolvedSymbolOfCheckedExpression(self, file, e);
  if (leaveAliasTargets(self, resolving)) return target;
  return { kind: AliasTargetKind.Unknown };
}

/**
 * `checkExpressionCached(e)`, then `getResolvedSymbolOrNil(e)`, for an entity name expression
 * `e` that `resolveEntityName` doesn't resolve.
 */
function resolvedSymbolOfCheckedExpression(self: Checker, file: FileId, e: ExprId): AliasTarget {
  const hir = checkerHir(self, file);
  const before = nonCacheableMark(self);
  const ty = checkExpressionCachedEx(self, file, e, 0);
  const kind = fileInCheckedKind(hir, e);
  if (kind.kind === ExprKindTag.Ident) {
    const name = kind.value;
    if (name === KNOWN_arguments && symbolOfIdentifier(self, file, e, name) === null) {
      // `argumentsSymbol` isn't a property of any type.
      return { kind: AliasTargetKind.Property, first: TYPE_ID_NEVER, second: name, third: ty };
    }
  }
  if (kind.kind === ExprKindTag.Dot) {
    const { obj, name } = kind;
    // `checkPropertyAccessExpressionOrQualifiedName` records a property, never an index
    // signature, and nothing for `any`.
    // `getResolvedSymbolOrNil` evaluates nothing. The type of `obj` isn't cached if it depends on a
    // resolution in progress, and in that case it's `any` or an error, for which nothing is recorded.
    const object2 = cachedTypeOfExpr(self, file, obj);
    let object: TypeId;
    if (object2 !== null) {
      object = object2;
    } else {
      if (object2 === null) {
        const cacheableMark = nonCacheableMark(self);
        if (!(cacheableMark[0] === before[0] && cacheableMark[1] === before[1])) return { kind: AliasTargetKind.Unknown };
      }
      object = typeOfExpr(self, file, obj);
    }
    // `checkNonNullExpression`
    const object3 = self.nonNullType(object);
    if (isAny(self, object3)) return { kind: AliasTargetKind.Unknown };
    const property = declaredProperty(self, object3, name);
    if (property !== null) {
      const property2 = property[0];
      return { kind: AliasTargetKind.Property, first: object3, second: name, third: property2 };
    }
    // `getPropertyOfTypeEx` also finds the members of `Object` and `Function`, except on a `const enum` object.
    const apparent = reducedApparentType(self, object3);
    if (!isUnion(self, apparent) && !isConstEnumObject(self, apparent)) {
      const members = checkerMembers(self, apparent);
      if (members !== null && members.resolved.prop(name) === null) {
        const property = propertyInType(self, apparent, members, name);
        if (property !== null) {
          const [prop, mapper] = property;
          const ty = typeOfProp(self, prop, mapper);
          return { kind: AliasTargetKind.Property, first: object3, second: name, third: ty };
        }
      }
    }
    return { kind: AliasTargetKind.Unknown };
  }
  return { kind: AliasTargetKind.Unknown };
}

/** `getSymbolFlags` */
export function getSymbolFlags(self: Checker, sym: Sym): SymFlags {
  const tableFlags = self.files.symbolFlags(sym);
  return symbolFlagsByTypes(self, sym, tableFlags, false);
}

/** `getSymbolFlagsEx(symbol, true /*excludeTypeOnlyMeanings* /, false /*excludeLocalMeanings* /)` */
export function getSymbolFlagsEx(self: Checker, symbol: Sym): SymFlags {
  const tableFlags = self.files.symbolFlagsEx(symbol, true, false);
  return symbolFlagsByTypes(self, symbol, tableFlags, true);
}

/**
 * `getSymbolFlagsEx`. `tableFlags` is the value the symbol tables compute and cache. That's
 * the result unless types are needed, which is when the alias chain doesn't resolve to a
 * symbol, or there's a symbol to combine on it. `combineValueAndTypeSymbols` returns a
 * `typeSymbol` that's already a value unchanged, so flags with a value meaning are final too.
 */
function symbolFlagsByTypes(self: Checker, symbol: Sym, tableFlags: SymFlags, excludeTypeOnlyMeanings: boolean): SymFlags {
  "use inline";
  const files = self.files;
  if (tableFlags !== 0x7fffffff && ((tableFlags & SYM_FLAGS_VALUE) !== 0 || !files.hasSymbolToCombine(symbol))) return tableFlags;
  return symbolFlagsAlongAliases(self, symbol, excludeTypeOnlyMeanings);
}

/**
 * The symbol whose exports are the members of `getTypeOfSymbol(symbol)`. `bindCommonJSTypeExports` gives an
 * `export =` symbol exports of its own, the types and namespaces beside it, which its type doesn't have.
 */
export function symbolOfModuleValue(self: Checker, symbol: Sym): Sym | null {
  const files = self.files;
  if (files.symbol(symbol).name !== export_equals) return symbol;
  if ((files.flags(symbol) & SYM_FLAGS_ALIAS) !== 0) return aliasTargetSymbol(resolveAlias(self, symbol));
  return null;
}

function symbolFlagsAlongAliases(self: Checker, symbol: Sym, excludeTypeOnlyMeanings: boolean): SymFlags {
  "use noinline";
  const files = self.files;
  let flags: SymFlags = files.flags(symbol);
  const seenSymbols = pinned(new Vec<Sym>(64));
  while (
    (files.flags(symbol) & SYM_FLAGS_ALIAS) !== 0 &&
    !(excludeTypeOnlyMeanings && files.aliasLinks(symbol).typeOnlyDeclaration !== null)
  ) {
    seenSymbols.push(symbol);
    const target = symbolOfAliasTarget(self, symbol);
    if (!(target instanceof ThrownSymFlags)) {
      const filesTarget = files.exportSymbolOfValueSymbolIfExported(target);
      if (seenSymbols.all().some(other => other.equals(filesTarget))) break;
      symbol = filesTarget;
    } else {
      const targetFlags = target.error;
      return (flags | targetFlags) >>> 0;
    }
    const other = files.flags(symbol);
    flags = (flags | other) >>> 0;
  }
  const alias: Sym | null = aliasInCombinedSymbol(self, symbol);
  if (alias !== null) return (flags | (files.symbolFlags(alias) & SYM_FLAGS_TYPE)) >>> 0;
  return flags;
}

/**
 * `resolveAlias(alias)`. `Err` has its flags if it isn't a symbol in the tables: a property
 * that no symbol declares, or `unknownSymbol`, which has every meaning.
 */
function symbolOfAliasTarget(self: Checker, alias: Sym): Sym | ThrownSymFlags {
  const aliasTarget = resolveAlias(self, alias);
  switch (aliasTarget.kind) {
    case AliasTargetKind.Symbol:
      return aliasTarget.value;
    case AliasTargetKind.Property: {
      // An export of a namespace or a module is a property of its type, and has the meaning
      // it has there.
      const property = propertyOfAlias(self, alias);
      if (property !== null && property.source.kind === PropSourceKind.Symbol) return property.source.value;
      return new ThrownSymFlags(SYM_FLAGS_PROPERTY);
    }
    case AliasTargetKind.Unknown:
      return new ThrownSymFlags(0x7fffffff);
  }
}

/** `getSymbolFlags(resolveAlias(alias))`. `null` for `unknownSymbol`. */
export function flagsOfAliasTarget(self: Checker, alias: Sym): SymFlags | null {
  const target = symbolOfAliasTarget(self, alias);
  if (!(target instanceof ThrownSymFlags)) return getSymbolFlags(self, target);
  const targetFlags = target.error;
  return targetFlags !== 0x7fffffff ? targetFlags : null;
}

/** `getSymbol` */
export function getSymbol(self: Checker, tableSymbol: Sym | null, meaning: SymFlags): Sym | null {
  "use inline";
  return tableSymbol !== null && (getSymbolFlags(self, tableSymbol) & meaning) !== 0 ? tableSymbol : null;
}

/** `resolveName` */
export function resolve(
  self: Checker,
  file: FileId,
  scope: ScopeId,
  name: SemaAtom,
  meaning: SymFlags,
  reportsErrors: boolean,
): Sym | null | ThrownU32AndMemberId {
  const files = self.files;
  const scope2 = checkerBound(self, file).scopeToResolveFrom(scope, name);
  const result = files.resolveWith(file, scope2, name, meaning, reportsErrors, (given, tableSymbol, meaning) =>
    getSymbol(self, tableSymbol, meaning),
  );
  if (result instanceof ThrownU32AndMemberId) return result;
  return result;
}

/** `resolveEntityName`, `dontResolveAlias` */
export function resolveEntityName(
  self: Checker,
  file: FileId,
  scope: ScopeId,
  names: Span<NameId>,
  meaning: SymFlags,
  ignoreErrors: boolean,
): Sym | null {
  const files = self.files;
  const range = names.range();
  const all = checkerHir(self, file).names;
  const [from, to] = range;
  const few: Lasting<u32[]> = [ATOM_NONE, ATOM_NONE, ATOM_NONE, ATOM_NONE];
  let many: Pinned<Vec<u32>>;
  let texts: Lasting<SemaAtom[]>;
  if (names.len <= 4) {
    const texts2 = subarray(few, 0, names.len);
    const count = Math.min(texts2.length, to - from);
    for (let i = 0; i < count; i++) {
      const name = all[from + i].text;
      texts2[i] = name;
    }
    texts = texts2;
  } else {
    const vec = pinned(new Vec<u32>());
    vec.reserve(Math.max(to - from, 0));
    for (let i = from; i < to; i++) vec.push(all[i].text);
    many = vec;
    texts = many.all();
  }
  const found = files.resolveEntityWith(file, scope, texts, meaning, !ignoreErrors, new CheckerAsEntityNameLookup(self));
  if (found === null && !ignoreErrors) reportUnresolvedEntityName(self, file, scope, names, meaning);
  return found;
}

/**
 * `resolveAlias(alias)`, where `alias` or an alias on the chain to its target may refer to a property of the value
 * of an `export =`. The symbol tables have any other target.
 */
function aliasTargetByTypes(self: Checker, alias: Sym): Sym | null {
  "use cold";
  return aliasTargetSymbol(resolveAlias(self, alias));
}

/** `resolveAlias` of `sym`, if it resolves to a property. */
export function propertyOfAlias(self: Checker, sym: Sym): Pinned<Prop> | null {
  "use inline";
  const alias = resolveAlias(self, sym);
  if (alias.kind !== AliasTargetKind.Property) return null;
  const { first: object, second: name } = alias;
  return propertyOfAliasTarget(self, object, name);
}

/** The property that `AliasTarget.Property(object, name, _)` represents. */
function propertyOfAliasTarget(self: Checker, object: TypeId, name: SemaAtom): Pinned<Prop> | null {
  // `getReducedApparentType`
  const apparent = reducedApparentType(self, object);
  const ref = propRef(self, apparent, name);
  if (ref === null) return null;
  return ref[0];
}

/**
 * The module that `getTargetOfNamespaceImport` or `getTargetOfNamespaceExport` passes to
 * `resolveESModuleSymbol` for `alias`: `import * as ns`, `export * as ns`.
 */
function moduleOfNamespaceImportOrExport(self: Checker, alias: Sym): Sym | null {
  const file = alias.file;
  const files = self.files;
  const hir = checkerHir(self, file);
  const all = files.symbol(alias).decls;
  let found: [u32, ResolutionMode] | null = null;
  for (const item of all) {
    let atom: [SemaAtom, ResolutionMode] | null;
    if (item.kind === DeclKind.ImportNamespace) {
      const import_ = item.value;
      atom = [hir.imports[import_].spec, hir.imports[import_].mode];
    } else if (item.kind === DeclKind.ExportStarAs) {
      const statement = item.value;
      const kind = hir.stmts[statement].kind;
      if (kind.kind === StmtKindTag.ExportStar) atom = [kind.spec, kind.mode];
      else atom = null;
    } else {
      atom = null;
    }
    if (atom !== null) {
      found = atom;
      break;
    }
  }
  if (found === null) return null;
  const [spec, mode] = found;
  return files.moduleOfSpecifierAs(file, spec, files.modeOfImport(file, mode));
}

/**
 * `resolveESModuleSymbol` for `alias`, which refers to `module`, if the result is a symbol
 * created by `cloneTypeAsModuleType`. `null` if the tables have the target.
 */
function resolveEsModuleSymbol(self: Checker, alias: Sym, module: Sym): AliasTarget | null {
  const files = self.files;
  // No symbol is created for the copy of a target that has none itself: `export = a`, where
  // `a` resolves to a property.
  const ty = typeOfNamespaceImport(self, alias);
  if (ty !== null) {
    // `getSpreadType(typ, { default })` runs while `alias` is being resolved:
    // `getSpreadSymbol` requests the type of every property that it recreates.
    if (hasDefaultPropertyWrapper(self, ty)) checkerMembers(self, ty);
    const clone = files.moduleClone(alias);
    return clone !== null
      ? { kind: AliasTargetKind.Symbol, value: clone }
      : { kind: AliasTargetKind.Property, first: TYPE_ID_NEVER, second: files.symbol(alias).name, third: ty };
  }
  // For another `import * as ns`, through which the `export =` of `module` resolves.
  const sym = aliasTargetSymbol(resolveExternalModuleSymbol(self, module));
  if (sym === null) return null;
  const target = files.targetOfModuleClone(sym);
  return target !== null ? { kind: AliasTargetKind.Symbol, value: sym } : null;
}

/**
 * `resolveESModuleSymbol`: the type of the symbol `cloneTypeAsModuleType` creates for the
 * `import * as ns` that declares `sym`. It has no signatures, and has a `default` if one is
 * synthesized. `null` if `sym` is declared differently, or aliases the module or its
 * `export =` target directly.
 */
function typeOfNamespaceImport(self: Checker, sym: Sym): TypeId | null {
  const all = self.files.symbol(sym).decls;
  let import_2: u32 | null = null;
  for (const item of all) {
    const importId = item.kind === DeclKind.ImportNamespace ? item.value : null;
    if (importId !== null) {
      import_2 = importId;
      break;
    }
  }
  if (import_2 === null) return null;
  const file = sym.file;
  const import_ = checkerHir(self, file).imports[import_2];
  // `IsImportDeclaration(referenceParent)`: the `JSImportDeclaration` of an `@import` tag isn't one.
  if (fileInIsInJsdoc(checkerHir(self, file), import_.namespacePos)) return null;
  const mode = self.files.modeOfImport(file, import_.mode);
  const module = self.files.moduleOfSpecifierAs(file, import_.spec, mode);
  if (module === null) return null;
  const symbol = resolveExternalModuleSymbol(self, module);
  const ty = typeOfAliasTarget(self, symbol);
  const files = self.files;
  // A property has no symbol, so the `export =` that resolves to it represents it.
  const value = aliasTargetSymbol(symbol) ?? files.moduleValue(module);
  // `getTypeWithSyntheticDefaultOnly`
  if (files.isOnlyImportableAsDefault<FileId>(file, module) || hasOnlyDefaultAtRunTime(self, file, ty)) {
    return intern(
      self,
      new Held({
        kind: TypeDataKind.Anon,
        origin: { kind: OriginKind.Namespace, module: value, withDefault: true, isDefaultOnly: true, originatingImport: sym },
        mapper: MAPPER_ID_IDENTITY,
      }),
    );
  }
  // `exportModuleDotExportsSymbol`, which `aliasTarget` returns.
  if (files.isCommonjsImportOfEsmFile<FileId>(file, module) && files.moduleExportsExport(value) !== null) return null;
  // `hasSignatures(typ) || getPropertyOfTypeEx(typ, "default", ..) != nil || isEsmCjsRef`
  if (
    listDeref<SigId>(shapeSignatures(self, ty, false)).length === 0 &&
    listDeref<SigId>(shapeSignatures(self, ty, true)).length === 0 &&
    getPropertyOfTypeEx(self, ty, KNOWN_default, true) === null &&
    !files.isCommonjsToNode(file, module)
  )
    return null;
  const withDefault = hasSyntheticDefaultImportType<FileId>(self, ty, file, module);
  return intern(
    self,
    new Held({
      kind: TypeDataKind.Anon,
      origin: { kind: OriginKind.Namespace, module: value, withDefault, isDefaultOnly: false, originatingImport: sym },
      mapper: MAPPER_ID_IDENTITY,
    }),
  );
}

/**
 * `hasSyntheticDefault` of `getTypeWithSyntheticDefaultImportType`. The result is cached only
 * under the id of `ty`, the type of `module`, although it depends on `usage`, so the first use
 * decides for all.
 */
export function hasSyntheticDefaultImportType<U extends UsageMode & UsageImporter>(
  self: Checker,
  ty: TypeId,
  usage: U,
  module: Sym,
): boolean {
  const known = self.syntheticDefaultImportTypes.lookUp(ty);
  if (known !== undefined) {
    return known;
  }
  const before = nonCacheableMark(self);
  const hasSyntheticDefault = canHaveSyntheticDefault<U>(self, usage, module);
  const cacheableMark = nonCacheableMark(self);
  if (before[0] === cacheableMark[0] && before[1] === cacheableMark[1]) self.syntheticDefaultImportTypes.insert(ty, hasSyntheticDefault);
  return hasSyntheticDefault;
}

/**
 * `canHaveSyntheticDefault`. `resolveExportByName` of a module with `export =` looks up a
 * property of the type of the value.
 */
export function canHaveSyntheticDefault<U extends UsageMode & UsageImporter>(self: Checker, usage: U, module: Sym): boolean {
  const files = self.files;
  if (files.export(module, export_equals) === null) return files.syntheticDefault<U>(usage, module) !== null;
  const resolveExportByName = (name: SemaAtom): boolean | null => {
    const exportByName = checkerResolveExportByName(self, module, name);
    if (exportByName === null) return null;
    const prop = exportByName[1];
    const source = prop.source;
    return source.kind === PropSourceKind.Symbol && files.hasSyntacticDefault(source.value);
  };
  return files.syntheticDefaultWith<U>(usage, module, resolveExportByName) !== null;
}

/** The symbol that declares the property `name` of `object`. */
function symbolDeclaringProperty(self: Checker, object: TypeId, name: SemaAtom): Sym | null {
  const property = propertyOfAliasTarget(self, object, name);
  if (property === null) return null;
  const source = property.source;
  if (source.kind === PropSourceKind.Symbol) {
    return source.value;
  }
  return null;
}

/** The `valueSymbol` of a `combined` symbol, if it's an alias. `combined` is then an alias for its target too. */
export function aliasInCombinedSymbol(self: Checker, combined: Sym): Sym | null {
  const files = self.files;
  const aliasOfTransientSymbol = files.aliasOfTransientSymbol(combined);
  if (aliasOfTransientSymbol === null) return null;
  const import_ = aliasOfTransientSymbol[0];
  const isCombined = aliasOfTransientSymbol[1];
  if (!isCombined) return null;
  const typeId = symbolFromVariable(self, import_);
  if (typeId === null) return null;
  const object = typeId[0];
  const name = typeId[1];
  const symbol2: Sym | null = symbolDeclaringProperty(self, object, name);
  if (symbol2 === null) return null;
  return files.isNonLocalAlias(symbol2) ? symbol2 : null;
}

/**
 * `resolveExportByName` of `module`, which has `export =`. Returns the exported value's type,
 * then that type's property `name`.
 */
export function checkerResolveExportByName(self: Checker, module: Sym, name: SemaAtom): [TypeId, Pinned<Prop>, MapperId] | null {
  const exportValue = self.files.export(module, export_equals);
  if (exportValue === null) return null;
  const ty = typeOfSymbol(self, exportValue);
  if (isAny(self, ty)) return null;
  const propertyOfTypeEx = getPropertyOfTypeEx(self, ty, name, true);
  if (propertyOfTypeEx === null) return null;
  const [prop, mapper] = propertyOfTypeEx;
  return [ty, prop, mapper];
}

/**
 * The module that `getTargetOfImportClause` passes to `getTargetOfModuleDefault` for `alias`,
 * or `getTargetOfImportSpecifier` or `getTargetOfExportSpecifier` for the name `default`. Only
 * returns a module with an `export =` whose properties the tables don't have.
 */
function moduleOfDefaultImport(self: Checker, alias: Sym): Sym | null {
  const file = alias.file;
  const files = self.files;
  const hir = checkerHir(self, file);
  const all = files.symbol(alias).decls;
  let found: [u32, ResolutionMode] | null = null;
  for (const item of all) {
    const f = (given: Decl): [SemaAtom, ResolutionMode] | null => {
      switch (given.kind) {
        case DeclKind.ImportDefault: {
          const import_ = given.value;
          const mode = files.modeOfImport(file, hir.imports[import_].mode);
          return [hir.imports[import_].spec, mode];
        }
        case DeclKind.ImportSpec: {
          const s = given.value;
          if (hir.importSpecs[s].imported !== KNOWN_default) return null;
          break;
        }
        case DeclKind.ExportSpec: {
          const s = given.value;
          if (hir.exportSpecs[s].local !== KNOWN_default) return null;
          break;
        }
        default:
          return null;
      }
      const externalModuleMemberOf = files.externalModuleMemberOf(file, given);
      if (externalModuleMemberOf === null) return null;
      const [spec, mode, name] = externalModuleMemberOf;
      return name === KNOWN_default ? [spec, mode] : null;
    };
    const atom = f(item);
    if (atom !== null) {
      found = atom;
      break;
    }
  }
  if (found === null) return null;
  const [spec, mode] = found;
  const module = files.moduleOfSpecifierAs(file, spec, mode);
  if (module === null) return null;
  if (files.export(module, export_equals) === null) return null;
  const needsTypeLookup = SYM_FLAGS_VARIABLE | SYM_FLAGS_PROPERTY | SYM_FLAGS_ALIAS;
  return (files.flags(files.moduleValue(module)) & needsTypeLookup) !== 0 ? module : null;
}

/**
 * `getTargetOfModuleDefault`, without its errors, for `alias`, the last of the aliases in
 * `resolving` (`enterAliasTargets`). `null` if the tables have its target
 * (`moduleOfDefaultImport`).
 */
function targetOfModuleDefault(self: Checker, alias: Sym, resolving: Lasting<Sym[]>): AliasTarget | null {
  const module = moduleOfDefaultImport(self, alias);
  if (module === null) return null;
  const file = alias.file;
  const files = self.files;
  if (!enterAliasTargets(self, resolving)) return { kind: AliasTargetKind.Unknown };
  // `exportModuleDotExportsSymbol`, or else `exportDefaultSymbol`
  const name = files.moduleExportsName();
  let exportSymbol: [TypeId, Pinned<Prop>, MapperId] | null =
    name !== null && files.isCommonjsImportOfEsmFile<FileId>(file, module) ? checkerResolveExportByName(self, module, name) : null;
  let hasSyntheticDefaultOrDefaultOnly: boolean = false;
  if (exportSymbol === null) {
    exportSymbol = checkerResolveExportByName(self, module, KNOWN_default);
    const hasDefaultOnly = files.isOnlyImportableAsDefault<FileId>(file, module);
    const hasSyntheticDefault = canHaveSyntheticDefault<FileId>(self, file, module);
    hasSyntheticDefaultOrDefaultOnly = hasSyntheticDefault || hasDefaultOnly;
  }
  if (!leaveAliasTargets(self, resolving)) return { kind: AliasTargetKind.Unknown };
  // "a synthetic default overrides a "real" .default member if `__esModule` is not present"
  if (hasSyntheticDefaultOrDefaultOnly) {
    const exportEquals = files.export(module, export_equals);
    return exportEquals !== null ? { kind: AliasTargetKind.Symbol, value: exportEquals } : null;
  }
  const aliasTarget: AliasTarget =
    exportSymbol !== null
      ? { kind: AliasTargetKind.Property, first: exportSymbol[0], second: exportSymbol[1].name, third: null }
      : { kind: AliasTargetKind.Unknown };
  return aliasTarget;
}

/**
 * `getTypeOfFuncClassEnumModuleWorker` for a class: its static side, in terms of the outer
 * type parameters of the class (`getObjectTypeInstantiation`). The constructor type of a class
 * that extends a value whose type is a type variable also includes that type variable.
 */
function typeOfClassValue(self: Checker, sym: Sym): TypeId {
  let class_: [u32, u32] | null = null;
  for (const [file, decl] of listDeref<[FileId, Decl]>(self.files.declsOf(sym))) {
    const fileId: [FileId, ClassId] | null = decl.kind === DeclKind.Class ? [file, decl.value] : null;
    if (fileId !== null) {
      class_ = fileId;
      break;
    }
  }
  let mapper: MapperId = MAPPER_ID_IDENTITY;
  if (class_ !== null) {
    const [file, c] = class_;
    const scope = checkerBound(self, file).classScope[c];
    if (scopeIdIsSome(scope)) {
      const outerScope = checkerBound(self, file).scopes[scope].parent;
      mapper = identityMapper(self, file, outerScope);
    }
  }
  const statics = intern(self, new Held({ kind: TypeDataKind.Anon, origin: { kind: OriginKind.ClassStatic, value: sym }, mapper }));
  const variable = baseTypeVariableOfClass(self, sym);
  if (variable !== null) return intersection(self, [statics, variable]);
  return statics;
}

/** `getBaseTypeVariableOfClass` */
export function baseTypeVariableOfClass(self: Checker, class_: Sym): TypeId | null {
  const base = baseConstructorTypeOfClass(self, class_);
  const baseData = check_Data(self, base);
  if (baseData.it.kind === TypeDataKind.Intersection) {
    const parts = baseData.it.value;
    return parts.find(item => isTypeVariable(self, item)) ?? null;
  }
  return isTypeVariable(self, base) ? base : null;
}

/**
 * `symbolFromVariable` of `getExternalModuleMember`: `import { a } from "m"`,
 * `export { a } from "m"` and `const { a } = require("m")` refer to a property of the value
 * when `m` has `export = value`. Returns the type of the value and `a`. It doesn't push a
 * resolution, and finds the property regardless of what `sym`'s `aliasTarget` has become.
 */
export function symbolFromVariable(self: Checker, sym: Sym): [TypeId, SemaAtom] | null {
  const imported = importedFromExportEquals(self, sym);
  if (imported === null) return null;
  const [module, name] = imported;
  const object2 = ownerOfExportedProperty(self, module, name);
  if (object2 === null) return null;
  return [object2, name];
}

/**
 * The type of the value of `module`, which has `export = value`, if that type has a property
 * `name`.
 */
function ownerOfExportedProperty(self: Checker, module: Sym, name: SemaAtom): TypeId | null {
  const ty = typeOfAliasTarget(self, resolveExternalModuleSymbol(self, module));
  if (isAny(self, ty)) return null;
  return getPropertyOfTypeEx(self, ty, name, true) !== null ? ty : null;
}

/**
 * `symbolFromModule` of `getExternalModuleMember` when the module doesn't export a `default`,
 * for `alias`, the last of the aliases in `resolving` (`enterAliasTargets`). Only a binding
 * element gets there with that name: `const { default: d } = require("m")`.
 */
function syntheticDefaultFromModule(self: Checker, alias: Sym, resolving: Lasting<Sym[]>): Sym | null {
  const file = alias.file;
  const files = self.files;
  const all = files.symbol(alias).decls;
  let found: [u32, ResolutionMode, u32] | null = null;
  for (const item of all) {
    const atom = item.kind === DeclKind.Require ? files.externalModuleMemberOf(file, item) : null;
    if (atom !== null) {
      found = atom;
      break;
    }
  }
  if (found === null) return null;
  const [spec, mode, name] = found;
  if (name !== KNOWN_default) return null;
  const module = files.moduleOfSpecifierAs(file, spec, mode);
  if (module === null) return null;
  if (!enterAliasTargets(self, resolving)) return null;
  // `getEmitSyntaxForModuleSpecifierExpression` of the argument of `require`.
  const hasSyntheticDefault =
    files.isOnlyImportableAsDefault<[FileId, ResolutionMode]>([file, ResolutionMode.Require], module) ||
    canHaveSyntheticDefault<[FileId, ResolutionMode]>(self, [file, ResolutionMode.Require], module);
  if (!leaveAliasTargets(self, resolving) || !hasSyntheticDefault) return null;
  // `resolveExternalModuleSymbol(moduleSymbol, true /*dontResolveAlias*/)`
  const exportEquals = files.export(module, export_equals);
  return exportEquals !== null ? files.canonical(exportEquals) : module;
}

/**
 * True if the `default` of `ty` is the one `createDefaultPropertyWrapperForModule` creates for
 * an `import * as ns`.
 */
function hasDefaultPropertyWrapper(self: Checker, ty: TypeId): boolean {
  "use inline";
  const tyData = check_Data(self, ty);
  if (tyData.it.kind !== TypeDataKind.Anon) return false;
  const origin = tyData.it.origin;
  if (origin.kind === OriginKind.Namespace && origin.withDefault) return true;
  return false;
}

/**
 * The start of `resolveAlias`. Returns `false` if `aliasTarget` has been `unknownSymbol` since
 * an earlier cycle, or `pushTypeResolution` finds a cycle.
 */
function enterAliasTarget(self: Checker, alias: Sym): boolean {
  "use inline";
  const circular = self.p.circularAliasTargets;
  return circular.get(self.task, alias) === null && enter(self, { kind: QueryKind.AliasTarget, value: alias });
}

/**
 * The end of `resolveAlias`, after `enterAliasTarget(alias)`. Returns `false` if
 * `popTypeResolution` found a cycle, which makes `aliasTarget` `unknownSymbol`.
 */
function leaveAliasTarget(self: Checker, alias: Sym): boolean {
  leave(self, { kind: QueryKind.AliasTarget, value: alias });
  if (!self.leftACycle) return true;
  const stored = cycleResult(self);
  self.p.circularAliasTargets.insert(self.task, alias, true, stored);
  const declarationOfAliasSymbol = self.files.declarationOfAliasSymbol(alias);
  if (declarationOfAliasSymbol !== null) {
    const [file, node] = declarationOfAliasSymbol;
    const at = spanOfAliasDeclaration(self, new Sym(file, alias.id), node);
    if (at !== null) {
      const diagnostic = pinned(newDiagnostic(self, at, 2303, [{ kind: ArgKind.Sym, value: alias }]));
      addDiagnosticOf(self, { kind: QueryKind.AliasTarget, value: alias }, diagnostic);
    }
  }
  return false;
}

/**
 * `enterAliasTarget` for each of `resolving`, where `resolveAlias` of each reached the next
 * one through `resolveIndirectionAlias`. Returns `false` if the target of all of them is
 * `unknownSymbol`, in which case none is left entered.
 */
function enterAliasTargets(self: Checker, resolving: Lasting<Sym[]>): boolean {
  for (let entered = 0; entered < resolving.length; entered++) {
    const alias = resolving[entered];
    if (!enterAliasTarget(self, alias)) {
      leaveAliasTargets(self, subarray(resolving, 0, entered));
      return false;
    }
  }
  return true;
}

/**
 * `leaveAliasTarget` for each of `resolving`, last first. Returns `false` if it's `false`
 * for any of them.
 */
function leaveAliasTargets(self: Checker, resolving: Lasting<Sym[]>): boolean {
  "use inline";
  let isResolved: boolean = true;
  for (let i = resolving.length - 1; i >= 0; i--) {
    const alias = resolving[i];
    const more = leaveAliasTarget(self, alias);
    isResolved &&= more;
  }
  return isResolved;
}

/** `m` and the name `a`, for `symbolFromVariable`. */
function importedFromExportEquals(self: Checker, sym: Sym): [Sym, SemaAtom] | null {
  const file = sym.file;
  const files = self.files;
  for (const decl of files.symbol(sym).decls) {
    const externalModuleMemberOf = files.externalModuleMemberOf(file, decl);
    if (externalModuleMemberOf === null) continue;
    const [spec, mode, name] = externalModuleMemberOf;
    // `{ default as d }` is the default import by another spelling, but not in a binding pattern.
    if (name === KNOWN_default && decl.kind !== DeclKind.Require) continue;
    const module = files.moduleOfSpecifierAs(file, spec, mode);
    if (module === null) continue;
    if (files.moduleValue(module).equals(module)) continue;
    return [module, name];
  }
  return null;
}

/** The declared type of a mutable location initialized with a value of type `ty`. */
export function checkerWidened(self: Checker, ty: TypeId): TypeId {
  "use inline";
  const ty2 = widenLiteral(self, ty);
  return getWidenedType(self, ty2);
}

/**
 * `widened`, except that each member of a union is widened by itself: `getWidenedType` gives each object literal of a
 * union the names of all the others, as properties that are `undefined`, which for n literals with a name of their
 * own is n * n properties.
 */
export function widenedMemberByMember(self: Checker, ty: TypeId): TypeId {
  const ty2 = widenLiteral(self, ty);
  const data2 = check_Data(self, ty2);
  if (data2.it.kind !== TypeDataKind.Union) return getWidenedType(self, ty2);
  const types = data2.it.value;
  const all = types;
  const widenedTypes = pinned(new Vec<u32>(64));
  widenedTypes.reserve(all.length);
  for (const item of all) widenedTypes.push(isNullish(self, item) ? item : getWidenedType(self, item));
  if (isSameList(widenedTypes.all(), types, (x, y) => x === y)) return ty2;
  if (widenedTypes.all().some(x => isEmptyObjectType(self, x))) return unionReduced(self, widenedTypes.all());
  return checkerUnion(self, widenedTypes.all());
}

/**
 * `widenTypeForVariableLikeDeclaration`: the type of a named declaration, given the type it's
 * inferred from. A `unique symbol` belongs to the declaration it was created for, which
 * doesn't reach this function. For any other declaration it's a `symbol`. `name` is the
 * declaration the type is for, or `null` if `reportErrors` is false.
 */
export function widenedForDeclaration(self: Checker, ty: TypeId, name: [FileId, PatId] | null): TypeId {
  return widenTypeForVariableLikeDeclaration(self, ty, name, false);
}

/**
 * `widenTypeForVariableLikeDeclaration`. `hasTypeNode` is `declaration.Type() != nil` on a
 * declaration that isn't a binding element, which preserves a `unique symbol`.
 */
function widenTypeForVariableLikeDeclaration(self: Checker, ty: TypeId, name: [FileId, PatId] | null, hasTypeNode: boolean): TypeId {
  const ty2 =
    !hasTypeNode && check_Data(self, ty).it.kind === TypeDataKind.UniqueSymbol && !keepsUniqueSymbol(self, name) ? TYPE_ID_SYMBOL : ty;
  const widened = getWidenedType(self, ty2);
  // `getTypeOfVariableOrParameterOrPropertyWorker` uses `symbol.ValueDeclaration`.
  if (name !== null) {
    const [file, pat] = name;
    if (checkerContainsWideningType(self, ty2) && moduleOptions(self, file).noImplicitAny) {
      const valueDeclaration = valueDeclarationOfVariableName(self, file, pat);
      if (valueDeclaration[0] === file && valueDeclaration[1] === pat && reportErrorsFromWidening(self, ty2))
        reportImplicitAnyOfName(self, file, pat, widened);
    }
  }
  return widened;
}

/** `t.objectFlags&ObjectFlagsContainsWideningType != 0` */
export function checkerContainsWideningType(self: Checker, ty: TypeId): boolean {
  return (checkerTypes(self).objectFlags(ty) & OBJECT_FLAGS_CONTAINS_WIDENING_TYPE) === OBJECT_FLAGS_CONTAINS_WIDENING_TYPE;
}

/**
 * `reportErrorsFromWidening`. Returns true if `reportImplicitAny` still has to be called,
 * which is left to the caller, since it knows the declaration. So is `noImplicitAny`, which it asks of the declaration's file.
 */
export function reportErrorsFromWidening(self: Checker, ty: TypeId): boolean {
  "use inline";
  return checkerContainsWideningType(self, ty) && !reportWideningErrorsInType(self, ty);
}

/** `reportWideningErrorsInType`: 7018 */
function reportWideningErrorsInType(self: Checker, ty: TypeId): boolean {
  if (!checkerContainsWideningType(self, ty)) return false;
  let errorReported: boolean = false;
  const it = check_Data(self, ty).it;
  if (it.kind === TypeDataKind.Union) {
    const members = it.value;
    if (members.some(x => isEmptyObjectType(self, x))) return true;
    for (const m of members) errorReported = errorReported || reportWideningErrorsInType(self, m);
  } else if ((it.kind === TypeDataKind.Tuple || it.kind === TypeDataKind.Ref) && isArrayOrTuple(self, ty)) {
    for (const argument of typeArguments(self, ty)) errorReported = errorReported || reportWideningErrorsInType(self, argument);
  } else if (isObjectLiteralType(self, ty)) {
    const members = checkerMembers(self, ty);
    if (members === null) return false;
    const literal = symbolDeclarationOfObjectType(self, ty);
    for (const prop of members.resolved.shape.props) {
      const propType = typeOfProp(self, prop, members.mapper);
      if (!checkerContainsWideningType(self, propType)) continue;
      errorReported = reportWideningErrorsInType(self, propType);
      if (errorReported) continue;
      // "we need to account for property types coming from object literal type normalization in unions"
      const properties = declaredProperties([prop]).all();
      let literalMember: [u32, u32] | null = null;
      for (const property of properties) {
        const f = (declared: Pinned<Prop>): [FileId, PropId] | null => {
          const source = declared.source;
          if (source.kind !== PropSourceKind.Literal) return null;
          const { first: file, second: p } = source;
          const owner = checkerBound(self, file).propOwner[p];
          return exprIdIsSome(owner) && literal !== null && literal[0] === file && literal[1] === checkerHir(self, file).exprs[owner].pos
            ? [file, p]
            : null;
        };
        const fileId = f(property);
        if (fileId !== null) {
          literalMember = fileId;
          break;
        }
      }
      if (literalMember !== null) {
        const [file, p] = literalMember;
        const start = checkerHir(self, file).props[p].pos;
        const name = pinned(declarationNameAt(self, file, start));
        const widened = getWidenedType(self, propType);
        errorAt(self, [file, start, endOfProp(self, file, p)], 7018, [
          { kind: ArgKind.Bytes, value: name.bytes() },
          { kind: ArgKind.Type, value: widened },
        ]);
        errorReported = true;
      }
    }
  }
  return errorReported;
}

/** `findResolutionCycleStartIndex(alias, TypeSystemPropertyNameAliasTarget)`, an index in `stack` */
export function aliasTargetInProgress(self: Checker, alias: Sym): usize | null {
  const start = Math.min(self.resolutionStart, self.stack.length);
  const i = lastPositionFrom(start, self.stack.length, i => equalsQuery(self.stack.room[i], { kind: QueryKind.AliasTarget, value: alias }));
  if (i === null) return null;
  return start + i;
}

export function isAnyAliasTargetInProgress(self: Checker): boolean {
  "use inline";
  return self.stack.all().some(x => x.kind === QueryKind.AliasTarget);
}

/** `reportErrorsFromWidening` for the yield, return or next type of the function `func`. */
function reportErrorsFromWideningOfFunction(self: Checker, file: FileId, func: FnId, ty: TypeId, kind: WideningKind): void {
  if (!moduleOptions(self, file).noImplicitAny || !checkerContainsWideningType(self, ty)) return;
  const f = checkerHir(self, file).fns[func];
  // `shouldReportErrorsFromWideningWithContextualSignature`
  const signature = contextualSignature(self, file, func);
  if (signature !== null) {
    const returned = sigReturn(self, signature);
    const isAsync = (f.flags & FLAGS_ASYNC) !== 0;
    const isGenerator = (f.flags & FLAGS_GENERATOR) !== 0;
    const iteration = isGenerator ? iterationTypes(self, returned, isAsync) : null;
    let expected: TypeId | null;
    switch (kind) {
      case WideningKind.GeneratorYield:
        expected = iteration !== null ? iteration.yielded : null;
        break;
      case WideningKind.GeneratorNext:
        expected = iteration !== null ? iteration.next : null;
        break;
      default:
        if (isGenerator) {
          expected = iteration !== null ? iteration.returned : returned;
          break;
        }
        if (isAsync) {
          expected = awaitedNoAlias(self, returned) ?? returned;
          break;
        }
        expected = returned;
        break;
    }
    if (expected === null) return;
    if (!isGeneric(self, expected)) return;
  }
  if (!reportErrorsFromWidening(self, ty) || (checkerHir(self, file).isJs && !isCheckJs(self, file))) return;
  // `reportImplicitAny`
  const at = spanOfSignatureDeclaration(self, file, func);
  const widened = getWidenedType(self, ty);
  const isYield = kind === WideningKind.GeneratorYield;
  if (atomIsSome(f.name) || f.kind === FnKind.Method || f.kind === FnKind.Getter || f.kind === FnKind.Setter) {
    const name = pinned(declarationNameAt(self, file, at[1]));
    const code = isYield ? 7055 : 7010;
    errorAt(self, at, code, [
      { kind: ArgKind.Bytes, value: name.bytes() },
      { kind: ArgKind.Type, value: widened },
    ]);
    return;
  }
  const code = isYield ? 7025 : 7011;
  errorAt(self, at, code, [{ kind: ArgKind.Type, value: widened }]);
}

/**
 * `declarationBelongsToPrivateAmbientMember` for the variable, parameter or binding element
 * whose name is `pat`.
 */
export function declarationBelongsToPrivateAmbientMember(self: Checker, file: FileId, pat: PatId): boolean {
  const bound = checkerBound(self, file);
  const declaration = rootDeclaration(bound, pat);
  if (declaration.kind === PatParentKind.Param) {
    const root = declaration.value;
    return isPrivateWithinAmbient(self, file, bound.paramFn[root]);
  }
  return false;
}

/**
 * `reportImplicitAny` for the variable, parameter or binding element whose name is `pat` and
 * whose type resolves to `ty`: 7005, 7006 7019 7051, 7031.
 */
export function reportImplicitAnyOfName(self: Checker, file: FileId, pat: PatId, ty: TypeId): void {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  if (!moduleOptions(self, file).noImplicitAny || (hir.isJs && !isCheckJs(self, file))) return;
  const declaration = rootDeclaration(bound, pat);
  if (declaration.kind === PatParentKind.Param) {
    const root = declaration.value;
    if (isGivenToWhatHasNoDeclaration(self, file, bound.paramFn[root])) return;
  }
  const start = hir.pats[pat].pos;
  const kind = hir.pats[pat].kind;
  const isMissing = kind.kind === PatKindTag.Missing || (kind.kind === PatKindTag.Ident && kind.value === empty);
  const kind2 = hir.pats[pat].kind;
  let nameEnd: u32;
  let name: Arg;
  if (isMissing) {
    nameEnd = start;
    name = { kind: ArgKind.Bytes, value: letters("(Missing)") };
  } else if (kind2.kind === PatKindTag.Ident) {
    const name2 = kind2.value;
    // `DeclarationNameToString`: the name as written. The default library's text isn't
    // retained.
    const end = endOfNameAt(self, file, start);
    const all = cowDeref_U8s(hir.text);
    if (start <= end && end <= all.length) {
      const text = cut(all, start, end);
      nameEnd = end;
      name = { kind: ArgKind.Bytes, value: text };
    } else {
      nameEnd = end;
      name = { kind: ArgKind.Atom, value: name2 };
    }
  } else {
    const end = endOfPat(self, file, pat);
    nameEnd = end;
    name = { kind: ArgKind.Bytes, value: cut(cowDeref_U8s(hir.text), start, end) };
  }
  const item = bound.patParent[pat];
  if (item.kind !== PatParentKind.Param) {
    const x = bound.patParent[pat];
    const isElement = x.kind === PatParentKind.Prop || x.kind === PatParentKind.Elem;
    const code = isElement ? 7031 : 7005;
    errorAt(self, [file, start, nameEnd], code, [name, { kind: ArgKind.Type, value: ty }]);
    return;
  }
  const p = item.value;
  // A missing parameter has an empty span.
  const end = Math.max(endOfParam(self, file, p), hir.params[p].pos);
  const node = hir.skipTriviaOfNodeAt(hir.params[p].pos);
  const isRest = (hir.params[p].flags & FLAGS_REST) !== 0;
  const func = bound.paramFn[p];
  const paramName = identifierOfSignatureParameter(self, file, p);
  if (paramName !== null && isNameOfAType(self, file, func, paramName)) {
    // A leading `this` parameter is counted, but isn't in `params`.
    const position = (((p - hir.fns[func].params.start) >>> 0) + bitOf(paramIdIsSome(hir.fns[func].thisParam))) >>> 0;
    const atoms = check_Atoms(self);
    const newName = pinned(concat(letters("arg"), atoms.bytes(numberName(self, position))));
    let arrayName: Pinned<Buf>;
    if (name.kind === ArgKind.Bytes) {
      const text = name.value;
      arrayName = concat(text, letters("[]"));
    } else {
      arrayName = concat(atoms.bytes(paramName), letters("[]"));
    }
    const typeName: Arg = isRest && !isMissing ? { kind: ArgKind.Bytes, value: arrayName.bytes() } : name;
    errorAt(self, [file, node, end], 7051, [{ kind: ArgKind.Bytes, value: newName.bytes() }, typeName]);
    return;
  }
  const code = isRest ? 7019 : 7006;
  errorAt(self, [file, node, end], code, [name, { kind: ArgKind.Type, value: ty }]);
}

/**
 * `isObjectLiteralType`: true if `ty` is the type of an object literal expression, fresh or
 * not, as opposed to the type of a declaration initialized with one, or the type implied by a
 * binding pattern (`getTypeFromObjectBindingPattern`).
 */
export function isObjectLiteralType(self: Checker, ty: TypeId): boolean {
  return isObjectLiteralKind(check_Data(self, ty));
}

/** `isObjectLiteralType(t) && t.objectFlags&ObjectFlagsFreshLiteral != 0` */
export function isFreshObjectLiteralType(self: Checker, ty: TypeId): boolean {
  return isFreshObjectLiteralKind(check_Data(self, ty));
}

/**
 * `isObjectLiteralType(t) && t.objectFlags&ObjectFlagsContainsSpread == 0`: an object literal
 * without spreads, which has exactly the declared properties.
 */
export function isClosedObjectLiteralType(self: Checker, ty: TypeId): boolean {
  const tyData = check_Data(self, ty);
  if (tyData.it.kind === TypeDataKind.Anon && tyData.it.origin.kind === OriginKind.ObjectLiteral) return true;
  if (tyData.it.kind === TypeDataKind.Synth) {
    const shape = tyData.it.value;
    // `createJsxAttributesTypeFromAttributesProperty`: an element's attributes go
    // through `getSpreadType`, with or without a spread attribute.
    const literal = shape.literal;
    if (literal === Literalness.Literal) return true;
    if (literal === Literalness.JsxAttributes) return shape.props.length === 0;
    return literalnessIsOfPattern(literal);
  }
  return false;
}

/** `t.ObjectFlags() & ObjectFlagsRequiresWidening` */
export function requiresWidening(self: Checker, ty: TypeId): boolean {
  return (
    (checkerTypes(self).objectFlags(ty) & OBJECT_FLAGS_CONTAINS_OBJECT_OR_ARRAY_LITERAL) ===
      OBJECT_FLAGS_CONTAINS_OBJECT_OR_ARRAY_LITERAL || getWidenedType(self, ty) !== ty
  );
}

/** `getWidenedType` */
export function getWidenedType(self: Checker, ty: TypeId): TypeId {
  "use inline";
  if (mayRequireWidening(self, ty)) return getWidenedTypeWithContext(self, ty, null);
  return ty;
}

/** `t.objectFlags&ObjectFlagsRequiresWidening != 0` */
function mayRequireWidening(self: Checker, ty: TypeId): boolean {
  return (checkerTypes(self).objectFlags(ty) & OBJECT_FLAGS_REQUIRES_WIDENING) !== 0;
}

/**
 * `getWidenedTypeWithContext`. A type that widening leaves entirely unchanged is returned as
 * is.
 */
function getWidenedTypeWithContext(self: Checker, ty: TypeId, context: usize | null): TypeId {
  if (!mayRequireWidening(self, ty)) return ty;
  // Without a context it's interned, which acts as a cache. The type implied by a pattern
  // is widened into a type that `patternForType` doesn't know.
  const data = check_Data(self, ty);
  if (data.it.kind === TypeDataKind.Intrinsic) return TYPE_ID_ANY;
  if (isObjectLiteralKind(data)) return getWidenedTypeOfObjectLiteral(self, ty, context);
  if (context === null) {
    const cached = self.widenedTypes.get2(ty);
    if (cached !== null) return cached;
  }
  const before = nonCacheableMark(self);
  const it = check_Data(self, ty).it;
  let result: TypeId;
  switch (it.kind) {
    case TypeDataKind.Union: {
      const types = it.value;
      let unionContext: usize;
      if (context !== null) {
        unionContext = context;
      } else {
        const list = pinned(vecCopied<u32>(types));
        unionContext = newWideningContext(self, null, ATOM_NONE, Rc.of<Lasting<TypeId[]>, Lasting<TypeId[]>>(list.all()));
      }
      const eachByItself = context === null && areWidenedEachByItself(self, types, unionContext);
      const all = types;
      const widenedTypes = pinned(new Vec<u32>(64));
      widenedTypes.reserve(all.length);
      for (const item of all) {
        widenedTypes.push(
          isNullish(self, item) ? item : eachByItself ? getWidenedType(self, item) : getWidenedTypeWithContext(self, item, unionContext),
        );
      }
      if (context === null) self.wideningContexts.truncate(unionContext);
      if (isSameList(widenedTypes.all(), types, (x, y) => x === y)) {
        result = ty;
      } else {
        if (!eachByItself && widenedTypes.all().some(x => isEmptyObjectType(self, x))) result = unionReduced(self, widenedTypes.all());
        else result = checkerUnion(self, widenedTypes.all());
      }
      break;
    }
    case TypeDataKind.Intersection: {
      const types = it.value;
      const widened = getWidenedTypes(self, types);
      if (widened !== null) result = intersection(self, widened.all());
      else result = ty;
      break;
    }
    case TypeDataKind.Tuple:
      if (it.elems.kind === TypeArgumentsKind.Given) {
        const elems = it.elems.value;
        const flags = it.flags;
        const readonly = it.readonly;
        const widened = getWidenedTypes(self, elems);
        if (widened !== null) {
          result = tuple(self, widened.all(), flags, readonly);
        } else if (widened === null && (checkerTypes(self).isArrayLiteral(ty) || checkerTypes(self).isArrayPattern(ty))) {
          // `createTypeReference` doesn't return the clone of `createArrayLiteralType` or
          // `getTypeFromArrayBindingPattern`.
          result = internKey(self, {
            kind: TypeKeyKind.Tuple,
            elems: elems,
            flags,
            readonly,
          });
        } else {
          result = ty;
        }
        break;
      }
      return ty;
    case TypeDataKind.Ref:
      if (it.args.kind === TypeArgumentsKind.Given) {
        const target = it.target;
        const args = it.args.value;
        if (isArray(self, ty)) {
          const widened = getWidenedTypes(self, args);
          if (widened !== null) {
            result = internKey(self, { kind: TypeKeyKind.Ref, target, args: widened.all() });
          } else if (widened === null && checkerTypes(self).isArrayLiteral(ty)) {
            result = internKey(self, { kind: TypeKeyKind.Ref, target, args: args });
          } else {
            result = ty;
          }
          break;
        }
      }
      return ty;
    default:
      return ty;
  }
  if (context === null) {
    const cacheableMark = nonCacheableMark(self);
    if (before[0] === cacheableMark[0] && before[1] === cacheableMark[1]) self.widenedTypes.insert(ty, result);
  }
  return result;
}

/**
 * `getWidenedType` gives each object literal of a union the names of all the others, as properties that are `undefined`:
 * n literals with a name of their own get n * n properties. In a compile build the types of an untyped file are only
 * expected, and an object type stands for the objects that have its names. Where no literal of the union has every name,
 * no object has them all, and each literal is widened by itself. `context` is that of the union `types`.
 * A symbol, a number and `__proto__` may be no field of an object, so the literals are held by their other names.
 */
function areWidenedEachByItself(self: Checker, types: Lasting<TypeId[]>, context: usize): boolean {
  if (!self.p.files.codeGraph.isCompileBuild) return false;
  const atoms = check_Atoms(self);
  let literals: i32 = 0;
  let mostNames: usize = 0;
  for (const t of types) {
    if (!isObjectLiteralType(self, t)) continue;
    if (!hasJsLiteralFlag(self, t)) return false;
    const members = checkerMembers(self, t);
    if (members === null) return false;
    const all = members.resolved.shape.props;
    let count = 0;
    for (const item of all) {
      const name = item.name;
      if (!(!atoms.isSymbolName(name) && !atoms.isNumericName(name) && name !== __proto__)) continue;
      count++;
    }
    mostNames = Math.max(mostNames, count);
    literals = (literals + 1) | 0;
  }
  if (literals < 2) return false;
  const all = getPropertiesOfContext(self, context);
  const props = all.it.value;
  let count = 0;
  for (const prop of props) {
    const name = prop.name;
    if (!(!atoms.isSymbolName(name) && !atoms.isNumericName(name) && name !== __proto__)) continue;
    count++;
  }
  return mostNames < count;
}

/** `core.SameMap(types, c.getWidenedType)`. `null` if nothing changed. */
function getWidenedTypes(self: Checker, types: Lasting<TypeId[]>): Pinned<Vec<TypeId>> | null {
  const widened = pinned(new Vec<u32>(64));
  widened.reserve(types.length);
  for (const type2 of types) widened.push(getWidenedType(self, type2));
  return !isSameList(widened.all(), types, (x, y) => x === y) ? widened : null;
}

function newWideningContext(
  self: Checker,
  parent: usize | null,
  propertyName: SemaAtom,
  siblings: Pinned<Rc<Lasting<TypeId[]>, Lasting<TypeId[]>>> | null,
): usize {
  self.wideningContexts.push(
    new WideningContext(
      parent,
      propertyName,
      siblings,
      /* resolvedProperties */ null,
      /* childContexts */ HashMap.default2(OfU32),
      /* widenedTypes */ HashMap.default2(OfTypesTypeId),
    ),
  );
  return self.wideningContexts.length - 1;
}

/** `undefinedWideningType` */
export function undefinedWidening(self: Checker): TypeId {
  "use inline";
  if (self.p.files.options.strictNullChecks) return TYPE_ID_UNDEFINED;
  return TYPE_ID_UNDEFINED_WIDENING;
}

/** `nullWideningType` */
export function nullWidening(self: Checker): TypeId {
  "use inline";
  if (self.p.files.options.strictNullChecks) return TYPE_ID_NULL;
  return TYPE_ID_NULL_WIDENING;
}

/**
 * `getUndefinedProperty`. It's created once per name, from the first property it's requested
 * for, and keeps that property's declarations.
 */
function getUndefinedProperty(self: Checker, prop: Pinned<Prop>): Prop {
  // Which files share a checker depends on the number of threads.
  const isShared = !self.p.files.codeGraph.isCompileBuild;
  if (isShared) {
    const cached = self.undefinedProperties.lookUp(prop.name);
    if (cached !== undefined) {
      return cached.cloneIn();
    }
  }
  // `undefinedOrMissingType`, which isn't widened again wherever it's copied to.
  const missing = self.p.files.options.exactOptionalPropertyTypes ? TYPE_ID_MISSING : TYPE_ID_UNDEFINED;
  // `createSymbolWithType`
  const result = pinned(
    new Prop(
      prop.name,
      (PROP_FLAGS_OPTIONAL | (prop.flags & (PROP_FLAGS_READONLY | PROP_FLAGS_ACCESSOR | PROP_FLAGS_WRITE_ONLY))) >>> 0,
      /* source */ copyOf(missing, [prop], true),
      MAPPER_ID_IDENTITY,
      nameTypeOfCopy(self, TYPE_ID_BLANK, prop),
    ),
  );
  if (isShared) self.undefinedProperties.insert_4<Pinned<Prop>>(prop.name, result.cloneIn());
  return result.moved();
}

/** `getWidenedTypeOfObjectLiteral` */
function getWidenedTypeOfObjectLiteral(self: Checker, ty: TypeId, context: usize | null): TypeId {
  if (context !== null) {
    const cached = self.wideningContexts.room[context].widenedTypes.lookUp(ty);
    if (cached !== undefined) {
      return cached;
    }
  }
  // The own properties are widened before `getPropertiesOfContext` resolves those of the
  // siblings.
  if (context !== null && self.wideningContexts.room[context].siblings === null) {
    const members = checkerMembers(self, ty);
    if (members !== null) {
      const tyData = check_Data(self, ty);
      const mapper = tyData.it.kind === TypeDataKind.Anon ? tyData.it.mapper : members.mapper;
      for (const prop of members.resolved.shape.props) {
        if ((prop.flags & (PROP_FLAGS_METHOD | PROP_FLAGS_ACCESSOR)) === 0) getWidenedTypeOfProperty(self, prop, mapper, context);
      }
    }
  }
  // Without a sibling literal, no nested widening context has anything to add.
  let context2: usize | null;
  if (context !== null) {
    const siblings = getSiblingsOfContext(self, context);
    context2 = siblings.it.value.some(x => x !== ty && isObjectLiteralType(self, x)) ? context : null;
  } else {
    context2 = null;
  }
  if (context2 === null) {
    const cached = self.widenedTypes.get2(ty);
    if (cached !== null) return cached;
    const before = nonCacheableMark(self);
    resolveSpreadSymbolsOfWidenedLiteral(self, ty);
    // Each property is widened lazily.
    const tyData = check_Data(self, ty);
    let widened2: TypeId;
    if (tyData.it.kind === TypeDataKind.Anon && tyData.it.origin.kind === OriginKind.ObjectLiteral) {
      const { first: file, second: e, third: isJsLiteral, part3: inConstContext, part4: createdBy, part5: objectFlags } = tyData.it.origin;
      const mapper = tyData.it.mapper;
      widened2 = intern(
        self,
        new Held({
          kind: TypeDataKind.Anon,
          origin: {
            kind: OriginKind.WidenedLiteral,
            first: file,
            second: e,
            third: isJsLiteral,
            part3: inConstContext,
            part4: createdBy,
            part5: (objectFlags & OBJECT_FLAGS_NON_INFERRABLE_TYPE) !== 0,
          },
          mapper,
        }),
      );
    } else if (tyData.it.kind === TypeDataKind.Synth) {
      const shape = tyData.it.value;
      const shape2 = shape.cloneIn();
      const [lhs, lhs2]: [Literalness, boolean] = literalnessWidened(shape2.literal);
      shape2.literal = lhs;
      shape2.isRegular = lhs2;
      shape2.containsWideningType = false;
      for (const prop of shape2.props.all()) {
        prop.flags = (prop.flags & ~PROP_FLAGS_REGULAR) >>> 0;
        if ((prop.flags & (PROP_FLAGS_METHOD | PROP_FLAGS_ACCESSOR)) === 0) prop.flags = (prop.flags | PROP_FLAGS_WIDEN) >>> 0;
      }
      const indexInfos = shape2.index.all();
      for (let i = 0; i < indexInfos.length; i++) {
        const next = getWidenedType(self, indexInfos[i].value);
        indexInfos[i] = indexInfos[i].withValue(next);
        // A new `IndexInfo`.
        indexInfos[i] = indexInfos[i].withIsEnumNumberIndexInfo(false);
      }
      // tsgo instantiates the widened type, so that's the `t.target` of the next instantiation.
      const target = shape2.instantiationTarget;
      shape2.instantiationTarget = target !== null ? getWidenedType(self, target) : null;
      widened2 = intern(self, new Held({ kind: TypeDataKind.Synth, value: shape2 }));
    } else {
      widened2 = ty;
    }
    const cacheableMark = nonCacheableMark(self);
    if (before[0] === cacheableMark[0] && before[1] === cacheableMark[1]) self.widenedTypes.insert(ty, widened2);
    return widened2;
  }
  const context3 = context2 as usize;
  const members = checkerMembers(self, ty);
  if (members === null) return ty;
  // `Types.objectFlags` finds the type variables of a property that stays unresolved in its
  // mapper, and `members.mapper` omits a mapper that maps every type parameter to itself.
  const again = check_Data(self, ty);
  const mapper = again.it.kind === TypeDataKind.Anon ? again.it.mapper : members.mapper;
  const shape = pinned(Shape.newIn());
  for (const prop of members.resolved.shape.props) {
    const widened2 = pinned(getWidenedProperty(self, prop, mapper, context3));
    shape.props.push(widened2);
  }
  // The names in the context are distinct, so only the type's own properties can have one of them.
  const rc = getPropertiesOfContext(self, context3);
  for (const prop of rc.it.value) {
    if (members.resolved.prop(prop.name) === null) {
      const undefined_ = pinned(getUndefinedProperty(self, prop));
      shape.props.push(undefined_);
    }
  }
  getNamedMembers(self, shape.props, (given: usize): boolean => true, []);
  for (const info of structured(self, members).indexInfos()) {
    const value = getWidenedType(self, instantiate(self, info.value, members.mapper));
    shape.index.push(new IndexInfo(info.key, value, info.readonly, /* isEnumNumberIndexInfo */ false, info.declaration, info.components));
  }
  shape.symbolDeclaredAt = symbolDeclarationOfObjectType(self, ty);
  shape.mapper = mapperOfObjectLiteralType(self, ty);
  const tyData = check_Data(self, ty);
  if (tyData.it.kind === TypeDataKind.Synth) {
    const tyDataWidened = tyData.it.value;
    shape.createdFrom = tyDataWidened.createdFrom;
    shape.spreadRank = tyDataWidened.spreadRank;
    shape.hasNoInstantiableSymbol = tyDataWidened.hasNoInstantiableSymbol;
    shape.patternAt = tyDataWidened.patternAt;
    shape.defaultOf = tyDataWidened.defaultOf;
    const [lhs, lhs2]: [Literalness, boolean] = literalnessWidened(tyDataWidened.literal);
    shape.literal = lhs;
    shape.isRegular = lhs2;
  }
  shape.isJsLiteral = hasJsLiteralFlag(self, ty);
  const result = synth(self, shape);
  if (self.wideningContexts.room[context3].parent !== null) self.wideningContexts.room[context3].widenedTypes.insert(ty, result);
  return result;
}

/** `getWidenedProperty` */
function getWidenedProperty(self: Checker, prop: Pinned<Prop>, mapper: MapperId, context: usize): Prop {
  // `prop.Flags&SymbolFlagsProperty == 0`: the symbol stays, and its type isn't resolved.
  if ((prop.flags & (PROP_FLAGS_METHOD | PROP_FLAGS_ACCESSOR)) !== 0) {
    const same = pinned(prop.cloneIn());
    composeMapperOfProp(self, same, mapper);
    return same.moved();
  }
  const widened = getWidenedTypeOfProperty(self, prop, mapper, context);
  return new Prop(
    prop.name,
    prop.flags,
    /* source */ copyOf(widened, [prop], true),
    MAPPER_ID_IDENTITY,
    nameTypeOfCopy(self, TYPE_ID_BLANK, prop),
  );
}

/** The type `getWidenedProperty` gives a `prop` that has `SymbolFlagsProperty`. */
function getWidenedTypeOfProperty(self: Checker, prop: Pinned<Prop>, mapper: MapperId, context: usize): TypeId {
  const original = typeOfProp(self, prop, mapper);
  let widened: TypeId;
  if (mayRequireWidening(self, original)) {
    const propContext = getChildContext(self, context, prop.name);
    widened = getWidenedTypeWithContext(self, original, propContext);
  } else {
    widened = original;
  }
  return widenedTypeOfLiteralMember(self, prop, widened);
}

/** `WideningContext.getChildContext` */
function getChildContext(self: Checker, context: usize, propertyName: SemaAtom): usize {
  const cached = self.wideningContexts.room[context].childContexts.lookUp(propertyName);
  if (cached !== undefined) {
    return cached;
  }
  const result = newWideningContext(self, context, propertyName, null);
  self.wideningContexts.room[context].childContexts.insert(propertyName, result);
  return result;
}

/** `getPropertiesOfContext` */
function getPropertiesOfContext(self: Checker, context: usize): Pinned<Rc<Lasting<Pinned<Prop>[]>, Lasting<Pinned<Prop>[]>>> {
  const resolved = self.wideningContexts.room[context].resolvedProperties;
  if (resolved !== null) return Rc.another(resolved.it);
  const names = pinned(new Vec<Pinned<Prop>>());
  const nameIndexes = pinned(HashMap.default2<SemaAtom, usize, typeof OfU32>(OfU32));
  const rc = getSiblingsOfContext(self, context);
  for (const t of rc.it.value) {
    if (!isClosedObjectLiteralType(self, t)) {
      const it = check_Data(self, t).it;
      if (!(it.kind === TypeDataKind.Synth && it.value.literal === Literalness.Partial)) continue;
    }
    const members = checkerMembers(self, t);
    if (members === null) continue;
    for (const prop of members.resolved.shape.props) {
      const default_ = names.length;
      const nameIndex = nameIndexes.getOrInsert(prop.name, default_);
      if (nameIndex < names.length) names.room[nameIndex] = prop;
      else names.push(prop);
    }
  }
  const resolved2 = Rc.of<Lasting<Pinned<Prop>[]>, Lasting<Pinned<Prop>[]>>(names.all());
  const next = Rc.another(resolved2.it);
  self.wideningContexts.room[context].resolvedProperties = next;
  return resolved2;
}

/** `getSiblingsOfContext` */
function getSiblingsOfContext(self: Checker, context: usize): Pinned<Rc<Lasting<TypeId[]>, Lasting<TypeId[]>>> {
  const wideningContext = self.wideningContexts.room[context];
  const { parent, propertyName, siblings } = wideningContext;
  if (!(siblings === null && parent !== null)) {
    const rcs = siblings !== null ? Rc.another(siblings.it) : null;
    return rcs ?? Rc.default2<TypeId>();
  }
  const siblings2 = pinned(new Vec<u32>());
  const rc = getSiblingsOfContext(self, parent);
  for (const t of rc.it.value) {
    if (isObjectLiteralType(self, t)) {
      const ref = propRef(self, t, propertyName);
      if (ref !== null) {
        const [prop, mapper] = ref;
        const propType = typeOfProp(self, prop, mapper);
        siblings2.add(check_Parts(self, propType));
      }
    }
  }
  const siblings3 = Rc.of<Lasting<TypeId[]>, Lasting<TypeId[]>>(siblings2.all());
  const next = Rc.another(siblings3.it);
  self.wideningContexts.room[context].siblings = next;
  return siblings3;
}

/** The type of the value `pat` binds or destructures. */
export function typeOfPat(self: Checker, file: FileId, pat: PatId): TypeId {
  "use inline";
  if (patIdIsNone(pat)) return TYPE_ID_BLANK;
  const get2 = self.p.patTypes.get(self.task, [file, pat]);
  if (get2 !== null) {
    const known = get2[0];
    return known;
  }
  return resolveTypeOfPat(self, file, pat, { kind: QueryKind.Pat, first: file, second: pat });
}

/** `query` is `Query.Pat` or `Query.ParameterSymbol` of `pat`. */
function resolveTypeOfPat(self: Checker, file: FileId, pat: PatId, query: Query): TypeId {
  "use noinline";
  if (checkerBound(self, file).patParent[pat].kind === PatParentKind.None) {
    const func: FnId | null = functionOfThisParameter(self, file, pat);
    if (func !== null) return typeOfThisParameter(self, file, func);
  }
  if (prepareQueryForPat(self, file, pat)) {
    const get2 = self.p.patTypes.get(self.task, [file, pat]);
    if (get2 !== null) {
      const known = get2[0];
      return known;
    }
  }
  const raw = provisional(self, query);
  if (raw !== null) return int(raw & 0xffffffffn);
  if (self.earlyReads.rows.keys.length !== 0) {
    const raw: u64 | null = earlyRead(self, query);
    if (raw !== null) return int(raw & 0xffffffffn);
  }
  if (self.isFlowLoopOrExhaustiveStateInProgress()) {
    const ty = recheckPatInFlowLoop(self, file, pat, query);
    if (ty !== null) return ty;
  }
  if (!enter(self, query)) {
    if (!self.foundCycle) return TYPE_ID_BLANK;
    const ty = circularityErrorType(typeAnnotationOfPat(self, file, pat));
    if (cacheCircularityErrorTypeOfPat(self, file, pat, ty)) {
      // The two queries are one resolution in tsgo.
      const symbol = checkerBound(self, file).patSymbol[pat];
      if (symbolIdIsSome(symbol)) {
        const sym = self.files.sym(file, symbol);
        noteResult(self, { kind: QueryKind.Symbol, value: sym });
      }
    }
    // `reportCircularityError`, as where `popTypeResolution` finds the cycle.
    reportCircularityErrorOfPat(self, query, file, pat);
    return ty;
  }
  // `checkWithStatement` doesn't check the body.
  const hir = checkerHir(self, file);
  const list = hir.withBodies;
  if ((list !== null ? list.all() : []).length !== 0 && fileInIsInWith(hir, hir.pats[pat].pos)) keepUntilChecked(self);
  const isUnassigned = isUnassignedParameterRequest(self, file, pat);
  const ty = typeOfPatUncached(self, file, pat);
  if (self.assignedParameters.length !== 0 && self.frames.length > 0) {
    const frame = self.frames.room[self.frames.length - 1];
    if (frame.marks.tainted) {
      const from = Math.min(frame.reportedFrom, self.reported.length);
      self.reportedInCycle = [
        frame.serial,
        recordsOver<Reported>(recordsMade<Reported>(self.reported.length - from, i => pinned(self.reported.room[from + i].clone()))),
      ];
    }
  }
  // `reportOnCircularPat` evaluates an element of a pattern again only if something is reported here. After the
  // cycle, the pattern may destructure another type than `any`.
  const x = checkerBound(self, file).patParent[pat];
  const hasErrorsToReport =
    !(x.kind === PatParentKind.Prop || x.kind === PatParentKind.Elem) ||
    (self.frames.length > 0 && self.reported.length > self.frames.room[self.frames.length - 1].reportedFrom);
  const left = leave(self, query);
  if (self.leftACycle) {
    const ty = circularityErrorType(typeAnnotationOfPat(self, file, pat));
    // `isParameterOfContextSensitiveSignature`: `links.resolvedType` stays nil, for
    // `assignParameterType` or `assignBindingElementTypes`, which is in progress further
    // down the stack.
    const all = self.assignedParameters.all();
    if (
      !all.some(x => x < self.stack.length && equalsQuery(self.stack.room[x], query)) &&
      !isInPatternAssignedUnknown(self, file, pat) &&
      !isUnassigned
    ) {
      noteCircularBeforeParameterSymbol(self, file, pat);
      const stored = cycleResult(self);
      self.p.patTypes.insert(self.task, [file, pat], [ty, hasErrorsToReport], stored);
    }
    if (isResolution(self, query)) reportCircularityErrorOfPat(self, query, file, pat);
    return ty;
  }
  const isUnassigned2 = isUnassigned || (self.assignedParameters.length !== 0 && isParameterBeingAssigned(self, query));
  // `getTypeOfVariableOrParameterOrProperty`: `links.resolvedType` is assigned only if it's nil, and the caller
  // gets `t`.
  if (isUnassigned2 || isInPatternAssignedUnknown(self, file, pat)) {
    // `isParameterOfContextSensitiveSignature`: `links.resolvedType` stays nil, and
    // `assignBindingElementTypes` assigns the type from that of the pattern. A parameter list
    // isn't stored with such a type either.
    self.cutParameters = (self.cutParameters + bitOf(isUnassigned2)) >>> 0;
  } else if (!(left instanceof ThrownTaskOpen)) {
    const stored: Stored = left as u64;
    self.p.patTypes.insert(self.task, [file, pat], [ty, false], left);
  } else {
    if (!(left instanceof ThrownTaskOpen)) unreachable();
    if (self.assignedParameters.length === 0 || !assignParameterTypeInCycle(self, file, pat, query, ty))
      cacheProvisionally(self, query, u64(ty));
  }
  return ty;
}

/**
 * True if `pat` is in the pattern of a parameter whose `links.resolvedType` is `unknown` while
 * `assignParameterType` computes the type of that pattern.
 */
function isInPatternAssignedUnknown(self: Checker, file: FileId, pat: PatId): boolean {
  if (self.assignedUnknown.length === 0) return false;
  const root = rootPattern(checkerBound(self, file), pat);
  return root !== pat && self.assignedUnknown.all().some(other => other[0] === file && other[1] === root);
}

/**
 * `isParameterOfContextSensitiveSignature` for the name `pat`, for which
 * `getTypeOfVariableOrParameterOrProperty` has computed `ty`. Nothing is stored for the symbol
 * until `assignParameterType` or `assignBindingElementTypes` has assigned that type.
 */
function isDeferredToAssignParameterType(self: Checker, file: FileId, pat: PatId, ty: TypeId): boolean {
  if (isInPatternAssignedUnknown(self, file, pat)) return true;
  const bound = checkerBound(self, file);
  const declaration = rootDeclaration(bound, pat);
  if (!(
    declaration.kind === PatParentKind.Param &&
    fnIdIsSome(bound.paramFn[declaration.value]) &&
    isParameterOfContextSensitiveSignature(self, file, declaration.value)
  ))
    return false;
  const get2 = self.p.patTypes.get(self.task, [file, pat]);
  return get2 === null || get2[0] !== ty;
}

/**
 * True if the innermost query is the request made by `assignParameterType` or
 * `assignBindingElementTypes` (`assignedParameters`).
 */
function isRequestOfAssignParameterType(self: Checker): boolean {
  "use inline";
  return self.assignedParameters.length > 0 && self.assignedParameters.room[self.assignedParameters.length - 1] + 1 === self.stack.length;
}

/**
 * True if the innermost query, for the name or pattern `pat`, is
 * `getTypeOfVariableOrParameterOrProperty` for a parameter of a context sensitive function
 * whose `links.resolvedType` is nil. It then uses `getContextualSignature` as it is at that
 * moment, and nothing is stored.
 */
function isUnassignedParameterRequest(self: Checker, file: FileId, pat: PatId): boolean {
  const bound = checkerBound(self, file);
  const declaration = rootDeclaration(bound, pat);
  if (declaration.kind !== PatParentKind.Param) return false;
  const p = declaration.value;
  const func = bound.paramFn[p];
  if (fnIdIsNone(func) || !isParameterOfContextSensitiveSignature(self, file, p) || isRequestOfAssignParameterType(self)) return false;
  const params = checkerHir(self, file).fns[func].params;
  if (p >= params.start) {
    const index = p - params.start;
    if (index < params.len) return isParameterTypeUnassigned(self, file, func, index);
  }
  return false;
}

/**
 * `recheckInFlowLoop` for `pat`. For a declaration whose name is a pattern,
 * `getTypeForVariableLikeDeclaration` doesn't push a type resolution and has no re-entrancy
 * guard either.
 */
function recheckPatInFlowLoop(self: Checker, file: FileId, pat: PatId, query: Query): TypeId | null {
  if (isResolution(self, query)) return null;
  const first = innermostInFlight(self, query);
  if (first === null) return null;
  // The resolutions of the binding element that requests the pattern haven't called
  // `checkExpressionCached`, and what they find is stored.
  const resolutions = self.resolutionsBelow(self.stack.length);
  self.quickInitializers.push(resolutions);
  const flowLoopPushedSince = self.flowLoopPushedSince(first);
  let entered: usize | null | undefined;
  if (flowLoopPushedSince !== null) {
    const enterAgain = enterAgainInFlowLoop(self, query);
    entered = enterAgain !== undefined ? enterAgain : null;
  } else {
    entered = undefined;
  }
  if (entered !== undefined && entered !== null) taintFrom(self, entered);
  self.popQuickInitializer();
  if (entered === undefined) return null;
  if (entered === null) return TYPE_ID_BLANK;
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const item = bound.patParent[pat];
  let isCheckedCached: boolean;
  done: {
    if (item.kind === PatParentKind.Var) {
      const d = item.value;
      if (typeNodeIdIsNone(hir.varDecls[d].ty) && exprIdIsSome(hir.varDecls[d].init)) {
        const kind = hir.exprs[hir.varDecls[d].init].kind;
        if (!(
          kind.kind === ExprKindTag.Call ||
          kind.kind === ExprKindTag.New ||
          kind.kind === ExprKindTag.Await ||
          kind.kind === ExprKindTag.As
        )) {
          isCheckedCached = true;
          break done;
        }
      }
    }
    isCheckedCached = false;
  }
  const isFlowLoopInView = self.isInFlowLoop();
  let ty: TypeId;
  if (isCheckedCached && isFlowLoopInView) {
    // `checkDeclarationInitializer` finds no `links.resolvedType`, so
    // `checkExpressionCached` checks the initializer again, with an empty `flowLoopStack`
    // and `flowTypeCache`.
    ty = self.outsideFlowLoops(self => {
      const foundOutside: [
        Pinned<HashMap<[FileId, ExprId], TypeId, typeof OfFileIdAndExprId>>,
        Pinned<HashMap<[FileId, PropId], TypeId, typeof OfFileIdAndPropId>>,
      ] = setRecheckedAside(self);
      const mode = self.modeOfRecheck;
      self.modeOfRecheck = 0;
      const outer = beginRecheck(self);
      const ty2 = typeOfPatUncached(self, file, pat);
      endRecheck(self, outer);
      self.modeOfRecheck = mode;
      restoreRechecked(self, foundOutside);
      return ty2;
    });
  } else {
    ty = typeOfPatUncached(self, file, pat);
  }
  leave(self, query);
  return ty;
}

/**
 * `enter`, for a query that has no re-entrancy guard in tsgo. A visit in progress is hidden
 * from it if a loop's back edge has led here again. In that case the result contains the depth
 * of `stack` when that loop was pushed. `null` if the query wasn't entered.
 */
function enterAgainInFlowLoop(self: Checker, query: Query): usize | null | undefined {
  const first = innermostInFlight(self, query);
  const pushedAt = first !== null ? self.flowLoopPushedSince(first) : null;
  if (pushedAt === null) return enter(self, query) ? null : undefined;
  const resolutionStart = self.resolutionStart;
  self.resolutionStart = self.stack.length;
  const entered = enter(self, query);
  self.resolutionStart = resolutionStart;
  return entered ? pushedAt : undefined;
}

/**
 * Diagnostics reported inside a cycle are dropped with the results that depend on it, and
 * `pat` has received its result (`reportCircularityError`) without being evaluated again. tsgo
 * continues through the cycle with `any` and reports what it finds, so the walk evaluates it
 * once more, with `links.resolvedType` of its parameter's symbol as it was.
 */
export function reportOnCircularPat(self: Checker, file: FileId, pat: PatId): void {
  // The caller has just requested the type, so the first read is a hit.
  const get2 = self.p.patTypes.get(self.task, [file, pat]);
  const isCircular = (get2 !== null && get2[1]) || self.p.circularInitializers.get(self.task, [file, pat]) !== null;
  if (isCircular && enter(self, { kind: QueryKind.Pat, first: file, second: pat })) {
    if (self.circularBeforeParameterSymbol.has([file, pat])) {
      const declaration = rootDeclaration(checkerBound(self, file), pat);
      if (declaration.kind === PatParentKind.Param) self.parameterSymbolTakenAsUnresolved = [file, declaration.value];
    }
    typeOfPatUncached(self, file, pat);
    self.parameterSymbolTakenAsUnresolved = null;
    // The frame stores nothing, so its diagnostics don't belong to the `patTypes` entry.
    settleReportedWithoutEntry(self);
    leave(self, { kind: QueryKind.Pat, first: file, second: pat });
  }
}

/**
 * `checkDeclarationInitializer`, `getTypeOfExpression`: `getQuickTypeOfExpression` comes
 * first. A call or a `new` with a single, non-generic signature has that signature's return
 * type. Its arguments aren't checked, so nothing in them can re-enter this query.
 */
export function typeOfDeclarationInitializer(self: Checker, file: FileId, e: ExprId): TypeId {
  return typeOfDeclarationInitializerEx(self, file, e, null);
}

/**
 * `assignParameterType` assigns `ty` whatever is in progress. Returns false if that isn't the caller, or the type can't be
 * stored.
 */
function assignParameterTypeInCycle(self: Checker, file: FileId, pat: PatId, query: Query, ty: TypeId): boolean {
  "use cold";
  if (
    !(self.assignedParameters.length > 0 && self.assignedParameters.room[self.assignedParameters.length - 1] === self.stack.length) ||
    ty === TYPE_ID_BLANK
  )
    return false;
  const stored: Stored | null = storedInCycle(self);
  if (stored === null) return false;
  logReportedInCycle(self, query);
  self.p.patTypes.insert(self.task, [file, pat], [ty, false], stored);
  return true;
}

/**
 * `typeOfDeclarationInitializer`. With `checkMode` it's `getTypeOfExpression`: `e` is
 * checked under that mode, regardless of the mode of the recheck in progress.
 */
export function typeOfDeclarationInitializerEx(self: Checker, file: FileId, e: ExprId, checkMode: CheckMode | null): TypeId {
  // For an assertion no expression is checked at all, so `c.currentNode` doesn't change.
  if (exprIdIsSome(e) && checkerHir(self, file).exprs[e].kind.kind === ExprKindTag.As) {
    const quick = quickTypeOfExpr(self, file, e);
    if (quick !== null) return quick;
  }
  if (exprIdIsSome(e)) {
    const kind = checkerHir(self, file).exprs[e].kind;
    if (kind.kind === ExprKindTag.Call || kind.kind === ExprKindTag.New || kind.kind === ExprKindTag.Await) {
      self.instantiationCount = 0;
      // The resolutions of the declaration itself are right below the frame of `e`. They
      // don't hide any loop from here on, including from the check for whether a loop has
      // led here again.
      const resolutions = self.resolutionsBelow(self.stack.length);
      self.quickInitializers.push(resolutions);
      const entered = enterAgainInFlowLoop(self, { kind: QueryKind.Expr, first: file, second: e });
      if (entered === undefined) self.popQuickInitializer();
      if (entered !== undefined) {
        const at = self.stack.length - 1;
        self.frames.room[at] = self.frames.room[at].withIsQuickType(true);
        // The loop type is incomplete, so nothing else computed since the loop was pushed is
        // cached.
        if (entered !== null) taintFrom(self, entered);
        const quick = quickTypeOfExpr(self, file, e);
        checkCalleeInFlowLoop(self, file, e);
        self.popQuickInitializer();
        leave(self, { kind: QueryKind.Expr, first: file, second: e });
        if (quick !== null) return quick;
      }
    }
  }
  if (checkMode === null) return typeOfExpr(self, file, e);
  // When nothing is being rechecked, no mode is carried, so `isCheckedTypeOnly` tracks it
  // down from this node.
  const outside = self.typeOnlyNode;
  self.typeOnlyNode = [file, e];
  if (!beginFlowLoopCheck(self)) {
    const ty = isRechecking(self) ? checkExpressionEx(self, file, e, checkMode) : typeOfExpr(self, file, e);
    self.typeOnlyNode = outside;
    return ty;
  }
  const reported = self.reported.length;
  const cuts = interruptions(self);
  const ty = isRechecking(self) ? checkExpressionEx(self, file, e, checkMode) : typeOfExpr(self, file, e);
  const modeOfCheck = isRechecking(self) ? checkMode : self.modeOfRecheck;
  const modeOutside = self.modeOfRecheck;
  self.modeOfRecheck = modeOfCheck;
  // What was reported before the type was cut short isn't everything.
  const interruptions2 = interruptions(self);
  const from =
    cuts[0] === interruptions2[0] && cuts[1] === interruptions2[1] && cuts[2] === interruptions2[2]
      ? Math.min(reported, self.reported.length)
      : self.reported.length;
  if (self.flowLoopChecks.length > 0) self.flowLoopChecks.room[self.flowLoopChecks.length - 1].isWalk = true;
  checkExpressionInFlowLoopSince(self, file, e, from);
  if (self.flowLoopChecks.length > 0) self.flowLoopChecks.pop();
  self.modeOfRecheck = modeOutside;
  self.typeOnlyNode = outside;
  return ty;
}

/** `getQuickTypeOfExpression` checks the callee of `e`. */
function checkCalleeInFlowLoop(self: Checker, file: FileId, e: ExprId): void {
  const hir = checkerHir(self, file);
  const kind = hir.exprs[e].kind;
  switch (kind.kind) {
    case ExprKindTag.Await: {
      const awaited = kind.value;
      checkCalleeInFlowLoop(self, file, awaited);
      return;
    }
    case ExprKindTag.Call: {
      const call = kind.value;
      if (hir.exprs[hir.calls[call].callee].kind.kind !== ExprKindTag.Super) {
        checkExpressionInFlowLoop(self, file, hir.calls[call].callee);
        return;
      }
      break;
    }
    case ExprKindTag.New: {
      const call = kind.value;
      if (hir.exprs[hir.calls[call].callee].kind.kind !== ExprKindTag.Super) {
        checkExpressionInFlowLoop(self, file, hir.calls[call].callee);
        return;
      }
      break;
    }
  }
}

/** The function whose `this` parameter has the name `pat`. */
function functionOfThisParameter(self: Checker, file: FileId, pat: PatId): FnId | null {
  "use cold";
  const hir = checkerHir(self, file);
  const all = hir.params;
  const position = positionFrom(0, all.length, i => all[i].pat === pat);
  if (position === null) return null;
  const p = position >>> 0;
  const func = checkerBound(self, file).paramFn[p];
  return hir.fns[func].thisParam === p ? func : null;
}

/**
 * Call after `typeOfExpr(e)`. tsgo's `checkExpression` is the whole check of `e`, and nothing it reports is
 * dropped. While a loop is being analyzed it reports based on the types the loop has collected so far. The walk,
 * with the final types, doesn't report those errors: `last = last.next = node` after `last === null` assigns to
 * `never`.
 */
export function checkExpressionInFlowLoop(self: Checker, file: FileId, e: ExprId): void {
  "use inline";
  const reported = self.reported.length;
  checkExpressionInFlowLoopSince(self, file, e, reported);
}

/**
 * `checkExpressionInFlowLoop`. The diagnostics reported from index `reported` on are those of `typeOfExpr(e)`,
 * which belongs to the same check in tsgo.
 */
function checkExpressionInFlowLoopSince(self: Checker, file: FileId, e: ExprId, reported: usize): void {
  if (!self.isInFlowLoop()) return;
  const cuts = interruptions(self);
  const outer = self.isCheckingInFlowLoop;
  self.isCheckingInFlowLoop = true as boolean;
  checkExpression(self, file, e);
  self.isCheckingInFlowLoop = outer;
  // A check that was cut short hasn't reported everything. Its diagnostics stay with the frames in progress,
  // which drop them, and the task that completes the check becomes the owner.
  const interruptions2 = interruptions(self);
  if (cuts[0] === interruptions2[0] && cuts[1] === interruptions2[1] && cuts[2] === interruptions2[2]) {
    logReportedInFlowLoop(self, reported, file, e);
  }
}

/**
 * The tail of `getBindingElementTypeFromParentType`: the type bound to `pat`, an element of a
 * pattern, when `ty` is the type found for it and `default` is its initializer.
 */
function withDefault(self: Checker, file: FileId, pat: PatId, ty: TypeId, default_: ExprId): TypeId {
  if (exprIdIsNone(default_)) return ty;
  // The annotated type is used, and the default only removes `undefined` from it. Without
  // strictNullChecks the default isn't checked.
  const hir = checkerHir(self, file);
  const root = rootDeclaration(checkerBound(self, file), pat);
  const isAnnotated = patParentHasTypeAnnotation(root, hir);
  if (isAnnotated && !self.p.files.options.strictNullChecks) return ty;
  const defaultTy = typeOfDeclarationInitializer(self, file, default_);
  // `checkDeclarationInitializer`: under a parameter a default is padded with the members its
  // own pattern has defaults for.
  const defaultTy2 = root.kind === PatParentKind.Param ? paddedForPattern(self, file, pat, defaultTy) : defaultTy;
  if (isAnnotated) {
    // An `UNRESOLVED` type might be `undefined`.
    const mayBeMissing = defaultTy2 === TYPE_ID_BLANK || self.isPossiblyUndefined(defaultTy2);
    if (mayBeMissing) return ty;
    return nonUndefinedType(self, ty);
  }
  if (isAny(self, ty)) return ty;
  const present = nonUndefinedType(self, ty);
  // `getTypeFromBindingElement` checks the default uncached, and its type is widened. Now it's checked again, so the
  // type of an object literal in it is newer than the widened one, and `removeSubtypes` removes the newer one.
  const rest = filter(self, defaultTy2, (c, member) => {
    const widened = getWidenedType(c, member);
    return widened === member || !check_Parts(c, present).includes(widened);
  });
  // Another default that reads the name has checked this one before the type of the pattern was widened.
  const defaultTy3 = rest === defaultTy2 || isReadByDefaultInPattern(self, file, pat) ? defaultTy2 : rest;
  // `widenTypeInferredFromInitializer` of the union of both: a default that is one of the
  // existing literals isn't widened.
  const whole = unionReduced(self, [present, defaultTy3]);
  return widenTypeInferredFromInitializer(self, file, pat, whole);
}

function readsName(hir: Pinned<FileInInArena>, node: Node, name: SemaAtom): boolean {
  return hir.forEachChild(node, child => {
    const data = hir.data(child);
    if (data.kind === NodeDataKind.Expr) {
      const kind = hir.exprs[data.value].kind;
      if (kind.kind === ExprKindTag.Ident) return kind.value === name;
      if (kind.kind === ExprKindTag.Fn) return false;
    }
    return readsName(hir, child, name);
  });
}

/** True if a default in the same pattern as the name `pat` reads that name, other than in a function. */
function isReadByDefaultInPattern(self: Checker, file: FileId, pat: PatId): boolean {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const kind = hir.pats[pat].kind;
  if (kind.kind !== PatKindTag.Ident) return false;
  let pattern = pat;
  for (;;) {
    const parent = bound.patParent[pattern];
    if (parent.kind !== PatParentKind.Prop && parent.kind !== PatParentKind.Elem) break;
    pattern = parent.first;
  }
  return readsName(hir, hir.node<PatId>(pattern, patIdToNode), kind.value);
}

/** `isEmptyArrayLiteralType` */
export function isEmptyArrayLiteralType(self: Checker, ty: TypeId): boolean {
  "use inline";
  const element = arrayElement(self, ty);
  return element !== null && isEmptyLiteralType(self, element);
}

/** `isEmptyLiteralType` */
function isEmptyLiteralType(self: Checker, ty: TypeId): boolean {
  "use inline";
  if (self.p.files.options.strictNullChecks) return ty === TYPE_ID_IMPLICIT_NEVER;
  return ty === TYPE_ID_UNDEFINED_WIDENING;
}

/**
 * The tail of `widenTypeInferredFromInitializer`, without the report: the type of a
 * declaration in `file` whose initializer type is `widened`, if the file is JavaScript and
 * `widened` is an empty literal type or an empty array literal type.
 */
export function implicitAnyOfEmptyLiteral(self: Checker, file: FileId, widened: TypeId): TypeId | null {
  if (!checkerHir(self, file).isJs) return implicitAnyInNonStrictFile(self, file, widened);
  if (isEmptyLiteralType(self, widened)) return TYPE_ID_ANY;
  if (isEmptyArrayLiteralType(self, widened)) return arrayOf(self, TYPE_ID_ANY);
  return null;
}

/** Without `strictNullChecks`, `getWidenedType` turns `null` and `undefined` into `any`, and `[]` into `any[]`. */
function implicitAnyInNonStrictFile(self: Checker, file: FileId, widened: TypeId): TypeId | null {
  if (checkerHir(self, file).isJs || !isNonStrictFileInStrictProgram(self, file)) return null;
  if (widened === TYPE_ID_NULL || widened === TYPE_ID_UNDEFINED) return TYPE_ID_ANY;
  if (isEmptyArrayLiteralType(self, widened)) return arrayOf(self, TYPE_ID_ANY);
  return null;
}

/** `widened` is the widened type of `prop`. */
export function widenedTypeOfLiteralMember(self: Checker, prop: Pinned<Prop>, widened: TypeId): TypeId {
  "use inline";
  const source = prop.source;
  if (source.kind !== PropSourceKind.Literal) return widened;
  const file = source.first;
  return implicitAnyInNonStrictFile(self, file, widened) ?? widened;
}

/**
 * `getNonUndefinedType`: `ty` without `undefined`. If the constraint of some generic member
 * can be `undefined`, every such member is first replaced by its constraint.
 */
export function nonUndefinedType(self: Checker, ty: TypeId): TypeId {
  let typeOrConstraint: TypeId = ty;
  if (check_Parts(self, ty).some(x => isGenericTypeWithUndefinedConstraint(self, x))) {
    typeOrConstraint = mapType(self, ty, (c, m) => {
      if (isInstantiable(c, m)) return baseConstraintOrType(c, m);
      return m;
    });
  }
  return self.typeWithNeUndefined(typeOrConstraint);
}

/** `isGenericTypeWithUndefinedConstraint` */
function isGenericTypeWithUndefinedConstraint(self: Checker, ty: TypeId): boolean {
  if (!isInstantiable(self, ty)) return false;
  const baseConstraint = baseConstraintOf(self, ty);
  return baseConstraint !== null && maybeTypeOfKind(self, baseConstraint, UNDEFINED);
}

function typeOfPatUncached(self: Checker, file: FileId, pat: PatId): TypeId {
  const hir = checkerHir(self, file);
  const x = checkerBound(self, file).patParent[pat];
  let parent: PatId;
  arm2: {
    switch (x.kind) {
      case PatParentKind.None:
        return TYPE_ID_BLANK;
      case PatParentKind.Var:
        return typeOfVarDecl(self, file, x.value);
      case PatParentKind.Param:
        return typeOfParamUncached(self, file, x.value);
      case PatParentKind.Prop:
        if (hir.pats[pat].kind.kind === PatKindTag.Ident && checkerBound(self, file).requiredBy(hir, pat) !== null) break;
        parent = x.first;
        break arm2;
      case PatParentKind.Elem:
        if (hir.pats[pat].kind.kind === PatKindTag.Ident && checkerBound(self, file).requiredBy(hir, pat) !== null) break;
        parent = x.first;
        break arm2;
    }
    // `getTypeOfAlias`: a name directly in the pattern of `const { a } = require("m")`.
    const symbol = checkerBound(self, file).patSymbol[pat];
    return typeOfAlias(self, self.files.sym(file, symbol));
  }
  // `CheckModeRestBindingElement` is passed to the declaration that has the pattern,
  // and `getTypeOfInitializer` finds no `links.resolvedType`, so there's no
  // `checkExpressionCached`.
  const bound = checkerBound(self, file);
  const isUncached =
    patParentHasDotDotDotToken(bound.patParent[pat], hir) &&
    holdsFor(bound.patParent[parent], item => item.kind === PatParentKind.Var || item.kind === PatParentKind.Param);
  if (isUncached) {
    const resolutions = self.resolutionsBelow(self.stack.length);
    self.quickInitializers.push(resolutions);
  }
  const isParentUnassigned = bound.patParent[parent].kind === PatParentKind.Param && isUnassignedParameterRequest(self, file, pat);
  const parentTy = typeForBindingElementParent(self, file, pat, parent);
  // Properties missing from `unknown` are reported once, here. By the time `assignBindingElementTypes`
  // runs, the parameter has its pattern's type. tsgo reports them no matter which resolution is in
  // progress, and a cycle through the element drops nothing.
  // Before `assignParameterType`, `getTypeForBindingElementParent` returns `unknown` itself.
  const isOfUnknown =
    self.assignedUnknown.all().some(other => other[0] === file && other[1] === parent) ||
    (isParentUnassigned && parentTy === TYPE_ID_UNKNOWN);
  const reported = self.reported.length;
  const ty = typeOfBindingElement(self, file, pat, parentTy, false);
  if (isOfUnknown) {
    const owner: Query | null = { kind: QueryKind.ParameterSymbol, first: file, second: parent };
    for (const item of takeReportedFrom(self, reported).all()) addDiagnosticOf(self, owner, item);
  }
  if (isUncached) self.popQuickInitializer();
  // A destructured value isn't widened, but the elements extracted from it are, once
  // bound to a name.
  if (hir.pats[pat].kind.kind !== PatKindTag.Ident) return ty;
  // `assignBindingElementTypes` assigns the type as it is.
  if (isRequestOfAssignParameterType(self)) return ty;
  return widenedForDeclaration(self, ty, [file, pat]);
}

/**
 * `getTypeForBindingElementParent`: the type the pattern `parent` destructures, for its
 * element `pat`.
 */
export function typeForBindingElementParent(self: Checker, file: FileId, pat: PatId, parent: PatId): TypeId {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const isRest = patParentHasDotDotDotToken(bound.patParent[pat], hir);
  // `getTypeForBindingElement`
  const checkMode = isRest ? CHECK_MODE_REST_BINDING_ELEMENT : 0;
  // Without the `undefined` that `?` adds. An annotated `undefined` stays.
  const item = bound.patParent[parent];
  switch (item.kind) {
    case PatParentKind.Param: {
      if (self.assignedUnknown.all().some(other => other[0] === file && other[1] === parent)) return TYPE_ID_UNKNOWN;
      const p = item.value;
      if (typeNodeIdIsSome(hir.params[p].ty) && (hir.params[p].flags & FLAGS_OPTIONAL) !== 0)
        return typeFromNode(self, file, hir.params[p].ty);
      const p2 = item.value;
      if (
        isResolvedOnRequest(self, file, p2) &&
        (isRest ||
          !isParameterSymbolResolved(self, file, p2) ||
          (self.p.files.options.strictNullChecks && (hir.params[p2].flags & FLAGS_OPTIONAL) !== 0))
      )
        return typeForParameterOfDeclaration(self, file, p2, checkMode);
      const p3 = item.value;
      if (
        (hir.params[p3].flags & FLAGS_OPTIONAL) !== 0 &&
        self.p.files.options.strictNullChecks &&
        fnIdIsSome(bound.paramFn[p3]) &&
        isParameterOfContextSensitiveSignature(self, file, p3) &&
        !isRequestOfAssignParameterType(self)
      ) {
        // `strictNullChecks && isOptionalDeclaration(node)`: not `links.resolvedType`, to which
        // `assignParameterType` has added `undefined` and which `assignBindingElementTypes` passes.
        const func = bound.paramFn[p3];
        const index = (p3 - hir.fns[func].params.start) >>> 0;
        const ty = getContextuallyTypedParameterType(self, file, func, index);
        if (ty !== null) return ty;
        // `links.resolvedType == nil`. The parameters of function expressions and of object
        // literal methods are typed (`assignParameterType`, widened) before their patterns are
        // checked. Any other parameter is typed once something requests its symbol's type.
        return typeForParameterOfDeclaration(self, file, p3, checkMode);
      }
      const p4 = item.value;
      if (
        typeNodeIdIsNone(hir.params[p4].ty) &&
        exprIdIsSome(hir.params[p4].default_) &&
        hir.fns[bound.paramFn[p4]].kind !== FnKind.Setter &&
        (isRest ||
          (!isResolvedOnRequest(self, file, p4) &&
            (isInFlight(self, { kind: QueryKind.Pat, first: file, second: parent }) ||
              isInFlight(self, { kind: QueryKind.ParameterSymbol, first: file, second: parent })) &&
            !isCircularParameter(self, file, parent)))
      ) {
        // `links.resolvedType == nil` while `assignParameterType` widens the parameter's type,
        // so this is `getTypeForVariableLikeDeclaration`, which doesn't widen. For `...rest`,
        // `links.resolvedType` isn't read.
        const func = bound.paramFn[p4];
        const index = (p4 - hir.fns[func].params.start) >>> 0;
        if (contextualParamType(self, file, func, index) === null) return typeFromParamDefault(self, file, p4, checkMode);
      }
      break;
    }
    case PatParentKind.Var: {
      const d = item.value;
      if (isRest && typeNodeIdIsNone(hir.varDecls[d].ty) && exprIdIsSome(hir.varDecls[d].init)) {
        // `CheckModeRestBindingElement`: for `...rest` the initializer is checked again,
        // without the pattern causing a type parameter to be abandoned.
        const ty = self.checkDeclarationInitializerForRest(file, hir.varDecls[d].init);
        return widenTypeInferredFromInitializer(self, file, parent, ty);
      }
      const d2 = item.value;
      let none = typeNodeIdIsNone(hir.varDecls[d2].ty);
      if (none) {
        none = self.provisional.has({ kind: QueryKind.Pat, first: file, second: parent });
      }
      if (
        none &&
        callsFunctionInProgress(self, file, hir.varDecls[d2].init) &&
        enter(self, { kind: QueryKind.Pat, first: file, second: parent })
      ) {
        // A declaration whose name is a pattern has no symbol, and `getQuickTypeOfExpression` doesn't store the type
        // of a call. So the second name of the pattern is in the same cycle as the first.
        const ty = typeOfPatUncached(self, file, parent);
        leave(self, { kind: QueryKind.Pat, first: file, second: parent });
        return ty;
      }
      const d3 = item.value;
      if (typeNodeIdIsNone(hir.varDecls[d3].ty) && exprIdIsSome(hir.varDecls[d3].init)) {
        const kind = hir.exprs[hir.varDecls[d3].init].kind;
        if (kind.kind === ExprKindTag.Call || kind.kind === ExprKindTag.Await) {
          // Nothing stores the type of the pattern, or what `getQuickTypeOfExpression` gets from a signature. So if the return
          // type of the function is being resolved, each element is circular.
          const ty = typeOfPat(self, file, parent);
          const quick: TypeId | null =
            hasAnyFlag(self, ty) && self.stack.length !== 0 ? quickTypeOfExpr(self, file, hir.varDecls[d3].init) : null;
          return quick ?? ty;
        }
      }
      break;
    }
    case PatParentKind.Prop:
    case PatParentKind.Elem: {
      const parameterSymbolTakenAsUnresolved = self.parameterSymbolTakenAsUnresolved;
      if (
        parameterSymbolTakenAsUnresolved !== null &&
        parameterSymbolTakenAsUnresolved[0] === file &&
        equalsPatParent(rootDeclaration(bound, parent), { kind: PatParentKind.Param, value: parameterSymbolTakenAsUnresolved[1] }) &&
        enter(self, { kind: QueryKind.Pat, first: file, second: parent })
      ) {
        // A binding element whose name is a pattern has no symbol, so
        // `getTypeForBindingElement` runs again instead of reading what `patTypes` has from
        // the parameter's resolved type.
        const ty = typeOfPatUncached(self, file, parent);
        leave(self, { kind: QueryKind.Pat, first: file, second: parent });
        return ty;
      }
      break;
    }
  }
  return typeOfPat(self, file, parent);
}

/**
 * `getTypeForVariableLikeDeclaration(declaration, false /*includeOptionality* /,
 * checkMode)`, which doesn't widen, for the parameter `p`. `p` `is_resolved_on_request`, so
 * its function has no contextual type.
 */
function typeForParameterOfDeclaration(self: Checker, file: FileId, p: ParamId, checkMode: CheckMode): TypeId {
  const hir = checkerHir(self, file);
  const func = checkerBound(self, file).paramFn[p];
  if (hir.fns[func].kind === FnKind.Setter) {
    const siblingAccessor = siblingAccessorAtThisMoment(self, file, func, FnKind.Getter);
    if (siblingAccessor !== null) {
      const [of, getter] = siblingAccessor;
      return returnTypeOfFn(self, of, getter);
    }
  }
  const index = (p - hir.fns[func].params.start) >>> 0;
  const ty = paramTypeOfFullSignature(self, file, func, index);
  if (ty !== null) return ty;
  if (exprIdIsSome(hir.params[p].default_)) return typeFromParamDefault(self, file, p, checkMode);
  return typeFromBindingPatternOfParam(self, file, p) ?? TYPE_ID_ANY;
}

/**
 * `getTypeFromBindingPattern(declaration.Name(), false /*includePatternInType* /, true
 * /*reportErrors* /)` for the parameter `p`. `None` for a plain name.
 */
function typeFromBindingPatternOfParam(self: Checker, file: FileId, p: ParamId): TypeId | null {
  const pat = checkerHir(self, file).params[p].pat;
  return impliedByPattern(self, file, pat, IncludePatternInType.No, ReportErrors.Yes);
}

/**
 * The head of `getBindingElementTypeFromParentType`: the type `pattern` destructures, given
 * that its declaration has type `ty`. Under strictNullChecks, a parameter of an ambient
 * declaration is assumed to be present, and a declaration whose initializer can't be
 * `undefined` isn't `undefined`.
 */
function typeDestructuredByPattern(self: Checker, file: FileId, pattern: PatId, ty: TypeId): TypeId {
  if (!self.p.files.options.strictNullChecks) return ty;
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  // `IsPartOfParameterDeclaration`. Nothing between a pattern and its parameter can be declared ambient.
  const declaration = rootDeclaration(bound, pattern);
  if (declaration.kind === PatParentKind.Param) {
    const parameter = declaration.value;
    if (hir.isAmbient(hir.node<ParamId>(parameter, paramIdToNode))) return self.nonNullable(ty);
  }
  const initializer = patParentInitializer(bound.patParent[pattern], hir);
  if (exprIdIsNone(initializer)) return ty;
  // `getTypeOfInitializer` is called regardless of `ty`, so an initializer that reads a name
  // of the pattern is a cycle.
  // `checkDeclarationInitializer` has assigned `links.resolvedType` of the initializer unless
  // the declaration has a type annotation.
  const isAnnotated = patParentHasTypeAnnotation(bound.patParent[pattern], hir);
  const actual = isAnnotated ? self.getTypeOfInitializer(file, initializer) : typeOfDeclarationInitializer(self, file, initializer);
  const withoutUndefined = self.typeWithNeUndefined(ty);
  if (withoutUndefined === ty) return ty;
  if (self.canEqualUndefined(actual)) return ty;
  return withoutUndefined;
}

/**
 * `getBindingElementTypeFromParentType`: the type bound to `pat`, an element of a pattern,
 * when the pattern destructures a value of type `parentTy`.
 */
export function typeOfBindingElement(self: Checker, file: FileId, pat: PatId, parentTy: TypeId, noTupleBoundsCheck: boolean): TypeId {
  // Destructuring `any` yields `any`, and nothing else is checked, not even a default.
  if (isAny(self, parentTy)) {
    const listed = self.typePredicateListedForElementOfAny(file, pat);
    return listed ?? parentTy;
  }
  const hir = checkerHir(self, file);
  const x = checkerBound(self, file).patParent[pat];
  const parentTy2 =
    x.kind === PatParentKind.Prop || x.kind === PatParentKind.Elem ? typeDestructuredByPattern(self, file, x.first, parentTy) : parentTy;
  const x2 = checkerBound(self, file).patParent[pat];
  switch (x2.kind) {
    case PatParentKind.None:
    case PatParentKind.Var:
    case PatParentKind.Param:
      return TYPE_ID_BLANK;
    case PatParentKind.Prop: {
      const { first: parent, second: id } = x2;
      const prop = hir.patProps[id];
      if (prop.isRest) {
        const kind = hir.pats[parent].kind;
        if (kind.kind !== PatKindTag.Object) return TYPE_ID_BLANK;
        const props = kind.value;
        const parentTy = shapeReduced(self, parentTy2);
        if (isRestOfInvalidType(self, parentTy)) {
          errorAt(self, spanOfToken(self, file, hir.pats[pat].pos), 2700, []);
          return TYPE_ID_ERROR;
        }
        // A non-numeric name omits exactly the property with that name. Any other name
        // omits by its type.
        const omitted = pinned(new Vec<u32>());
        const keys = pinned(new Vec<u32>());
        const from = props.start;
        const end = (props.start + props.len) >>> 0;
        for (let i = from; i < end; i++) {
          const p = patPropIdFrom(i);
          const patProp = hir.patProps[p];
          const { key, nameKind, keyPos } = patProp;
          if (hir.patProps[p].isRest) continue;
          if (key.kind === PropKeyKind.Name && !isNumericName(self, key.value)) {
            const name = key.value;
            omitted.push(name);
          } else {
            const literalType = literalTypeFromPropertyName(self, file, key, nameKind, keyPos);
            if (literalType !== null) keys.push(literalType);
          }
        }
        const keys2 = checkerUnion(self, keys.all());
        // `declaration.Symbol()`
        const symbol: [FileId, PatId] | null = hir.pats[pat].kind.kind === PatKindTag.Ident ? [file, pat] : null;
        const ty = restOfObject(self, parentTy, omitted.all(), keys2, symbol, null);
        return withDefault(self, file, pat, ty, prop.default_);
      }
      let accessFlags: AccessFlags = ACCESS_FLAGS_EXPRESSION_POSITION;
      const allowMissing = noTupleBoundsCheck || exprIdIsSome(prop.default_);
      if (allowMissing) accessFlags |= ACCESS_FLAGS_ALLOW_MISSING;
      else accessFlags &= ~ACCESS_FLAGS_ALLOW_MISSING & 0xffff;
      const indexType = literalTypeFromPropertyName(self, file, prop.key, prop.nameKind, prop.keyPos);
      if (indexType === null) return TYPE_ID_BLANK;
      const name: AccessNode = { kind: AccessNodeKind.PropertyName, first: file, second: id };
      const ty = indexedAccessOfBindingElement(self, parentTy2, indexType, accessFlags, name) ?? TYPE_ID_ERROR;
      const ty2 = self.narrowDestructured(file, pat, ty);
      return withDefault(self, file, pat, ty2, prop.default_);
    }
    case PatParentKind.Elem: {
      const { first: parent, second: elem } = x2;
      const kind = hir.pats[parent].kind;
      if (kind.kind !== PatKindTag.Array) return TYPE_ID_BLANK;
      const elems = kind.value;
      const index = (elem - elems.start) >>> 0;
      const e = hir.patElems[elem];
      const allowMissing = noTupleBoundsCheck || exprIdIsSome(e.default_);
      const nodes: [PatId, AccessNode, boolean] | null = [
        parent,
        { kind: AccessNodeKind.BindingName, first: file, second: pat },
        allowMissing,
      ];
      const ty = elementOfDestructured(self, parentTy2, index, e.isRest, nodes);
      // `getFlowTypeOfDestructuring` is called only in the `isArrayLikeType(parentType)`
      // branch, so not for a rest element or the iterated type.
      let ty2: TypeId;
      if (e.isRest) {
        ty2 = ty;
      } else {
        const reduced = shapeReduced(self, parentTy2);
        if (isArrayLike(self, reduced)) ty2 = self.narrowDestructured(file, pat, ty);
        else ty2 = ty;
      }
      return withDefault(self, file, pat, ty2, e.default_);
    }
  }
}

/** True if `e` is a call, possibly awaited, of a function whose return type is being resolved. */
function callsFunctionInProgress(self: Checker, file: FileId, e: ExprId): boolean {
  const hir = checkerHir(self, file);
  while (exprIdIsSome(e)) {
    const kind = hir.exprs[e].kind;
    if (kind.kind !== ExprKindTag.Await) break;
    e = kind.value;
  }
  if (exprIdIsNone(e)) return false;
  const kind = hir.exprs[e].kind as ExprKind;
  if (kind.kind !== ExprKindTag.Call) return false;
  const call = kind.value;
  const callee = hir.calls[call].callee;
  if (hir.exprs[callee].kind.kind === ExprKindTag.Super) return false;
  const ty = typeOfExpr(self, file, callee);
  const signature = singleCallSignature(self, ty);
  const declaration: [FileId, FnId, MapperId] | null = signature !== null ? sigDecl(self, signature) : null;
  return declaration !== null && isResolving(self, { kind: QueryKind.Return, first: declaration[0], second: declaration[1] });
}

/** `isArrayLikeType`. Comparing a tuple can find a cycle. */
export function isArrayLike(self: Checker, ty: TypeId): boolean {
  if (isArray(self, ty) || isTupleThatComparesWithoutCycles(self, ty)) return true;
  if (typeIdIsUndefined(ty) || typeIdIsNull(ty)) return false;
  const anyList = readonlyArrayOf(self, TYPE_ID_ANY);
  return isAssignable(self, ty, anyList);
}

/**
 * FOR SPEED: true if `ty` is a tuple, and comparing it with `readonly any[]` resolves nothing.
 * `getNormalizedType` is called with the union of the element types. If they're all the same,
 * that resolves the type arguments or the base types of a reference. It resolves the
 * properties of an intersection even if it's only one of the union's types.
 */
function isTupleThatComparesWithoutCycles(self: Checker, ty: TypeId): boolean {
  const tyData = check_Data(self, ty);
  if (tyData.it.kind !== TypeDataKind.Tuple) return false;
  const elems = typeArgumentsActual(tyData.it.elems);
  if (elems === null) return false;
  if (isGenericTupleType(self, ty) || elems.some(x => mayBeReduced(self, x))) return false;
  // `getUnionType` doesn't add these to the union, or not in every program.
  let left: Lasting<TypeId[]> = elems as Lasting<u32[]>;
  let found: u32 | null = null;
  for (;;) {
    const left2 = left;
    if (!(left2.length > 0)) break;
    left = subarray(left2, 1);
    const elem = left2[0];
    if (!!(elem === TYPE_ID_NEVER || typeIdIsUndefined(elem) || typeIdIsNull(elem))) continue;
    found = elem;
    break;
  }
  const first = found;
  if (first === null) return true;
  let holds: boolean = false;
  for (;;) {
    const left2 = left;
    if (!(left2.length > 0)) break;
    left = subarray(left2, 1);
    const elem = left2[0];
    if (!!(elem === TYPE_ID_NEVER || typeIdIsUndefined(elem) || typeIdIsNull(elem))) continue;
    if (elem !== first) {
      holds = true;
      break;
    }
  }
  let holds2: boolean = holds;
  if (!holds2) {
    switch (check_Data(self, first).it.kind) {
      case TypeDataKind.Intrinsic:
      case TypeDataKind.StringLit:
      case TypeDataKind.NumberLit:
      case TypeDataKind.BigIntLit:
      case TypeDataKind.BoolLit:
      case TypeDataKind.EnumLit:
      case TypeDataKind.Enum:
      case TypeDataKind.UniqueSymbol:
      case TypeDataKind.TypeParam:
      case TypeDataKind.Union:
      case TypeDataKind.Anon:
      case TypeDataKind.Fns:
      case TypeDataKind.Synth:
        holds2 = true;
        break;
      default:
        holds2 = false;
    }
  }
  return holds2;
}

/**
 * `getBindingElementTypeFromParentType`, for an array pattern: element `index` of the
 * destructured type, or the elements from `index` on if `rest`.
 * `nodes` has the pattern, the element's name and `AccessFlagsAllowMissing`, for error
 * reporting.
 */
export function elementOfDestructured(
  self: Checker,
  ty: TypeId,
  index: usize,
  rest: boolean,
  nodes: [PatId, AccessNode, boolean] | null,
): TypeId {
  if (isAny(self, ty)) return ty;
  // "This call also checks that the parentType is in fact an iterable or array". FOR SPEED:
  // an array or a tuple is, as the default library declares them, so the call is skipped.
  if (nodes !== null && nodes[1].kind === AccessNodeKind.BindingName) {
    const pattern = nodes[0];
    const file = getFirstOfAccessNode(nodes[1]);
    if (!(isArrayOrTuple(self, ty) && isIterableByDefaultLibrary(self, ty))) {
      const pattern2 = checkerHir(self, file).pats[pattern].pos;
      const pattern3 = endOfPat(self, file, pattern);
      iteratedTypeOrElementType(self, IterationUse.Destructuring, ty, TYPE_ID_UNDEFINED, [file, pattern2, pattern3]);
    }
  }
  // `getReducedType`: an intersection that reduces to `never` is `never`, and drops out of a
  // union.
  const ty2 = shapeReduced(self, ty);
  // `getReducedApparentType`: a type parameter is replaced by its constraint.
  let apparent: TypeId;
  if (isDeferred(self, ty2)) {
    const apparent2 = apparentType(self, ty2);
    apparent = shapeReduced(self, apparent2);
  } else {
    apparent = ty2;
  }
  // `never` isn't iterable, which is an error and yields `any`. Yet it counts as array-like,
  // and `never[0]` is `never`.
  if (typeIdIsNever(apparent)) {
    if (rest) return arrayOf(self, TYPE_ID_ANY);
    return TYPE_ID_NEVER;
  }
  if (rest) {
    // A tuple, or a type constrained to one, is sliced (`sliceTupleType`). Anything else
    // gives an array of the iterated type of the whole.
    const constraint = mapType(self, ty2, (c, m) => {
      if (isDeferred(c, m)) return baseConstraintOf(c, m) ?? m;
      return m;
    });
    if (everyType(self, constraint, (c, m) => isTuple(c, m))) {
      return mapType(self, constraint, (c, m) => {
        const data2 = check_Data(c, m);
        if (data2.it.kind === TypeDataKind.Tuple) {
          const flags = data2.it.flags;
          const elems = typeArguments(c, m);
          return sliceTuple(c, elems, flags, index, 0);
        }
        return m;
      });
    }
    const element = iteratedTypeOfDestructuring(self, ty2);
    return arrayOf(self, element);
  }
  // Elements are looked up by index only in an array-like type:
  // `interface RegExpExecArray extends Array<string> { 0: string }`.
  if (isArrayLike(self, ty2)) {
    const key = numberLiteral(self, index, false);
    const [, name, allowMissing] = nodes ?? [PAT_ID_NONE, { kind: AccessNodeKind.Other }, false];
    let accessFlags: AccessFlags = ACCESS_FLAGS_EXPRESSION_POSITION;
    if (allowMissing) accessFlags |= ACCESS_FLAGS_ALLOW_MISSING;
    else accessFlags &= ~ACCESS_FLAGS_ALLOW_MISSING & 0xffff;
    return indexedAccessOfBindingElement(self, ty2, key, accessFlags, name) ?? TYPE_ID_ERROR;
  }
  // For anything else it's the iterated type of the whole, if the iteration gets that far
  // (`includeUndefinedInIndexSignature`).
  const element = iteratedTypeOfDestructuring(self, ty2);
  if (noUncheckedIndexedAccessAt(self, nodes !== null ? nodes[1] : { kind: AccessNodeKind.Other })) return optional(self, element);
  return element;
}

/**
 * `getBindingElementTypeFromParentType`: true if `...rest` can't be applied to `parentTy`
 * (2700), because it's `unknown` or not `isValidSpreadType`.
 */
function isRestOfInvalidType(self: Checker, parentTy: TypeId): boolean {
  "use inline";
  const reduced = shapeReduced(self, parentTy);
  return reduced === TYPE_ID_UNKNOWN || !isValidSpreadType(self, reduced);
}

/**
 * `getLiteralTypeFromPropertyName` of the name `key` at `pos` of a class member or of a
 * property of an object literal or a binding pattern. `null` if the name is missing.
 */
export function literalTypeFromPropertyName(self: Checker, file: FileId, key: PropKey, nameKind: NameKind, pos: u32): TypeId | null {
  switch (key.kind) {
    case PropKeyKind.Private:
      // A name that declares nothing (`getDeclarationName`) isn't stored.
      return TYPE_ID_NEVER;
    case PropKeyKind.Name: {
      const name = key.value;
      if (nameKind === NameKind.NumericLiteral || nameKind === NameKind.ComputedNumber) {
        // `0`, `[0]`: the text is `String(n)`.
        const bytes = check_Atoms(self).bytes(name);
        if (!isUtf8(bytes)) return null;
        const text = latin1(bytes);
        const float = floatIn(text);
        if (float === null) return null;
        return numberLiteral(self, float, false);
      }
      const keyName = key.value;
      return stringLiteral(self, keyName, false);
    }
    case PropKeyKind.Computed: {
      const key2 = checkComputedPropertyName(self, file, key.value);
      return regular(self, key2);
    }
    case PropKeyKind.None: {
      if (isPrivateNameAt(checkerHir(self, file), pos)) return TYPE_ID_NEVER;
      const text = getPropertyNameForPropertyNameNode(self, file, key, pos);
      if (text === null) return null;
      return stringLiteral(self, text, false);
    }
  }
}

/**
 * `getGlobalTypeAliasSymbol`: the global type alias `name` that has `arity` type parameters.
 * Any other declaration of that name counts as missing.
 */
export function getGlobalTypeAliasSymbol(self: Checker, name: SemaAtom, arity: usize, reportErrors: boolean): Sym | null {
  const diagnostic = reportErrors ? 2318 : null;
  const sym = getGlobalSymbol(self, name, SYM_FLAGS_TYPE_ALIAS, diagnostic);
  if (sym === null) return null;
  if (self.files.typeArgumentArity(sym)[1] === arity) return sym;
  const declarations = self.files.declsOf(sym);
  if (reportErrors) {
    const result = listDeref<[FileId, Decl]>(declarations).find(item => item[1].kind === DeclKind.Alias) ?? null;
    if (result !== null) {
      const [file, declaration] = result;
      const errorNode = errorSpanOfDeclaration(self, file, declaration);
      if (errorNode !== null) {
        const args: Arg = { kind: ArgKind.Atom, value: name };
        const args2: Arg = { kind: ArgKind.Number, value: arity };
        const diagnostic = pinned(newDiagnostic(self, errorNode, 2317, [args, args2]));
        const owner = self.stack.length > 0 ? self.stack.room[self.stack.length - 1] : null;
        addDiagnosticOf(self, owner, diagnostic);
      }
    }
  }
  return null;
}

/**
 * `getRestType`, the type of `...rest`: `ty` without the properties `omitted` and without
 * those whose name is in `omittedKeys`. `omittedKeys` is the union of the types of the names
 * that are omitted by type, which are the computed ones that don't name a single property, and
 * the numeric ones. It's `never` if there are none. `symbol` is the name of the binding
 * element that declares the symbol the type gets. `assignedSymbol` is the symbol it gets in a
 * destructuring assignment.
 */
export function restOfObject(
  self: Checker,
  ty: TypeId,
  omitted: Lasting<SemaAtom[]>,
  omittedKeys: TypeId,
  symbol: [FileId, PatId] | null,
  assignedSymbol: Sym | null,
): TypeId {
  const ty2 = filter(self, ty, (given, m) => !typeIdIsNull(m) && !typeIdIsUndefined(m));
  if (typeIdIsNever(ty2)) return TYPE_ID_EMPTY_OBJECT;
  if (isUnion(self, ty2)) return mapType(self, ty2, (c, m) => restOfObject(c, m, omitted, omittedKeys, symbol, assignedSymbol));
  // `getPropertiesOfType`: a type parameter has the properties of its constraint.
  const apparent = reducedApparentType(self, ty2);
  const members = checkerMembers(self, apparent);
  // Which properties go into the rest, and the names of the others.
  const restIndexes = pinned(new Vec<usize>());
  const excludedKeys = pinned(new Vec<u32>());
  const set = pinned(HashSet.default2<SemaAtom, typeof OfU32>(OfU32));
  for (const value of omitted) set.insert(value);
  if (members !== null) {
    const all = members.resolved.shape.props;
    for (let i = 0; i < all.length; i++) {
      const prop = all[i];
      // `getLiteralTypeFromProperty`: a property that isn't public, or is named `#name`,
      // has no key type to be omitted by.
      if ((prop.flags & (PROP_FLAGS_PRIVATE | PROP_FLAGS_PROTECTED)) !== 0) continue;
      const key = keyTypeOfProp(self, apparent, prop);
      if (key === null) continue;
      const isOmitted = set.has(prop.name) || (!typeIdIsNever(omittedKeys) && isAssignable(self, key, omittedKeys));
      if (!isOmitted && isSpreadableProperty(self, prop)) restIndexes.push(i);
      else excludedKeys.push(key);
    }
  }
  // `isGenericObjectType`, `isGenericIndexType`
  const isGeneric = isGenericObjectType(self, ty2) || isGenericIndexType(self, omittedKeys);
  if (isGeneric) {
    // `Omit<T, "a" | K>`, and the properties that can't go into the rest are omitted by
    // name as well.
    const keys = pinned(roomy<u32>(omitted.length + 1 + excludedKeys.length));
    for (const name of omitted) {
      const keyType = keyTypeOfName(self, name);
      if (keyType !== null) keys.push(keyType);
    }
    keys.push(omittedKeys);
    keys.add(excludedKeys.all());
    const keys2 = checkerUnion(self, keys.all());
    if (typeIdIsNever(keys2)) return ty2;
    const omit = getGlobalTypeAliasSymbol(self, Omit, 2, true);
    if (omit === null) return TYPE_ID_ERROR;
    return typeReference(self, omit, [ty2, keys2]);
  }
  if (members === null) return TYPE_ID_EMPTY_OBJECT;
  const shape = pinned(Shape.newIn());
  const options = new SpreadSymbolOptions(
    /* owner */ apparent,
    /* ownerIsGeneric */ hasTypeVariables(self, apparent),
    /* readonly */ false,
    /* resolves */ false,
  );
  for (const restIndexe of restIndexes.all()) {
    const prop = members.resolved.shape.props[restIndexe];
    const member = pinned(getSpreadSymbol(self, prop, members.mapper, options));
    shape.props.push(member);
  }
  for (const info of structured(self, members).indexInfos()) {
    const value = instantiate(self, info.value, members.mapper);
    shape.index.push(new IndexInfo(info.key, value, info.readonly, info.isEnumNumberIndexInfo, info.declaration, info.components));
  }
  if (symbol !== null) {
    const [file, name] = symbol;
    shape.symbolDeclaredAt = [file, checkerHir(self, file).pats[name].pos, EXPR_ID_NONE];
    const scope = enclosingScopeOfPat(self, file, name);
    shape.mapper = identityMapperWithAdopted(self, file, scope);
  }
  shape.symbol = assignedSymbol;
  shape.isObjectRestType = true;
  shape.createdFrom = [ty2, TYPE_ID_NEVER];
  return synth(self, shape);
}

/** `getExtractStringType` */
export function getExtractStringType(self: Checker, ty: TypeId): TypeId {
  "use inline";
  const extract = getGlobalTypeAliasSymbol(self, Extract, 2, true);
  if (extract !== null) return typeReference(self, extract, [ty, TYPE_ID_STRING]);
  return TYPE_ID_STRING;
}

/**
 * Runs `check` for an expression that a type resolution checks with `checkExpression` or
 * `getTypeOfExpression` instead of `checkExpressionCached`. The loops whose types are being
 * computed stay visible, and the resolutions right below store results derived from their
 * incomplete types.
 */
export function withFlowLoopsVisible(self: Checker, check_: (a: Checker) => TypeId): TypeId {
  "use inline";
  const resolutions = self.resolutionsBelow(self.stack.length);
  self.quickInitializers.push(resolutions);
  const checked = check_(self);
  self.popQuickInitializer();
  return checked;
}

/**
 * `getTypeForVariableLikeDeclaration`, followed by `widenTypeForVariableLikeDeclaration` if
 * the variable has a name. A destructured value isn't widened
 * (`getTypeForBindingElementParent`).
 */
function typeOfVarDecl(self: Checker, file: FileId, d: VarDeclId): TypeId {
  const hir = checkerHir(self, file);
  const decl = hir.varDecls[d];
  const isName = hir.pats[decl.pat].kind.kind === PatKindTag.Ident;
  const kind = decl.kind;
  const isConstant = kind === VarKind.Const || kind === VarKind.Using || kind === VarKind.AwaitUsing;
  // The statement is the `try` for a catch variable, and the head of the loop for a loop variable.
  const stmt = checkerBound(self, file).varStmt[d];
  const stmtParent: Parent = stmtIdIsSome(stmt) ? checkerBound(self, file).parentOfStmt(stmt) : { kind: ParentKind.None };
  // The iterated expression decides, regardless of any annotation after the name.
  if (stmtParent.kind === ParentKind.Stmt) {
    const parent = stmtParent.value;
    const kind = hir.stmts[parent].kind;
    if (kind.kind === StmtKindTag.ForIn) {
      const { left, expr } = kind;
      if (left === stmt) {
        // The keys of a generic type are its own keys, restricted to strings.
        const object = withFlowLoopsVisible(self, c => typeOfExpr(c, file, expr));
        const object2 = self.nonNullableTypeIfNeeded(object);
        const keys = keyof(self, object2);
        const keysData = check_Data(self, keys);
        if (keysData.it.kind === TypeDataKind.Keyof || keysData.it.kind === TypeDataKind.TypeParam) return getExtractStringType(self, keys);
        return TYPE_ID_STRING;
      }
    }
    if (kind.kind === StmtKindTag.ForOf) {
      const { left, expr, isAwait } = kind;
      if (left === stmt) {
        // `checkRightHandSideOfForOf`
        const element = withFlowLoopsVisible(self, c => checkRightHandSideOfForOf(c, file, expr, isAwait));
        if (isName) return widenTypeForVariableLikeDeclaration(self, element, [file, decl.pat], typeNodeIdIsSome(decl.ty));
        return element;
      }
    }
  }
  // A catch variable can only be annotated `any` or `unknown`.
  if (stmtIdIsSome(stmt) && hir.stmts[stmt].kind.kind === StmtKindTag.Try) {
    if (typeNodeIdIsNone(decl.ty)) {
      if (moduleOptions(self, file).useUnknownInCatchVariables) return TYPE_ID_UNKNOWN;
      return TYPE_ID_ANY;
    }
    const declared = typeFromNode(self, file, decl.ty);
    if (isAny(self, declared) || declared === TYPE_ID_UNKNOWN) return declared;
    return TYPE_ID_ERROR;
  }
  // `isValidESSymbolDeclaration`: a `const` with a name, in its own statement. For anything
  // else a `unique symbol` is a `symbol`.
  const kind2 = hir.pats[decl.pat].kind;
  let uniqueSymbolName: SemaAtom | null;
  done: {
    if (kind2.kind === PatKindTag.Ident) {
      const name = kind2.value;
      if (decl.kind === VarKind.Const && stmtIdIsSome(stmt) && hir.stmts[stmt].kind.kind === StmtKindTag.Var) {
        done2: {
          if (stmtParent.kind === ParentKind.Stmt) {
            const parent = stmtParent.value;
            const kind = hir.stmts[parent].kind;
            if (kind.kind === StmtKindTag.For && kind.init === stmt) break done2;
          }
          uniqueSymbolName = name;
          break done;
        }
      }
    }
    uniqueSymbolName = null;
  }
  if (typeNodeIdIsSome(decl.ty)) {
    if (hir.types[decl.ty].kind.kind === TypeNodeKindTag.UniqueSymbol && uniqueSymbolName !== null) {
      return uniqueSymbolOfVariable(self, file, decl.pat, uniqueSymbolName);
    }
    return typeFromNode(self, file, decl.ty);
  }
  // When an implicit `any` is an error, control flow analysis determines the type of the
  // variable at each position. This depends on the syntax of the initializer, not on its
  // type.
  if (
    followsVariablesThatStartEmpty(self, file) &&
    isName &&
    (decl.flags & (FLAGS_EXPORT | FLAGS_AMBIENT)) === 0 &&
    hir.kind !== FileKind.Declaration
  ) {
    // `isNullOrUndefined`
    // `isEmptyArrayLiteral`, which doesn't skip parentheses.
    const exprKind = exprIdIsSome(decl.init) ? hir.exprs[decl.init].kind : null;
    if (exprKind === null && !isConstant && followsUntypedVariables(self, file)) return TYPE_ID_AUTO;
    if (exprKind !== null && exprKind.kind === ExprKindTag.Null && !isConstant) return TYPE_ID_AUTO;
    if (
      exprKind !== null &&
      exprKind.kind === ExprKindTag.Ident &&
      exprKind.value === KNOWN_undefined &&
      !isConstant &&
      symbolIdIsNone(checkerBound(self, file).symbolOfExpr(decl.init))
    )
      return TYPE_ID_AUTO;
    if (exprKind !== null && exprKind.kind === ExprKindTag.Array) {
      if (exprKind.value.isEmpty() && !isParenthesized(hir, decl.init)) return self.autoArrayType;
    }
  }
  if (exprIdIsNone(decl.init)) {
    // `getTypeFromBindingPattern`: the type implied by the pattern itself.
    if (!isName) return impliedByPattern(self, file, decl.pat, IncludePatternInType.No, ReportErrors.Yes) ?? TYPE_ID_ANY;
    // `widenTypeForVariableLikeDeclaration` with no type.
    // `getTypeOfVariableOrParameterOrPropertyWorker` uses `symbol.ValueDeclaration`.
    if (symbolIdIsSome(checkerBound(self, file).patSymbol[decl.pat])) {
      const valueDeclaration = valueDeclarationOfVariableName(self, file, decl.pat);
      if (valueDeclaration[0] === file && valueDeclaration[1] === decl.pat) reportImplicitAnyOfName(self, file, decl.pat, TYPE_ID_ANY);
    }
    return TYPE_ID_ANY;
  }
  // `const s = Symbol()`
  if (uniqueSymbolName !== null) {
    if (isSymbolOrSymbolForCall(self, file, decl.init)) return uniqueSymbolOfVariable(self, file, decl.pat, uniqueSymbolName);
  }
  const ty = typeOfDeclarationInitializer(self, file, decl.init);
  const ty2 = widenTypeInferredFromInitializer(self, file, decl.pat, ty);
  if (isName) return widenedForDeclaration(self, ty2, [file, decl.pat]);
  return ty2;
}

/**
 * True if `links.resolvedType` of parameter `p`'s symbol stays nil until something requests
 * the symbol's type. That's the case if its name is a pattern, for which
 * `checkVariableLikeDeclaration` calls
 * `getWidenedTypeForVariableLikeDeclaration(node, false /*reportErrors* /)` and stores nothing,
 * and `assignParameterType` isn't involved in its function. With an annotation nothing depends
 * on this.
 */
export function isResolvedOnRequest(self: Checker, file: FileId, p: ParamId): boolean {
  const hir = checkerHir(self, file);
  const kind = hir.pats[hir.params[p].pat].kind;
  if (!(kind.kind === PatKindTag.Object || kind.kind === PatKindTag.Array) || typeNodeIdIsSome(hir.params[p].ty)) return false;
  const func = checkerBound(self, file).paramFn[p];
  return fnIdIsSome(func) && !isFunctionExpressionOrObjectLiteralMethod(self, file, func);
}

/**
 * `IsFunctionExpressionOrArrowFunction(func) || IsObjectLiteralMethod(func)`: the functions
 * that `checkFunctionExpressionOrObjectLiteralMethod` checks and whose parameters
 * `assignParameterType` types. An object literal's accessor is checked by
 * `checkAccessorDeclaration` instead.
 */
export function isFunctionExpressionOrObjectLiteralMethod(self: Checker, file: FileId, func: FnId): boolean {
  if (checkerBound(self, file).fns[func].owner.kind !== FnOwnerKind.Expr) return false;
  const kind = checkerHir(self, file).fns[func].kind;
  return !(kind === FnKind.Getter || kind === FnKind.Setter);
}

/** `links.resolvedType != nil` for the symbol of `p`, which `isResolvedOnRequest`. */
export function isParameterSymbolResolved(self: Checker, file: FileId, p: ParamId): boolean {
  if (
    self.parameterSymbolTakenAsUnresolved !== null &&
    self.parameterSymbolTakenAsUnresolved[0] === file &&
    self.parameterSymbolTakenAsUnresolved[1] === p
  )
    return false;
  const resolved = self.p.resolvedParameterSymbols.get(self.task, [file, p]);
  // `reportCircularityError` has assigned it as well.
  const known = self.p.patTypes.get(self.task, [file, checkerHir(self, file).params[p].pat]);
  return resolved !== null || (known !== null && known[1]);
}

/** `getTypeOfParameter` for a parameter whose name isn't an identifier. */
export function resolveParameterSymbolOnRequest(self: Checker, file: FileId, p: ParamId): void {
  "use noinline";
  if (isResolvedOnRequest(self, file, p)) typeOfParamOnRequest(self, file, p);
}

/**
 * `getTypeOfSymbol(p.Symbol())` when `isResolvedOnRequest`. `patTypes` has what
 * `getWidenedTypeForVariableLikeDeclaration` returns, with either `reportErrors`.
 */
function typeOfParamOnRequest(self: Checker, file: FileId, p: ParamId): TypeId {
  "use noinline";
  const pat = checkerHir(self, file).params[p].pat;
  const known = self.p.patTypes.get(self.task, [file, pat]);
  if (known !== null && known[1]) {
    const ty = known[0];
    return ty;
  }
  // tsgo doesn't request it here (`sigParamsOfDeclaration`), or requests it after every
  // file is checked (a baseline writer).
  if (isRequestedEagerly(self, self.stack.length) || self.isTypeChecked) return typeOfPat(self, file, pat);
  const resolved = self.p.resolvedParameterSymbols.get(self.task, [file, p]);
  if (resolved !== null) return typeOfPat(self, file, pat);
  // `reportErrorsFromWidening`. Under strictNullChecks there's no widening type.
  const options = self.p.files.options;
  const reports = moduleOptions(self, file).noImplicitAny && !options.strictNullChecks;
  // A single checker would already have collected `file`'s diagnostics and resolved the names
  // in the pattern.
  if (reports && !isReportedInTime(self, null, file)) return typeOfPat(self, file, pat);
  const query: Query = { kind: QueryKind.ParameterSymbol, first: file, second: pat };
  let ty: TypeId;
  if (known !== null) {
    const knownTy = known[0];
    ty = knownTy;
  } else {
    const ty2 = resolveTypeOfPat(self, file, pat, query);
    const entry = self.p.patTypes.get(self.task, [file, pat]);
    if (!(entry !== null && !entry[1])) return ty2;
    ty = ty2;
  }
  let stored: Stored;
  if (reports) {
    if (!enter(self, query)) return ty;
    const unwidened = typeForParameterOfDeclaration(self, file, p, 0);
    widenedForDeclaration(self, unwidened, [file, pat]);
    const stored2 = leave(self, query);
    if (!!(stored2 instanceof ThrownTaskOpen)) return ty;
    stored = stored2;
  } else {
    stored = newStored();
  }
  // Behind a barrier (`eager`), tsgo doesn't request it.
  if (self.eager.length <= self.loopValues.length) self.p.resolvedParameterSymbols.insert(self.task, [file, p], true, stored);
  return ty;
}

/** `getTypeOfSymbol(p.Symbol())` */
export function typeOfParam(self: Checker, file: FileId, p: ParamId): TypeId {
  if (isResolvedOnRequest(self, file, p)) return typeOfParamOnRequest(self, file, p);
  const pat = checkerHir(self, file).params[p].pat;
  const get2 = self.p.patTypes.get(self.task, [file, pat]);
  if (get2 !== null) {
    const known = get2[0];
    return known;
  }
  const kind = checkerHir(self, file).pats[pat].kind;
  const query: Query =
    kind.kind === PatKindTag.Object || kind.kind === PatKindTag.Array
      ? { kind: QueryKind.ParameterSymbol, first: file, second: pat }
      : { kind: QueryKind.Pat, first: file, second: pat };
  return resolveTypeOfPat(self, file, pat, query);
}

/**
 * `getNonCircularReturnTypeOfSignature`. FOR SPEED: with `signature.resolvedReturnType != nil`
 * the return type isn't being resolved, and `getReturnTypeOfSignature` doesn't push a
 * resolution for `onReentry` to find. It doesn't push one when the return type needs no query
 * either.
 */
export function nonCircularReturnTypeOfSignature(self: Checker, sig: SigId): TypeId {
  // A cached return type is already resolved, so its resolution is never re-entered.
  const cachedType = cachedReturnType(self, sig);
  if (cachedType !== null) return cachedType;
  const sig2 = checkerTypes(self).sig(sig);
  switch (sig2.kind) {
    case SigDataKind.Decl: {
      const { file, func, mapper } = sig2;
      if (!isInstantiating(self, mapper)) {
        const get2 = self.p.fnReturnTypes.get(self.task, [file, func]);
        if (get2 !== null) {
          const declared = get2[0];
          return instantiateResultOfSig(self, declared, file, func, mapper);
        }
        break;
      }
      const resolved = self.p.resolvedReturnTypes.get(self.task, sig);
      if (resolved !== null) return resolved;
      break;
    }
    case SigDataKind.Synth: {
      if (sig2.value.ret === TYPE_ID_BLANK) {
        const of = sig2.value.of;
        if (of.length > 1) break;
      }
      const ret = sig2.value.ret;
      // `signature.composite != nil`
      if (isResolvingReturnType(self, sig)) return anyForReturnTypeInResolution(self);
      return ret;
    }
    case SigDataKind.WithReturn: {
      if (sig2.ret === TYPE_ID_BLANK) {
        if (isOptionalCallSignatureOf(self, sig2.sig)) return sigReturn(self, sig);
      }
      const ret = sig2.ret;
      return ret;
    }
    case SigDataKind.Construct:
    case SigDataKind.DefaultConstruct:
      return sigReturn(self, sig);
  }
  return resolveNonCircularReturnTypeOfSignature(self, sig);
}

/**
 * `anyType` for `isResolvingReturnTypeOfSignature`. If a comparison is waiting for a return type, it is still in
 * progress, and `r.relation.set` stores its result over the result of this one. `relations` retains the first
 * entry, so this one isn't stored there. See `keepAnyReturnComparison`.
 */
function anyForReturnTypeInResolution(self: Checker): TypeId {
  "use cold";
  const height = self.stack.length;
  if (self.nonCircularReturns.all().some(x => x < height)) {
    self.anyReturnsInResolution = wrapU64(self.anyReturnsInResolution + 1n);
    markTaintedFrom(self, self.frames.length);
  }
  return TYPE_ID_ANY;
}

function resolveNonCircularReturnTypeOfSignature(self: Checker, sig: SigId): TypeId {
  "use noinline";
  if (isResolvingReturnType(self, sig)) return anyForReturnTypeInResolution(self);
  return returnTypeNotInResolution(self, sig);
}

/**
 * `getReturnTypeOfSignature(sig)`, for a caller that has checked `isResolvingReturnTypeOfSignature(sig)` first. A
 * path that leads here a second time ends here.
 */
export function returnTypeNotInResolution(self: Checker, sig: SigId): TypeId {
  self.nonCircularReturns.push(self.stack.length);
  const ty = sigReturn(self, sig);
  if (self.nonCircularReturns.length > 0) self.nonCircularReturns.pop();
  return ty;
}

function typeOfParamUncached(self: Checker, file: FileId, p: ParamId): TypeId {
  const hir = checkerHir(self, file);
  const param = hir.params[p];
  if (typeNodeIdIsSome(param.ty)) {
    const ty = typeFromNode(self, file, param.ty);
    // `isOptionalDeclaration`: the `?` decides, with or without a default.
    if ((param.flags & FLAGS_OPTIONAL) !== 0) return optional(self, ty);
    return ty;
  }
  const func = checkerBound(self, file).paramFn[p];
  const index = (p - hir.fns[func].params.start) >>> 0;
  // The getter determines the type.
  if (hir.fns[func].kind === FnKind.Setter) {
    const siblingAccessor = siblingAccessorAtThisMoment(self, file, func, FnKind.Getter);
    if (siblingAccessor !== null) {
      const [of, getter] = siblingAccessor;
      const ty = returnTypeOfFn(self, of, getter);
      return widenedForDeclaration(self, ty, [file, param.pat]);
    }
  }
  const ty = paramTypeOfFullSignature(self, file, func, index);
  if (ty !== null) return ty;
  // `getTypeForVariableLikeDeclaration`, requested before `assignParameterType` has assigned
  // the type. It uses `getContextualSignature` as it is at that moment and the `?`, but
  // neither the default nor the pattern.
  const isUnassigned = isUnassignedParameterRequest(self, file, param.pat);
  if (isUnassigned) {
    const ty = getContextuallyTypedParameterType(self, file, func, index);
    if (ty !== null) {
      const ty2 = (param.flags & FLAGS_OPTIONAL) !== 0 ? optional(self, ty) : ty;
      return widenedForDeclaration(self, ty2, [file, param.pat]);
    }
  }
  // `getContextuallyTypedParameterType`, `isContextSensitiveFunctionOrObjectLiteralMethod`: a
  // setter has no contextual type.
  if (!isUnassigned && hir.fns[func].kind !== FnKind.Setter) {
    const ty = contextualParamType(self, file, func, index);
    if (ty !== null) {
      let ty2: TypeId = ty;
      // An immediately invoked function has no contextual signature, so it goes through
      // `assignNonContextualParameterTypes` and `getWidenedTypeForVariableLikeDeclaration`.
      if (isImmediatelyInvoked(self, file, func)) ty2 = widenedForDeclaration(self, ty2, [file, param.pat]);
      // `assignParameterType`: if the contextual type is just `unknown`, the pattern
      // determines the type.
      if (ty2 === TYPE_ID_UNKNOWN && hir.pats[param.pat].kind.kind !== PatKindTag.Ident) {
        // A default in the pattern that names another of its elements reads `unknown`.
        self.assignedUnknown.push([file, param.pat]);
        const implied = impliedByPattern(self, file, param.pat, IncludePatternInType.No, ReportErrors.No);
        if (self.assignedUnknown.length > 0) self.assignedUnknown.pop();
        return implied ?? ty2;
      }
      if (exprIdIsNone(param.default_)) {
        if ((param.flags & FLAGS_OPTIONAL) !== 0) return optional(self, ty2);
        return ty2;
      }
      // `assignContextualParameterTypes`: a default that isn't assignable to the contextual
      // type decides, if the contextual type is assignable to the widened type of the
      // default. An immediately invoked function has no contextual signature.
      if ((param.flags & FLAGS_REST) === 0 && !isImmediatelyInvoked(self, file, func)) {
        // `assignContextualParameterTypes` checks the default with no resolution pushed, so
        // a default that refers back to the parameter reads its contextual type. Any other
        // request for the type is one tsgo doesn't make.
        const isAssigning = isRequestOfAssignParameterType(self);
        if (!isAssigning) self.eager.push(self.stack.length);
        const actual = typeOfDeclarationInitializer(self, file, param.default_);
        const actual2 = paddedForPattern(self, file, param.pat, actual);
        if (!isAssignable(self, actual2, ty2)) {
          const widened = widenTypeInferredFromInitializer(self, file, param.pat, actual2);
          if (isAssignable(self, ty2, widened)) ty2 = widened;
        }
        if (!isAssigning) self.eager.length > 0 ? self.eager.pop() : null;
      }
      // The types excluded by the default are removed where the parameter is read or
      // destructured.
      return ty2;
    }
  }
  if (exprIdIsSome(param.default_)) {
    const ty = typeFromParamDefault(self, file, p, 0);
    // `checkVariableLikeDeclaration` requests the type of a name, `assignParameterType`
    // that of any parameter of a function expression. For a pattern in a declaration
    // `typeOfParamOnRequest` reports.
    const isRequestedFor =
      hir.pats[param.pat].kind.kind === PatKindTag.Ident || isFunctionExpressionOrObjectLiteralMethod(self, file, func);
    const ty2 = widenedForDeclaration(self, ty, isRequestedFor ? [file, param.pat] : null);
    // `addOptionalityEx`
    if ((param.flags & FLAGS_OPTIONAL) !== 0) return optional(self, ty2);
    return ty2;
  }
  // `getTypeFromBindingPattern`, even for a rest parameter: `any[]` is only for one with no
  // type information at all.
  const implied = typeFromBindingPatternOfParam(self, file, p);
  if (implied !== null) {
    // As for a pattern with a default.
    const name: [FileId, PatId] | null = isFunctionExpressionOrObjectLiteralMethod(self, file, func) ? [file, param.pat] : null;
    const ty = widenedForDeclaration(self, implied, name);
    // `assignParameterType`, `addOptionalityEx`. `getTypeForVariableLikeDeclaration` returns
    // the type of the pattern as it is.
    if (!isUnassigned && isOptionalInAssignParameterType(self, file, func, p)) return optional(self, ty);
    return ty;
  }
  // `widenTypeForVariableLikeDeclaration` with no type.
  const reports = hir.pats[param.pat].kind.kind !== PatKindTag.Missing && !isPrivateWithinAmbient(self, file, func);
  if ((param.flags & FLAGS_REST) !== 0) {
    const ty = arrayOf(self, TYPE_ID_ANY);
    if (reports) reportImplicitAnyOfName(self, file, param.pat, ty);
    // `assignNonContextualParameterTypes`, `assignParameterType`: only a context sensitive function adds the `?`.
    if (isOptionalInAssignParameterType(self, file, func, p)) return optional(self, ty);
    return ty;
  }
  if (reports) reportImplicitAnyOfName(self, file, param.pat, TYPE_ID_ANY);
  return TYPE_ID_ANY;
}

/**
 * `widenTypeInferredFromInitializer` of `checkDeclarationInitializer`: the type the parameter
 * `p` gets from its default, when it has no annotation and no contextual type.
 */
function typeFromParamDefault(self: Checker, file: FileId, p: ParamId, checkMode: CheckMode): TypeId {
  const param = checkerHir(self, file).params[p];
  const ty =
    (checkMode & CHECK_MODE_REST_BINDING_ELEMENT) !== 0
      ? self.checkDeclarationInitializerForRest(file, param.default_)
      : typeOfDeclarationInitializer(self, file, param.default_);
  const ty2 = paddedForPattern(self, file, param.pat, ty);
  const widened = getWidenedLiteralTypeForInitializer(self, file, param.pat, ty2);
  const any_ = implicitAnyOfEmptyLiteral(self, file, widened);
  if (any_ !== null) {
    const func = checkerBound(self, file).paramFn[p];
    if (checkerHir(self, file).fns[func].kind !== FnKind.Setter) reportImplicitAnyOfName(self, file, param.pat, any_);
    return any_;
  }
  return widened;
}

/** True if `reportCircularityError` has assigned the type of the parameter whose name is `pat`. */
export function isCircularParameter(self: Checker, file: FileId, pat: PatId): boolean {
  "use inline";
  const known = self.p.patTypes.get(self.task, [file, pat]);
  return known !== null && known[1];
}

/**
 * `widenTypeInferredFromInitializer` for the variable, parameter or binding element whose name
 * is `pat`.
 */
function widenTypeInferredFromInitializer(self: Checker, file: FileId, pat: PatId, ty: TypeId): TypeId {
  "use inline";
  const widened = getWidenedLiteralTypeForInitializer(self, file, pat, ty);
  const any_ = implicitAnyOfEmptyLiteral(self, file, widened);
  if (any_ !== null) {
    reportImplicitAnyOfName(self, file, pat, any_);
    return any_;
  }
  return widened;
}

/**
 * `getWidenedLiteralTypeForInitializer` for the variable, parameter or binding element whose
 * name is `pat`.
 */
export function getWidenedLiteralTypeForInitializer(self: Checker, file: FileId, pat: PatId, ty: TypeId): TypeId {
  const hir = checkerHir(self, file);
  const declaration = rootDeclaration(checkerBound(self, file), pat);
  if (declaration.kind === PatParentKind.Var) {
    const d = declaration.value;
    const kind = hir.varDecls[d].kind;
    if (kind === VarKind.Const || kind === VarKind.Using || kind === VarKind.AwaitUsing) return ty;
  } else if (declaration.kind === PatParentKind.Param) {
    const p = declaration.value;
    // `NodeFlagsConstant`
    // `isDeclarationReadonly`: a binding element isn't a parameter property.
    if (
      (hir.params[p].flags & FLAGS_READONLY) !== 0 &&
      !(hir.params[p].pat === pat && hir.isParameterPropertyDeclaration(hir.node<ParamId>(p, paramIdToNode)))
    )
      return ty;
  }
  return widenLiteral(self, ty);
}

/**
 * `padObjectLiteralType`, `padTupleType`: `ty`, the type of the default of a parameter or of a
 * part of one that `pat` destructures, is padded with the members the pattern has its own
 * defaults for.
 */
export function paddedForPattern(self: Checker, file: FileId, pat: PatId, ty: TypeId): TypeId {
  const hir = checkerHir(self, file);
  const kind = hir.pats[pat].kind;
  if (kind.kind === PatKindTag.Object) {
    const props = kind.value;
    if (isObjectLiteralType(self, ty)) {
      const missingElements = pinned(new Vec<[u32, u32, u32]>());
      const from = props.start;
      const end = (props.start + props.len) >>> 0;
      for (let i = from; i < end; i++) {
        const p = patPropIdFrom(i);
        const prop = hir.patProps[p];
        if (exprIdIsNone(prop.default_)) continue;
        // `getPropertyNameFromBindingElement`: `PropertyNameOrName` of a rest element
        // is the name it binds.
        const key = prop.key;
        const kind = hir.pats[prop.value].kind;
        let name: SemaAtom | null;
        if (key.kind === PropKeyKind.None && kind.kind === PatKindTag.Ident) {
          name = kind.value;
        } else if (key.kind === PropKeyKind.Private) {
          // `getLiteralTypeFromPropertyName` is `never`.
          name = null;
        } else {
          name = memberName(self, file, key);
        }
        if (name !== null) {
          if (getPropertyOfType(self, ty, name) === null) missingElements.push([name, prop.value, prop.default_]);
        }
      }
      if (missingElements.length === 0) return ty;
      const members = checkerMembers(self, ty);
      if (members === null) return ty;
      // `result.objectFlags = t.objectFlags`
      let literal: Literalness;
      const tyData = check_Data(self, ty);
      let mapper: u32;
      if (tyData.it.kind === TypeDataKind.Synth) {
        literal = tyData.it.value.literal;
        mapper = members.mapper;
      } else if (tyData.it.kind === TypeDataKind.Anon) {
        const tyDataMapper = tyData.it.mapper;
        // See `getWidenedTypeOfObjectLiteral`.
        literal = Literalness.Literal;
        mapper = tyDataMapper;
      } else {
        literal = Literalness.Literal;
        mapper = members.mapper;
      }
      const base = pinned(Shape.newIn());
      const isRegular = !isFreshObjectLiteralType(self, ty);
      const containsWideningType = checkerContainsWideningType(self, ty);
      const isJsLiteral = hasJsLiteralFlag(self, ty);
      const symbolDeclaredAt = symbolDeclarationOfObjectType(self, ty);
      const mapper2 = mapperOfObjectLiteralType(self, ty);
      const shape = pinned(
        new Shape(
          symbolDeclaredAt,
          base.symbol,
          base.props.moved(),
          base.call.moved(),
          base.construct.moved(),
          base.index.moved(),
          literal,
          isRegular,
          containsWideningType,
          isJsLiteral,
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
          mapper2,
        ),
      );
      for (const prop of members.resolved.shape.props) {
        const prop2 = pinned(prop.cloneIn());
        composeMapperOfProp(self, prop2, mapper);
        shape.props.push(prop2);
      }
      const all = missingElements.all();
      for (const [name, value, default_] of all) {
        const ty = typeFromBindingElement(self, file, value, default_, IncludePatternInType.No, ReportErrors.No);
        shape.props.push(
          new Prop(name, PROP_FLAGS_OPTIONAL, { kind: PropSourceKind.Type, value: ty }, MAPPER_ID_IDENTITY, /* nameType */ TYPE_ID_BLANK),
        );
      }
      for (const info of structured(self, members).indexInfos()) {
        const value = instantiate(self, info.value, members.mapper);
        shape.index.push(new IndexInfo(info.key, value, info.readonly, info.isEnumNumberIndexInfo, info.declaration, info.components));
      }
      return synth(self, shape);
    }
  }
  if (kind.kind === PatKindTag.Array) {
    const elems = kind.value;
    const tyData = check_Data(self, ty);
    if (tyData.it.kind !== TypeDataKind.Tuple) return ty;
    const flags = tyData.it.flags;
    const readonly = tyData.it.readonly;
    const types = typeArguments(self, ty);
    if (flags.some(x => !x.and(ELEM_FLAGS_REST.or(ELEM_FLAGS_VARIADIC)).equals(new Wide(0n, 0n))) || types.length >= elems.len) return ty;
    const types2 = pinned(vecCopied(types));
    const flags2 = pinned(vecCopied(flags));
    const from = elems.start;
    const end = (elems.start + elems.len) >>> 0;
    const count = end - from;
    for (let i = types2.length; i < count; i++) {
      const e = patElemIdFrom(from + i);
      const elem = hir.patElems[e];
      if (i + 1 === elems.len && elem.isRest) break;
      let typeId: TypeId;
      if (exprIdIsSome(elem.default_)) {
        typeId = typeFromBindingElement(self, file, elem.pat, elem.default_, IncludePatternInType.No, ReportErrors.No);
      } else {
        // A hole is an element without a name, and is reported like the others.
        reportImplicitAnyOfName(self, file, elem.pat, TYPE_ID_ANY);
        typeId = TYPE_ID_ANY;
      }
      types2.push(typeId);
      flags2.push(ELEM_FLAGS_OPTIONAL);
    }
    return tuple(self, types2.all(), flags2.all(), readonly);
  }
  return ty;
}

/**
 * `sigParamsUpTo` for the parameters in `range` of `params`, for `compareSignaturesRelated` after `sigParams(sig)`
 * couldn't be stored. `assignParameterType` has given the parameters of a function expression that have no
 * annotation their types, so `tryGetTypeAtPosition` doesn't push a resolution for those. It
 * does for one whose type `assignParameterType` is still computing.
 */
export function requestComparedParameters(checker: Checker, sig: SigId, params: Ref<List<SigParam>>, range: [usize, usize]): void {
  const x = params.value;
  if (x.kind !== ListKind.Own) return;
  const all = x.value;
  const declared = defaultConstructBaseSig(checker, sig);
  if (declared !== null) {
    const sig = checkerTypes(checker).sig(declared);
    if (sig.kind === SigDataKind.Decl || sig.kind === SigDataKind.Construct) {
      const { file, func } = sig;
      const hir = checkerHir(checker, file);
      const isExpression = checkerBound(checker, file).fns[func].owner.kind === FnOwnerKind.Expr;
      const self = hir.fns[func].params;
      const from = self.start;
      const end = (self.start + self.len) >>> 0;
      const count = Math.min(end - from, range[1]);
      const rangeFrom = range[0];
      for (let i = rangeFrom; i < count; i++) {
        const p = paramIdFrom(from + i);
        const name = hir.params[p].pat;
        const found = checker.assignedParameters.all().some(item => {
          const query = item < checker.stack.length ? checker.stack.room[item] : null;
          return (
            query !== null &&
            (query.kind === QueryKind.Pat || query.kind === QueryKind.ParameterSymbol) &&
            query.first === file &&
            query.second === name
          );
        });
        if (typeNodeIdIsSome(hir.params[p].ty) || !isExpression || found) typeOfParam(checker, file, p);
      }
    }
  }
  const count = Math.min(all.length, range[1]);
  const from = range[0];
  for (let i = from; i < count; i++) {
    const ty = typeOfParameterAskedFor(checker, sig, i);
    if (ty !== TYPE_ID_BLANK) all[i] = all[i].withTy(ty);
  }
}

/**
 * `GetDeclarationOfKind(symbol, kind)`: the getter or setter, whichever `expected` is, that
 * shares a symbol with the accessor `func` in a class, interface, type literal or object
 * literal, once that container's members are resolved.
 */
export function siblingAccessor(self: Checker, file: FileId, func: FnId, expected: FnKind): [FileId, FnId] | null {
  "use inline";
  const accessor = declarationOfAccessor(self, file, func);
  if (accessor === null) return null;
  const declarations = declarationsOfMember(self, file, accessor);
  return getAccessorOfKind(self, declarations, expected);
}

/**
 * `GetDeclarationOfKind(getSymbolOfDeclaration(accessor), kind)` at this moment, while `func`
 * is checked.
 */
export function siblingAccessorAtThisMoment(self: Checker, file: FileId, func: FnId, expected: FnKind): [FileId, FnId] | null {
  "use inline";
  const accessor = declarationOfAccessor(self, file, func);
  if (accessor === null) return null;
  const declarations = declarationsOfSymbolOfCheckedDeclaration(self, file, accessor);
  return getAccessorOfKind(self, declarations, expected);
}

function declarationOfAccessor(self: Checker, file: FileId, func: FnId): Decl | null {
  const bound = checkerBound(self, file);
  const owner = bound.fns[func].owner;
  if (owner.kind === FnOwnerKind.Member) return { kind: DeclKind.Member, value: owner.value };
  if (owner.kind === FnOwnerKind.Expr) {
    const parentOfExpr = bound.parentOfExpr(owner.value);
    if (parentOfExpr.kind === ParentKind.Prop) return { kind: DeclKind.Property, value: parentOfExpr.value };
    return null;
  }
  return null;
}

function getAccessorOfKind(self: Checker, declarations: List<[FileId, Decl]>, expected: FnKind): [FileId, FnId] | null {
  let found: [u32, u32] | null = null;
  for (const [of, declaration] of listDeref<[FileId, Decl]>(declarations)) {
    const hir = checkerHir(self, of);
    let other: FnId;
    if (declaration.kind === DeclKind.Member) {
      const m = declaration.value;
      other = hir.members[m].func;
    } else {
      if (declaration.kind === DeclKind.Property && exprIdIsSome(hir.props[declaration.value].value)) {
        const p = declaration.value;
        const kind = hir.exprs[hir.props[p].value].kind;
        if (kind.kind === ExprKindTag.Fn) other = kind.value;
        else other = FN_ID_NONE;
      } else {
        other = FN_ID_NONE;
      }
    }
    if (fnIdIsSome(other) && hir.fns[other].kind === expected) {
      found = [of, other];
      break;
    }
  }
  return found;
}

/**
 * The return type of `func` as declared or as inferred from its body, in terms of the type
 * parameters in scope.
 */
export function returnTypeOfFn(self: Checker, file: FileId, func: FnId): TypeId {
  "use inline";
  const get2 = self.p.fnReturnTypes.get(self.task, [file, func]);
  if (get2 !== null) {
    const known = get2[0];
    return known;
  }
  return resolveReturnTypeOfFn(self, file, func);
}

function resolveReturnTypeOfFn(self: Checker, file: FileId, func: FnId): TypeId {
  "use noinline";
  for (;;) {
    const ty = resolveReturnTypeOfFnOnce(self, file, func);
    if (self.unwindTo !== self.stack.length || !retryTooDeepQuery(self, { kind: QueryKind.Return, first: file, second: func })) return ty;
    const get2 = self.p.fnReturnTypes.get(self.task, [file, func]);
    if (get2 !== null) {
      const known = get2[0];
      return known;
    }
  }
}

/** Inlined. See `resolveTypeOfSymbolOnce`. */
function resolveReturnTypeOfFnOnce(self: Checker, file: FileId, func: FnId): TypeId {
  "use inline";
  if (prepareQueryForFn(self, file, func)) {
    const get2 = self.p.fnReturnTypes.get(self.task, [file, func]);
    if (get2 !== null) {
      const known = get2[0];
      return known;
    }
  }
  // tsgo has the signature of a function expression from `checkFunctionExpressionOrObjectLiteralMethod`.
  if (
    typeNodeIdIsNone(checkerHir(self, file).fns[func].ret) &&
    !(
      self.functionWithoutParameterTypes !== null &&
      self.functionWithoutParameterTypes[0] === file &&
      self.functionWithoutParameterTypes[1] === func
    )
  ) {
    const e = takesContext(self, file, func);
    if (e !== null) {
      contextuallyCheckFunctionExpressionOrObjectLiteralMethod(self, file, e, func, 0);
      const get2 = self.p.fnReturnTypes.get(self.task, [file, func]);
      if (get2 !== null) {
        const known = get2[0];
        return known;
      }
    }
  }
  const raw = provisional(self, { kind: QueryKind.Return, first: file, second: func });
  if (raw !== null) return int(raw & 0xffffffffn);
  if (!enter(self, { kind: QueryKind.Return, first: file, second: func })) {
    // `getReturnTypeOfSignature`
    if (self.foundCycle) return TYPE_ID_ERROR;
    return TYPE_ID_BLANK;
  }
  const ty = returnTypeOfFnUncached(self, file, func, 0);
  const closedACycle: QueryFrame | null =
    self.frames.length > 0 && self.frames.room[self.frames.length - 1].circular ? self.frames.room[self.frames.length - 1] : null;
  const closedACycle2: u64 | null = closedACycle !== null ? closedACycle.serial : null;
  const left = leave(self, { kind: QueryKind.Return, first: file, second: func });
  if (closedACycle2 !== null && checkerHir(self, file).isJs)
    keepTypesFoundInCycle(self, file, func, ty, closedACycle2, left instanceof ThrownTaskOpen);
  if (self.leftACycle) return storeCircularReturnType(self, file, func);
  // `getReturnTypeOfSignature`: `sig.resolvedReturnType` is assigned only if it's nil, and
  // the caller gets that value.
  const get2 = self.p.fnReturnTypes.get(self.task, [file, func]);
  if (get2 !== null) {
    const known = get2[0];
    return known;
  }
  const ty2 = self.returnTypesAssignedWithin.rows.keys.length === 0 ? ty : (returnTypeAssignedWithin(self, file, func) ?? ty);
  if (!(left instanceof ThrownTaskOpen)) {
    const stored: Stored = left as u64;
    self.p.fnReturnTypes.insert(self.task, [file, func], [ty2, false], stored);
    if (isInFlight(self, { kind: QueryKind.Return, first: file, second: func })) {
      keepTypesOfLiteralMembers(self, ty2, stored);
    }
  } else {
    noteReturnTypeAssignedWithin(self, file, func, ty2);
    cacheProvisionally(self, { kind: QueryKind.Return, first: file, second: func }, u64(ty2));
  }
  return ty2;
}

/**
 * True if running `checkExpression` on `node` again would have a different result or effect
 * than the first time, because a reference in it got `errorType` from
 * `getFlowTypeOfReference`, under `flowAnalysisDisabled` or at the depth limit of
 * `getTypeAtFlowNode`, and the flag has since been reset. A reference's type isn't stored, so
 * its flow is walked again. `getResolvedSignature` stores its result, and the check of a
 * function or class is deferred.
 */
function hasReferenceWithoutFlowType(self: Checker, file: FileId, node: Node): boolean {
  if (self.flowAnalysisDisabled.all().includes(file) || !checkerBound(self, file).canReachFlowDepthLimit()) return false;
  const hir = checkerHir(self, file);
  const kind = hir.withKind(node);
  if (
    kindIsFunctionLike(kind) ||
    kindIsClassLike(kind) ||
    kind === Kind.CallExpression ||
    kind === Kind.NewExpression ||
    kind === Kind.TaggedTemplateExpression
  )
    return false;
  if (kindIsAccessExpression(kind) || holdsFor(kind as Kind, kind2 => kind2 === Kind.Identifier || kind2 === Kind.ThisKeyword)) {
    const data = hir.data(node);
    if (data.kind === NodeDataKind.Expr && cachedTypeOfExpr(self, file, data.value) === TYPE_ID_ERROR) return true;
  }
  const children = pinned(new Vec<u32>(64));
  hir.forEachChild(node, child => {
    children.push(child);
    return false;
  });
  return children.all().some(x => hasReferenceWithoutFlowType(self, file, x));
}

/** `getReturnTypeFromAnnotation`, then `getReturnTypeFromBody`. It doesn't push a resolution or cache anything. */
export function returnTypeOfFnUncached(self: Checker, file: FileId, func: FnId, checkMode: CheckMode): TypeId {
  const checkMode2 = checkMode & (~CHECK_MODE_SKIP_GENERIC_FUNCTIONS & 255);
  const hir = checkerHir(self, file);
  const f = hir.fns[func];
  const ty = returnTypeFromAnnotation(self, file, func);
  if (ty !== null) return ty;
  const kind = f.kind;
  if (kind === FnKind.StaticBlock) return TYPE_ID_VOID;
  if (kind === FnKind.Constructor || kind === FnKind.ConstructSignature || kind === FnKind.ConstructorType) return TYPE_ID_ANY;
  // `getReturnTypeOfSignature`: `NodeIsMissing(body)`, a block whose `{` is missing.
  if ((f.flags & FLAGS_MISSING_BODY) !== 0) return TYPE_ID_ANY;
  const isAsync = (f.flags & FLAGS_ASYNC) !== 0;
  const isGenerator = (f.flags & FLAGS_GENERATOR) !== 0;
  const info = checkerBound(self, file).fns[func];
  const body = f.body;
  let typeId: TypeId;
  switch (body.kind) {
    case FnBodyKind.None:
      // `getReturnTypeOfSignature`
      return TYPE_ID_ANY;
    case FnBodyKind.Expr: {
      const e = body.value;
      const ty = checkExpressionCachedEx(self, file, e, checkMode2);
      const ty2 = regularInConstContext(self, file, e, ty);
      if (isAsync) {
        const errorNode = spanOfSignatureDeclaration(self, file, func);
        const ty = checkAwaitedType(self, ty2, false, errorNode, 1058);
        typeId = unwrapAwaitedType(self, ty);
      } else {
        typeId = ty2;
      }
      break;
    }
    case FnBodyKind.Block: {
      const [types, isNeverReturning]: [Pinned<Vec<TypeId>>, boolean] = checkAndAggregateReturnExpressionTypes(
        self,
        file,
        func,
        checkMode2,
      );
      const returnsPromise = isAsync && !isGenerator;
      if (isNeverReturning) {
        // "For an async function, the return type will not be never, but rather a Promise for never."
        if (returnsPromise) {
          const errorNode = spanOfSignatureDeclaration(self, file, func);
          return createPromiseReturnType(self, errorNode, false, TYPE_ID_NEVER);
        }
        typeId = TYPE_ID_NEVER;
      } else if (types.length === 0) {
        // `undefinedType` if the contextual return type includes `undefined`. A
        // generator that returns nothing returns `void`, regardless of the contextual
        // type.
        const expected = isGenerator ? null : declaredOrContextualReturnType(self, file, func, 0);
        const expected2 = expected !== null ? unwrapReturnType(self, file, func, expected) : null;
        const returned = expected2 !== null && isSomeTypeOfKind(self, expected2, UNDEFINED) ? TYPE_ID_UNDEFINED : TYPE_ID_VOID;
        if (returnsPromise) {
          const errorNode = spanOfSignatureDeclaration(self, file, func);
          return createPromiseReturnType(self, errorNode, false, returned);
        }
        typeId = returned;
      } else {
        typeId = unionReduced(self, types.all());
      }
      break;
    }
  }
  let ret: TypeId = typeId;
  if (!isGenerator) {
    reportErrorsFromWideningOfFunction(self, file, func, ret, WideningKind.FunctionReturn);
    // `getWidenedLiteralLikeTypeForContextualReturnTypeIfNeeded`
    if (isUnit(self, ret)) {
      let contextual: TypeId | null = isOwnContextualSignature(self, file, func) ? ret : returnTypeOfContextualSignature(self, file, func);
      if (isAsync) {
        // `GetPromisedTypeOfPromise`
        contextual = contextual !== null ? thenableValue(self, contextual) : null;
      }
      ret = widenLiteralForContext(self, ret, contextual);
    }
    ret = getWidenedType(self, ret);
    // A function that returns nothing where `undefined` is expected has `undefined` too.
    if (ret !== TYPE_ID_UNDEFINED) {
      const any_ = implicitAnyInNonStrictFile(self, file, ret);
      if (any_ !== null) ret = any_;
    }
    if (isAsync) return promiseOf(self, ret);
    return ret;
  }
  // `checkAndAggregateYieldOperandTypes`
  const yields = pinned(new Vec<u32>());
  const nexts = pinned(new Vec<u32>());
  const yieldsListed = pinned(HashSet.default2<TypeId, typeof OfTypesTypeId>(OfTypesTypeId));
  const nextsListed = pinned(HashSet.default2<TypeId, typeof OfTypesTypeId>(OfTypesTypeId));
  const range = info.yields.range();
  const all = checkerBound(self, file).ids;
  const [from, to] = range;
  for (let i = from; i < to; i++) {
    const e = exprIdFrom(all[i]);
    const kind = hir.exprs[e].kind;
    if (kind.kind !== ExprKindTag.Yield) continue;
    const { value, star } = kind;
    if (isYieldInParameter(self, file, e)) continue;
    let operand: TypeId;
    if (exprIdIsNone(value)) {
      operand = undefinedWidening(self);
    } else {
      // FOR SPEED: `checkExpressionEx` stores nothing. It leaves `flowLoopStack` unchanged, so the return
      // type being resolved doesn't hide any loop from the operand.
      const isResolving =
        self.stack.length > 0 && equalsQuery(self.stack.room[self.stack.length - 1], { kind: QueryKind.Return, first: file, second: func });
      if (isResolving) {
        const resolutions = self.resolutionsBelow(self.stack.length);
        self.quickInitializers.push(resolutions);
      }
      let ty: TypeId = checkExpressionCachedEx(self, file, value, checkMode2);
      if (hasReferenceWithoutFlowType(self, file, hir.node<ExprId>(value, exprIdToNode)))
        ty = checkExpressionUncached(self, file, value, checkMode2);
      if (isResolving) self.popQuickInitializer();
      operand = regularInConstContext(self, file, value, ty);
    }
    const yielded = getYieldedTypeOfYieldExpression(self, file, e, operand, TYPE_ID_ANY, isAsync);
    if (yielded !== null && !isListed(yields.all(), yieldsListed, yielded)) yields.push(yielded);
    // The next type: the contextual types of the `yield` expressions.
    let next: TypeId | null;
    if (star) {
      const usage = iterationUseYieldStar(isAsync);
      const errorNode = exprIdIsSome(value) ? spanOfParenthesizedExpr(self, file, value) : null;
      next = iterableTypes(self, operand, usage, errorNode).n;
    } else {
      next = contextualType(self, file, e, 0);
    }
    if (next !== null) {
      if (!isListed(nexts.all(), nextsListed, next)) nexts.push(next);
    }
  }
  let yielded: TypeId = unionReduced(self, yields.all());
  let next: TypeId | null = nexts.length === 0 ? null : intersection(self, nexts.all());
  const wideningKinds: Lasting<[u32 | null, WideningKind][]> = [
    [yielded, WideningKind.GeneratorYield],
    [ret, WideningKind.FunctionReturn],
    [next, WideningKind.GeneratorNext],
  ];
  for (const [ty, kind] of wideningKinds) if (ty !== null) reportErrorsFromWideningOfFunction(self, file, func, ty, kind);
  // `getWidenedLiteralLikeTypeForContextualIterationTypeIfNeeded`: only a unit type is
  // widened, and only where no literal type is expected. A union of literals is preserved.
  if (isUnit(self, ret) || isUnit(self, yielded) || isSomeAnd(next, typeId => isUnit(self, typeId))) {
    // `getIterationTypeOfGeneratorFunctionReturnType`: `any` provides no information.
    // `contextualSignature == getSignatureFromDeclaration(fn)`: nothing is expected of a generator.
    const expected = isOwnContextualSignature(self, file, func) ? null : returnTypeOfContextualSignature(self, file, func);
    const expected2 = expected !== null && !hasAnyFlag(self, expected) ? expected : null;
    const expected3: IterationTypes | null = expected2 !== null ? iterationTypes(self, expected2, isAsync) : null;
    if (isUnit(self, yielded)) yielded = widenLiteralForContext(self, yielded, expected3 !== null ? expected3.yielded : null);
    if (isUnit(self, ret)) ret = widenLiteralForContext(self, ret, expected3 !== null ? expected3.returned : null);
    if (next !== null && isUnit(self, next)) next = widenLiteralForContext(self, next, expected3 !== null ? expected3.next : null);
  }
  // `getWidenedType`
  const yielded2 = getWidenedType(self, yielded);
  const ret2 = getWidenedType(self, ret);
  let next3: TypeId;
  if (next !== null) {
    next3 = getWidenedType(self, next);
  } else {
    // `getContextualIterationType`, for which `any` provides no contextual type either.
    const ty = declaredOrContextualReturnType(self, file, func, 0);
    const expected = ty !== null && !hasAnyFlag(self, ty) ? ty : null;
    const iterationTypes2 = expected !== null ? iterationTypes(self, expected, isAsync) : null;
    next3 = iterationTypes2 !== null ? iterationTypes2.next : TYPE_ID_UNKNOWN;
  }
  return generatorOf(self, yielded2, ret2, next3, isAsync);
}

/**
 * True if the `yield` `e` is in a parameter of its function. `forEachYieldExpression` only
 * visits the body.
 */
function isYieldInParameter(self: Checker, file: FileId, e: ExprId): boolean {
  const hir = checkerHir(self, file);
  const enclosing = hir.findAncestor(
    hir.node<ExprId>(e, exprIdToNode),
    n => hir.withKind(n) === Kind.Parameter || kindIsFunctionLike(hir.withKind(n)),
  );
  return hir.withKind(enclosing) === Kind.Parameter;
}

/**
 * `ty` is the type of `e`, which is returned or yielded. Applies `getRegularTypeOfLiteralType` to it if
 * `isConstContext(e)`.
 */
function regularInConstContext(self: Checker, file: FileId, e: ExprId, ty: TypeId): TypeId {
  if (!someType(self, ty, (c, m) => isFreshLiteral(c, m))) return ty;
  if (isValidConstAssertionArgument(self, file, e) && isConstContext(self, file, e)) return regular(self, ty);
  return ty;
}

/**
 * The return type of the contextual signature of `func`, which determines whether a literal it
 * returns is preserved (`getReturnTypeFromBody`). An immediately invoked function has no
 * contextual signature.
 */
function returnTypeOfContextualSignature(self: Checker, file: FileId, func: FnId): TypeId | null {
  const owner = takesContext(self, file, func);
  if (owner === null) return null;
  const sig = contextualSignature(self, file, func);
  if (sig === null) return null;
  const returned = sigReturn(self, sig);
  return instantiateContextualType(self, returned, file, owner, 0);
}

/**
 * `checkAndAggregateReturnExpressionTypes`: the types of the returned expressions, and whether
 * the function never returns.
 */
function checkAndAggregateReturnExpressionTypes(
  self: Checker,
  file: FileId,
  func: FnId,
  checkMode: CheckMode,
): [Pinned<Vec<TypeId>>, boolean] {
  const hir = checkerHir(self, file);
  const f = hir.fns[func];
  const info = checkerBound(self, file).fns[func];
  const isAsync = (f.flags & FLAGS_ASYNC) !== 0;
  const aggregatedTypes = pinned(new Vec<u32>(64));
  const listed = pinned(HashSet.default2<TypeId, typeof OfTypesTypeId>(OfTypesTypeId));
  // `functionHasImplicitReturn`
  let hasReturnWithNoExpression: boolean = info.end !== UNREACHABLE && self.isReachable(file, info.end);
  let hasReturnOfTypeNever: boolean = false;
  const range = info.returns.range();
  const all = checkerBound(self, file).ids;
  const [from, to] = range;
  for (let i = from; i < to; i++) {
    const stmt = stmtIdFrom(all[i]);
    const kind = hir.stmts[stmt].kind;
    if (kind.kind !== StmtKindTag.Return) continue;
    const expr = kind.value;
    if (exprIdIsNone(expr)) {
      hasReturnWithNoExpression = true;
      continue;
    }
    // "`return await` is also safe to unwrap here"
    const kind2 = hir.exprs[expr].kind;
    const expr2 = kind2.kind === ExprKindTag.Await && isAsync ? kind2.value : expr;
    if (isRecursiveCall(self, file, func, expr2)) {
      hasReturnOfTypeNever = true;
      continue;
    }
    let ty: TypeId = checkExpressionCachedEx(self, file, expr2, checkMode);
    if (isAsync) {
      const errorNode = spanOfSignatureDeclaration(self, file, func);
      ty = checkAwaitedType(self, ty, false, errorNode, 1058);
      ty = unwrapAwaitedType(self, ty);
    }
    if (typeIdIsNever(ty)) hasReturnOfTypeNever = true;
    ty = regularInConstContext(self, file, expr2, ty);
    if (!isListed(aggregatedTypes.all(), listed, ty)) aggregatedTypes.push(ty);
  }
  // `mayReturnNever`
  const kind = f.kind;
  const mayReturnNever =
    kind === FnKind.Expr || kind === FnKind.Arrow || (f.kind === FnKind.Method && info.owner.kind === FnOwnerKind.Expr);
  if (aggregatedTypes.length === 0 && !hasReturnWithNoExpression && (hasReturnOfTypeNever || mayReturnNever))
    return [aggregatedTypes, true];
  if (
    self.p.files.options.strictNullChecks &&
    aggregatedTypes.length !== 0 &&
    hasReturnWithNoExpression &&
    !aggregatedTypes.all().includes(TYPE_ID_UNDEFINED)
  )
    aggregatedTypes.push(TYPE_ID_UNDEFINED);
  return [aggregatedTypes, false];
}

/**
 * `checkAndAggregateReturnExpressionTypes`: "Bare calls to this same function don't contribute
 * to inference". `checkExpressionCached(expr.Expression())` runs for any callee that is an
 * identifier, outside `getResolvedSignature`, which resets the resolution stack, so a
 * resolution in progress that the callee re-enters is a cycle.
 */
function isRecursiveCall(self: Checker, file: FileId, func: FnId, e: ExprId): boolean {
  const hir = checkerHir(self, file);
  const kind = hir.exprs[e].kind;
  if (kind.kind !== ExprKindTag.Call) return false;
  const call = kind.value;
  const callee = hir.calls[call].callee;
  if (hir.exprs[callee].kind.kind !== ExprKindTag.Ident || isParenthesized(hir, callee)) return false;
  const ty = checkExpressionCachedEx(self, file, callee, 0);
  if (!isTypeOfFunctionSymbol(self, ty, file, func)) return false;
  const kind2 = hir.fns[func].kind;
  return (
    !(kind2 === FnKind.Expr || kind2 === FnKind.Arrow) ||
    holdsFor(pinned(self.referenceOf(file, callee)), reference => self.isConstantReference(reference))
  );
}

/** `ty.symbol == getMergedSymbol(fn.Symbol())` */
function isTypeOfFunctionSymbol(self: Checker, ty: TypeId, file: FileId, func: FnId): boolean {
  const tyData = check_Data(self, ty);
  if (tyData.it.kind === TypeDataKind.Anon && tyData.it.origin.kind === OriginKind.Function) {
    const symbol = tyData.it.origin.value;
    const own = checkerBound(self, file).fnSymbol[func];
    return symbolIdIsSome(own) && symbol.equals(self.files.sym(file, own));
  }
  if (tyData.it.kind === TypeDataKind.Fns) {
    const decls = tyData.it.decls;
    if (decls.some(other => other[0] === file && other[1] === func)) return true;
    // The implementation of an overloaded method isn't in `decls`.
    const owner = checkerBound(self, file).fns[func].owner;
    const all = decls;
    if (!(owner.kind === FnOwnerKind.Member && all.length > 0)) return false;
    const member = owner.value;
    const firstFile = all[0][0];
    const first = all[0][1];
    const owner2 = checkerBound(self, firstFile).fns[first].owner;
    if (owner2.kind !== FnOwnerKind.Member) return false;
    const first2 = owner2.value;
    return symbolOfMember(self, file, member).equals(symbolOfMember(self, firstFile, first2));
  }
  return false;
}

/**
 * True if `links.resolvedType` of `module.exports` or of the element of a pattern is assigned `ty`, which depends on
 * queries in progress.
 */
function isAssignedInCycle(self: Checker, declaration: [FileId, Decl] | null, ty: TypeId): boolean {
  "use cold";
  let holds: boolean = ty !== TYPE_ID_BLANK;
  if (holds) {
    if (declaration !== null && declaration[1].kind === DeclKind.ModuleExports) {
      holds = true;
    } else if (declaration !== null && (declaration[1].kind === DeclKind.Var || declaration[1].kind === DeclKind.Param)) {
      const file = declaration[0];
      const pat = getValueOfDecl(declaration[1]);
      const x = checkerBound(self, file).patParent[pat];
      if (x.kind === PatParentKind.Prop || x.kind === PatParentKind.Elem) {
        holds = true;
      } else {
        holds = false;
      }
    } else {
      holds = false;
    }
  }
  return holds;
}

/**
 * `getWidenedLiteralLikeTypeForContextualType`: a literal type is preserved where a literal
 * type is expected.
 */
export function widenLiteralForContext(self: Checker, ty: TypeId, contextual: TypeId | null): TypeId {
  // The regular literal type from here on, so it isn't widened later.
  if (contextual !== null && isLiteralContext(self, ty, contextual)) return regular(self, ty);
  const ty2 = widenLiteral(self, ty);
  // `getWidenedUniqueESSymbolType`
  if (!isSomeTypeOfKind(self, ty2, UNIQUE_ES_SYMBOL)) return ty2;
  return mapType(self, ty2, (c, m) => {
    if (check_Data(c, m).it.kind === TypeDataKind.UniqueSymbol) return TYPE_ID_SYMBOL;
    return m;
  });
}

/**
 * Call after `leave` for the return type `ty` of a function in a JavaScript file, if a cycle closed there. The expressions
 * that it returns are checked once, in the cycle. `serial` is that of its frame, and `isOpen` is true if `leave` returned
 * `Err`.
 */
function keepTypesFoundInCycle(self: Checker, file: FileId, func: FnId, ty: TypeId, serial: u64, isOpen: boolean): void {
  "use cold";
  // As in `cycleResult`.
  self.task.stopWritingImmediately();
  if (isInFlight(self, { kind: QueryKind.Return, first: file, second: func }) || self.checkedForPredicates.remove_2([file, func])) {
    // They're checked once more: in the resolution around it, which overwrites `links.resolvedType`, or here after
    // the cycle, with the types that `getTypePredicateFromBody` found.
    pinned(takeCachedInCycle(self, file, serial));
    return;
  }
  cacheTypesOfExprsInCycle(self, file, serial);
  // `popTypeResolution` has popped one of the `staleResolutions`, so it isn't circular.
  if (isOpen && !self.leftACycle && ty !== TYPE_ID_BLANK) {
    const stored: Stored | null = storedInCycle(self);
    if (stored !== null) {
      const ty2 = returnTypeAssignedWithin(self, file, func) ?? ty;
      self.p.fnReturnTypes.insert(self.task, [file, func], [ty2, false], stored);
    }
  }
}

/**
 * `isLiteralOfContextualType`: true if `contextual` accepts the literal type `candidate`, as
 * opposed to its base type only.
 */
export function isLiteralContext(self: Checker, candidate: TypeId, contextual: TypeId): boolean {
  // If `contextual` has no type variable, no constraint is needed and only the kind of each constituent matters.
  const kinds = checkerTypes(self).memberFlags(contextual);
  if ((kinds & INSTANTIABLE_NON_PRIMITIVE) !== 0) return isLiteralContextSlow(self, candidate, contextual);
  const candidates = checkerTypes(self).memberFlags(candidate);
  const acceptsStringLiterals = STRING_LITERAL | TEMPLATE_LITERAL | STRING_MAPPING | INDEX;
  const others = NUMBER_LITERAL | BIGINT_LITERAL | BOOLEAN_LITERAL | UNIQUE_ES_SYMBOL;
  return ((kinds & acceptsStringLiterals) !== 0 && (candidates & STRING_LITERAL) !== 0) || (kinds & candidates & others) !== 0;
}

/** `isLiteralContext`, computed by walking the constituents. */
function isLiteralContextSlow(self: Checker, candidate: TypeId, contextual: TypeId): boolean {
  const contextualData = check_Data(self, contextual);
  if (contextualData.it.kind === TypeDataKind.Union || contextualData.it.kind === TypeDataKind.Intersection) {
    const parts = contextualData.it.value;
    return parts.some(x => isLiteralContext(self, candidate, x));
  }
  // `TypeFlagsInstantiableNonPrimitive`: the caller found it, and `contextual` has no constituents.
  // A type parameter constrained to a primitive requests the literal type, even if the
  // constraint is `string & {}`.
  const constraint = baseConstraint(self, contextual);
  return (
    (maybeTypeOfKind(self, constraint, STRING) && maybeTypeOfKind(self, candidate, STRING_LITERAL)) ||
    (maybeTypeOfKind(self, constraint, NUMBER) && maybeTypeOfKind(self, candidate, NUMBER_LITERAL)) ||
    (maybeTypeOfKind(self, constraint, BIGINT) && maybeTypeOfKind(self, candidate, BIGINT_LITERAL)) ||
    (maybeTypeOfKind(self, constraint, ES_SYMBOL) && maybeTypeOfKind(self, candidate, UNIQUE_ES_SYMBOL)) ||
    (!isDeferred(self, constraint) && isLiteralContext(self, candidate, constraint))
  );
}

/**
 * Call when a resolution of the return type of `func` ends that depends on queries in progress. If another one encloses it,
 * the type that it has assigned is the one that stays.
 */
function noteReturnTypeAssignedWithin(self: Checker, file: FileId, func: FnId, ty: TypeId): void {
  "use cold";
  let holds: boolean = ty !== TYPE_ID_BLANK && isInFlight(self, { kind: QueryKind.Return, first: file, second: func });
  if (holds) {
    holds = !self.returnTypesAssignedWithin.has([file, func]);
  }
  if (holds) {
    const stored: Stored | null = storedInCycle(self);
    if (stored !== null) {
      self.returnTypesAssignedWithin.insert([file, func], ty);
      keepTypesOfLiteralMembers(self, ty, stored);
    }
  }
}

/**
 * Call when a nested resolution of a return type has assigned `ty`. If it's an object literal, its members keep the types
 * that they have, whatever the visits around it compute.
 */
function keepTypesOfLiteralMembers(self: Checker, ty: TypeId, stored: Stored): void {
  "use cold";
  const tyData = check_Data(self, ty);
  if (!(
    tyData.it.kind === TypeDataKind.Anon &&
    (tyData.it.origin.kind === OriginKind.ObjectLiteral || tyData.it.origin.kind === OriginKind.WidenedLiteral)
  ))
    return;
  const { first: file, second: e } = tyData.it.origin;
  const hir = checkerHir(self, file);
  const kind = hir.exprs[e].kind;
  if (kind.kind !== ExprKindTag.Object) return;
  const members = kind.value;
  const from = members.start;
  const end = (members.start + members.len) >>> 0;
  for (let i = from; i < end; i++) {
    const member = propIdFrom(i);
    const known = self.p.literalPropTypes.get(self.task, [file, member]);
    const provisional: Provisional | null = self.provisional.get({ kind: QueryKind.LiteralProp, first: file, second: member });
    const ty: TypeId | null = known ?? (provisional !== null ? int(provisional.raw & 0xffffffffn) : null);
    if (ty === null) continue;
    if (self.literalMembersAssignedWithin.insert([file, member])) {
      self.p.literalPropTypes.insert(self.task, [file, member], ty, stored);
      keepTypesOfLiteralMembers(self, ty, stored);
    }
  }
}

/** `X`, if `ty` is an `Awaited<X>` that is deferred because `X` is generic. */
export function awaitedArgument(self: Checker, ty: TypeId): TypeId | null {
  const tyData = check_Data(self, ty);
  if (tyData.it.kind !== TypeDataKind.Cond) return null;
  const { file, node, mapper } = tyData.it;
  // `getGlobalAwaitedSymbolOrNil`
  const alias = getGlobalTypeAliasSymbol(self, Awaited, 1, false);
  if (alias === null) return null;
  if (alias.file !== file) return null;
  const all = self.files.symbol(alias).decls;
  if (all.length === 0) return null;
  const x = all[0];
  if (x.kind !== DeclKind.Alias) return null;
  const a = x.value;
  const hir = checkerHir(self, file);
  if (hir.aliases[a].ty !== node) return null;
  const self2 = hir.aliases[a].typeParams;
  const fromStart = self2.start;
  const end = (self2.start + self2.len) >>> 0;
  if (fromStart >= end) return null;
  const param = typeParam(self, file, typeParamIdFrom(fromStart));
  return instantiate(self, param, mapper);
}

/** `unwrapAwaitedType` */
export function unwrapAwaitedType(self: Checker, ty: TypeId): TypeId {
  "use inline";
  return mapType(self, ty, (c, m) => awaitedArgument(c, m) ?? m);
}

/** Returns the type that a nested resolution of the return type of `func` has assigned. */
function returnTypeAssignedWithin(self: Checker, file: FileId, func: FnId): TypeId | null {
  "use cold";
  if (isInFlight(self, { kind: QueryKind.Return, first: file, second: func })) {
    return self.returnTypesAssignedWithin.get([file, func]);
  }
  const x = self.returnTypesAssignedWithin.find([file, func]);
  return x !== null ? self.returnTypesAssignedWithin.rows.remove(x) : null;
}

/**
 * `checkAwaitedType`: the type of `await` applied to a value of type `ty`. `message` is the
 * error reported at `errorNode` for a type that has a callable `then` and isn't a promise.
 */
export function checkAwaitedType(self: Checker, ty: TypeId, withAlias: boolean, errorNode: [FileId, u32, u32], message: u32): TypeId {
  "use inline";
  const error: [[FileId, u32, u32], u32] | null = [errorNode, message];
  const awaited = withAlias ? awaitedTypeEx(self, ty, error) : awaitedNoAliasEx(self, ty, error);
  return awaited ?? TYPE_ID_ERROR;
}

export function storeCircularReturnType(self: Checker, file: FileId, func: FnId): TypeId {
  "use cold";
  const stored = cycleResult(self);
  // `sig.resolvedReturnType` is assigned only if it's nil.
  const x = self.returnTypesAssignedWithin.find([file, func]);
  const assigned = x !== null ? self.returnTypesAssignedWithin.rows.remove(x) : null;
  // Overwrites the value of an inner evaluation above a `resolutionStart` barrier, if one was stored.
  const ty = assigned ?? TYPE_ID_ANY;
  self.p.fnReturnTypes.rewrite(self.task, [file, func], [ty, true], stored);
  reportCircularReturnType(self, { kind: QueryKind.Return, first: file, second: func }, file, func);
  return ty;
}

/** The same, without reporting. */
export function awaited(self: Checker, ty: TypeId): TypeId {
  return awaitedOrNone(self, ty) ?? TYPE_ID_ERROR;
}

/** `getAwaitedType`. `null` if awaiting `ty` is an error. */
export function awaitedOrNone(self: Checker, ty: TypeId): TypeId | null {
  return awaitedTypeEx(self, ty, null);
}

/** `getAwaitedTypeEx`. `error` is `errorNode` and `diagnosticMessage`. */
function awaitedTypeEx(self: Checker, ty: TypeId, error: [[FileId, u32, u32], u32] | null): TypeId | null {
  const awaited = awaitedNoAliasEx(self, ty, error);
  if (awaited === null) return null;
  // `createAwaitedTypeIfNeeded`, applied to the whole: `T | U` is `Awaited<T | U>` if either
  // may turn out to be a promise.
  if (isAwaitedTypeNeeded(self, awaited)) {
    // `getGlobalAwaitedSymbol`
    const alias = getGlobalTypeAliasSymbol(self, Awaited, 1, true);
    if (alias === null) return awaited;
    // `Awaited<T | U>` is enough for `Awaited<Awaited<T> | U>`.
    const unwrapped = unwrapAwaitedType(self, awaited);
    return typeReference(self, alias, [unwrapped]);
  }
  return awaited;
}

/**
 * `getAwaitedTypeNoAlias`: the same, but a type that may turn out to be a promise is left as
 * is, not wrapped in `Awaited`.
 */
export function awaitedNoAlias(self: Checker, ty: TypeId): TypeId | null {
  return awaitedNoAliasEx(self, ty, null);
}

/** `getAwaitedTypeNoAliasEx` */
function awaitedNoAliasEx(self: Checker, ty: TypeId, error: [[FileId, u32, u32], u32] | null): TypeId | null {
  if (isAny(self, ty) || isPrimitive(self, ty) || awaitedArgument(self, ty) !== null) return ty;
  if (hasTypeVariables(self, ty) || !isNoTypeResolutionInProgress(self)) return awaitedNoAliasUncached(self, ty, error);
  // `c.cachedTypes[key]`, which never contains nil. A caller that finds a result reports
  // nothing, not even what the first caller found in a member of a union. The requests for
  // the members of a union and for a promised type go through it like any other.
  const cached = self.p.awaitedTypes.lookUp(self.task, ty);
  if (cached !== undefined && (cached !== null || error === null)) return cached;
  const union = isUnion(self, ty);
  const error2: [[FileId, u32, u32], u32] | null = error !== null && (!union || !wasUnionAwaited(self, ty)) ? error : null;
  const scope = beginScope(self);
  const reported = self.reported.length;
  const lostBefore = self.unionsWithLostMembers;
  const awaited = awaitedNoAliasUncached(self, ty, error2);
  const hasLostMembers = self.unionsWithLostMembers !== lostBefore;
  const stored = endScopeByCounters(self, scope);
  if (!(stored instanceof ThrownTaskOpen)) {
    if (
      cached === undefined &&
      (awaited !== null || self.awaiting.length === 0) &&
      self.inferenceContexts.length === 0 &&
      self.provisional.rows.keys.length === 0 &&
      !self.relationTooComplex &&
      self.reliability === 0 &&
      !(self.reported.length > reported && self.frames.length > 0 && self.frames.room[self.frames.length - 1].marks.dropsReported)
    ) {
      // A missing result can be caused by `awaitedTypeStack`. If that's empty it's cached,
      // for a caller that doesn't report.
      // A result that depends on one of these isn't cacheable, and `nonCacheableMark` doesn't always show it.
      // It's set for the current caller, every time.
      // A frame that drops its diagnostics reports them when it is evaluated again.
      if (!hasLostMembers || FollowIsBound<TypeId>(ty, self.task.own, followIsBoundToUnimportedFile_TypesTypeId2)) {
        self.p.awaitedTypes.insert(self.task, ty, awaited, stored);
      } else if (union) {
        const file = self.task.file;
        if (file !== null) {
          const rank = self.p.files.rankOfFile(file);
          self.unionsAwaited.findOrInsert(ty, rank);
        }
      }
    }
  }
  return awaited;
}

/**
 * A resolution in progress for a type is silently skipped by any caller that re-enters it.
 * Returns true if there's none, in which case a result computed from a type now is valid at
 * any time.
 */
function isNoTypeResolutionInProgress(self: Checker): boolean {
  if (!(
    self.instantiationDepth === 0 &&
    self.neverInProgress.length === 0 &&
    self.variancesInProgress.length === 0 &&
    self.constraintStack.length === 0 &&
    self.reverseMappedSourceStack.length === 0
  ))
    return false;
  const all = self.stack.all();
  let found: boolean = true;
  for (const item of all) {
    let holds: boolean;
    switch (item.kind) {
      case QueryKind.Expr:
      case QueryKind.Call:
      case QueryKind.LiteralProp:
      case QueryKind.Pat:
      case QueryKind.ParameterSymbol:
      case QueryKind.Symbol:
      case QueryKind.Return:
      case QueryKind.ReturnOfSignature:
      case QueryKind.ReturnAtFirstLook:
        holds = true;
        break;
      default:
        holds = false;
    }
    if (!holds) {
      found = false;
      break;
    }
  }
  return found;
}

/** `awaitedNoAliasEx` for a `ty` that isn't `any`, a primitive or a deferred `Awaited<T>`. */
function awaitedNoAliasUncached(self: Checker, ty: TypeId, error: [[FileId, u32, u32], u32] | null): TypeId | null {
  if (isUnion(self, ty)) {
    // `type S = string | Promise<S>` never terminates.
    if (self.awaiting.all().includes(ty)) {
      if (error !== null) {
        const errorNode = error[0];
        errorAt(self, errorNode, 1062, []);
      }
      return null;
    }
    self.awaiting.push(ty);
    const parts = check_Parts(self, ty);
    const mapped = pinned(new Vec<u32>(64));
    for (const part of parts) {
      const typeId = awaitedNoAliasEx(self, part, error);
      if (typeId !== null) mapped.push(typeId);
    }
    if (self.awaiting.length > 0) self.awaiting.pop();
    if (mapped.length !== 0 && mapped.length < parts.length) noteUnionWithLostMembers(self, ty, error !== null);
    // `mapType`: a member with no result is omitted, and if none is left there is no
    // result.
    if (isSameList<u32>(mapped.all(), parts, (x, y) => x === y)) return ty;
    if (mapped.length === 0) return null;
    return checkerUnion(self, mapped.all());
  }
  if (isAwaitedTypeNeeded(self, ty)) return ty;
  let thisTypeForError: TypeId | null = null;
  const ref = new Ref<u32 | null>(thisTypeForError);
  const promised = thenableValueEx(self, ty, ref);
  thisTypeForError = ref.value;
  if (promised !== null) {
    // A promise of itself, or of a promise of itself, is never settled.
    if (promised === ty || self.awaiting.all().includes(promised)) {
      if (error !== null) {
        const errorNode = error[0];
        errorAt(self, errorNode, 1062, []);
      }
      return null;
    }
    if (isStackLow(self)) return TYPE_ID_BLANK;
    self.awaiting.push(ty);
    const awaited = awaitedNoAliasEx(self, promised, error);
    if (self.awaiting.length > 0) self.awaiting.pop();
    return awaited;
  }
  // A type that has a callable `then` and isn't a promise would never be settled either.
  if (!isThenable(self, ty)) return ty;
  if (error !== null) {
    const [errorNode, message] = error;
    const chain: Pinned<Reported> | null =
      thisTypeForError !== null
        ? newDiagnostic(self, errorNode, 2684, [
            { kind: ArgKind.Type, value: ty },
            { kind: ArgKind.Type, value: thisTypeForError },
          ])
        : null;
    const diagnostic = pinned(newDiagnosticChain(self, chain, errorNode, message, []));
    addDiagnostic(self, diagnostic);
  }
  return null;
}

/** `isAwaitedTypeNeeded`: true if `ty` is a generic type that may turn out to be a promise. */
function isAwaitedTypeNeeded(self: Checker, ty: TypeId): boolean {
  if (isAny(self, ty) || awaitedArgument(self, ty) !== null || !isGenericObjectType(self, ty)) return false;
  const constraint = baseConstraintOf(self, ty);
  if (constraint !== null) {
    const holds =
      isAny(self, constraint) ||
      constraint === TYPE_ID_UNKNOWN ||
      isEmptyObjectType(self, constraint) ||
      check_Parts(self, constraint).some(x => isThenable(self, x));
    return holds;
  }
  return maybeTypeOfKind(self, ty, TYPE_VARIABLE);
}

/** `allTypesAssignableToKind(getBaseConstraintOrType(ty), TypeFlagsPrimitive | TypeFlagsNever)` */
function isAllPrimitiveOrNever(self: Checker, ty: TypeId): boolean {
  const base = baseConstraintOf(self, ty) ?? ty;
  return (
    typeIdIsNever(base) ||
    everyType(self, base, (c, m) => {
      const data2 = check_Data(c, m);
      if (data2.it.kind === TypeDataKind.Intersection) {
        const parts = data2.it.value;
        // `string & { tag: 1 }` is a string.
        return parts.some(x => isPrimitive(c, x));
      }
      return isPrimitive(c, m);
    })
  );
}

/**
 * `getPropertyOfType`, and `getTypeOfSymbol` of that: the type of the property `name` of `ty`,
 * and whether it's optional.
 */
function declaredProperty(self: Checker, ty: TypeId, name: SemaAtom): [TypeId, boolean] | null {
  const propertyOfType = getPropertyOfType(self, ty, name);
  if (propertyOfType === null) return null;
  const [prop, mapper] = propertyOfType;
  const found = typeOfProp(self, prop, mapper);
  const isOptional = (prop.flags & PROP_FLAGS_OPTIONAL) !== 0;
  return [isOptional ? optionalProperty(self, found) : found, isOptional];
}

/** `getTypeOfFirstParameterOfSignature` */
export function typeOfFirstParameter(self: Checker, sig: SigId): TypeId {
  return typeOfFirstParameterWithFallback(self, sig, TYPE_ID_NEVER);
}

/** `getTypeOfFirstParameterOfSignatureWithFallback` */
export function typeOfFirstParameterWithFallback(self: Checker, sig: SigId, fallbackType: TypeId): TypeId {
  const params = sigParamsWithFirst(self, sig, 1);
  if (listDeref<SigParam>(params).length === 0) return fallbackType;
  return paramTypeAt(self, listDeref(params), 0) ?? TYPE_ID_ANY;
}

/** `isThenableType`: true if `ty` has a callable `then`. */
function isThenable(self: Checker, ty: TypeId): boolean {
  if (isAllPrimitiveOrNever(self, ty)) return false;
  const property = declaredProperty(self, ty, KNOWN_then);
  if (property === null) return false;
  const then = property[0];
  // `TypeFactsNEUndefinedOrNull`
  const then2 = filter(self, then, (c, m) => !isNullish(c, m));
  return listDeref<SigId>(shapeSignatures(self, then2, false)).length !== 0;
}

/**
 * `getPromisedTypeOfPromise`: the parameter type of the callback passed to `ty.then`. `null`
 * if `ty` isn't a promise.
 */
export function thenableValue(self: Checker, ty: TypeId): TypeId | null {
  return thenableValueEx(self, ty, new Ref<u32 | null>(null));
}

/**
 * `getPromisedTypeOfPromiseEx`. `thisTypeForErrorOut` receives the `this` type that a
 * `then` requires, if no `then` accepts `ty` as `this`.
 * (No caller passes an `errorNode`.)
 */
function thenableValueEx(self: Checker, ty: TypeId, thisTypeForErrorOut: Ref<TypeId | null>): TypeId | null {
  if (isAny(self, ty)) return null;
  const args = isGlobalRef(self, ty, KNOWN_Promise, 1);
  if (args !== null) return args.length > 0 ? args[0] : null;
  // A type that isn't an object is never treated as a promise, regardless of its `then`
  // member.
  if (isAllPrimitiveOrNever(self, ty)) return null;
  const property = declaredProperty(self, ty, KNOWN_then);
  if (property === null) return null;
  const then = property[0];
  // `then` is unresolved, so the promised type is unresolved too.
  if (then === TYPE_ID_BLANK) return then;
  if (isAny(self, then)) return null;
  // The call signatures of `then` on `ty`.
  const callbacks = pinned(new Vec<u32>(64));
  let thisTypeForError: TypeId | null = null;
  for (const sig of listDeref<SigId>(shapeSignatures(self, then, false))) {
    const this_ = sigThisType(self, sig);
    if (this_ !== null && this_ !== TYPE_ID_VOID && !isSubtype(self, ty, this_)) {
      thisTypeForError = this_ as u32 | null;
      continue;
    }
    callbacks.push(typeOfFirstParameter(self, sig));
  }
  if (callbacks.length === 0) {
    thisTypeForErrorOut.value = thisTypeForError;
    return null;
  }
  const onFulfilled = checkerUnion(self, callbacks.all());
  // `TypeFactsNEUndefinedOrNull`
  const onFulfilled2 = filter(self, onFulfilled, (c, m) => !isNullish(c, m));
  if (onFulfilled2 === TYPE_ID_BLANK) return onFulfilled2;
  if (isAny(self, onFulfilled2)) return null;
  const values = pinned(new Vec<u32>(64));
  for (const callback of listDeref<SigId>(shapeSignatures(self, onFulfilled2, false))) {
    values.push(typeOfFirstParameter(self, callback));
  }
  if (values.length === 0) return null;
  return unionReduced(self, values.all());
}

/**
 * `checkIteratedTypeOrElementType`: the type that `for (const x of ty)` binds `x` to
 * (`for await` if `isAsync`), and the element type that `...ty` and `yield* ty` produce. A
 * type that isn't iterable, such as `never`, is an error, and the result of an error is `any`.
 */
export function iteratedType(self: Checker, ty: TypeId, isAsync: boolean): TypeId {
  return iteratedTypeIfAny(self, ty, isAsync) ?? TYPE_ID_ANY;
}

/** `checkIteratedTypeOrElementType(IterationUseSpread, ..)` */
export function checkIteratedTypeOfSpread(self: Checker, ty: TypeId, errorNode: [FileId, u32, u32]): TypeId {
  return iteratedTypeOrElementType(self, IterationUse.Spread, ty, TYPE_ID_UNDEFINED, errorNode) ?? TYPE_ID_ANY;
}

/** `checkIteratedTypeOrElementType(IterationUseSpread, ..)` without reporting. */
export function iteratedTypeOfSpread(self: Checker, ty: TypeId): TypeId {
  return iteratedTypeOrElementType(self, IterationUse.Spread, ty, TYPE_ID_UNDEFINED, null) ?? TYPE_ID_ANY;
}

/** `checkIteratedTypeOrElementType(IterationUseDestructuring, ..)` without reporting. */
function iteratedTypeOfDestructuring(self: Checker, ty: TypeId): TypeId {
  return iteratedTypeOrElementType(self, IterationUse.Destructuring, ty, TYPE_ID_UNDEFINED, null) ?? TYPE_ID_ANY;
}

/** `checkIteratedTypeOrElementType(IterationUseDestructuring, .., nil /*errorNode* /)` */
export function iteratedTypeOfDestructuringInFlow(self: Checker, ty: TypeId): TypeId {
  return iteratedTypeOrElementType(self, IterationUse.DestructuringInFlow, ty, TYPE_ID_UNDEFINED, null) ?? TYPE_ID_ANY;
}

/**
 * `getIteratedTypeOrElementType` without reporting. `null` if `ty` isn't iterable. Only
 * `for..of` allows strings (`IterationUseAllowsStringInputFlag`), but callers aren't
 * distinguished here.
 */
export function iteratedTypeIfAny(self: Checker, ty: TypeId, isAsync: boolean): TypeId | null {
  "use inline";
  const usage = isAsync ? IterationUse.ForAwaitOf : IterationUse.ForOf;
  return iteratedTypeOrElementType(self, usage, ty, TYPE_ID_UNDEFINED, null);
}

/**
 * `getIteratedTypeOrElementType`. `sent` is the type that will be passed to `next`. An
 * `errorNode` also implies `checkAssignability`.
 */
export function iteratedTypeOrElementType(
  self: Checker,
  usage: IterationUse,
  ty: TypeId,
  sent: TypeId,
  errorNode: [FileId, u32, u32] | null,
): TypeId | null {
  if (isAny(self, ty)) return ty;
  const allowsAsync = iterationUseAllowsAsync(usage);
  if (typeIdIsNever(ty)) {
    if (errorNode !== null) {
      const isForOf = iterationUseIsForOf(usage);
      const diagnostic = pinned(typeNotIterableError(self, errorNode, ty, allowsAsync, isForOf));
      addDiagnostic(self, diagnostic);
    }
    return null;
  }
  const iterableExists = globalTypeOfArity(self, KNOWN_Iterable, 3) !== null;
  if (iterableExists || allowsAsync) {
    const types = iterableTypes(self, ty, usage, errorNode !== null && iterableExists ? errorNode : null);
    const headMessage = iterationUseCodeForSentType(usage);
    if (errorNode !== null && headMessage !== null) {
      const next = types.n;
      if (next !== null) checkTypeAssignableTo(self, sent, next, errorNode, headMessage);
    }
    if (types.y !== null || iterableExists) return types.y;
  }
  // Without `Iterable`, only strings (where allowed) and array-like types are iterable.
  let arrays: TypeId = ty;
  if (iterationUseIsForOf(usage)) {
    if (isUnion(self, ty)) {
      const members = check_Parts(self, ty);
      const filtered = pinned(new Vec<u32>(64));
      for (const member of members) {
        if (isStringLike(self, member)) continue;
        filtered.push(member);
      }
      if (filtered.length !== members.length) arrays = unionReduced(self, filtered.all());
    } else if (isStringLike(self, ty)) {
      arrays = TYPE_ID_NEVER;
    }
    if (arrays !== ty && typeIdIsNever(arrays)) return TYPE_ID_STRING;
  }
  const hasString = arrays !== ty;
  if (!isArrayLike(self, arrays)) {
    if (errorNode !== null) {
      const allowsStrings = iterationUseIsForOf(usage) && !hasString;
      const [code, maybeMissingAwait]: [u32, boolean] = getIterationDiagnosticDetails(self, usage, ty, allowsStrings);
      // `getAwaitedTypeOfPromise`
      let isMissingAwait = maybeMissingAwait;
      if (isMissingAwait) {
        const promised = thenableValue(self, arrays);
        isMissingAwait = (promised !== null ? awaitedOrNone(self, promised) : null) !== null;
      }
      const args: Arg = { kind: ArgKind.Type, value: arrays };
      errorAndMaybeSuggestAwait(self, errorNode, isMissingAwait, code, [args]);
    }
    return hasString ? TYPE_ID_STRING : null;
  }
  const element = indexTypeOfType(self, arrays, TYPE_ID_NUMBER);
  if (element === null) return null;
  const options = errorNode !== null ? moduleOptions(self, errorNode[0]) : self.p.files.options;
  return !hasString
    ? element
    : isStringLike(self, element) && !options.noUncheckedIndexedAccess
      ? TYPE_ID_STRING
      : unionReduced(self, [element, TYPE_ID_STRING]);
}

/** `getIterationDiagnosticDetails`: the message, and `maybeMissingAwait`. */
function getIterationDiagnosticDetails(self: Checker, usage: IterationUse, inputType: TypeId, allowsStrings: boolean): [u32, boolean] {
  if (iterableTypes(self, inputType, usage, null).y !== null) return [2802, false];
  const it = check_Data(self, inputType).it;
  let isLaterIterable: boolean = false;
  if (it.kind === TypeDataKind.Ref) {
    const target = it.target;
    const symbol2 = check_Atoms(self).bytes(self.files.symbol(target).name);
    if (
      isText(symbol2, "Float32Array") ||
      isText(symbol2, "Float64Array") ||
      isText(symbol2, "Int16Array") ||
      isText(symbol2, "Int32Array") ||
      isText(symbol2, "Int8Array") ||
      isText(symbol2, "NodeList") ||
      isText(symbol2, "Uint16Array") ||
      isText(symbol2, "Uint32Array") ||
      isText(symbol2, "Uint8Array") ||
      isText(symbol2, "Uint8ClampedArray")
    ) {
      isLaterIterable = true;
    }
  }
  // `isES2015OrLaterIterable(inputType.symbol.Name)`
  if (isLaterIterable) return [2802, true];
  if (allowsStrings) return [2495, true];
  return [2461, true];
}

/**
 * `reportTypeNotIterableError`. The diagnostic isn't added yet. `isForOfExpression` means
 * `errorNode` is the iterated expression of a `for..of`.
 */
function typeNotIterableError(
  self: Checker,
  errorNode: [FileId, u32, u32],
  ty: TypeId,
  allowsAsync: boolean,
  isForOfExpression: boolean,
): Reported {
  // `getAwaitedTypeOfPromise`
  const promised = thenableValue(self, ty);
  let suggestsAwait: boolean = (promised !== null ? awaitedOrNone(self, promised) : null) !== null;
  if (!suggestsAwait && !allowsAsync && isForOfExpression && globalTypeOfArity(self, AsyncIterable, 3) !== null) {
    const anyAsyncIterable = globalRef(self, AsyncIterable, TYPE_NOT_ITERABLE_ERROR_TABLE);
    suggestsAwait = isAssignable(self, ty, anyAsyncIterable);
  }
  const code = typeNotIterableCode(allowsAsync);
  const diagnostic = pinned(newDiagnostic(self, errorNode, code, [{ kind: ArgKind.Type, value: ty }]));
  if (suggestsAwait) diagnostic.addRelatedInfo(Reported.bare(errorNode, 2773));
  return diagnostic.moved();
}

/** `checkYieldExpression` */
export function typeOfYield(self: Checker, file: FileId, e: ExprId, value: ExprId, star: boolean): TypeId {
  const func = containingGenerator(self, file, e);
  if (func === null) return TYPE_ID_ANY;
  const isAsync = (checkerHir(self, file).fns[func].flags & FLAGS_ASYNC) !== 0;
  // "There is no point in doing an assignability check if the function has no explicit return type"
  let returnType: TypeId | null = returnTypeFromAnnotation(self, file, func);
  if (returnType !== null && isUnion(self, returnType))
    returnType = filter(self, returnType, (c, t) => checkGeneratorInstantiationAssignabilityToReturnType(c, t, isAsync, null));
  const iterationTypes = returnType !== null ? iterationTypeOfGeneratorFunctionReturnType(self, returnType, isAsync) : Iter3.default();
  const yieldExpressionType = exprIdIsSome(value) ? typeOfExpr(self, file, value) : undefinedWidening(self);
  const yieldedType = getYieldedTypeOfYieldExpression(self, file, e, yieldExpressionType, iterationTypes.n ?? TYPE_ID_ANY, isAsync);
  if (returnType !== null && yieldedType !== null) {
    const errorNode = errorNodeOfYield(self, file, e, value);
    checkTypeAssignableToAndOptionallyElaborate(
      self,
      yieldedType,
      iterationTypes.y ?? TYPE_ID_ANY,
      errorNode,
      exprIdIsSome(value) ? [file, value] : null,
      false,
      null,
      null,
    );
  }
  if (star) {
    const usage = iterationUseYieldStar(isAsync);
    const errorNode = exprIdIsSome(value) ? spanOfParenthesizedExpr(self, file, value) : null;
    const types = iterableTypes(self, yieldExpressionType, usage, errorNode);
    return types.r ?? TYPE_ID_ANY;
  }
  if (returnType !== null) return iterationTypes.n ?? TYPE_ID_ANY;
  // `getContextualIterationType`
  const contextual = declaredOrContextualReturnType(self, file, func, 0);
  if (contextual !== null) {
    const types = generatorReturnTypes(self, contextual, isAsync);
    return types.n ?? TYPE_ID_ANY;
  }
  return TYPE_ID_ANY;
}

/** `getYieldedTypeOfYieldExpression` */
function getYieldedTypeOfYieldExpression(
  self: Checker,
  file: FileId,
  node: ExprId,
  expressionType: TypeId,
  sentType: TypeId,
  isAsync: boolean,
): TypeId | null {
  const kind = checkerHir(self, file).exprs[node].kind;
  if (kind.kind !== ExprKindTag.Yield) return null;
  const { value, star } = kind;
  if (!star && !isAsync) return expressionType;
  const errorNode = errorNodeOfYield(self, file, node, value);
  // "A `yield*` expression effectively yields everything that its operand yields"
  let yieldedType: TypeId;
  if (star) {
    // `checkIteratedTypeOrElementType`
    const usage = iterationUseYieldStar(isAsync);
    yieldedType = iteratedTypeOrElementType(self, usage, expressionType, sentType, errorNode) ?? TYPE_ID_ANY;
  } else {
    yieldedType = expressionType;
  }
  if (!isAsync) return yieldedType;
  const message = star ? 1322 : 1321;
  return awaitedTypeEx(self, yieldedType, [errorNode, message]);
}

/** `core.OrElse(node.Expression(), node)` of the `yield` expression `node`. */
function errorNodeOfYield(self: Checker, file: FileId, node: ExprId, value: ExprId): [FileId, u32, u32] {
  if (exprIdIsSome(value)) return spanOfParenthesizedExpr(self, file, value);
  return spanOfToken(self, file, checkerHir(self, file).exprs[node].pos);
}

/**
 * True if the file being checked, or an earlier one, has awaited the union `ty`, and a member of it has no result.
 * The first caller reported that, or was one that doesn't report, and the others report nothing.
 */
function wasUnionAwaited(self: Checker, ty: TypeId): boolean {
  if (self.unionsAwaited.has(ty)) return true;
  const file = self.task.file;
  if (file !== null) {
    const made = self.p.unionsAwaited.lock();
    let first: u32 | null;
    try {
      first = made.unsynchronizedValue.get(ty);
    } finally {
      made.drop();
    }
    return first !== null && first <= self.p.files.rankOfFile(file);
  }
  return false;
}

/**
 * The generator function that contains the `yield` expression `e`. Without one,
 * `checkYieldExpression` returns `any` immediately.
 */
export function containingGenerator(self: Checker, file: FileId, e: ExprId): FnId | null {
  const containingFunction = getContainingFunction(self, file, e);
  return containingFunction !== null && (checkerHir(self, file).fns[containingFunction].flags & FLAGS_GENERATOR) !== 0
    ? containingFunction
    : null;
}

/** `checkGeneratorInstantiationAssignabilityToReturnType` */
export function checkGeneratorInstantiationAssignabilityToReturnType(
  self: Checker,
  returnType: TypeId,
  isAsync: boolean,
  errorNode: [FileId, u32, u32] | null,
): boolean {
  const types = iterationTypeOfGeneratorFunctionReturnType(self, returnType, isAsync);
  const yielded = types.y ?? TYPE_ID_ANY;
  const generator = generatorOf(self, yielded, types.r ?? yielded, types.n ?? TYPE_ID_UNKNOWN, isAsync);
  return checkTypeAssignableTo(self, generator, returnType, errorNode, null);
}

/**
 * For a union that has a member with no result. The check of an earlier file may await it first, unless only files
 * that import this one can get to it. A caller that reports nothing only has to know that nothing of its own import
 * cycle awaits it first.
 */
function noteUnionWithLostMembers(self: Checker, ty: TypeId, reports: boolean): void {
  self.unionsWithLostMembers = (self.unionsWithLostMembers + 1) >>> 0;
  if (FollowIsBound<TypeId>(ty, self.task.own, followIsBoundToUnimportedFile_TypesTypeId2)) return;
  self.task.commitOnlyBetweenFiles();
  const visited = self.task.file;
  self.task.discardUnlessFirst(() => {
    const holds =
      visited !== null &&
      self.files.module(visited).isClosed &&
      ((!reports && self.stack.all().every(x => querySyntax(x) === visited)) ||
        areReachableOnlyByImporters(self, [{ kind: QueryKind.Shape, value: ty }]));
    return holds;
  });
}

/**
 * `getIterationTypesOfGeneratorFunctionReturnType`: the yield, return and next types of a
 * generator function whose declared return type is `ty`. `null` if `ty` is neither an iterable
 * nor an iterator. If only some of the three exist, callers get `any` for a missing one, and
 * `unknown` for a missing next type.
 */
export function iterationTypes(self: Checker, ty: TypeId, isAsync: boolean): IterationTypes | null {
  "use inline";
  const types = generatorReturnTypes(self, ty, isAsync);
  return types.hasTypes() ? new IterationTypes(types.y ?? TYPE_ID_ANY, types.r ?? TYPE_ID_ANY, types.n ?? TYPE_ID_UNKNOWN) : null;
}

/**
 * `getIterationTypeOfGeneratorFunctionReturnType`, for the three kinds at once. `any` provides
 * no information.
 */
export function iterationTypeOfGeneratorFunctionReturnType(self: Checker, returnType: TypeId, isAsync: boolean): Iter3 {
  if (isAny(self, returnType)) return Iter3.default();
  return generatorReturnTypes(self, returnType, isAsync);
}

/** `getIterationTypesOfGeneratorFunctionReturnType`: missing types stay missing. */
export function generatorReturnTypes(self: Checker, ty: TypeId, isAsync: boolean): Iter3 {
  const usage = isAsync ? IterationUse.AsyncGeneratorReturnType : IterationUse.GeneratorReturnType;
  const types = iterableTypes(self, ty, usage, null);
  if (types.hasTypes()) return types;
  return iteratorTypes(self, ty, isAsync, null, null);
}

/**
 * `getIterationTypesOfIterable`: the iteration types of `ty`, through its
 * `[Symbol.asyncIterator]` if `usage` allows async iterables, otherwise through its
 * `[Symbol.iterator]` if it allows sync ones.
 */
export function iterableTypes(self: Checker, ty: TypeId, usage: IterationUse, errorNode: [FileId, u32, u32] | null): Iter3 {
  const ty2 = shapeReduced(self, ty);
  if (isAny(self, ty2)) return Iter3.any(ty2);
  const key = iterationUseCacheFlags(usage);
  const cached = self.iterationTypesCache.get([ty2, key]);
  // Some callers compute a type without an error node where tsgo passes one, and report
  // from another pass. Such a request reads and writes the table as a memo only.
  const isRequest = errorNode !== null || iterationUseHasNoErrorNode(usage);
  if (cached !== null) {
    const [types, isRequested] = cached;
    if (errorNode === null || (isRequested && types.hasTypes())) {
      if (isRequest && !isRequested) self.iterationTypesCache.insert([ty2, key], [types, true]);
      return types;
    }
  }
  const before = nonCacheableMark(self);
  const reported = self.reported.length;
  const types = iterableTypesWorker(self, ty2, usage, errorNode);
  // `noCache`
  if (!(cached !== null && cached[1])) {
    const cacheableMark = nonCacheableMark(self);
    if (before[0] === cacheableMark[0] && before[1] === cacheableMark[1]) {
      self.iterationTypesCache.insert([ty2, key], [types, isRequest]);
      if (self.reported.length > reported && self.frames.length !== 0) self.reportedIterationRequests.push([self.work, [ty2, key]]);
    }
  }
  return types;
}

/**
 * Settles the diagnostics of the requests `reported_iteration_requests[from..]`. They're
 * either final or, if `isDropped`, reported again by the next evaluation, in which case the
 * requests' entries become a memo only. tsgo never drops a diagnostic, so there the first
 * request is the one that reports.
 */
export function settleIterationRequests(self: Checker, from: usize, isDropped: boolean): void {
  const from2 = Math.min(from, self.reportedIterationRequests.length);
  const all = self.reportedIterationRequests.drainFrom(from2);
  for (const [, key] of all) {
    if (isDropped) {
      const x = self.iterationTypesCache.find(key);
      if (x !== null) self.iterationTypesCache.rows.values.room[x] = [self.iterationTypesCache.rows.values.room[x][0], false];
    }
  }
}

/** `getIterationTypesOfIterableWorker` */
function iterableTypesWorker(self: Checker, ty: TypeId, usage: IterationUse, errorNode: [FileId, u32, u32] | null): Iter3 {
  const sync = iterationUseAllowsSync(usage);
  const asynchronous = iterationUseAllowsAsync(usage);
  const forOf = iterationUseIsForOf(usage);
  // Every member must be iterable. No error is reported for an individual member.
  if (isUnion(self, ty)) {
    const parts = check_Parts(self, ty);
    const all = pinned(roomy<Iter3>(parts.length));
    for (const part of parts) {
      const types = iterableTypesWorker(self, part, usage, null);
      if (!types.hasTypes()) {
        reportTypeNotIterable(self, errorNode, ty, asynchronous, forOf, new Records<Reported>());
        return Iter3.default();
      }
      all.push(types);
    }
    return combineIterationTypes(self, all.all());
  }
  if (sync) {
    const element = yieldTypeByDefaultLibrary(self, ty);
    if (element !== null) {
      const types = new Iter3(element, builtinIteratorReturn(self), TYPE_ID_UNKNOWN);
      if (asynchronous) return asyncFromSync(self, types, errorNode);
      return types;
    }
  }
  const diags = pinned(new Records<Reported>());
  if (asynchronous) {
    const names = AsyncIterable;
    const names2 = AsyncIteratorObject;
    const names3 = AsyncIterableIterator;
    const names4 = AsyncGenerator;
    const types = iterationTypesOfGlobalReference(self, ty, [names, names2, names3, names4], true);
    if (types.hasTypes()) {
      if (forOf) return asyncFromSync(self, types, errorNode);
      return types;
    }
    const types2 = iterableTypesSlow(self, ty, true, errorNode, diags);
    if (types2.hasTypes()) {
      self.reported.add(diags.all());
      diags.length = 0;
      return types2;
    }
  }
  if (sync) {
    const names = KNOWN_Iterable;
    const names2 = IteratorObject;
    const names3 = IterableIterator;
    const names4 = KNOWN_Generator;
    let types = iterationTypesOfGlobalReference(self, ty, [names, names2, names3, names4], false);
    if (!types.hasTypes()) {
      types = iterableTypesSlow(self, ty, false, errorNode, diags);
      if (types.hasTypes()) {
        self.reported.add(diags.all());
        diags.length = 0;
      }
    }
    if (types.hasTypes()) {
      if (asynchronous) return asyncFromSync(self, types, errorNode);
      return types;
    }
  }
  reportTypeNotIterable(self, errorNode, ty, asynchronous, forOf, diags);
  return Iter3.default();
}

/**
 * FOR SPEED: the yield type of `ty`, an array, a tuple or a string-like type, as
 * lib.es2015.iterable.d.ts declares the `[Symbol.iterator]` of `Array`, `ReadonlyArray` and
 * `String`. `null` if `ty` is something else, or the members of its interface decide.
 */
function yieldTypeByDefaultLibrary(self: Checker, ty: TypeId): TypeId | null {
  if (!isIterableByDefaultLibrary(self, ty)) return null;
  const tyData = check_Data(self, ty);
  if (tyData.it.kind === TypeDataKind.Tuple) {
    const flags = tyData.it.flags;
    const elems = typeArguments(self, ty);
    return tupleElementUnion(self, elems, flags);
  }
  if (tyData.it.kind === TypeDataKind.Ref) return arrayElement(self, ty);
  return TYPE_ID_STRING;
}

/** True if `yieldTypeByDefaultLibrary` has a result for `ty`. */
function isIterableByDefaultLibrary(self: Checker, ty: TypeId): boolean {
  const it = check_Data(self, ty).it;
  let interface_: u32;
  let arity: usize;
  matched: {
    switch (it.kind) {
      case TypeDataKind.Tuple:
        if (it.readonly) {
          interface_ = ReadonlyArray;
          arity = 1;
          break matched;
        }
        interface_ = KNOWN_Array;
        arity = 1;
        break matched;
      case TypeDataKind.Ref: {
        const target = it.target;
        if (isArray(self, ty)) {
          interface_ = self.files.symbol(target).name;
          arity = 1;
          break matched;
        }
        break;
      }
    }
    if (isStringLike(self, ty)) {
      interface_ = KNOWN_String;
      arity = 0;
      break matched;
    }
    return false;
  }
  return hasIterationMethodsOfDefaultLibrary(self, interface_, arity);
}

/**
 * True if only the default library declares the `[Symbol.iterator]` of the global interface
 * `getGlobalType(name, arity)`, and nothing declares a `[Symbol.asyncIterator]`. That's the
 * case if the library declares `Iterable`, and no other file adds a member with a computed
 * name to the interface.
 */
function hasIterationMethodsOfDefaultLibrary(self: Checker, name: SemaAtom, arity: usize): boolean {
  const files = self.files;
  // A library can be any file.
  if (files.options.libReplacement) return false;
  const iterable = files.globalTypeOfArity(KNOWN_Iterable, 3);
  const interface_ = files.globalTypeOfArity(name, arity);
  if (!(iterable !== null && interface_ !== null)) return false;
  if (!listDeref<[FileId, Decl]>(files.declsOf(iterable)).some(x => files.module(x[0]).isLib)) return false;
  const decls = listDeref<[FileId, Decl]>(files.declsOf(interface_));
  let found: boolean = true;
  for (const [file, declaration] of decls) {
    const hir = files.hir(file);
    if (!files.module(file).isLib) {
      const members = declMembersOfClassOrInterface(declaration, hir);
      let holds: boolean;
      if (members !== null) {
        const from = members.start;
        const end = (members.start + members.len) >>> 0;
        holds = !anyFrom(from, end, i => {
          const m = memberIdFrom(i);
          return hir.members[m].key.kind === PropKeyKind.Computed;
        });
      } else {
        holds = true;
      }
      if (!holds) {
        found = false;
        break;
      }
    }
  }
  return found;
}

/**
 * The tail of `getIterationTypesOfIterableWorker`: `ty` isn't iterable, and `diags` becomes
 * the related information of that error. "We defer the diagnostic because TypeToString may
 * attempt to resolve symbols that are already being resolved".
 */
function reportTypeNotIterable(
  self: Checker,
  errorNode: [FileId, u32, u32] | null,
  ty: TypeId,
  allowsAsync: boolean,
  forOf: boolean,
  diags: Pinned<Records<Reported>>,
): void {
  if (errorNode !== null) {
    const callback = pinned(Reported.bare(errorNode, typeNotIterableCode(allowsAsync)));
    callback.deferred = new TypeNotIterable(ty, allowsAsync, forOf);
    callback.relatedInformation.become(diags);
    addDeferredDiagnostic(self, callback);
  }
}

/**
 * `produceDeferredDiagnostics`, for the callbacks of `reportTypeNotIterable`. No query is
 * in progress, so the task's callbacks are in `reported` and those of queries are in
 * `task.diagnostics`. `logged` is the length of `task.diagnostics` when
 * `saveDeferredDiagnostics` was set.
 */
export function produceTypeNotIterableErrors(self: Checker, logged: usize): void {
  self.saveDeferredDiagnostics = false;
  const end = self.reported.length;
  for (let i = 0; i < end; i++) {
    if (self.reported.room[i].deferred !== null) {
      const diagnostic = pinned(callDeferredDiagnostic(self, self.reported.room[i].clone()));
      self.reported.room[i].become(diagnostic);
    }
  }
  const end2 = self.task.diagnostics.length;
  for (let i = logged; i < end2; i++) {
    if (self.task.diagnostics.room[i][1].deferred !== null) {
      const diagnostic = pinned(callDeferredDiagnostic(self, self.task.diagnostics.room[i][1].clone()));
      self.task.diagnostics.room[i] = [self.task.diagnostics.room[i][0], diagnostic];
    }
  }
}

/** Calls `callback` and returns it as the diagnostic. */
export function callDeferredDiagnostic(self: Checker, callback: Pinned<Reported>): Reported {
  const deferred = callback.deferred;
  callback.deferred = null;
  if (deferred === null) return callback.moved();
  const diagnostic = pinned(
    typeNotIterableError(
      self,
      [callback.file, callback.start, callback.end],
      deferred.ty,
      deferred.allowsAsync,
      deferred.isForOfExpression,
    ),
  );
  callback.args = diagnostic.args;
  const diags = pinned(callback.relatedInformation.moved());
  callback.relatedInformation.become(diagnostic.relatedInformation.moved());
  callback.relatedInformation.add(diags.all());
  return callback.moved();
}

/** `getBuiltinIteratorReturnType` */
export function builtinIteratorReturn(self: Checker): TypeId {
  "use inline";
  if (self.p.files.options.strictBuiltinIteratorReturn) return TYPE_ID_UNDEFINED;
  return TYPE_ID_ANY;
}

/**
 * `getIterationTypesOfIterableFast`, `getIterationTypesOfIteratorFast`: for an instantiation
 * of one of the global types `names`, or of one of the library's iterators for its built-in
 * collections, the iteration types are read from the type arguments.
 */
function iterationTypesOfGlobalReference(
  self: Checker,
  ty: TypeId,
  names: [SemaAtom, SemaAtom, SemaAtom, SemaAtom],
  isAsync: boolean,
): Iter3 {
  if (check_Data(self, ty).it.kind !== TypeDataKind.Ref) return Iter3.default();
  for (const name of [names[0], names[1], names[2], names[3]] as const) {
    const globalRef = isGlobalRef(self, ty, name, 3);
    if (globalRef !== null && globalRef.length === 3) {
      const y = globalRef[0];
      const r = globalRef[1];
      const n = globalRef[2];
      return resolvedIterationTypes(self, y, r, n, isAsync);
    }
  }
  const builtin: Lasting<Bytes[]> = isAsync ? [BUILTIN_ASYNC[0]] : ITERATION_TYPES_OF_GLOBAL_REFERENCE_TABLE;
  for (const name of builtin) {
    const name2 = check_Atoms(self).lookup(name);
    if (name2 !== null) {
      const globalRef = isGlobalRef(self, ty, name2, 1);
      if (globalRef !== null && globalRef.length === 1) {
        const y = globalRef[0];
        const r = builtinIteratorReturn(self);
        return resolvedIterationTypes(self, y, r, TYPE_ID_UNKNOWN, isAsync);
      }
    }
  }
  return Iter3.default();
}

const BUILTIN_ASYNC: [Bytes] = [letters("ReadableStreamAsyncIterator")];

/**
 * `getResolvedIterationTypes`: an async iterator awaits its yield type and its return type. A
 * type that can't be awaited is left unchanged.
 */
function resolvedIterationTypes(self: Checker, typeId: TypeId, r: TypeId, n: TypeId, isAsync: boolean): Iter3 {
  "use inline";
  if (isAsync) {
    typeId = awaitedOrNone(self, typeId) ?? typeId;
    r = awaitedOrNone(self, r) ?? r;
  }
  return new Iter3(typeId, r, n);
}

/** `combineIterationTypes`: for each kind, the union of the types that are present. */
function combineIterationTypes(self: Checker, all: Lasting<Iter3[]>): Iter3 {
  const y = pinned(new Vec<u32>());
  const r = pinned(new Vec<u32>());
  const n = pinned(new Vec<u32>());
  for (const types of all) {
    const typesY = types.y;
    if (typesY !== null) y.push(typesY);
    const typesR = types.r;
    if (typesR !== null) r.push(typesR);
    const typesN = types.n;
    if (typesN !== null) n.push(typesN);
  }
  return new Iter3(
    y.length === 0 ? null : checkerUnion(self, y.all()),
    r.length === 0 ? null : checkerUnion(self, r.all()),
    n.length === 0 ? null : checkerUnion(self, n.all()),
  );
}

/** `getAsyncFromSyncIterationTypes` */
function asyncFromSync(self: Checker, types: Iter3, errorNode: [FileId, u32, u32] | null): Iter3 {
  const any_: TypeId | null = TYPE_ID_ANY;
  if (!types.hasTypes() || (types.y === any_ && types.r === any_ && types.n === any_)) return types;
  // "if we're requesting diagnostics, report errors for a missing `Awaited<T>`."
  if (errorNode !== null) getGlobalTypeAliasSymbol(self, Awaited, 1, true);
  // tsgo passes no message, and panics for a type that has a callable `then` and isn't a
  // promise. The message is that of `resolveIterationType`.
  const error: [[FileId, u32, u32], u32] | null = errorNode !== null ? [errorNode, 1320] : null;
  const y = types.y;
  const typeId: TypeId | null = y !== null ? awaitedTypeEx(self, y, error) : null;
  const ty = types.r;
  const r: TypeId | null = ty !== null ? awaitedTypeEx(self, ty, error) : null;
  const y2 = typeId ?? TYPE_ID_ANY;
  const r2 = r ?? TYPE_ID_ANY;
  return new Iter3(y2, r2, types.n);
}

/** `getIterationTypesOfIterableSlow` */
function iterableTypesSlow(
  self: Checker,
  ty: TypeId,
  isAsync: boolean,
  errorNode: [FileId, u32, u32] | null,
  diagnosticOutput: Pinned<Records<Reported>>,
): Iter3 {
  // `getPropertyNameForKnownSymbolName`
  const name = isAsync ? sym_async_iterator : sym_iterator;
  const property = declaredProperty(self, ty, name);
  if (!(property !== null && !property[1])) return Iter3.default();
  const method = property[0];
  if (isAny(self, method)) return Iter3.any(method);
  // The intersection of the return types of its call signatures that accept zero arguments.
  const iterators = pinned(new Vec<u32>());
  const allSignatures = shapeSignatures(self, method, false);
  for (const sig of listDeref<SigId>(allSignatures)) {
    const params = sigParamsWithFirst(self, sig, 0);
    if (minArgumentCountFor(self, sig, listDeref(params)) === 0) iterators.push(sigReturn(self, sig));
  }
  if (iterators.length === 0) {
    const iterable = isAsync ? AsyncIterable : KNOWN_Iterable;
    // `getGlobalIterableTypeChecked`
    if (errorNode !== null && listDeref<SigId>(allSignatures).length !== 0) {
      const iterable2 = globalTypeOfArity(self, iterable, 3);
      if (iterable2 !== null) {
        const iterable = declaredType(self, iterable2);
        const output: Pinned<Records<Reported>> | null = diagnosticOutput;
        checkTypeAssignableToEx(self, ty, iterable, errorNode, null, output);
      }
    }
    return Iter3.default();
  }
  const iterator = intersection(self, iterators.all());
  return iteratorTypes(self, iterator, isAsync, errorNode, diagnosticOutput);
}

/** `getIterationTypesOfIterator` */
function iteratorTypes(
  self: Checker,
  ty: TypeId,
  isAsync: boolean,
  errorNode: [FileId, u32, u32] | null,
  diagnosticOutput: Pinned<Records<Reported>> | null,
): Iter3 {
  if (isAny(self, ty)) return Iter3.any(ty);
  const names: [SemaAtom, SemaAtom, SemaAtom, SemaAtom] = isAsync
    ? [AsyncIterator, AsyncIteratorObject, AsyncIterableIterator, AsyncGenerator]
    : [KNOWN_Iterator, IteratorObject, IterableIterator, KNOWN_Generator];
  const types = iterationTypesOfGlobalReference(self, ty, names, isAsync);
  if (types.hasTypes()) return types;
  // `getIterationTypesOfIteratorSlow`
  const iterationTypes = iterationTypesOfMethod(self, ty, isAsync, IteratorMethod.Next, errorNode, diagnosticOutput);
  const typesOfMethod = iterationTypesOfMethod(self, ty, isAsync, IteratorMethod.Return, errorNode, diagnosticOutput);
  return combineIterationTypes(self, [
    iterationTypes,
    typesOfMethod,
    iterationTypesOfMethod(self, ty, isAsync, IteratorMethod.Throw, errorNode, diagnosticOutput),
  ]);
}

/**
 * `getIterationTypesOfMethod`: the iteration types implied by the `next`, `return` or `throw`
 * method of the iterator `ty`.
 */
function iterationTypesOfMethod(
  self: Checker,
  ty: TypeId,
  isAsync: boolean,
  which: IteratorMethod,
  errorNode: [FileId, u32, u32] | null,
  diagnosticOutput: Pinned<Records<Reported>> | null,
): Iter3 {
  const isNext = which === IteratorMethod.Next;
  let name: SemaAtom;
  switch (which) {
    case IteratorMethod.Next:
      name = atomNext;
      break;
    case IteratorMethod.Return:
      name = check_Atoms(self).intern(letters("return"));
      break;
    default:
      name = check_Atoms(self).intern(letters("throw"));
      break;
  }
  const found = declaredProperty(self, ty, name);
  // `return` and `throw` may be missing.
  if (found === null && !isNext) return Iter3.default();
  let method: TypeId = TYPE_ID_NEVER;
  if (found !== null) {
    const [declared, isOptional] = found;
    if (!(isNext && isOptional)) {
      // `TypeFactsNEUndefinedOrNull`
      method = isNext ? declared : filter(self, declared, (c, m) => !isNullish(c, m));
      if (isAny(self, method)) return Iter3.any(method);
    }
  }
  const signatures = shapeSignatures(self, method, false);
  if (listDeref<SigId>(signatures).length === 0) {
    if (errorNode !== null) {
      const code = isNext && !isAsync ? 2489 : isNext && isAsync ? 2519 : !isNext && !isAsync ? 2767 : 2768;
      const diagnostic = pinned(newDiagnostic(self, errorNode, code, [{ kind: ArgKind.Atom, value: name }]));
      reportDiagnostic(self, diagnostic, diagnosticOutput);
    }
    return Iter3.default();
  }
  // The method of that name declared by the global `Generator` or `Iterator` itself uses
  // their type arguments, which don't include the `undefined` of an optional parameter.
  const methodData = check_Data(self, method);
  if (methodData.it.kind === TypeDataKind.Fns) {
    const { decls, mapper } = methodData.it;
    const all = decls;
    if (all.length === 1) {
      const of = all[0][0];
      const func = all[0][1];
      const owner = checkerBound(self, of).fns[func].owner;
      if (owner.kind === FnOwnerKind.Member) {
        const member = owner.value;
        const x = checkerBound(self, of).memberOwner[member];
        if (x.kind === MemberOwnerKind.Interface) {
          const interface_ = x.value;
          if (propKeyName(checkerHir(self, of).members[member].key) === name) {
            const owner = self.files.sym(of, checkerBound(self, of).interfaceSymbol[interface_]);
            let generator: u32;
            let iterator: u32;
            if (isAsync) {
              generator = AsyncGenerator;
              iterator = AsyncIterator;
            } else {
              generator = KNOWN_Generator;
              iterator = KNOWN_Iterator;
            }
            // A method's mapper maps the type parameters of its enclosing declaration.
            const own = checkerHir(self, of).interfaces[interface_].typeParams;
            if (
              own.len === 3 &&
              (globalTypeOfArity(self, generator, 3)?.equals(owner) === true ||
                globalTypeOfArity(self, iterator, 3)?.equals(owner) === true)
            ) {
              const y = typeParam(self, of, own.at(0));
              const r = typeParam(self, of, own.at(1));
              const n = typeParam(self, of, own.at(2));
              return new Iter3(instantiate(self, y, mapper), instantiate(self, r, mapper), isNext ? instantiate(self, n, mapper) : null);
            }
          }
        }
      }
    }
  }
  const parameters = pinned(new Vec<u32>());
  const results = pinned(new Vec<u32>());
  for (const sig of listDeref<SigId>(signatures)) {
    const params = sigParamsWithFirst(self, sig, 1);
    // `getTypeAtPosition`
    if (which !== IteratorMethod.Throw && listDeref<SigParam>(params).length !== 0)
      parameters.push(paramTypeAt(self, listDeref(params), 0) ?? TYPE_ID_ANY);
    results.push(sigReturn(self, sig));
  }
  // `resolveIterationType`
  const awaiting: [[FileId, u32, u32], u32] | null = errorNode !== null ? [errorNode, 1320] : null;
  const returned = pinned(new Vec<u32>());
  let next: TypeId | null = null;
  if (which !== IteratorMethod.Throw) {
    const parameter = parameters.length === 0 ? TYPE_ID_UNKNOWN : checkerUnion(self, parameters.all());
    if (isNext) {
      // The parameter type of `next` isn't awaited. That of `return` is.
      next = parameter;
    } else {
      returned.push(isAsync ? (awaitedTypeEx(self, parameter, awaiting) ?? TYPE_ID_ANY) : parameter);
    }
  }
  const result = intersection(self, results.all());
  const types = iterationTypesOfIteratorResult(self, isAsync ? (awaitedTypeEx(self, result, awaiting) ?? TYPE_ID_ANY) : result);
  let yielded: TypeId | null = types.y;
  if (types.hasTypes()) {
    const r = types.r;
    if (r !== null) returned.push(r);
  } else {
    if (errorNode !== null) {
      const code = isAsync ? 2547 : 2490;
      const diagnostic = pinned(newDiagnostic(self, errorNode, code, [{ kind: ArgKind.Atom, value: name }]));
      reportDiagnostic(self, diagnostic, diagnosticOutput);
    }
    yielded = TYPE_ID_ANY;
    returned.push(TYPE_ID_ANY);
  }
  return new Iter3(yielded, returned.length === 0 ? null : checkerUnion(self, returned.all()), next);
}

/**
 * `getIterationTypesOfIteratorResult`: the yield and return types implied by `ty`, the return
 * type of `next`.
 */
function iterationTypesOfIteratorResult(self: Checker, ty: TypeId): Iter3 {
  if (isAny(self, ty)) return Iter3.any(ty);
  const name = check_Atoms(self).lookup(letters("IteratorYieldResult"));
  if (name !== null) {
    const globalRef = isGlobalRef(self, ty, name, 1);
    if (globalRef !== null && globalRef.length === 1) return new Iter3(globalRef[0], null, null);
  }
  const name2 = check_Atoms(self).lookup(letters("IteratorReturnResult"));
  if (name2 !== null) {
    const globalRef = isGlobalRef(self, ty, name2, 1);
    if (globalRef !== null && globalRef.length === 1) return new Iter3(null, globalRef[0], null);
  }
  const yielded = valueOfIteratorResults(self, ty, TYPE_ID_FALSE);
  const returned = valueOfIteratorResults(self, ty, TYPE_ID_TRUE);
  if (yielded === null && returned === null) return Iter3.default();
  // An iterator that returns no value may omit `value` in its final result.
  return new Iter3(yielded, returned ?? TYPE_ID_VOID, null);
}

/**
 * The `value` type of the members of `ty` whose `done` can be `done`, which is `false` while
 * iteration continues and `true` at the end (`isIteratorResult`). An omitted `done` counts as
 * `false`.
 */
function valueOfIteratorResults(self: Checker, ty: TypeId, done: TypeId): TypeId | null {
  const results = filter(self, ty, (c, m) => {
    const property = declaredProperty(c, m, atomDone);
    const declared = property !== null ? property[0] : TYPE_ID_FALSE;
    return isAssignable(c, done, declared);
  });
  if (typeIdIsNever(results)) return null;
  const property = declaredProperty(self, results, KNOWN_value);
  return property !== null ? property[0] : null;
}
