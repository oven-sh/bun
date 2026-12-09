"use on demand";
"use among threads";
import { type Bytes, cut, endsWithText, isAsciiLetter } from "../../../rust/bytes.ts";
import { Ref, USIZE_MAX, holdsFor, isSomeAnd, orderOf, unreachable } from "../../../rust/core.ts";
import { ThrownUsize, allFrom, anyFrom, at3, either, lastPositionFrom, positionFrom } from "../../../rust/lists.ts";
import { Vec, isSameList, mappedList, partitionPoint, pinned, reversePart, roomy, searchBy, sortPart, vecOf } from "../../../rust/vec.ts";
import { Wide } from "../../../rust/wide.ts";
import { bitOf, ch, int, letters, subarray, u64, wrapU64 } from "dough";
import {
  GET_INDEX_TYPE_EX_TABLE,
  IterationUse,
  SymbolAtLocationKind,
  UNARY_RESULT_TYPE_TABLE,
  assignsLinksSince,
  awaited,
  cacheCircularityErrorTypeOfPat,
  checkAwaitedType,
  checkIteratedTypeOfSpread,
  checkTargetOfAliasSymbol,
  checkTestingKnownTruthyCallableOrAwaitableOrEnumMemberType,
  checkTestingKnownTruthyLeftOperand,
  checkerContainsWideningType,
  checkerResolve as resolve,
  checkerUnion,
  checkerWidened,
  getSymbol,
  getSymbolFlags,
  getWidenedType,
  hasSyntheticDefaultImportType,
  intersection,
  isArrayLike,
  isFunctionExpressionOrObjectLiteralMethod,
  isParameterOfContextSensitiveSignature,
  isValidSpreadType,
  iteratedTypeOrElementType,
  keepUntilChecked,
  mapType,
  mapperOfObjectLiteralType,
  nullWidening,
  reportCircularityError,
  reportSpreadInInference,
  resolveExternalModuleSymbol,
  returnTypeOfFn,
  returnTypeOfFnUncached,
  settleIterationRequests,
  sharedSortUnstableByKey,
  siblingAccessorAtThisMoment,
  symbolDeclarationOfObjectType,
  symbolOfModuleValue,
  symbolOfType,
  typeOfAliasTarget,
  typeOfParam,
  typeOfPat,
  typeOfSymbol,
  typeOfYield,
  undefinedWidening,
  unionReduced,
  widenLiteralForContext,
  widenedForDeclaration,
} from "../../ahead.ts";
import { arenaBoxEmpty } from "../../bun-alloc/index.ts";
import { u32AndReverseU32CmpOrd2, u32Cmp } from "../../common/answers.ts";
import type { OfFileIdAndExprId, OfFileIdAndPropId } from "../../common/manuals.ts";
import { ThrownU32 } from "../../common/records.ts";
import { vecFromIterIn2 } from "../../model/alloc.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { type ControlFlow, ControlFlowKind } from "../../model/core/ops/control-flow.ts";
import { Held } from "../../model/held.ts";
import "../../model/rustc-hash.ts";
import { EntryKind, HashMap } from "../../model/std/collections/hash/map.ts";
import { HashSet } from "../../model/std/collections/hash/set.ts";
import {
  ATOM_NONE,
  Element,
  IArguments,
  ImportMeta,
  JSX,
  KNOWN_RegExp,
  KNOWN_arguments,
  KNOWN_bigint,
  KNOWN_boolean,
  KNOWN_default,
  KNOWN_function,
  KNOWN_number,
  KNOWN_object,
  KNOWN_string,
  KNOWN_symbol,
  KNOWN_undefined,
  OfU32,
  type SemaAtom,
  ThisType,
  empty,
  require,
} from "../atom.ts";
import {
  type AssignmentTarget,
  AssignmentTargetKind,
  type Decl,
  DeclKind,
  FnOwnerKind,
  JsDeclarationKindTag,
  MemberOwnerKind,
  type Parent,
  ParentKind,
  PatParentKind,
  SYM_FLAGS_ACCESSOR,
  SYM_FLAGS_ALIAS,
  SYM_FLAGS_CLASS,
  SYM_FLAGS_CONST,
  SYM_FLAGS_ENUM,
  SYM_FLAGS_ENUM_MEMBER,
  SYM_FLAGS_EXPORT_VALUE,
  SYM_FLAGS_FUNCTION,
  SYM_FLAGS_MERGED,
  SYM_FLAGS_MODULE,
  SYM_FLAGS_MODULE_EXPORTS,
  SYM_FLAGS_NAMESPACE,
  SYM_FLAGS_PROPERTY,
  SYM_FLAGS_SET_ACCESSOR,
  SYM_FLAGS_VALUE,
  SYM_FLAGS_VALUE_MODULE,
  SYM_FLAGS_VARIABLE,
  type ScopeId,
  type SymFlags,
  assignmentDeclarationKind,
  definePropertyCall,
  equalsParent,
  flowIdIsSome,
  getValueOfDecl,
  requireArgument,
  requiredSpecifier,
  symbolIdIsNone,
  symbolIdIsSome,
  tableIdIsSome,
} from "../bind/index.ts";
import { followsUntypedVariables, isMadeByLoader, moduleOptions, propertyTypeIn, reportsImplicitAny } from "./aot/compiled-file.ts";
import { DiagnosticClass, diagnosticClassEarlyErrorIf } from "./aot/diagnostic-class.ts";
import { isInClassInitializer, superErrorClass } from "./aot/early-errors/error-classes.ts";
import { earlyGrammarErrorAt } from "./aot/early-errors/sink.ts";
import {
  AllowMembers,
  SignatureKind,
  declaredSig,
  defersCallOfGenericFunction,
  hasContextSensitiveParameters,
  inferFromAnnotatedParametersAndReturn,
  instantiateSigInContext,
  isContextSensitive as callIsContextSensitive,
  isRenamedTypeParam,
  quickTypeOfCall,
  quickTypeOfNew,
  resolvedCallWithReturn,
  resolvedSignature,
  singleCallOrConstructSignature,
  singleSignature,
  typeCreatedByCopiedFactory,
  typeOfSignature,
  uniqueTypeParams,
  withTypeArguments,
  withoutFillingInTypeArguments,
} from "./call.ts";
import {
  checkClassLikeDeclaration,
  checkNodeDeferred,
  checkRestParameterType,
  checkTypeNode,
  isBindingPatternInAmbientOrTypeNode,
} from "./check-source-file.ts";
import {
  apparentTypeOfContextualType,
  assignedContextualSignature,
  contextualSignature as contextContextualSignature,
  contextualType,
  enclosingFnOfExpr,
  getInferenceContext,
  hasPushedWithTypeVariables,
  instantiatedContextualType,
  isReferenceWithinContextualPattern,
  patternOfType,
  popContextualType,
  pushCachedContextualType,
  pushedWithTypeVariables as contextPushedWithTypeVariables,
  restoreRechecked,
  setRecheckedAside,
  takesContext,
  withInferenceContext,
} from "./context.ts";
import {
  constantValue,
  constraintOfTypeParam,
  fullSignature as declFullSignature,
  identityMapperWithAdopted,
  isInstantiating,
  isUntypedSignatureInJsFile,
  resolveEntityNameExpression,
  sigDecl,
  sigOfFn,
  sigParams,
  sigParamsAssignedTo,
  sigReturn,
  sigThisType,
  sigTypeParams,
  typeFromNode,
  typeParamsInScope,
  typesFromNodes,
} from "./decl.ts";
import { enclosingScopeOfExpr } from "./enclosing-declaration.ts";
import {
  baseForComparison,
  bothAreBigintLike,
  canBeEqual,
  canBeOrdered,
  checkAndReportErrorForExtendingInterface,
  checkArithmeticOperandType,
  checkAssignmentOperator,
  checkForDisallowedEsSymbolOperand,
  checkInExpression,
  checkNanEquality,
  checkNonNullType,
  checkOperands,
  checkReferenceExpression,
  checkShiftCount,
  isAssignmentToReadonlyEntity,
  mayBeAdded,
  noteUnresolvedIdentifier,
  reportBooleanOperands,
  reportOperatorError,
  reportOperatorErrorUnless,
  spanOfExpr,
  spanOfParenthesizedExpr,
  startInsideParentheses,
  startOf,
} from "./errors.ts";
import {
  checkBindingElementAccessibility,
  checkPrivateIdentifierPropertyAccess,
  checkPropertyAccessibility,
  classesEnclosingPrivateName,
  declarationNameAt,
  firstDeclarationOfLiteralMember,
  isBlockScopedGlobal,
  isForInVariableForNumericNames,
  isIndexInfoForNameReadonly,
  lookupSymbolForPrivateIdentifierDeclaration,
  reportNonexistentProperty,
} from "./errors-access.ts";
import { aliasesImportCallOrMetaProperty } from "./errors-aliases.ts";
import {
  annotatedSetterType,
  checkBindingElementInitializer,
  checkParameterInitializer,
  checkPlainAssignmentOperator,
  checkTypeAssignableToAndOptionallyElaborate,
  isAssignmentElementWithInitializer,
} from "./errors-assign.ts";
import { reportCircularReturnType } from "./errors-circular.ts";
import { checkGeneratorReturnAnnotation } from "./errors-flow.ts";
import { isPrivateWithinAmbient } from "./errors-implicit.ts";
import { checkDestructuringAssignment, checkerHasDefaultValue, noteContextualSignatureAtCheck } from "./errors-iteration.ts";
import { isCheckJs, isPlainJs } from "./errors-js.ts";
import { checkSpreadOverrides, jsxNamespace } from "./errors-jsx.ts";
import { checkDeleteExpression, checkNullishCoalesceOperands, checkTruthinessOfType } from "./errors-misc.ts";
import { checkInstanceOfExpression, checkSatisfies, isLiteralExpressionOfObject, languageVersion } from "./errors-operators.ts";
import { checkAsyncFunctionReturnType, checkGeneratorReturnType } from "./errors-signatures.ts";
import { invalidIndexKeyCode } from "./errors-type-nodes.ts";
import { canMarkPropertiesAsReferenced, markPropertyAsReferenced } from "./errors-unused.ts";
import { sourceText } from "./explain.ts";
import type { Checker } from "./flow.ts";
import { checkGrammarObjectLiteralExpression } from "./grammarchecks.ts";
import {
  CHECK_MODE_FORCE_TUPLE,
  CHECK_MODE_INFERENTIAL,
  CHECK_MODE_SKIP_CONTEXT_SENSITIVE,
  CHECK_MODE_SKIP_GENERIC_FUNCTIONS,
  CHECK_MODE_TYPE_ONLY,
  CONTEXT_FLAGS_NO_CONSTRAINTS,
  type CachedInCycle,
  CachedInCycleKind,
  type CheckMode,
  EnterOutcome,
  type Marks,
  type Query,
  type QueryFrame,
  QueryKind,
  Requested,
  arrayOf,
  atoms,
  baseOfLiteral,
  beginRecheck,
  cacheProvisionally,
  checkMode as check_CheckMode,
  checkerBound,
  checkerFlags,
  checkerHir,
  checkerTypes,
  classInProgress,
  createPromiseReturnType,
  cycleResult,
  data as check_Data,
  dropReported,
  endRecheck,
  enter,
  equalsQuery,
  globalRef,
  globalRefChecked,
  hasLeftUnassignedType,
  hasResolutionFrom,
  hasTypeVariables,
  incompleteFlowResult,
  innermostBarrier,
  innermostInFlight,
  intern,
  internKey,
  isAny,
  isBigintLike,
  isCheckedByCheckExpressionCached,
  isDeferred,
  isErrorType,
  isGlobalRef,
  isInFlight,
  isInnermostTainted,
  isLeftWithErrors,
  isMostOfStackInUse,
  isNullish,
  isNumberLike,
  isObjectType,
  isPrimitive,
  isRechecking,
  isResolution,
  isStringLike,
  isSymbolLike,
  isUnion,
  leave,
  lowestTaintSince,
  markTaintedFrom,
  marksDropReported,
  nonCacheableMark,
  noteResult,
  noteStoredByNestedVisit,
  numberLiteral,
  optional,
  optionalProperty,
  outermostInFlight,
  parts,
  positionInProgress,
  provisional,
  provisionalUnassignedType,
  regular,
  storedInCycle,
  stringLiteral,
  suspendRecheck,
  synth,
  taintFrom,
  treesOfAnyFile,
  typeParam,
} from "./index.ts";
import {
  type Inference,
  adoptGenericArgument,
  couldContainTypeVariables,
  fixingMapper,
  isNonInferrable,
  nonFixingMapper,
  paramsMentionedIn,
} from "./infer.ts";
import { instantiate, instantiateSig, normalizedTuple } from "./instantiate.ts";
import { isTupleLike, jsxChildTypes, jsxType } from "./jsx.ts";
import { declarationsOfMember, flagsOfDeclarationsOfMember, lateBoundMembers } from "./late-bound.ts";
import {
  homomorphicTypeVariable,
  indexTypeOfType,
  indexedAccessIfAny,
  indexedAccessOfElementAccess,
  isGeneric,
  isGenericObjectType,
  mappedConstraint,
  mappedDecl,
  templateType,
} from "./mapped.ts";
import { prepareQueryForExpr } from "./order.ts";
import { ThrownClassIdAndBool, ThrownTaskOpen } from "./records.ts";
import {
  anyFunctionType,
  apparentTypeOfIntersection,
  baseConstraintOf,
  constraintOf,
  effectiveRestType,
  isAssignable,
  mappedOrigin,
  parameterCount,
  reducedApparentTypeAsObject,
  withOwnTypeParams,
} from "./relate.ts";
import { spanOfToken } from "./related.ts";
import {
  Access,
  Found,
  SymbolOfSpread,
  ThisAssignmentDeclarationKind,
  apparentType,
  apparentTypeOrTypeVariable,
  areBaseTypesInProgress,
  baseConstraint,
  baseConstructorTypeOfClass,
  baseTypes,
  checkerMembers,
  classDeclarationExtendsNull,
  declarationsOfProperty,
  declaredMemberName,
  exportsInOrder,
  getEsSymbolLikeTypeForNode,
  getNamedMembers,
  getPropertyOfType,
  getSpreadType,
  isConstEnumObject,
  isConstructorDeclaredThisProperty,
  isDeclaredByAssignment,
  isLateBoundFunction,
  isNumericName,
  isOfClassBelowUndeclaredClass,
  isSymbolOrSymbolForCall,
  literalMemberOfType,
  memberName,
  propRef,
  propertyNameOfType,
  reduceApparentTypeOfIntersectionInProgress,
  reduced,
  spread,
  symbolIsValue,
  tryMergeUnionOfObjectTypeAndEmptyObject,
  typeArguments,
  typeOfProperty,
  typeOfPropertyInBaseClass,
  typeWithThisArgument,
  valueDeclarationOfProperty,
  withExpandos,
} from "./shape.ts";
import { isEveryTypeOfKind, isSomeTypeOfKind } from "./shortcuts.ts";
import {
  type Arg,
  ArgKind,
  MAX_SERIALIZATION_LEVEL,
  type Reported,
  discardTaskUnlessFirstAt,
  error,
  errorAt,
  grammarErrorAt,
  isReportedInTimeUnderResolution,
  logWideningErrors,
  newDiagnostic,
  settleReportedWithoutEntry,
} from "./sink.ts";
import { endInsideParentheses, endOfExpr, endOfProp, getErrorRangeForNode, trimTriviaEnd } from "./spans.ts";
import { type Stored, newStored } from "./task.ts";
import {
  BinOp,
  Chain,
  type ClassId,
  type DecoratorOwner,
  DecoratorOwnerKind,
  EXPR_ID_NONE,
  type Enum,
  type ExprId,
  type ExprKind,
  ExprKindTag,
  FLAGS_AMBIENT,
  FLAGS_ASYNC,
  FLAGS_CONST,
  FLAGS_MISSING_BODY,
  FLAGS_READONLY,
  FLAGS_REPARSED,
  FLAGS_REST,
  FN_ID_NONE,
  FileKind,
  type FnId,
  FnKind,
  type IdList,
  JsDocTypeOwnerKind,
  MappedModifier,
  type MemberId,
  MemberKind,
  type Module,
  ModuleNameKind,
  type ParamId,
  type PatId,
  PatKindTag,
  type PropId,
  PropKeyKind,
  PropKind,
  type ResolutionMode,
  Span,
  StmtKindTag,
  type TextRange,
  type TypeNodeId,
  TypeNodeKindTag,
  UnOp,
  arenaFewMapContainsKey,
  arenaFewMapGet,
  atomFrom,
  classIdIsSome,
  classIdSome,
  equalsDecoratorOwner,
  exprIdCmp,
  exprIdFrom,
  exprIdIsNone,
  exprIdIsSome,
  exprKindTag,
  fileInBranches,
  fileInFindModifier,
  fileInIdAt,
  fileInIsInWith,
  fileInJsdocType,
  fileInListAt,
  fileInModifiersToFlags,
  fileInNamePos,
  fileInPropModifiers,
  fileInTemplateOf,
  fileInTemplateTexts,
  fnIdIsSome,
  fnIdSome,
  isParenthesized,
  isStringLiteralLike,
  jsxExpressionAround,
  paramIdFrom,
  paramIdIsNone,
  paramIdIsSome,
  patElemIdFrom,
  patIdIsNone,
  patPropIdFrom,
  propIdFrom,
  stmtIdIsSome,
  typeNodeIdFrom,
  typeNodeIdIsNone,
  typeNodeIdIsSome,
  typeParamIdFrom,
} from "../hir.ts";
import { fileInCheckedKind } from "../hir/expr-flags.ts";
import {
  type FileInInArena,
  Kind,
  NODE_FILE,
  NODE_NONE,
  type Node,
  NodeDataKind,
  classIdToNode,
  exprIdToNode,
  fnIdToNode,
  kindIsFunctionLike,
  kindIsFunctionLikeDeclaration,
  memberIdToNode,
  nodeIsNone,
  nodeIsSome,
  nodeRow,
  paramIdToNode,
  parentToNode,
  patIdToNode,
  propIdToNode,
  typeNodeIdToNode,
} from "../node.ts";
import type { FileId, Sym } from "../program.ts";
import { ThrownU32AndMemberId } from "../records.ts";
import { ScriptTarget, scriptTargetCmp } from "../resolve.ts";
import "../table.ts";
import {
  ACCESS_FLAGS_EXPRESSION_POSITION,
  ACCESS_FLAGS_NO_INDEX_SIGNATURES,
  ACCESS_FLAGS_WRITING,
  type AccessFlags,
  BIGINT_LIKE,
  BOOLEAN_LIKE,
  BOOLEAN_LITERAL,
  ELEM_FLAGS_OPTIONAL,
  ELEM_FLAGS_REQUIRED,
  ELEM_FLAGS_REST,
  ELEM_FLAGS_VARIADIC,
  ES_SYMBOL_LIKE,
  EnumValueKind,
  type IndexComponent,
  IndexComponentKind,
  IndexInfo,
  InstantiationExpressionKind,
  Literalness,
  MAPPER_ID_IDENTITY,
  type MapperId,
  NULLABLE,
  NUMBER_LIKE,
  OBJECT_FLAGS_CONTAINS_WIDENING_TYPE,
  OBJECT_FLAGS_NON_INFERRABLE_TYPE,
  type ObjectFlags,
  type ObjectLiteralCheck,
  ObjectLiteralCheckKind,
  OriginKeyKind,
  OriginKind,
  PROP_FLAGS_ACCESSOR,
  PROP_FLAGS_DECLARED_IN_LITERAL,
  PROP_FLAGS_MAY_BE_OUT_OF_REACH,
  PROP_FLAGS_METHOD,
  PROP_FLAGS_OPTIONAL,
  PROP_FLAGS_READONLY,
  PROP_FLAGS_WRITE_ONLY,
  Prop,
  type PropFlags,
  type PropSource,
  PropSourceKind,
  ProvenanceKey,
  STRING_LIKE,
  Shape,
  type SigId,
  type SigParam,
  SynthSig,
  TF_UNION,
  TYPE_ID_ANY,
  TYPE_ID_AUTO,
  TYPE_ID_BIGINT,
  TYPE_ID_BLANK,
  TYPE_ID_BOOLEAN,
  TYPE_ID_EMPTY_OBJECT,
  TYPE_ID_ERROR,
  TYPE_ID_FRESH_FALSE,
  TYPE_ID_FRESH_TRUE,
  TYPE_ID_IMPLICIT_NEVER,
  TYPE_ID_MISSING,
  TYPE_ID_NEVER,
  TYPE_ID_NON_INFERRABLE_ANY,
  TYPE_ID_NULL,
  TYPE_ID_NUMBER,
  TYPE_ID_SILENT_NEVER,
  TYPE_ID_STRING,
  TYPE_ID_SYMBOL,
  TYPE_ID_UNDEFINED,
  TYPE_ID_UNDEFINED_WIDENING,
  TYPE_ID_UNKNOWN,
  TYPE_ID_VOID,
  TypeDataKind,
  type TypeId,
  TypeKeyKind,
  VOID,
  literalnessIsOfExpression,
  typeIdIsNever,
} from "../types.ts";
import { listDeref } from "../util.ts";
import { type One, oneOf } from "../../../rust/pointers.ts";
import { Records } from "../../../rust/records.ts";

const TEMPLATE_CONSTRAINT_TYPE_TABLE: Lasting<u32[]> = [
  TYPE_ID_STRING,
  TYPE_ID_NUMBER,
  TYPE_ID_BOOLEAN,
  TYPE_ID_BIGINT,
  TYPE_ID_NULL,
  TYPE_ID_UNDEFINED,
];

/** See `Checker.patternImplyingContextualType`. */
const enum PatternKind {
  Binding,
  Assignment,
}

const enum WalkOutwards {
  ConstContext,
  AssignmentTarget,
  ImplyingPattern,
  CallArgument,
}

const WALK_OUTWARDS_COUNT: u32 = 4;

/**
 * Whether `e` is inside `literal`, by their positions. `null` if they share a boundary, as they can
 * where a bracket is missing.
 */
function isStrictlyAround(hir: Pinned<FileInInArena>, literal: ExprId, e: ExprId): boolean | null {
  const outer = hir.exprs[literal];
  const inner = hir.exprs[e];
  if (literal === e) return false;
  if (outer.pos === inner.pos || outer.end === inner.end || outer.pos === inner.end || outer.end === inner.pos) return null;
  return outer.pos < inner.pos && inner.end < outer.end;
}

/** The facts `checkObjectLiteral` computes about the literal before its member loop. */
class ObjectLiteralContext implements Value {
  constructor(
    /** `inDestructuringPattern` */
    readonly inDestructuringPattern: boolean,
    /**
     * `contextualType`, if `contextualTypeHasPattern` is set and the pattern doesn't have
     * `ObjectFlagsObjectLiteralPatternWithComputedProperties`.
     */
    readonly implied: TypeId | null,
    /** `inConstContext` */
    readonly inConstContext: boolean,
  ) {}
}

class ReplacedMembers implements Value {
  constructor(
    readonly places: Inline<Pinned<HashMap<SemaAtom, usize, typeof OfU32>>>,
    readonly replaced: Inline<Pinned<Vec<usize>>>,
  ) {}

  static default(): ReplacedMembers {
    "use inline";
    return new ReplacedMembers(HashMap.default2(OfU32), new Vec<usize>());
  }

  noteMember(this: Pinned<ReplacedMembers>, name: SemaAtom, place: usize): void {
    "use inline";
    const earlier = this.places.insert(name, place);
    if (earlier !== null) this.replaced.push(earlier);
  }

  dropFrom(this: Pinned<ReplacedMembers>, members: Pinned<Shape>): void {
    this.places.clear();
    if (this.replaced.length === 0) return;
    sortPart(this.replaced.room, 0, this.replaced.length, (x, y) => orderOf(x, y));
    let replaced = vecOf(this.replaced.drainFrom(0).slice()).all();
    let place: usize = 0;
    members.props.retain(given => {
      const left = replaced;
      let x: usize | null;
      if (left.length > 0 && left[0] === place) {
        replaced = subarray(left, 1);
        x = left[0];
      } else {
        x = null;
      }
      const isReplaced = x !== null;
      place++;
      return !isReplaced;
    });
  }
}

/** `getAssignmentTargetKind` */
export class TargetKind implements Value {
  constructor(
    /**
     * `AssignmentKindDefinite`: assigned by `=` (directly or in a pattern on its left), `&&=`,
     * `||=` or `??=`. Its type is the declared type, regardless of narrowing.
     */
    readonly definite: boolean,
    /** `isWritten` */
    readonly written: boolean,
  ) {}
}

/** The types `checkPropertyAccessExpressionOrQualifiedName` computes first. */
class LeftOfPropertyAccess implements Value {
  constructor(
    /** `leftType` */
    readonly left: TypeId,
    /** `widenedType` */
    readonly widened: TypeId,
    /** `apparentType` */
    readonly apparent: TypeId,
    /**
     * Set if `isAnyLike`. It's `errorType` or `apparentType`, and it's the type of the whole
     * access.
     */
    readonly anyLike: TypeId | null,
  ) {}
}

/** `getQuickTypeOfExpression` */
export function quickTypeOfExpr(self: Checker, file: FileId, e: ExprId): TypeId | null {
  if (exprIdIsNone(e)) return null;
  const hir = checkerHir(self, file);
  const kind = hir.exprs[e].kind;
  switch (kind.kind) {
    case ExprKindTag.Await: {
      const ty = quickTypeOfExpr(self, file, kind.value);
      if (ty === null) return null;
      return awaited(self, ty);
    }
    case ExprKindTag.New:
      return quickTypeOfNew(self, file, e);
    case ExprKindTag.Call:
      return quickTypeOfCall(self, file, e);
    case ExprKindTag.As:
      // The operand isn't checked. `x as const` is `ExprKind.AsConst`.
      // `IsLiteralExpression(node) || IsBooleanLiteral(node)`. tsgo's `node` still has its
      // parentheses, so a parenthesized literal doesn't match.
      return typeFromNode(self, file, kind.ty);
    case ExprKindTag.Number:
    case ExprKindTag.BigInt:
    case ExprKindTag.String:
    case ExprKindTag.JsxText:
    case ExprKindTag.Regex:
    case ExprKindTag.True:
    case ExprKindTag.False:
      if (!isParenthesized(hir, e)) return typeOfExpr(self, file, e);
      break;
    case ExprKindTag.Template:
      if (kind.exprs.isEmpty() && !isParenthesized(hir, e)) return typeOfExpr(self, file, e);
      break;
  }
  return null;
}

/**
 * `checkExpression`, or `checkExpressionEx` when `e`'s parent is checked under a mode that it
 * passes down.
 */
export function typeOfExpr(self: Checker, file: FileId, e: ExprId): TypeId {
  const checkMode = check_CheckMode(self);
  if (checkMode === 0 || exprIdIsNone(e)) return checkExpressionWorker(self, file, e);
  const checkMode2 = checkModePassedTo(self, file, e, checkMode);
  return checkExpressionEx(self, file, e, checkMode2);
}

/**
 * Returns the `checkMode` that `e` gets from its parent, which is checked under `checkMode`.
 * Mirrors what the function that `checkExpressionWorker` calls for the parent passes down.
 */
function checkModePassedTo(self: Checker, file: FileId, e: ExprId, checkMode: CheckMode): CheckMode {
  const hir = checkerHir(self, file);
  const parentOfExpr = checkerBound(self, file).parentOfExpr(e);
  switch (parentOfExpr.kind) {
    case ParentKind.Prop: {
      const p = parentOfExpr.value;
      if (hir.props[p].kind === PropKind.Spread) return checkMode & CHECK_MODE_INFERENTIAL;
      return checkMode;
    }
    case ParentKind.Expr: {
      const parent = parentOfExpr.value;
      if (exprIdIsSome(parent)) {
        const kind = hir.exprs[parent].kind;
        switch (kind.kind) {
          case ExprKindTag.Array:
          case ExprKindTag.Spread:
          case ExprKindTag.Cond:
          case ExprKindTag.Binary:
          case ExprKindTag.Assign:
          case ExprKindTag.As:
          case ExprKindTag.AsConst:
            return checkMode;
          case ExprKindTag.Jsx: {
            const j = kind.value;
            const list = hir.jsx;
            const pair = (list !== null ? list.all() : [])[j].children.range();
            const all = hir.ids;
            const [from, to] = pair;
            if (anyFrom(from, to, i => exprIdFrom(all[i]) === e)) return checkMode;
            break;
          }
        }
        return 0;
      }
      break;
    }
  }
  return 0;
}

/** `checkExpressionEx`, for contexts where expressions are rechecked. */
export function checkExpressionEx(self: Checker, file: FileId, e: ExprId, checkMode: CheckMode): TypeId {
  "use inline";
  const modeOutside = self.modeOfRecheck;
  self.modeOfRecheck = checkMode;
  const ty = checkExpressionWorker(self, file, e);
  self.modeOfRecheck = modeOutside;
  if ((checkMode & (CHECK_MODE_INFERENTIAL | CHECK_MODE_SKIP_GENERIC_FUNCTIONS)) !== 0)
    return instantiateTypeWithSingleGenericCallSignature(self, file, e, ty, checkMode);
  return ty;
}

/** `instantiateTypeWithSingleGenericCallSignature`, after its first rule. */
export function instantiateTypeWithSingleGenericCallSignature(
  self: Checker,
  file: FileId,
  e: ExprId,
  ty: TypeId,
  checkMode: CheckMode,
): TypeId {
  "use noinline";
  self.signatureRequestsForInference.push(self.stack.length);
  const callSignature = singleSignature(self, ty, SignatureKind.Call, AllowMembers.Yes);
  const construct = callSignature === null;
  const signature = callSignature ?? singleSignature(self, ty, SignatureKind.Construct, AllowMembers.Yes);
  self.signatureRequestsForInference.length > 0 ? self.signatureRequestsForInference.pop() : null;
  if (signature === null) return ty;
  const typeParams = sigTypeParams(self, signature);
  if (listDeref<TypeId>(typeParams).length === 0) return ty;
  const contextualType = apparentTypeOfContextualType(self, file, e, CONTEXT_FLAGS_NO_CONSTRAINTS);
  if (contextualType === null) return ty;
  const nonNull = self.nonNullable(contextualType);
  const kind = construct ? SignatureKind.Construct : SignatureKind.Call;
  const contextualSignature = singleSignature(self, nonNull, kind, AllowMembers.No);
  if (contextualSignature === null) return ty;
  if (listDeref<TypeId>(sigTypeParams(self, contextualSignature)).length !== 0) return ty;
  const level = getInferenceContext(self, file, e);
  if ((checkMode & CHECK_MODE_SKIP_GENERIC_FUNCTIONS) === CHECK_MODE_SKIP_GENERIC_FUNCTIONS) {
    // `skippedGenericFunction`
    if ((checkMode & CHECK_MODE_INFERENTIAL) === CHECK_MODE_INFERENTIAL && level !== null) {
      const n = self.inferenceContexts.room[level].context;
      if (n !== null) n.skippedGenericFunction = true;
    }
    return anyFunctionType(self);
  }
  if (level === null) return ty;
  // `checkExpressionEx` restores `currentNode` after this function returns.
  const outerArgument = self.instantiatingGenericArgument;
  self.instantiatingGenericArgument = [file, e, self.stack.length];
  const instantiated = withInferenceContext<SigId>(self, level, (c, n) => {
    const sig = n.sig;
    const holds =
      sig !== null &&
      holdsFor(sigReturn(c, sig), returned =>
        isSomeAnd(
          singleCallOrConstructSignature(c, returned),
          singleCallOrConstructSignature2 => listDeref<TypeId>(sigTypeParams(c, singleCallOrConstructSignature2[0])).length === 0,
        ),
      );
    if (holds) {
      const unique = uniqueTypeParams(c, n.inferredTypeParams.all(), listDeref<TypeId>(typeParams), int(u64(file * 0x100000000) | u64(e)));
      if (unique !== null) {
        let instantiated: SigId;
        if (isSameList<u32>(unique.all(), listDeref<TypeId>(typeParams), (x, y) => x === y)) {
          instantiated = signature;
        } else {
          // Each `getUniqueTypeParameters` call creates new type parameters whose
          // constraints aren't resolved yet.
          const all = unique.all();
          const all2 = listDeref<TypeId>(typeParams);
          const count = Math.min(all.length, all2.length);
          for (let i = 0; i < count; i++) {
            const renamed = all[i];
            const declared = all2[i];
            if (renamed !== declared) c.unresolvedRenamedParams.insert(renamed);
          }
          c.pinnedRestrictiveInstantiations.clear();
          c.links.forgetRestrictiveInstantiations();
          instantiated = withOwnTypeParams(c, signature, listDeref<TypeId>(typeParams), unique.all());
        }
        if (adoptGenericArgument(c, n, instantiated, contextualSignature)) {
          n.inferredTypeParams.add(unique.all());
          return withoutFillingInTypeArguments(c, instantiated);
        }
      }
    }
    // `instantiateSignatureInContextOf`. `applyToParameterTypes` reads as many parameters
    // of the contextual signature as `signature` has.
    const expected = sigParams(c, contextualSignature);
    const signatureParams = sigParams(c, signature);
    const hasRest = effectiveRestType(c, listDeref<SigParam>(signatureParams)) !== null;
    const count = parameterCount(c, listDeref<SigParam>(signatureParams)) - bitOf(hasRest);
    const read = pinned(new Vec<u32>(64));
    if (sigThisType(c, signature) !== null) readThisParameterOfInstantiation(c, contextualSignature, read);
    const all = listDeref<SigParam>(expected);
    for (let i = 0; i < all.length; i++) {
      const param = all[i];
      if (hasRest || i < count) readParameterOfInstantiation(c, contextualSignature, param, read);
    }
    const source = instantiateSignatureInInferenceContext(c, n, contextualSignature, read.all(), true);
    return instantiateSigInContext(c, signature, source, false, (c, s, t) => isAssignable(c, s, t));
  });
  self.instantiatingGenericArgument = outerArgument;
  if (instantiated !== null) return typeOfSignature(self, instantiated, construct);
  return ty;
}

/** Returns `e`'s cached type. */
export function cachedTypeOfExpr(self: Checker, file: FileId, e: ExprId): TypeId | null {
  "use inline";
  return self.p.exprTypes.get(self.task, [file, e]);
}

/**
 * `links.resolvedType = c.checkExpressionEx(..)`. When two visits of `e` nest, the outer one
 * assigns last.
 */
function cacheTypeOfExpr(self: Checker, file: FileId, e: ExprId, ty: TypeId, stored: Stored): void {
  "use inline";
  self.p.exprTypes.rewrite(self.task, [file, e], ty, stored);
}

/** See `cachedInCycles`. `leave` has just returned `Err` for `e`. */
function noteCachedInCycle(self: Checker, file: FileId, e: ExprId, ty: TypeId): void {
  "use cold";
  const leftFrame: QueryFrame | null = self.leftFrame;
  if (leftFrame === null) return;
  const serial = leftFrame.serial;
  if (!checkerHir(self, file).isJs || !isInCachedExpression(self, file, e)) return;
  const outermost: u64 = self.frames.length > 0 ? self.frames.room[0].serial : serial;
  const cached = self.cachedInCycles.getOrInsertWith(file, () => new Vec<[u64, CachedInCycle, u32]>());
  if (cached.length > 0 && cached.room[cached.length - 1][0] < outermost) cached.length = 0;
  cached.push([serial, { kind: CachedInCycleKind.Expr, value: e }, ty]);
}

/**
 * True if evaluating `e` has a side effect on the checker that `checkFile` reads in a later
 * pass over `file` (`deferredNodes`, `unresolvedIdentifiers`). A cache hit would skip the
 * side effect, so only the task checking `file` stores the entry and every other task
 * re-evaluates `e`. A class expression also checks its decorators and heritage clauses, which
 * nothing else visits.
 */
function hasSideEffectForCheckFile(self: Checker, file: FileId, e: ExprId): boolean {
  "use cold";
  const kind = checkerHir(self, file).exprs[e].kind;
  if (kind.kind === ExprKindTag.Jsx || kind.kind === ExprKindTag.Class) return true;
  if (kind.kind === ExprKindTag.Ident) return self.unresolvedIdentifiers.all().some(x => x[0] === file && x[1] === e);
  return false;
}

/** `checkExpressionWorker` */
function checkExpressionWorker(self: Checker, file: FileId, e: ExprId): TypeId {
  "use inline";
  // A required expression is missing from the source.
  if (exprIdIsNone(e)) return TYPE_ID_BLANK;
  const isRechecked = checkerIsRechecked(self, file, e);
  if (!isRechecked && self.contextualBindingPatterns.length === 0) {
    const known = cachedTypeOfExpr(self, file, e);
    if (known !== null) return known;
  }
  return typeOfExprOnCacheMiss(self, file, e, isRechecked);
}

/** `noteCachedInCycle` for a member of an object literal in a JavaScript file. */
function noteMemberCachedInCycle(self: Checker, file: FileId, p: PropId, ty: TypeId): void {
  "use cold";
  const hir = checkerHir(self, file);
  const leftFrame: QueryFrame | null = self.leftFrame;
  if (leftFrame !== null) {
    const serial = leftFrame.serial;
    if (hir.isJs) {
      const kind = hir.props[p].kind;
      if (
        (kind === PropKind.Init || kind === PropKind.Shorthand) &&
        exprIdIsSome(hir.props[p].value) &&
        isInCachedExpression(self, file, hir.props[p].value)
      ) {
        const cached = self.cachedInCycles.getOrInsertWith(file, () => new Vec<[u64, CachedInCycle, u32]>());
        cached.push([serial, { kind: CachedInCycleKind.Member, value: p }, ty]);
      }
    }
  }
}

/**
 * True if `checkExpressionCached` stores the type of `e` or of an expression around it, so that nothing checks `e`
 * again.
 */
function isInCachedExpression(self: Checker, file: FileId, e: ExprId): boolean {
  const hir = checkerHir(self, file);
  let node: Node = hir.node<ExprId>(e, exprIdToNode);
  while (nodeIsSome(node) && !kindIsFunctionLike(hir.withKind(node))) {
    const data = hir.data(node);
    if (data.kind === NodeDataKind.Expr) {
      const around = data.value;
      if (isCheckedByCheckExpressionCached(self, file, around)) return !isReturnCheckedAgain(self, file, around);
      // `getTypeFromPropertyDescriptor`
      const parentOfExpr = checkerBound(self, file).parentOfExpr(around);
      if (parentOfExpr.kind === ParentKind.Expr) {
        const call = parentOfExpr.value;
        if (definePropertyCall(hir, call) !== null) {
          const kind = hir.exprs[call].kind;
          if (kind.kind === ExprKindTag.Call) {
            const c = kind.value;
            if (fileInIdAt(hir, hir.calls[c].args, 2) === around) return true;
          }
        }
      }
      if (parentOfExpr.kind === ParentKind.Stmt) {
        const s = parentOfExpr.value;
        if (stmtIdIsSome(s)) {
          const kind = hir.stmts[s].kind;
          if (kind.kind === StmtKindTag.ForOf) {
            const left = kind.left;
            if (kind.expr === around) {
              // `checkRightHandSideOfForOf`, which `checkForOfStatement` calls only if nothing is declared.
              if (hir.stmts[left].kind.kind === StmtKindTag.Var) return true;
              return false;
            }
          }
        }
      }
    }
    node = hir.parent(node);
  }
  return false;
}

/**
 * True if `e` is rechecked without caching. tsgo rechecks everything in an argument for every
 * contextual type it pushes. Flow analysis runs on identifiers, `this` and access expressions,
 * and an access's object and key have no contextual type. Their type is the same under every
 * contextual type, so they're checked once, unless a type parameter is in scope:
 * `getNarrowableTypeForReference` may substitute a type parameter's constraint, depending on
 * the check mode and `hasContextualTypeWithNoGenericTypes`. It does the same for `this["p"]`
 * and `keyof this`, and every method has a `this` type in scope. There the single check
 * detects the substitution, see `isReferenceToRecheck`.
 */
function checkerIsRechecked(self: Checker, file: FileId, e: ExprId): boolean {
  "use inline";
  return isRechecking(self) && (self.contextual.hasOnlyCaches() || dependsOnPushedType(self, file, e));
}

function dependsOnPushedType(self: Checker, file: FileId, e: ExprId): boolean {
  const kind = checkerHir(self, file).exprs[e].kind;
  if (!(
    kind.kind === ExprKindTag.Ident ||
    kind.kind === ExprKindTag.This ||
    kind.kind === ExprKindTag.Dot ||
    kind.kind === ExprKindTag.Index
  ))
    return true;
  if (checkerHir(self, file).typeParams.length !== 0) {
    const scope = enclosingScopeOfExpr(self, file, e);
    if (
      typeParamsInScope(self, file, scope).some(x => {
        return check_Data(self, x).it.kind === TypeDataKind.TypeParam;
      })
    ) {
      return true;
    }
  }
  // `sig.typeParameters = context.typeParameters`
  let func: FnId = enclosingFnOfExpr(self, file, e) ?? FN_ID_NONE;
  while (fnIdIsSome(func)) {
    const sig = contextChecked(self, file, func);
    if (sig !== undefined && sig !== null && listDeref<TypeId>(sigTypeParams(self, sig)).length !== 0) return true;
    func = checkerBound(self, file).fns[func].enclosing;
  }
  return false;
}

/**
 * tsc caches a `return` statement's expression without its parentheses, so the walk checks it again. It caches an
 * initializer with its parentheses.
 */
function isReturnCheckedAgain(self: Checker, file: FileId, e: ExprId): boolean {
  return isParenthesized(checkerHir(self, file), e) && checkerBound(self, file).parentOfExpr(e).kind === ParentKind.Stmt;
}

/** Removes the `cachedInCycles` of `file` whose frames began after `serial`. They're the last ones, because frames nest. */
export function takeCachedInCycle(self: Checker, file: FileId, serial: u64): Vec<[u64, CachedInCycle, TypeId]> {
  const i = self.cachedInCycles.find(file);
  if (i === null) return new Vec<[u64, CachedInCycle, u32]>();
  const cached = self.cachedInCycles.rows.values.room[i];
  const all: Lasting<[u64, CachedInCycle, u32][]> = cached.all();
  const before: usize | null = lastPositionFrom(0, all.length, i => all[i][0] <= serial);
  return cached.splitOff(before !== null ? before + 1 : 0);
}

/**
 * True if the innermost frame `maySubstituteConstraints`. That frame belongs to a reference
 * that's checked once, in `CheckModeNormal`, while its parent is rechecked. In that case its
 * diagnostics are dropped, none of its results are stored, and the caller rechecks the
 * reference.
 */
function isReferenceToRecheck(self: Checker): boolean {
  const last = self.frames.length - 1;
  if (self.frames.length === 0) return false;
  if (self.frames.room[last].maySubstituteConstraints) {
    const ref = new Ref<Marks>(self.frames.room[last].marks);
    marksDropReported(ref);
    self.frames.room[last] = self.frames.room[last].withMarks(ref.value);
  }
  return self.frames.room[last].maySubstituteConstraints;
}

/** Stores the `cachedInCycles` of `file` whose frames began after `serial`. The first type wins. */
export function cacheTypesOfExprsInCycle(self: Checker, file: FileId, serial: u64): void {
  const all = pinned(takeCachedInCycle(self, file, serial)).all();
  for (const [, node, ty] of all) {
    let e: ExprId;
    if (node.kind === CachedInCycleKind.Expr) {
      e = node.value;
    } else {
      const p = node.value;
      e = checkerHir(self, file).props[p].value;
    }
    if (self.task.file !== file && hasSideEffectForCheckFile(self, file, e)) continue;
    const cachedInCycle = node as CachedInCycle;
    if (cachedInCycle.kind === CachedInCycleKind.Expr) {
      const e = cachedInCycle.value;
      self.p.exprTypes.insert(self.task, [file, e], ty, newStored());
    } else {
      const p = cachedInCycle.value;
      self.p.literalPropTypes.insert(self.task, [file, p], ty, newStored());
    }
  }
}

/**
 * `checkExpressionWorker` for an `e` that isn't missing and whose type isn't cached or may be
 * rechecked.
 */
function typeOfExprOnCacheMiss(self: Checker, file: FileId, e: ExprId, isRechecked: boolean): TypeId {
  const isCheckedOnce = !isRechecked && isRechecking(self);
  // `getTypeFromBindingElement` rechecks a pattern's defaults every time it computes the type
  // the pattern implies for its initializer. The pattern's names are typed as any during
  // that, so the result isn't valid for other callers.
  const isMemoised = isRechecked && self.contextualBindingPatterns.length === 0;
  if (isMemoised) {
    const known = self.recheckedExprs.lookUp([file, e]);
    if (known !== undefined) {
      return known;
    }
  }
  if (isMemoised) {
    const raw: u64 | null = provisionalUnassignedType(self, { kind: QueryKind.Expr, first: file, second: e });
    if (raw !== null) return int(raw & 0xffffffffn);
  }
  let isUncached = isRechecked;
  let visibleFrom: usize = self.resolutionStart;
  // `checkExpression` has no re-entrancy guard. If an expression was being checked when a
  // class's members were requested and their index signatures re-enter it, it's checked
  // again, and this time it finds the members resolved (`resolveDeclaredMembers`).
  if (self.declaredIndexInfosInProgress.length > 0) {
    const floor = self.declaredIndexInfosInProgress.room[self.declaredIndexInfosInProgress.length - 1][0];
    visibleFrom = Math.max(visibleFrom, floor);
  }
  if (self.contextualBindingPatterns.length !== 0) {
    const floor = contextualPatternFloor(self, file, e);
    if (floor !== null) {
      isUncached = true;
      visibleFrom = Math.max(visibleFrom, Math.min(floor, self.stack.length));
    }
    if (!isUncached) {
      const known = cachedTypeOfExpr(self, file, e);
      if (known !== null) return known;
    }
  }
  if (!isUncached) {
    const raw = provisional(self, { kind: QueryKind.Expr, first: file, second: e });
    if (raw !== null) return int(raw & 0xffffffffn);
  }
  // Resolving the enclosing calls may already have computed it.
  if (!isRechecked && prepareQueryForExpr(self, file, e) && !isUncached) {
    const known = cachedTypeOfExpr(self, file, e);
    if (known !== null) return known;
  }
  if (self.reportingNonexistent.length !== 0) {
    const ty = typeOfAccessBeingReported(self, file, e);
    if (ty !== null) return ty;
  }
  if (self.isFlowLoopOrExhaustiveStateInProgress()) {
    const ty = recheckInFlowLoop(self, file, e, isRechecked);
    if (ty !== null) return ty;
  }
  const hir = checkerHir(self, file);
  const kind = fileInCheckedKind(hir, e);
  if (kind.kind === ExprKindTag.Binary || kind.kind === ExprKindTag.Call) {
    resolveChainInnermostFirst(self, file, e);
  } else if (kind.kind === ExprKindTag.Dot) {
    const obj = kind.obj;
    if (!isRechecked && fileInCheckedKind(hir, obj).kind === ExprKindTag.Dot) {
      // `checkNonNullExpression(expr)`: the object is checked in `CheckModeNormal`.
      const outer = suspendRecheck(self);
      resolveChainInnermostFirst(self, file, e);
      endRecheck(self, outer);
    }
  }
  // `checkWithStatement` doesn't check the body.
  const list = hir.withBodies;
  if ((list !== null ? list.all() : []).length !== 0 && fileInIsInWith(hir, hir.exprs[e].pos)) keepUntilChecked(self);
  const ty2 = typeOfPlainLiteral(self, hir, kind);
  let ty: u32;
  let stored: u64 | null;
  let mayBeNested: boolean;
  if (ty2 !== null) {
    ty = ty2;
    stored = newStored();
    mayBeNested = true;
  } else {
    // `checkExpressionWithContextualType` has no re-entrancy guard. A visit that began
    // before the pattern's implied type was requested used the declared types of its
    // names, so this visit takes a different path.
    const resolutionStart = self.resolutionStart;
    self.resolutionStart = visibleFrom;
    // `checkExpressionEx`
    self.instantiationCount = 0;
    const entered = enter(self, { kind: QueryKind.Expr, first: file, second: e });
    self.resolutionStart = resolutionStart;
    if (!entered) return TYPE_ID_BLANK;
    const ty2 = typeOfEnteredExpr(self, file, e, isRechecked);
    if (isCheckedOnce && isReferenceToRecheck(self)) {
      leave(self, { kind: QueryKind.Expr, first: file, second: e });
      return typeOfExprOnCacheMiss(self, file, e, true);
    }
    if (
      isUncached &&
      self.inferenceContexts.length !== self.contextFreeLevel &&
      !(self.frames.length > 0 && self.frames.room[self.frames.length - 1].isStoredByNestedVisit)
    )
      dropReported(self);
    let isFinal: boolean;
    let mayBeNested2: boolean;
    if (self.frames.length > 0) {
      const it = self.frames.room[self.frames.length - 1];
      isFinal = !it.hasReadMembersInPlace;
      mayBeNested2 = it.nextOfClass !== 0;
    } else {
      isFinal = true;
      mayBeNested2 = true;
    }
    const left = leave(self, { kind: QueryKind.Expr, first: file, second: e });
    if (left instanceof ThrownTaskOpen) {
      if (!isUncached) {
        if (!isLeftWithErrors(self)) noteCachedInCycle(self, file, e, ty2);
        cacheProvisionally(self, { kind: QueryKind.Expr, first: file, second: e }, u64(ty2));
      } else if (isMemoised && hasLeftUnassignedType(self)) {
        cacheProvisionally(self, { kind: QueryKind.Expr, first: file, second: e }, u64(ty2));
      }
    }
    const stored2 = left instanceof ThrownTaskOpen ? null : left;
    ty = ty2;
    stored = stored2 !== null && isFinal ? stored2 : null;
    mayBeNested = mayBeNested2;
  }
  if (stored !== null && !isUncached && (self.task.file === file || !hasSideEffectForCheckFile(self, file, e))) {
    cacheTypeOfExpr(self, file, e, ty, stored);
    if (mayBeNested) noteStoredByNestedVisit(self, { kind: QueryKind.Expr, first: file, second: e });
    if (self.serializationLevel >= MAX_SERIALIZATION_LEVEL) {
      noteCachedDiscarding(self, file, e);
    } else if (self.expressionsCachedWithErrorsDiscarded.length !== 0 && self.task.file === file) {
      // An outer check of `e`, around the one that assigned first, did report its errors.
      self.expressionsCachedWithErrorsDiscarded.retain(given => given !== e);
    }
  }
  if (stored !== null && isMemoised) self.recheckedExprs.insert([file, e], ty);
  return ty;
}

/**
 * Records that `e`'s `links.resolvedType` was assigned at `maxSerializationLevel`. See
 * `expressionsCachedWithErrorsDiscarded`.
 */
function noteCachedDiscarding(self: Checker, file: FileId, e: ExprId): void {
  "use cold";
  if (self.task.file === file && isCheckedByCheckExpressionCached(self, file, e) && !isReturnCheckedAgain(self, file, e)) {
    self.expressionsCachedWithErrorsDiscarded.push(e);
  }
}

/**
 * Returns `e`'s type if it's a literal that doesn't need a query: no cycle can re-enter it,
 * and no result can become provisional while it's computed. Leaves the same state as `enter`
 * and `leave` would. Also returns `null` where `enter` would fail.
 */
function typeOfPlainLiteral(self: Checker, hir: Pinned<FileInInArena>, kind: ExprKind): TypeId | null {
  let holds: boolean;
  switch (kind.kind) {
    case ExprKindTag.Null:
    case ExprKindTag.True:
    case ExprKindTag.False:
    case ExprKindTag.Number:
    case ExprKindTag.String:
    case ExprKindTag.JsxText:
      holds = true;
      break;
    default:
      holds = false;
  }
  if (!holds || isMostOfStackInUse(self)) return null;
  let ty: TypeId;
  switch (kind.kind) {
    case ExprKindTag.Null:
      ty = nullWidening(self);
      break;
    case ExprKindTag.True:
      ty = TYPE_ID_FRESH_TRUE;
      break;
    case ExprKindTag.False:
      ty = TYPE_ID_FRESH_FALSE;
      break;
    case ExprKindTag.Number: {
      const n = kind.value;
      ty = numberLiteral(self, hir.numbers[n], true);
      break;
    }
    case ExprKindTag.String:
      ty = stringLiteral(self, kind.value, true);
      break;
    case ExprKindTag.JsxText:
      ty = stringLiteral(self, kind.value, true);
      break;
    default:
      return null;
  }
  self.foundCycle = false;
  self.lastEnter = EnterOutcome.Entered;
  self.leftACycle = false;
  return ty;
}

/**
 * `reportNonexistentProperty` returns immediately for a property access whose error is already
 * being reported, and the access gets the error type. Returns `null` if `e` isn't such an
 * access, or if `enter` has to mark the circularity that the second visit closes.
 */
function typeOfAccessBeingReported(self: Checker, file: FileId, e: ExprId): TypeId | null {
  const all = self.reportingNonexistent.all();
  let found: [u32, u32, usize] | null = null;
  for (let i = all.length - 1; i >= 0; i--) {
    const item = all[i];
    if (item[0] === file && item[1] === e) {
      found = item;
      break;
    }
  }
  if (found === null) return null;
  const depth = found[2];
  if (isInPatternImpliedSince(self, file, e, depth)) return null;
  // `GetConstantValue` does check the access before whatever encloses it. Every resolution
  // since then was started by printing the message, and the second visit closes none of them.
  if (self.isEmitting) return TYPE_ID_ERROR;
  // `getResolvedSignature`: a call hides the resolutions below it (`resolutionStart`).
  const x = lastPositionFrom(depth, self.stack.length, i => {
    const q = self.stack.room[i];
    return q.kind === QueryKind.Call;
  });
  const afterCall = x !== null ? depth + x + 1 : depth;
  const visible = Math.min(Math.max(afterCall, self.resolutionStart), self.stack.length);
  // tsgo resolves the type of a variable, a parameter or a member before it checks the
  // initializer. That resolution is always in progress when the access is first checked, and
  // printing re-enters it. `enter` marks that circularity.
  if (
    !allFrom(visible, self.stack.length, i => {
      const q = self.stack.room[i];
      const query = q;
      return query.kind === QueryKind.Return || query.kind === QueryKind.ReturnOfSignature || !isResolution(self, q);
    })
  ) {
    return null;
  }
  // What was evaluated since then depends on the message. The check of an earlier file may get there without it.
  discardTaskUnlessFirstAt(self, depth);
  // `checkFunctionExpressionOrObjectLiteralMethodDeferred` resolves a function's return type
  // before it checks the body. For other functions `checkReturnStatement` is the first to do
  // so. In a full check the return types of the functions around the access, and of those that
  // lead to them, are in progress when the access is first checked, and printing re-enters
  // them, which reports 7023. When the access is queried first, as here, it closes no
  // circularity and the functions keep their inferred return types.
  // `contextuallyCheckFunctionExpressionOrObjectLiteralMethod` has already called
  // `getReturnTypeFromBody`, outside any resolution, for a function with a contextual signature.
  const hir = checkerHir(self, file);
  const count = self.stack.length - visible;
  let found2: usize | null = null;
  for (let item = count - 1; item >= 0; item--) {
    const q = self.stack.room[visible + item];
    const query = q as Query;
    if (query.kind === QueryKind.Return && query.first === file) {
      const func = query.second;
      const around = hir.node<FnId>(func, fnIdToNode);
      if (nodeIsSome(hir.findAncestor(hir.node<ExprId>(e, exprIdToNode), (n: Node): boolean => n === around))) {
        found2 = item;
        break;
      }
    }
  }
  const innermost: usize | null = found2;
  const end = innermost !== null ? visible + innermost + 1 : visible;
  for (let i = visible; i < end; i++) {
    const item = self.stack.room[i];
    if (item.kind === QueryKind.Return) {
      const { first: f, second: func } = item;
      if (typeNodeIdIsNone(checkerHir(self, f).fns[func].ret) && isFunctionExpressionOrObjectLiteralMethod(self, f, func)) {
        const item = self.stack.room[i];
        if (
          !subarray(self.stack.room, 0, depth).some(other => equalsQuery(other, item)) &&
          contextContextualSignature(self, f, func) === null
        ) {
          self.p.circularReturns.insert(self.task, [f, func], true, newStored());
          reportCircularReturnType(self, { kind: QueryKind.Return, first: f, second: func }, f, func);
        }
      }
    }
  }
  return TYPE_ID_ERROR;
}

/**
 * `getTypeOfExpression` has no re-entrancy guard. If a loop's back edge evaluates an
 * expression that's already being checked, the expression is checked again. It takes the same
 * path, but this time the flow analysis that led to the loop stops there with the types
 * collected so far (`flowLoopStack`, `getTypeAtFlowLoopLabel`). Returns `null` if no loop was
 * pushed since `e` was entered.
 */
function recheckInFlowLoop(self: Checker, file: FileId, e: ExprId, isRechecked: boolean): TypeId | null {
  const q: Query = { kind: QueryKind.Expr, first: file, second: e };
  // FOR SPEED, as in `enter`: search the stack only if a query on it shares this one's hash
  // bucket.
  if (self.inProgress.room[classInProgress(self, q)] === 0) return null;
  const first = positionInProgress(self, q, 0);
  if (first === null) return null;
  const pushedAt = self.flowLoopPushedSince(first);
  if (pushedAt === null) return null;
  const isCheckedOnce = !isRechecked && isRechecking(self);
  // Hides the first visit from `enter`, which still fails when time, native stack or query
  // depth run out.
  const resolutionStart = self.resolutionStart;
  self.resolutionStart = self.stack.length;
  self.instantiationCount = 0;
  const entered = enter(self, { kind: QueryKind.Expr, first: file, second: e });
  self.resolutionStart = resolutionStart;
  if (!entered) return TYPE_ID_BLANK;
  // The loop type is incomplete, so nothing computed since the loop was pushed is cached.
  taintFrom(self, pushedAt);
  const ty = typeOfEnteredExpr(self, file, e, isRechecked);
  const isCheckedAgain = isCheckedOnce && isReferenceToRecheck(self);
  leave(self, { kind: QueryKind.Expr, first: file, second: e });
  if (isCheckedAgain) return recheckInFlowLoop(self, file, e, true);
  return ty;
}

/**
 * `checkExpressionWorker(e, checkMode)`, after `enter`. With `isRechecked`, `e`'s
 * subexpressions are checked under the mode `e` passes to them and aren't cached either.
 */
function typeOfEnteredExpr(self: Checker, file: FileId, e: ExprId, isRechecked: boolean): TypeId {
  if (!isRechecked) return typeOfExprUncached(self, file, e);
  const outer = beginRecheck(self);
  const ty = typeOfExprUncached(self, file, e);
  endRecheck(self, outer);
  return ty;
}

/**
 * If `e` is in a default inside a pattern whose implied initializer type is being computed,
 * returns `stack`'s depth when that computation began.
 */
function contextualPatternFloor(self: Checker, file: FileId, e: ExprId): usize | null {
  const hir = checkerHir(self, file);
  let floor: usize | null = null as usize | null;
  hir.findAncestor(hir.node<ExprId>(e, exprIdToNode), n => {
    const data = hir.data(n);
    if (data.kind === NodeDataKind.Pat) {
      const outer = data.value;
      const result = self.contextualBindingPatterns.all().find(item => item[0] === file && item[1] === outer) ?? null;
      floor = result !== null ? result[2] : null;
    }
    return floor !== null;
  });
  return floor;
}

/**
 * Resolves a long chain one link at a time, innermost first, so that no resolution recurses
 * all the way down: `a.b().c().d()` with hundreds of links, `a + b + c + ..` with hundreds of
 * operands, `A.B.C. ..` with hundreds of names.
 */
function resolveChainInnermostFirst(self: Checker, file: FileId, e: ExprId): void {
  const hir = checkerHir(self, file);
  const kind = fileInCheckedKind(hir, e);
  let chain: Pinned<Vec<ExprId>>;
  if (kind.kind === ExprKindTag.Binary || kind.kind === ExprKindTag.Dot) {
    const first = kind.kind === ExprKindTag.Binary ? kind.left : kind.kind === ExprKindTag.Dot ? kind.obj : unreachable();
    // `checkBinaryLikeExpression` descends through left operands to any depth, and
    // `checkPropertyAccessExpression` through objects.
    const tag = exprKindTag(hir.exprs[e].kind);
    let at: ExprId = first;
    for (let i = 0; i < 16; i++) {
      const f = (at: ExprId): ExprId | null => {
        // `at`'s left operand or object, if `at` has the same kind as `e`.
        if (exprIdIsNone(at)) return null;
        const kind = fileInCheckedKind(hir, at);
        if (kind.kind === ExprKindTag.Binary || kind.kind === ExprKindTag.Dot) {
          const next = kind.kind === ExprKindTag.Binary ? kind.left : kind.kind === ExprKindTag.Dot ? kind.obj : unreachable();
          return exprKindTag(hir.exprs[at].kind) === tag ? next : null;
        }
        return null;
      };
      const next = f(at);
      if (next === null) return;
      at = next;
    }
    const chain2 = pinned(new Vec<u32>());
    // Stop at the first link whose type is cached.
    at = first;
    for (;;) {
      const f = (at: ExprId): ExprId | null => {
        if (exprIdIsNone(at)) return null;
        const kind = fileInCheckedKind(hir, at);
        if (kind.kind === ExprKindTag.Binary || kind.kind === ExprKindTag.Dot) {
          const next = kind.kind === ExprKindTag.Binary ? kind.left : kind.kind === ExprKindTag.Dot ? kind.obj : unreachable();
          return exprKindTag(hir.exprs[at].kind) === tag ? next : null;
        }
        return null;
      };
      const next = f(at);
      if (next === null) break;
      if (hasTypeOfExpr(self, file, at)) break;
      chain2.push(at);
      at = next;
    }
    if (chain2.length < 16) return;
    chain = chain2;
  } else if (kind.kind === ExprKindTag.Call) {
    let at: ExprId = e;
    let len: usize = 0;
    for (;;) {
      const f = (c: Checker, at: ExprId): [ExprId, boolean] | null => {
        const kind = fileInCheckedKind(hir, at);
        switch (kind.kind) {
          case ExprKindTag.Call: {
            const call = kind.value;
            // Returns `at`'s receiver, and whether `at` is a call before `e`. Returns `null` at
            // the start of the chain, or at a call that's already resolved.
            const isLink = at !== e;
            if (isLink && hasTypeOfExpr(c, file, at)) return null;
            return [hir.calls[call].callee, isLink];
          }
          case ExprKindTag.Dot:
            return [kind.obj, false];
          case ExprKindTag.Index:
            return [kind.obj, false];
          case ExprKindTag.NonNull:
            return [kind.value, false];
          default:
            return null;
        }
      };
      const exprId = f(self, at);
      if (exprId === null) break;
      const [next, isLink] = exprId;
      len += bitOf(isLink);
      at = next;
    }
    if (len < 16) return;
    const chain2 = pinned(roomy<u32>(len));
    at = e;
    for (;;) {
      const f = (c: Checker, at: ExprId): [ExprId, boolean] | null => {
        const kind = fileInCheckedKind(hir, at);
        switch (kind.kind) {
          case ExprKindTag.Call: {
            const call = kind.value;
            const isLink = at !== e;
            if (isLink && hasTypeOfExpr(c, file, at)) return null;
            return [hir.calls[call].callee, isLink];
          }
          case ExprKindTag.Dot:
            return [kind.obj, false];
          case ExprKindTag.Index:
            return [kind.obj, false];
          case ExprKindTag.NonNull:
            return [kind.value, false];
          default:
            return null;
        }
      };
      const exprId = f(self, at);
      if (exprId === null) break;
      const [next, isLink] = exprId;
      if (isLink) chain2.push(at);
      at = next;
    }
    chain = chain2;
  } else {
    return;
  }
  const all = chain.all();
  for (let i = all.length - 1; i >= 0; i--) {
    const link = all[i];
    checkExpressionWorker(self, file, link);
    // If the type wasn't cached, every later link would recompute it.
    if (!hasTypeOfExpr(self, file, link)) break;
  }
}

/** `isConstContext` */
export function isConstContext(self: Checker, file: FileId, e: ExprId): boolean {
  return isConstContextWalking(self, file, e, 8);
}

/** Past `mostSteps` literals around `e`, it's `isConstContextFarInside`. */
function isConstContextWalking(self: Checker, file: FileId, e: ExprId, mostSteps: usize): boolean {
  // FOR SPEED. A literal's parts derive their contextual types from the literal's. If neither
  // that type nor a contextual type pushed for a part along the way has type variables, no
  // `const` type variable can be the contextual type further in.
  let top: ExprId = e;
  let highest: ExprId = EXPR_ID_NONE;
  let mayBeExpected: boolean = false;
  if (!hasPushedWithTypeVariables(self, file)) {
    const [outermost, isConstAssertion]: [ExprId, boolean] = endOfConstContext(self, file, e);
    if (isConstAssertion) return true;
    top = highestInConstContext(self, file, e, outermost);
    if (isValidConstAssertionArgument(self, file, top)) highest = top;
  } else {
    const pushedWithTypeVariables = pinned(contextPushedWithTypeVariables(self, file));
    let steps: usize = 0;
    outer: for (;;) {
      // `isValidConstAssertionArgument`. The contextual type isn't requested for anything
      // else.
      if (isValidConstAssertionArgument(self, file, top)) {
        highest = top;
        const more = pushedWithTypeVariables.all().includes(top);
        mayBeExpected ||= more;
      }
      const contextParent = constContextParent(self, file, top);
      let exprId: ExprId;
      switch (contextParent.kind) {
        case ControlFlowKind.Continue: {
          const contextParentOuter = contextParent.value;
          exprId = contextParentOuter;
          break;
        }
        case ControlFlowKind.Break:
          if (contextParent.value) return true;
          if (!(contextParent.value as boolean)) break outer;
          unreachable();
      }
      top = exprId;
      steps++;
      if (steps > mostSteps) return isConstContextFarInside(self, file, e, pushedWithTypeVariables.all());
    }
  }
  if (exprIdIsNone(highest)) return false;
  if (!mayBeExpected) {
    const ty = contextualType(self, file, highest, 0);
    if (!(ty !== null && hasTypeVariables(self, ty))) return false;
  }
  return isConstTypeVariableExpectedAround(self, file, e);
}

/**
 * True if `e` is inside a pattern whose implied type was requested since `stack` had `depth` queries. The pattern's
 * names are typed as any there, so checking `e` again takes a different path.
 */
function isInPatternImpliedSince(self: Checker, file: FileId, e: ExprId, depth: usize): boolean {
  const hir = checkerHir(self, file);
  const all = self.contextualBindingPatterns.all();
  let found: boolean = false;
  for (let i = all.length - 1; i >= 0; i--) {
    const implied = all[i];
    if (!(implied[2] >= depth)) break;
    if (implied[0] !== file) continue;
    const pattern = hir.node<PatId>(implied[1], patIdToNode);
    if (nodeIsSome(hir.findAncestor(hir.node<ExprId>(e, exprIdToNode), (n: Node): boolean => n === pattern))) {
      found = true;
      break;
    }
  }
  return found;
}

function isConstTypeVariableExpectedAround(self: Checker, file: FileId, e: ExprId): boolean {
  let at: ExprId = e;
  for (;;) {
    if (isValidConstAssertionArgument(self, file, at)) {
      const expected = contextualType(self, file, at, 0);
      if (expected !== null && isConstTypeVariable(self, expected, 0)) return true;
    }
    const contextParent = constContextParent(self, file, at);
    if (contextParent.kind === ControlFlowKind.Continue) at = contextParent.value;
    else return contextParent.value;
  }
}

function endOfConstContext(self: Checker, file: FileId, e: ExprId): [ExprId, boolean] {
  return walkOutwards<boolean>(self, WalkOutwards.ConstContext, file, e, at => constContextParent(self, file, at));
}

/** `...` isn't a valid argument, so its operand may be the highest one. */
function highestInConstContext(self: Checker, file: FileId, e: ExprId, outermost: ExprId): ExprId {
  const kind = checkerHir(self, file).exprs[outermost].kind;
  if (kind.kind === ExprKindTag.Spread) {
    const operand = kind.value;
    if (outermost !== e) return operand;
  }
  return outermost;
}

/** `isConstContextWalking` without a step for each literal around `e`. */
function isConstContextFarInside(self: Checker, file: FileId, e: ExprId, pushedWithTypeVariables: Lasting<ExprId[]>): boolean {
  const [outermost, isConstAssertion]: [ExprId, boolean] = endOfConstContext(self, file, e);
  if (isConstAssertion) return true;
  const hir = checkerHir(self, file);
  const highest = highestInConstContext(self, file, e, outermost);
  if (!isValidConstAssertionArgument(self, file, highest)) return false;
  const expectedAround = pinned(new Vec<u32>(64));
  for (const pushed of pushedWithTypeVariables) {
    const isAround = isStrictlyAround(hir, pushed, e);
    if (isAround === null) return isConstContextWalking(self, file, e, USIZE_MAX);
    if (
      (isAround || pushed === e) &&
      isValidConstAssertionArgument(self, file, pushed) &&
      endOfConstContext(self, file, pushed)[0] === outermost
    )
      expectedAround.push(pushed);
  }
  if (expectedAround.length === 0) {
    const ty = contextualType(self, file, highest, 0);
    if (!(ty !== null && hasTypeVariables(self, ty))) return false;
  }
  if (!areLiteralsAroundPushed(self, file, e)) return isConstTypeVariableExpectedAround(self, file, e);
  // The contextual type of a literal around `e` is the one pushed for it.
  if (!expectedAround.all().includes(e) && isValidConstAssertionArgument(self, file, e)) expectedAround.push(e);
  sortPart(expectedAround.room, 0, expectedAround.length, (x, y) => {
    return orderOf(hir.exprs[y].pos, hir.exprs[x].pos);
  });
  expectedAround.dedup((x, y) => x === y);
  return expectedAround.all().some(x => {
    const expected = contextualType(self, file, x, 0);
    return expected !== null && isConstTypeVariable(self, expected, 0);
  });
}

/**
 * True if a contextual type is pushed for each literal whose const context `e` shares, each
 * below the one for the literal inside it, so that it stays for as long as that one does.
 */
function areLiteralsAroundPushed(self: Checker, file: FileId, e: ExprId): boolean {
  const places = pinned(new Vec<usize>(64));
  let at: ExprId = e;
  let below: usize = USIZE_MAX;
  let arePushed: boolean;
  for (;;) {
    const around = constContextParent(self, file, at);
    let literal: ExprId | null;
    if (around.kind === ControlFlowKind.Continue && checkerHir(self, file).exprs[around.value].kind.kind === ExprKindTag.Spread) {
      const outer = around.value;
      const contextParent = constContextParent(self, file, outer);
      const exprId = contextParent.kind === ControlFlowKind.Continue ? contextParent.value : null;
      literal = exprId;
    } else {
      const exprId = around.kind === ControlFlowKind.Continue ? around.value : null;
      literal = exprId;
    }
    if (literal === null) {
      arePushed = true;
      break;
    }
    const place = self.contextual.placeOf(file, literal, true);
    if (!(place !== null && place < below)) {
      arePushed = false;
      break;
    }
    const known = self.contextual.infos.room[place].areLiteralsAroundPushed;
    if (known !== null) {
      arePushed = known;
      break;
    }
    places.push(place);
    at = literal;
    below = place;
  }
  for (const place of places.all()) {
    self.contextual.infos.room[place] = self.contextual.infos.room[place].withAreLiteralsAroundPushed(arePushed);
  }
  return arePushed;
}

/**
 * The `node.Parent` tests in `isConstContext`. `Continue` carries the array literal, spread
 * element, template expression or object literal whose const context `e` shares. `Break` means
 * there's none, and carries `IsConstAssertion(parent)`.
 */
function constContextParent(self: Checker, file: FileId, e: ExprId): ControlFlow<boolean, ExprId> {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const parentOfExpr = bound.parentOfExpr(e);
  let property: PropId;
  if (parentOfExpr.kind === ParentKind.Expr) {
    const parent = parentOfExpr.value;
    const kind = hir.exprs[parent].kind;
    matched: {
      switch (kind.kind) {
        case ExprKindTag.AsConst:
          return { kind: ControlFlowKind.Break, value: true };
        case ExprKindTag.Array:
        case ExprKindTag.Spread:
        case ExprKindTag.Template:
          return { kind: ControlFlowKind.Continue, value: parent };
        case ExprKindTag.Assign:
          if (kind.op === 255) {
            // In `{ a = d }`, the parent of both `a` and `d` is the shorthand property
            // assignment.
            const parentOfExpr = bound.parentOfExpr(parent);
            if (parentOfExpr.kind === ParentKind.Prop && hir.props[parentOfExpr.value].kind === PropKind.Shorthand) {
              property = parentOfExpr.value;
            } else {
              return { kind: ControlFlowKind.Break, value: false };
            }
            break matched;
          }
          break;
      }
      return { kind: ControlFlowKind.Break, value: false };
    }
  } else if (parentOfExpr.kind === ParentKind.Prop) {
    property = parentOfExpr.value;
  } else {
    return { kind: ControlFlowKind.Break, value: false };
  }
  // `IsPropertyAssignment(parent)`. A computed name's expression has the name as its parent,
  // and a JSX attribute isn't a property assignment.
  const owner = bound.propOwner[property];
  const kind = hir.props[property].kind;
  if (kind === PropKind.Init || kind === PropKind.Shorthand) {
    const key = hir.props[property].key;
    if (!(key.kind === PropKeyKind.Computed && key.value === e) && hir.exprs[owner].kind.kind === ExprKindTag.Object) {
      return { kind: ControlFlowKind.Continue, value: owner };
    }
  }
  return { kind: ControlFlowKind.Break, value: false };
}

/**
 * True if literals passed for `ty` keep their exact types: `ty` is a `<const T>` or is built
 * from one.
 */
export function isConstTypeVariable(self: Checker, ty: TypeId, depth: u32): boolean {
  if (depth >= 5 || !hasTypeVariables(self, ty)) return false;
  const tyData = check_Data(self, ty);
  const isCached =
    tyData.it.kind === TypeDataKind.Union || tyData.it.kind === TypeDataKind.Intersection || tyData.it.kind === TypeDataKind.Cond;
  // Cached for these kinds because a conditional type's constraint is often a union of conditional types, nested
  // five levels deep.
  if (!isCached) return isConstTypeVariableWorker(self, ty, depth);
  const known = self.recentConstTypeVariables.get(ty, (depth + 1) >>> 0);
  if (known !== null) return known !== 0;
  const mark = nonCacheableMark(self);
  const isConst = isConstTypeVariableWorker(self, ty, depth);
  const cacheableMark = nonCacheableMark(self);
  if (cacheableMark[0] === mark[0] && cacheableMark[1] === mark[1])
    self.recentConstTypeVariables.put(ty, (depth + 1) >>> 0, bitOf(isConst));
  return isConst;
}

function isConstTypeVariableWorker(self: Checker, ty: TypeId, depth: u32): boolean {
  const tyData = check_Data(self, ty);
  let parts: Lasting<TypeId[]>;
  arm: {
    switch (tyData.it.kind) {
      case TypeDataKind.TypeParam: {
        const { first: f, second: tp } = tyData.it;
        // `core.Some(t.symbol.Declarations, ..)`. Same-named type parameters across a class's
        // or interface's declarations share one symbol.
        const symbol = checkerBound(self, f).typeParamSymbol[tp];
        let isDeclaredConst: boolean;
        if (symbolIdIsNone(symbol)) {
          isDeclaredConst = (checkerHir(self, f).typeParams[tp].flags & FLAGS_CONST) !== 0;
        } else {
          const files = self.files;
          const declarations = files.declsOf(files.sym(f, symbol));
          const found = listDeref<[FileId, Decl]>(declarations).some(([declFile, declaration]) => {
            const decl = declaration;
            return decl.kind === DeclKind.TypeParam && (checkerHir(self, declFile).typeParams[decl.value].flags & FLAGS_CONST) !== 0;
          });
          isDeclaredConst = found;
        }
        return isDeclaredConst && !isRenamedTypeParam(self, ty);
      }
      case TypeDataKind.Union:
        parts = tyData.it.value;
        break arm;
      case TypeDataKind.Intersection:
        parts = tyData.it.value;
        break arm;
      case TypeDataKind.IndexedAccess:
        return isConstTypeVariable(self, tyData.it.obj, (depth + 1) >>> 0);
      case TypeDataKind.Cond: {
        // `getConstraintOfConditionalType`
        const constraint = constraintOf(self, ty);
        if (constraint !== null) return isConstTypeVariable(self, constraint, (depth + 1) >>> 0);
        return false;
      }
      case TypeDataKind.Substitution:
        // A substitution type follows its base type.
        return isConstTypeVariable(self, tyData.it.base, depth);
      case TypeDataKind.Anon:
        if (tyData.it.origin.kind === OriginKind.Mapped) {
          const { first: file, second: node } = tyData.it.origin;
          // `getHomomorphicTypeVariable`: `{ [K in keyof T]: .. }` follows `T`.
          const keys = mappedConstraint(self, file, node, tyData.it.mapper);
          const it = check_Data(self, keys).it;
          if (it.kind === TypeDataKind.Keyof) {
            const keyofTarget = it.value;
            if (check_Data(self, keyofTarget).it.kind === TypeDataKind.TypeParam) return isConstTypeVariable(self, keyofTarget, depth);
          }
          return false;
        }
        break;
      case TypeDataKind.Tuple: {
        const flags = tyData.it.flags;
        const elems = typeArguments(self, ty);
        const count = Math.min(elems.length, flags.length);
        return anyFrom(0, count, i => {
          const e = elems[i];
          return flags[i].and(ELEM_FLAGS_VARIADIC).equals(ELEM_FLAGS_VARIADIC) && isConstTypeVariable(self, e, depth);
        });
      }
    }
    return false;
  }
  return parts.some(x => isConstTypeVariable(self, x, depth));
}

/** `isValidConstAssertionArgument` */
export function isValidConstAssertionArgument(self: Checker, file: FileId, e: ExprId): boolean {
  const hir = checkerHir(self, file);
  const kind = fileInCheckedKind(hir, e);
  let obj: ExprId;
  switch (kind.kind) {
    case ExprKindTag.String:
    case ExprKindTag.Template:
    case ExprKindTag.Number:
    case ExprKindTag.BigInt:
    case ExprKindTag.True:
    case ExprKindTag.False:
    case ExprKindTag.Array:
    case ExprKindTag.Object:
      return true;
    case ExprKindTag.Unary: {
      const { op, operand } = kind;
      if (!!isParenthesized(hir, operand)) return false;
      const kind2 = hir.exprs[operand].kind;
      return (
        (op === UnOp.Minus && (kind2.kind === ExprKindTag.Number || kind2.kind === ExprKindTag.BigInt)) ||
        (op === UnOp.Plus && kind2.kind === ExprKindTag.Number)
      );
    }
    case ExprKindTag.Dot:
      obj = kind.obj;
      break;
    case ExprKindTag.Index:
      obj = kind.obj;
      break;
    default:
      return false;
  }
  // An enum member.
  const entityNameExpression = resolveEntityNameExpression(self, file, obj, SYM_FLAGS_VALUE);
  return entityNameExpression !== null && (self.files.flags(entityNameExpression) & SYM_FLAGS_ENUM) !== 0;
}

function isInOptionalChain(self: Checker, file: FileId, e: ExprId): boolean {
  const hir = checkerHir(self, file);
  const kind = fileInCheckedKind(hir, e);
  switch (kind.kind) {
    case ExprKindTag.Dot:
      return kind.chain !== Chain.No;
    case ExprKindTag.Index:
      return kind.chain !== Chain.No;
    case ExprKindTag.Call: {
      const c = kind.value;
      return hir.calls[c].chain !== Chain.No;
    }
    case ExprKindTag.NonNull:
      return isInOptionalChain(self, file, kind.value);
    default:
      return false;
  }
}

/**
 * Returns the receiver type of a member access or call in a chain, and whether the chain may
 * have short-circuited earlier.
 */
export function chainReceiver(self: Checker, file: FileId, obj: ExprId, chain: Chain): [TypeId, boolean] {
  "use inline";
  const ty = typeOfExpr(self, file, obj);
  if (chain === Chain.No) return [ty, false];
  return optionalChainReceiver(self, file, obj, chain, ty);
}

function optionalChainReceiver(self: Checker, file: FileId, obj: ExprId, chain: Chain, ty: TypeId): [TypeId, boolean] {
  "use noinline";
  switch (chain) {
    case Chain.No:
      return [ty, false];
    case Chain.Start: {
      const nonNull = self.nonNullable(ty);
      const mayShortCircuit = nonNull !== ty && !isAny(self, ty);
      // An earlier link may have short-circuited too. That shows up as `undefined` in its
      // type.
      // The type of the previous link when the chain reaches it, including `undefined` if the
      // link itself can be `undefined`.
      return [nonNull, mayShortCircuit];
    }
    default:
      if (isInOptionalChain(self, file, obj)) return typeOfLink(self, file, obj);
      return [ty, false];
  }
}

/**
 * `tryReparseOptionalChain`. True if `e`'s `!` is a link in an optional chain that continues
 * after it, as in `a?.b!.c`. It isn't one if nothing, `?.` or a parenthesis follows.
 */
function isNonNullChain(self: Checker, file: FileId, e: ExprId): boolean {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  let at: ExprId = e;
  for (;;) {
    const parentOfExpr = bound.parentOfExpr(at);
    if (parentOfExpr.kind !== ParentKind.Expr) return false;
    const parent = parentOfExpr.value;
    const kind = fileInCheckedKind(hir, parent);
    let obj: ExprId;
    let chain: Chain;
    switch (kind.kind) {
      case ExprKindTag.NonNull:
        at = parent;
        continue;
      case ExprKindTag.Dot: {
        const { obj: obj2, chain: chain2 } = kind;
        obj = obj2;
        chain = chain2;
        break;
      }
      case ExprKindTag.Index: {
        const { obj: obj2, chain: chain2 } = kind;
        obj = obj2;
        chain = chain2;
        break;
      }
      case ExprKindTag.Call: {
        const c = kind.value;
        return hir.calls[c].callee === at && hir.calls[c].chain === Chain.Continue;
      }
      default:
        return false;
    }
    return obj === at && chain === Chain.Continue;
  }
}

/**
 * Runs the start of `checkPropertyAccessExpressionOrQualifiedName` for the access `e`
 * (`obj.name`). Also returns whether the chain may short-circuit before it.
 */
export function leftTypeOfPropertyAccess(
  self: Checker,
  file: FileId,
  e: ExprId,
  obj: ExprId,
  chain: Chain,
): [LeftOfPropertyAccess, boolean] {
  "use inline";
  const assignmentTarget = isAssignmentTarget(self, file, e);
  return leftTypeOfPropertyAccessIn(self, file, e, obj, chain, assignmentTarget);
}

function leftTypeOfPropertyAccessIn(
  self: Checker,
  file: FileId,
  e: ExprId,
  obj: ExprId,
  chain: Chain,
  isAssignmentTarget: boolean,
): [LeftOfPropertyAccess, boolean] {
  const typeId = chainReceiver(self, file, obj, chain);
  const receiver = typeId[0];
  let mayShortCircuit = typeId[1];
  // `x.a` on `any` is `any`, regardless of narrowing. (Not so `x["a"]`.)
  const receiverIsAny = isAny(self, receiver) || receiver === TYPE_ID_SILENT_NEVER;
  let left: TypeId;
  if (receiverIsAny) {
    mayShortCircuit = false;
    left = receiver;
  } else {
    left = checkNonNullType(self, file, obj, receiver);
  }
  // An assignment target or callee is looked up in the object's widened type.
  const isWidened = !receiverIsAny && (isAssignmentTarget || isCalled(self, file, e));
  const widened = isWidened ? getWidenedType(self, left) : left;
  const apparent = apparentType(self, widened);
  const anyLike = isErrorType(self, apparent)
    ? TYPE_ID_ERROR
    : isAny(self, apparent) || apparent === TYPE_ID_SILENT_NEVER
      ? apparent
      : null;
  const access = new LeftOfPropertyAccess(left, widened, apparent, anyLike);
  return [access, mayShortCircuit];
}

/**
 * `getApparentType`. A type that may be anything has no guaranteed members, not even the ones
 * every object has.
 */
export function isApparentlyUnknown(self: Checker, ty: TypeId): boolean {
  "use inline";
  return self.p.files.options.strictNullChecks && isDeferred(self, ty) && baseConstraint(self, ty) === TYPE_ID_UNKNOWN;
}

/**
 * `GetErrorRangeForNode(right)` for a property access's name. A missing identifier has an
 * empty range.
 */
export function spanOfRight(self: Checker, file: FileId, name: SemaAtom, namePos: u32): [FileId, u32, u32] {
  "use inline";
  if (name === empty) return [file, namePos, namePos];
  return spanOfToken(self, file, namePos);
}

/**
 * `checkPropertyAccessExpressionOrQualifiedName`. Returns the type of `a.b` when it's reached,
 * and whether the chain may short-circuit before it.
 */
function typeOfPropertyAccess(self: Checker, file: FileId, e: ExprId): [TypeId, boolean] {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const kind = fileInCheckedKind(hir, e);
  if (kind.kind !== ExprKindTag.Dot) return [TYPE_ID_BLANK, false];
  const { obj, name, chain } = kind;
  const namePos = fileInNamePos(hir, e);
  const target = targetKind(self, file, e);
  const [access, mayShortCircuit]: [LeftOfPropertyAccess, boolean] = leftTypeOfPropertyAccessIn(self, file, e, obj, chain, target.written);
  const { left, widened: receiver } = access;
  const isPrivate = atoms(self).isPrivateName(name);
  // `parseRightSideOfDot`: in `typeof a.#b` the name is missing.
  if (isPrivate && bound.isInTypeQuery(e)) return [access.anyLike ?? TYPE_ID_ERROR, mayShortCircuit];
  const lexical = isPrivate ? lookupSymbolForPrivateIdentifierDeclaration(self, file, e, name) : null;
  if (target.written && lexical !== null && hir.members[lexical[1]].kind === MemberKind.Method) {
    const nameText = pinned(declarationNameAt(self, file, namePos));
    const right = spanOfToken(self, file, namePos);
    grammarErrorAt(self, right, 2803, [{ kind: ArgKind.Bytes, value: nameText.bytes() }]);
  }
  // A `#b` that no enclosing class declares is still looked up.
  const any_ = access.anyLike;
  if (any_ !== null) {
    if (!isPrivate && !target.written) {
      const listed = self.typePredicateListedForAny(file, e);
      if (listed !== null) return [listed, mayShortCircuit];
    }
    if (!isPrivate || lexical !== null) return [any_, mayShortCircuit];
    if (pinned(classesEnclosingPrivateName(self, file, e)).length === 0) {
      earlyGrammarErrorAt(self, spanOfToken(self, file, namePos), 18016, []);
      return [TYPE_ID_ANY, mayShortCircuit];
    }
  }
  const cyclesBefore = self.cycles;
  const workBefore = self.work;
  // `isThisPropertyAccessInConstructor`. The property is `autoType`, and `getTypeOfSymbol`
  // isn't called.
  if (hir.isJs && !isPrivate) {
    const initial = autoThisProperty(self, file, e, receiver, name);
    if (initial !== null) return [flowTypeOfAutoAccess(self, file, e, initial, target), mayShortCircuit];
  }
  const isSuper = hir.exprs[obj].kind.kind === ExprKindTag.Super;
  // `getPrivateIdentifierPropertyOfType` is given `leftType`.
  const holder = isPrivate ? receiver : apparentTypeOrTypeVariable(self, receiver, access.apparent);
  let found: [TypeId, Found] | null;
  if ((isPrivate && !isPrivateNameInReach(self, file, e, left, name)) || isApparentlyUnknown(self, receiver)) {
    found = null;
  } else if (target.written) {
    // You can't assign through an index signature of a type parameter's constraint.
    const toWrite = propertyTypeIn(self, file, left, holder, name, Access.Written);
    // `NoUncheckedIndexedAccess`
    // `getWriteTypeOfSymbol`
    const isRead = toWrite !== null && (toWrite[1] === Found.ByIndex ? !target.definite : !bound.isWriteOnlyAccess(hir, e));
    if (isRead) found = propertyTypeIn(self, file, left, holder, name, Access.Read);
    else found = toWrite;
  } else {
    found = propertyTypeIn(self, file, left, holder, name, Access.Read);
  }
  let found2: [TypeId, Found] | null;
  if (found === null && bound.isInTypeQuery(e)) {
    // `getPropertyOfTypeEx` with `includeTypeOnlyMembers`: used for a qualified name in
    // `typeof a.b`.
    const typeOnlyMember = typeOnlyMemberOfModule(self, receiver, name);
    found2 = typeOnlyMember !== null ? [typeOnlyMember, Found.Property] : null;
  } else {
    found2 = found;
  }
  // `getPropertyOfType(apparentType, ..)` reduces the apparent type, but nothing reduces `leftType`. Reducing
  // `U & { id: string }` lists the properties of `U`'s constraint, which creates them.
  if (self.neverInProgress.length !== 0) reduceApparentTypeOfIntersectionInProgress(self, access.apparent);
  const apparent = reduced(self, access.apparent);
  if (found2 === null) {
    // The lookup hit a cycle whose head is this expression or a caller, so not all members
    // are known. A cycle that began and ended inside the lookup, like two interfaces that
    // extend each other, is final. So is any cycle for a resolved enum object: its members
    // are its symbol's exports, and only its index signature depends on what
    // `resolveAnonymousTypeMembers` requests. The same goes for a class or interface whose
    // base types a caller is resolving, because `getBaseTypes` returns the ones found so
    // far.
    if (
      self.cycles !== cyclesBefore &&
      lowestTaintSince(self, wrapU64(workBefore + 1n)) <= self.frames.length &&
      !areBaseTypesInProgress(self, apparent)
    ) {
      const apparentData = check_Data(self, apparent);
      if (!(
        apparentData.it.kind === TypeDataKind.Anon &&
        apparentData.it.origin.kind === OriginKind.EnumObject &&
        !isInFlight(self, { kind: QueryKind.Shape, value: apparent })
      ))
        return [TYPE_ID_BLANK, mayShortCircuit];
    }
    // A single checker would have checked `file`, including this access, before those base
    // types were requested. Nothing is stored, so `file`'s task evaluates the access and
    // reports the error.
    const apparentData = check_Data(self, apparent);
    if (apparentData.it.kind === TypeDataKind.Ref) {
      const height = outermostInFlight(self, { kind: QueryKind.Bases, value: apparentData.it.target }, 0);
      if (height !== null && !self.isEmitting && !isReportedInTimeUnderResolution(self, height, file)) {
        markTaintedFrom(self, Math.max(self.frames.length - 1, 0));
        return [TYPE_ID_ERROR, mayShortCircuit];
      }
    }
    if (isPrivate) {
      // `#x in o` is narrowed like `"#x" in o`, not to the class. That produces a `#x`
      // that no class declares, and `o`'s correct type isn't known.
      const ref = propRef(self, apparent, name);
      if (ref !== null && ref[0].source.kind !== PropSourceKind.Symbol) return [TYPE_ID_BLANK, mayShortCircuit];
      if (checkPrivateIdentifierPropertyAccess(self, file, e, left, name, namePos, lexical)) return [TYPE_ID_ERROR, mayShortCircuit];
      if (isPlainJs(self, file) && pinned(classesEnclosingPrivateName(self, file, e)).length !== 0) {
        const nameText = pinned(declarationNameAt(self, file, namePos));
        const right = spanOfToken(self, file, namePos);
        earlyGrammarErrorAt(self, right, 1111, [{ kind: ArgKind.Bytes, value: nameText.bytes() }]);
      }
    }
    // `isJSLiteralType`. A property missing from a JavaScript object literal's type is
    // `any`.
    const isUncheckedJs = isUncheckedJsSuggestion(self, file, e, left);
    if (!target.written) {
      const held = typeOfNameThatSomeLiteralsHave(self, left, name);
      if (held !== null) return [held, mayShortCircuit];
    }
    if ((!isUncheckedJs || self.p.files.codeGraph.isCompileBuild) && isJsLiteralType(self, left)) return [TYPE_ID_ANY, mayShortCircuit];
    // `leftType.symbol == c.globalThisSymbol`
    if (isGlobalThisType(self, left)) {
      const right = spanOfRight(self, file, name, namePos);
      if (isBlockScopedGlobal(self, name)) {
        errorAt(self, right, 2339, [
          { kind: ArgKind.Atom, value: name },
          { kind: ArgKind.Type, value: left },
        ]);
      } else if (moduleOptions(self, file).noImplicitAny) {
        errorAt(self, right, 7017, [{ kind: ArgKind.Type, value: left }]);
      }
      return [TYPE_ID_ANY, mayShortCircuit];
    }
    if (atoms(self).bytes(name).length !== 0 && !checkAndReportErrorForExtendingInterface(self, file, e)) {
      const containing = check_Data(self, left).it.kind === TypeDataKind.ThisParam ? apparent : left;
      reportNonexistentProperty(self, file, e, name, namePos, containing, isUncheckedJs);
    }
    // The error type isn't narrowed.
    return [TYPE_ID_ERROR, mayShortCircuit];
  }
  const [declared, how] = found2;
  let prop: Pinned<Prop> | null;
  if (how === Found.ByIndex) {
    prop = null;
  } else {
    const ref = propRef(self, apparent, name);
    if (ref !== null) {
      const refProp = ref[0];
      prop = refProp;
    } else {
      // A property of a union, or of `Object` or `Function`.
      const propertyOfType = getPropertyOfType(self, apparent, name);
      prop = propertyOfType !== null ? propertyOfType[0] : null;
    }
  }
  if (how === Found.ByIndex) {
    const parentOfExpr = bound.parentOfExpr(e);
    let isDeleted: boolean = false;
    if (parentOfExpr.kind === ParentKind.Expr) {
      const p = parentOfExpr.value;
      const kind = hir.exprs[p].kind;
      if (kind.kind === ExprKindTag.Unary && kind.op === UnOp.Delete) isDeleted = true;
    }
    // `indexInfo.isReadonly && (IsAssignmentTarget(node) || isDeleteTarget(node))`
    if ((target.written || isDeleted) && isIndexInfoForNameReadonly(self, apparent, name)) {
      const start = startInsideParentheses(self, file, e);
      const node = endInsideParentheses(self, file, e);
      const printed = apparentTypeOfIntersection(self, apparent);
      errorAt(self, [file, start, node], 2542, [{ kind: ArgKind.Type, value: printed }]);
    }
    if (
      moduleOptions(self, file).noPropertyAccessFromIndexSignature &&
      !bound.isInTypeQuery(e) &&
      !isOfClassBelowUndeclaredClass(self, apparent)
    ) {
      const right = spanOfRight(self, file, name, namePos);
      errorAt(self, right, 4111, [{ kind: ArgKind.Atom, value: name }]);
    }
  } else {
    // `isSetonlyAccessor`
    if (isPrivate && !target.definite && prop !== null && (prop.flags & PROP_FLAGS_WRITE_ONLY) !== 0) {
      const start = startInsideParentheses(self, file, e);
      const node = endInsideParentheses(self, file, e);
      errorAt(self, [file, start, node], 2806, []);
    }
    // Every `a.b` gets here. `checkPropertyAccessibilityAtLocation` looks the property
    // up again and then starts with this same test. For an object type, which is its own
    // apparent type, it finds the same property, so the call is skipped.
    const isWithinReach =
      !isSuper &&
      isObjectType(self, apparent) &&
      prop !== null &&
      holdsFor(prop, prop2 => (prop2.flags & PROP_FLAGS_MAY_BE_OUT_OF_REACH) === 0 && prop2.source.kind !== PropSourceKind.Intersected);
    if (!isWithinReach) checkPropertyAccessibility(self, file, e, isSuper, apparent, name, namePos);
  }
  if (target.written && prop !== null) {
    if (isAssignmentToReadonlyEntity(self, file, e, obj, prop)) {
      const right = spanOfRight(self, file, name, namePos);
      const text = pinned(sourceText(self, file, right[1], right[2]));
      errorAt(self, right, 2540, [{ kind: ArgKind.Bytes, value: text.bytes() }]);
      return [TYPE_ID_ERROR, mayShortCircuit];
    }
  }
  // The access ends with its name.
  const right = hir.exprs[e].end;
  return [self.getFlowTypeOfAccessExpression(file, e, prop, declared, [file, namePos, right], target), mayShortCircuit];
}

/** `isUncheckedJSSuggestion(node, suggestion, true)`, where `suggestion` is `ty.symbol`. */
export function isUncheckedJsSuggestion(self: Checker, file: FileId, node: ExprId, ty: TypeId): boolean {
  if (!isPlainJs(self, file)) return false;
  const hir = checkerHir(self, file);
  const files = self.files;
  const symbolDeclaration = symbolDeclarationOfObjectType(self, ty);
  const declarationFile = symbolDeclaration !== null ? symbolDeclaration[0] : null;
  const symbolAtLocation = symbolOfType(self, ty);
  const suggestion = symbolAtLocation !== null && symbolAtLocation.kind === SymbolAtLocationKind.Symbol ? symbolAtLocation.value : null;
  // A type's symbol of any other kind never has a class as its value declaration.
  const valueDeclaration = suggestion !== null ? files.valueDeclaration(suggestion) : null;
  let suggestionHasNoExtendsOrDecorators: boolean;
  if (valueDeclaration !== null && valueDeclaration[1].kind === DeclKind.Class) {
    const declFile = valueDeclaration[0];
    const class_ = getValueOfDecl(valueDeclaration[1]);
    // `ClassOrConstructorParameterIsDecorated(false, ..)`: no parameter can be decorated.
    const owner: DecoratorOwner = { kind: DecoratorOwnerKind.Class, value: class_ };
    suggestionHasNoExtendsOrDecorators = exprIdIsSome(checkerHir(self, declFile).classes[class_].extends_);
    if (!suggestionHasNoExtendsOrDecorators) {
      const list = checkerHir(self, declFile).decorators;
      const all: Lasting<[DecoratorOwner, u32][]> = list !== null ? list.all() : [];
      suggestionHasNoExtendsOrDecorators = all.some(x => equalsDecoratorOwner(x[0], owner));
    }
  } else {
    suggestionHasNoExtendsOrDecorators = true;
  }
  const isClass = suggestion !== null && (files.flags(suggestion) & SYM_FLAGS_CLASS) !== 0;
  let isPropertyOfThis = !checkerBound(self, file).isInTypeQuery(node);
  if (isPropertyOfThis) {
    const kind = fileInCheckedKind(hir, node);
    isPropertyOfThis =
      kind.kind === ExprKindTag.Dot && hir.exprs[kind.obj].kind.kind === ExprKindTag.This && !isParenthesized(hir, kind.obj);
  }
  return (
    !(declarationFile !== null && declarationFile !== file && !files.module(declarationFile).isModule()) &&
    !((isClass || isPropertyOfThis) && suggestionHasNoExtendsOrDecorators)
  );
}

/**
 * `getFlowTypeOfAccessExpression` for a property whose type is `autoType`. `initial` is
 * `autoThisProperty`'s result and `target` is `e`'s `targetKind`.
 */
function flowTypeOfAutoAccess(self: Checker, file: FileId, e: ExprId, initial: TypeId, target: TargetKind): TypeId {
  "use inline";
  if (target.definite) return TYPE_ID_AUTO;
  return self.flowTypeOfProperty(file, e, initial);
}

/** `isAutoTypedProperty` */
function isAutoTypedProperty(self: Checker, sym: Sym): boolean {
  const valueDeclaration = valueDeclarationOfProperty(self, sym);
  if (!(valueDeclaration !== null && valueDeclaration[1].kind === DeclKind.Member)) return false;
  const file = valueDeclaration[0];
  const member = getValueOfDecl(valueDeclaration[1]);
  const hir = checkerHir(self, file);
  return (
    hir.withKind(hir.node<MemberId>(member, memberIdToNode)) === Kind.PropertyDeclaration &&
    typeNodeIdIsNone(hir.members[member].ty) &&
    exprIdIsNone(hir.members[member].init) &&
    followsUntypedVariables(self, file)
  );
}

/** `getDeclaringConstructor` for the symbol in `file` whose `Declarations` are `declarations`. */
export function getDeclaringConstructor(self: Checker, file: FileId, declarations: Lasting<[FileId, Decl][]>): FnId | null {
  const hir = checkerHir(self, file);
  let found: u32 | null = null;
  for (const declaration of declarations) {
    const f = ([declFile, declaration]: [FileId, Decl]): FnId | null => {
      let node: Node;
      if (declaration.kind === DeclKind.ThisProperty && declFile === file) {
        const e = declaration.value;
        node = hir.node<ExprId>(e, exprIdToNode);
      } else if (declaration.kind === DeclKind.Member && declFile === file) {
        const member = declaration.value;
        node = hir.node<MemberId>(member, memberIdToNode);
      } else {
        return null;
      }
      const container = hir.getThisContainer(node, false, false);
      return hir.withKind(container) === Kind.Constructor ? hir.functionOf(container) : null;
    };
    const fnId = f(declaration);
    if (fnId !== null) {
      found = fnId;
      break;
    }
  }
  return found;
}

/**
 * FOR SPEED. Returns the nearest ancestor of `e` that isn't a plain expression. A walk of more
 * than `LONG` steps notes where it ends for every `LONG`th node it passes, and the next one
 * stops at the first such node. Without this, the n terms of a sum take n * n steps.
 */
function parentOfWholeExpression(self: Checker, file: FileId, e: ExprId): Node {
  const hir = checkerHir(self, file);
  let node: Node = hir.parent(hir.node<ExprId>(e, exprIdToNode));
  let steps: u32 = 0;
  const passed = pinned(new Vec<u32>(64));
  while (hir.isPlainExpression(node)) {
    steps = (steps + 1) >>> 0;
    if (steps >= LONG) {
      const known = self.flowMemo.parentsOfLongExpressions;
      const k = node;
      const above = known.lookUp([file, k]);
      if (above !== undefined) {
        node = above;
        break;
      }
      if (steps % LONG === 0) passed.push(node);
    }
    node = hir.parent(node);
  }
  for (const below of passed.all()) self.flowMemo.parentsOfLongExpressions.insert([file, below], node);
  return node;
}

const LONG: u32 = 32;

/** `hir.thisContainerFrom(node, true, false)` */
function thisContainerOrArrowFunctionFrom(self: Checker, file: FileId, node: Node): Node {
  // As in `enclosingScopeOfExpr`.
  const hir = checkerHir(self, file);
  for (let i = 0; i < UNCACHED_STEPS; i++) {
    const thisContainerOrNodeAround = hir.thisContainerOrNodeAround(node, true, false);
    if (thisContainerOrNodeAround.kind === ControlFlowKind.Continue) node = thisContainerOrNodeAround.value;
    else return thisContainerOrNodeAround.value;
  }
  return thisContainerOrArrowFunctionFarOut(self, file, node);
}

const UNCACHED_STEPS: usize = 32;

function thisContainerOrArrowFunctionFarOut(self: Checker, file: FileId, node: Node): Node {
  "use cold";
  const hir = checkerHir(self, file);
  const passed = pinned(new Vec<u32>());
  let container: Node;
  for (;;) {
    const known = self.thisContainersAround.lookUp([file, node]);
    if (known !== undefined) {
      container = known;
      break;
    }
    passed.push(node);
    const thisContainerOrNodeAround = hir.thisContainerOrNodeAround(node, true, false);
    if (thisContainerOrNodeAround.kind === ControlFlowKind.Continue) {
      node = thisContainerOrNodeAround.value;
    } else {
      container = thisContainerOrNodeAround.value;
      break;
    }
  }
  const known = self.thisContainersAround;
  for (const item of passed.all()) known.insert([file, item], container);
  return container;
}

/**
 * `isThisPropertyAccessInConstructor`. `this.name = value` is a declaration only in a
 * JavaScript file, so only there does `getDeclaringConstructor` find one. `e` accesses
 * `receiver`'s property `name`. Returns `getFlowTypeOfProperty`'s initial type if `e` is
 * directly in the constructor that declares the property.
 */
function autoThisProperty(self: Checker, file: FileId, e: ExprId, receiver: TypeId, name: SemaAtom): TypeId | null {
  const above = parentOfWholeExpression(self, file, e);
  const hir = checkerHir(self, file);
  const container = thisContainerOrArrowFunctionFrom(self, file, above);
  if (hir.withKind(container) !== Kind.Constructor) return null;
  const container2 = hir.functionOf(container);
  const apparent = apparentType(self, receiver);
  const ref = propRef(self, apparent, name);
  if (ref === null) return null;
  const prop = ref[0];
  const source = prop.source;
  if (source.kind !== PropSourceKind.Symbol) return null;
  const sym = source.value;
  if (sym.file !== file) return null;
  const declarations = declarationsOfProperty(self, sym);
  const isAutoTyped = isAutoTypedProperty(self, sym);
  let constructor_: FnId | null;
  if (isDeclaredByAssignment(self, sym)) {
    const thisAssignmentDeclaration = isConstructorDeclaredThisProperty(self, file, listDeref(declarations));
    if (thisAssignmentDeclaration.kind === ThisAssignmentDeclarationKind.Constructor) constructor_ = thisAssignmentDeclaration.value;
    else constructor_ = null;
  } else if (isAutoTyped && hir.isThisProperty(hir.node<ExprId>(e, exprIdToNode))) {
    constructor_ = getDeclaringConstructor(self, file, listDeref(declarations));
  } else {
    constructor_ = null;
  }
  if (constructor_ !== container2) return null;
  const valueDeclaration = valueDeclarationOfProperty(self, sym);
  let hasDeclareModifier: boolean = false;
  if (valueDeclaration !== null && valueDeclaration[1].kind === DeclKind.Member) {
    const declFile = valueDeclaration[0];
    const member = getValueOfDecl(valueDeclaration[1]);
    if (fileInFindModifier(checkerHir(self, declFile), checkerHir(self, declFile).members[member].modifiers, FLAGS_AMBIENT) !== null) {
      hasDeclareModifier = true;
    }
  }
  // `getFlowTypeOfProperty`
  if (isAutoTyped && !hasDeclareModifier) return TYPE_ID_UNDEFINED;
  const class_ = classOfMemberFn(self, file, container2);
  if (class_ === null) return null;
  const inherited = typeOfPropertyInBaseClass(self, file, class_, name);
  return inherited ?? TYPE_ID_UNDEFINED;
}

/**
 * `lookupSymbolForPrivateIdentifierDeclaration` and `getPrivateIdentifierPropertyOfType`.
 * `e`'s `#name` is the one declared by the innermost enclosing class that declares one, and
 * `receiver` must have that same member.
 */
export function isPrivateNameInReach(self: Checker, file: FileId, e: ExprId, receiver: TypeId, name: SemaAtom): boolean {
  return arenaFewMapContainsKey(checkerBound(self, file).privateClass, e) && getPropertyOfType(self, receiver, name) !== null;
}

/**
 * Returns the type of the export `name` of the module whose type is `ty`, if it resolves to a
 * value even though it's exported or imported as type-only. An alias that doesn't resolve is
 * an error, and an error symbol has every meaning, including value.
 */
function typeOnlyMemberOfModule(self: Checker, ty: TypeId, name: SemaAtom): TypeId | null {
  const tyData = check_Data(self, ty);
  let module: Sym;
  if (tyData.it.kind === TypeDataKind.Anon && tyData.it.origin.kind === OriginKind.Module) {
    module = tyData.it.origin.value;
  } else if (tyData.it.kind === TypeDataKind.Anon && tyData.it.origin.kind === OriginKind.Namespace && !tyData.it.origin.withDefault) {
    // With a `default` of its own, it's a copy of the properties (`getSpreadType`), which
    // aren't type-only.
    const sym: Sym | null = symbolOfModuleValue(self, tyData.it.origin.module);
    if (sym === null) return null;
    module = sym;
  } else {
    return null;
  }
  const export_ = self.files.moduleExport(module, name);
  if (export_ === null) return null;
  const flags = getSymbolFlags(self, export_);
  // `resolveAlias` reports why it finds no target.
  if (flags === 0x7fffffff) checkTargetOfAliasSymbol(self, export_);
  return (flags & SYM_FLAGS_VALUE) !== 0 ? typeOfSymbol(self, export_) : null;
}

/** `templateConstraintType` */
export function templateConstraintType(self: Checker): TypeId {
  return checkerUnion(self, TEMPLATE_CONSTRAINT_TYPE_TABLE);
}

/** `isTypeAssignableTo(t, c.templateConstraintType)` */
function isAssignableToTemplateConstraintType(self: Checker, t: TypeId): boolean {
  // FOR SPEED: most spans are strings and numbers. Such a type, or its base primitive type,
  // is a member of the union, and the comparison wouldn't resolve anything else.
  const flags = checkerFlags(self, t);
  if (((flags & MEMBERS) !== 0 && (flags & TF_UNION) === 0) || t === TYPE_ID_BOOLEAN) return true;
  const constraint = templateConstraintType(self);
  return isAssignable(self, t, constraint);
}

const MEMBERS: u32 = STRING_LIKE | NUMBER_LIKE | BIGINT_LIKE | BOOLEAN_LIKE | NULLABLE;

/**
 * `checkElementAccessExpression`. Returns the type of `a[b]` when it's reached, as
 * `getFlowTypeOfAccessExpression` returns it, and whether the chain may short-circuit before
 * it. `checkIndexedAccessIndexType` hasn't run yet. 2536, 4105 and 2542 use this type.
 */
function typeOfElementAccessUnchecked(self: Checker, file: FileId, e: ExprId): [TypeId, boolean] {
  const hir = checkerHir(self, file);
  const kind = fileInCheckedKind(hir, e);
  if (kind.kind !== ExprKindTag.Index) return [TYPE_ID_BLANK, false];
  const { obj, index } = kind;
  const [object, mayShortCircuit]: [TypeId, boolean] = chainReceiver(self, file, obj, kind.chain);
  const receiver = checkNonNullType(self, file, obj, object);
  const target = targetKind(self, file, e);
  // `getWidenedType(exprType)`. An assignment target or callee is looked up in the object's
  // widened type.
  const receiver2 = target.written || isCalled(self, file, e) ? getWidenedType(self, receiver) : receiver;
  const key = typeOfExpr(self, file, index);
  if (isAny(self, receiver2) && !target.written) {
    const listed = self.typePredicateListedForAny(file, e);
    if (listed !== null) return [listed, mayShortCircuit];
  }
  // `isErrorType(objectType) || objectType == silentNeverType`. The object type is returned
  // as is, neither indexed nor narrowed.
  if (isErrorType(self, receiver2) || receiver2 === TYPE_ID_SILENT_NEVER) return [receiver2, mayShortCircuit];
  // A `const` enum can only be indexed by a string literal.
  if (!isStringLiteralLike(hir, index) && isConstEnumObject(self, receiver2)) {
    if (!hir.hasErrors) errorAt(self, spanOfParenthesizedExpr(self, file, index), 2476, []);
    return [TYPE_ID_ERROR, mayShortCircuit];
  }
  // `isForInVariableForNumericPropertyNames`: the variable of a `for..in` over an object with
  // numeric property names is treated as a number here.
  const key2 = isForInVariableForNumericNames(self, file, index) ? TYPE_ID_NUMBER : key;
  // `AccessFlagsNoIndexSignatures`
  const noIndexSignatures =
    target.written && isGenericObjectType(self, receiver2) && check_Data(self, receiver2).it.kind !== TypeDataKind.ThisParam;
  const cyclesBefore = self.cycles;
  const workBefore = self.work;
  // `getPropertyTypeForIndexType`. `isThisPropertyAccessInConstructor` makes the property
  // `autoType`.
  if (hir.isJs) {
    const name = propertyNameOfType(self, key2);
    if (name !== null) {
      const initial = autoThisProperty(self, file, e, receiver2, name);
      if (initial !== null) return [flowTypeOfAutoAccess(self, file, e, initial, target), mayShortCircuit];
    }
  }
  let accessFlags: AccessFlags = 0;
  if (target.written) accessFlags |= ACCESS_FLAGS_WRITING;
  else accessFlags &= ~ACCESS_FLAGS_WRITING & 0xffff;
  if (!target.definite) accessFlags |= ACCESS_FLAGS_EXPRESSION_POSITION;
  else accessFlags &= ~ACCESS_FLAGS_EXPRESSION_POSITION & 0xffff;
  if (noIndexSignatures) accessFlags |= ACCESS_FLAGS_NO_INDEX_SIGNATURES;
  else accessFlags &= ~ACCESS_FLAGS_NO_INDEX_SIGNATURES & 0xffff;
  const found = indexedAccessOfElementAccess(self, receiver2, key2, accessFlags, [file, e]);
  // The lookup hit a cycle whose head is this expression or a caller, so not all members
  // are known.
  // `core.OrElse(c.getIndexedAccessTypeOrUndefined(..), c.errorType)`
  const declared =
    found ??
    (found === null && self.cycles !== cyclesBefore && lowestTaintSince(self, wrapU64(workBefore + 1n)) <= self.frames.length
      ? TYPE_ID_BLANK
      : TYPE_ID_ERROR);
  // `getPropertyTypeForIndexType`. Each member of a union of keys is a property name.
  let holds: boolean = canMarkPropertiesAsReferenced(self, file) && !isGeneric(self, key2);
  if (holds) {
    holds = !self.keysThatNameNoPrivateMember.has([receiver2, key2]);
  }
  if (holds) {
    let noneIsPrivate: boolean = true;
    for (const k of parts(self, key2)) {
      const name = propertyNameOfType(self, k);
      if (name !== null) {
        const more = markPropertyAsReferenced(self, file, receiver2, name, e);
        noneIsPrivate &&= more;
      }
    }
    if (noneIsPrivate) self.keysThatNameNoPrivateMember.insert([receiver2, key2]);
  }
  // `getResolvedSymbolOrNil(node)`: the property `getPropertyTypeForIndexType` found for a
  // key that is a property name, unless it returned nil.
  const name = propertyNameOfType(self, key2);
  let prop: Pinned<Prop> | null;
  if (name !== null && found !== null) {
    const apparent = apparentType(self, receiver2);
    const ref = propRef(self, apparent, name);
    if (ref !== null) {
      const refProp = ref[0];
      prop = refProp;
    } else {
      // A property of a union, or of `Object` or `Function`.
      const propertyOfType = getPropertyOfType(self, apparent, name);
      prop = propertyOfType !== null ? propertyOfType[0] : null;
    }
  } else {
    prop = null;
  }
  const indexExpression = startOf(self, file, index);
  const indexExpression2 = endOfExpr(self, file, index);
  return [self.getFlowTypeOfAccessExpression(file, e, prop, declared, [file, indexExpression, indexExpression2], target), mayShortCircuit];
}

/** `checkIndexedAccessIndexType` */
export function checkIndexedAccessIndexType(self: Checker, ty: TypeId, accessNode: [FileId, u32, u32], e: ExprId | null): TypeId {
  const tyData = check_Data(self, ty);
  if (tyData.it.kind !== TypeDataKind.IndexedAccess) return ty;
  const { obj, index } = tyData.it;
  const code = invalidIndexKeyCode(self, obj, index);
  if (code !== null && code === 4105) {
    const name = propertyNameOfType(self, index) ?? ATOM_NONE;
    errorAt(self, accessNode, 4105, [{ kind: ArgKind.Atom, value: name }]);
  } else if (code !== null) {
    errorAt(self, accessNode, code, [
      { kind: ArgKind.Type, value: index },
      { kind: ArgKind.Type, value: obj },
    ]);
  } else {
    if (e !== null && isAssignmentTarget(self, accessNode[0], e)) {
      const origin = mappedOrigin(self, obj);
      if (origin !== null) {
        const [mappedFile, node] = origin;
        if (mappedDecl(self, mappedFile, node).readonly === MappedModifier.Add) {
          errorAt(self, accessNode, 2542, [{ kind: ArgKind.Type, value: obj }]);
        }
      }
    }
    return ty;
  }
  return TYPE_ID_ERROR;
}

/**
 * Returns the type of `a.b`, `a[b]` or `a()` when it's reached, and whether its optional chain
 * may short-circuit before it.
 */
function typeOfLink(self: Checker, file: FileId, e: ExprId): [TypeId, boolean] {
  const hir = checkerHir(self, file);
  const kind = fileInCheckedKind(hir, e);
  switch (kind.kind) {
    case ExprKindTag.Dot:
      return typeOfPropertyAccess(self, file, e);
    case ExprKindTag.Index: {
      const [ty, mayShortCircuit]: [TypeId, boolean] = typeOfElementAccessUnchecked(self, file, e);
      // Its source position is only computed when there is something to check.
      if (check_Data(self, ty).it.kind !== TypeDataKind.IndexedAccess) return [ty, mayShortCircuit];
      const accessNode = spanOfExpr(self, file, e);
      return [checkIndexedAccessIndexType(self, ty, accessNode, e), mayShortCircuit];
    }
    case ExprKindTag.Call: {
      if (isCommonjsRequire(self, file, e)) {
        // `checkCallExpression`: the type of a `require` call is the module.
        // `resolveExternalModuleTypeByLiteral`
        // `getEmitSyntaxForUsageLocationWorker`. `require`'s argument resolves as CommonJS
        // in every file.
        const specifier = requiredSpecifier(hir, e);
        const module = specifier !== null ? self.files.moduleOfSpecifierAs(file, specifier, self.files.modeOfRequire(file)) : null;
        if (module !== null) return [typeOfAliasTarget(self, resolveExternalModuleSymbol(self, module)), false];
        return [TYPE_ID_ANY, false];
      }
      const c = kind.value;
      // Under `CheckModeSkipGenericFunctions`, `resolveCallExpression` defers a call to a
      // generic function that returns a function. It returns `resolvingSignature`, which
      // `checkCallExpression` turns into `silentNeverType`. `getResolvedSignature`
      // returns a cached signature before that.
      if (
        (check_CheckMode(self) & CHECK_MODE_SKIP_GENERIC_FUNCTIONS) === CHECK_MODE_SKIP_GENERIC_FUNCTIONS &&
        self.p.calls.lookUp(self.task, [file, e]) === undefined &&
        defersCallOfGenericFunction(self, file, e)
      ) {
        // `skippedGenericFunction`
        if ((check_CheckMode(self) & CHECK_MODE_INFERENTIAL) === CHECK_MODE_INFERENTIAL) {
          const level = getInferenceContext(self, file, e);
          if (level !== null) {
            const n = self.inferenceContexts.room[level].context;
            if (n !== null) n.skippedGenericFunction = true;
          }
        }
        return [TYPE_ID_SILENT_NEVER, false];
      }
      const resolved = resolvedCallWithReturn(self, file, e);
      const call = hir.calls[c];
      const chain = call.chain;
      let mayShortCircuit: boolean;
      switch (chain) {
        case Chain.No:
          mayShortCircuit = false;
          break;
        case Chain.Start: {
          const callee = typeOfExpr(self, file, call.callee);
          mayShortCircuit = isSomeTypeOfKind(self, callee, NULLABLE | VOID);
          break;
        }
        default:
          // `getOptionalExpressionType`. Whether the callee itself may be `undefined`
          // doesn't count.
          mayShortCircuit = chainReceiver(self, file, call.callee, Chain.Continue)[1];
          break;
      }
      // `checkCallExpression`
      if (isSymbolLike(self, resolved.ret) && isSymbolOrSymbolForCall(self, file, e))
        return [getEsSymbolLikeTypeForNode(self, file, e), mayShortCircuit];
      return [resolved.ret, mayShortCircuit];
    }
    case ExprKindTag.NonNull: {
      const x = kind.value;
      if (isInOptionalChain(self, file, x)) {
        // `checkNonNullChain` removes the previous link's own nullability but keeps the
        // possibility that the chain short-circuited.
        const [ty, mayShortCircuit]: [TypeId, boolean] = typeOfLink(self, file, x);
        return [self.nonNullable(ty), mayShortCircuit];
      }
      break;
    }
  }
  return [typeOfExpr(self, file, e), false];
}

function typeOfExprUncached(self: Checker, file: FileId, e: ExprId): TypeId {
  const hir = checkerHir(self, file);
  const kind = fileInCheckedKind(hir, e);
  switch (kind.kind) {
    case ExprKindTag.Missing: {
      // `checkIdentifier`: the placeholder the parser synthesizes for a missing expression is
      // an error, so it is compatible with anything. A hole in an array literal is handled
      // differently.
      const parentOfExpr = checkerBound(self, file).parentOfExpr(e);
      if (parentOfExpr.kind === ParentKind.Expr) {
        const parent = parentOfExpr.value;
        if (hir.exprs[parent].kind.kind === ExprKindTag.Array) return undefinedWidening(self);
      }
      return TYPE_ID_ERROR;
    }
    case ExprKindTag.Ident: {
      const name = kind.value;
      return typeOfIdentifier(self, file, e, name);
    }
    case ExprKindTag.This:
      return checkThisExpression(self, file, e);
    case ExprKindTag.Super:
      return checkSuperExpression(self, file, e);
    case ExprKindTag.Null:
      return nullWidening(self);
    case ExprKindTag.True:
      return TYPE_ID_FRESH_TRUE;
    case ExprKindTag.False:
      return TYPE_ID_FRESH_FALSE;
    case ExprKindTag.Number: {
      const n = kind.value;
      return numberLiteral(self, hir.numbers[n], true);
    }
    case ExprKindTag.PrivateIdentifier:
      // `checkPrivateIdentifierExpression`
      // `checkJsxFragment`: `any` where `getJsxElementTypeAt` is the error type.
      return TYPE_ID_ANY;
    case ExprKindTag.String:
      return stringLiteral(self, kind.value, true);
    case ExprKindTag.JsxText:
      return stringLiteral(self, kind.value, true);
    case ExprKindTag.BigInt: {
      const text = kind.value;
      return freshBigintLiteral(self, text, false);
    }
    case ExprKindTag.Regex:
      return globalRef(self, KNOWN_RegExp, []);
    case ExprKindTag.Template: {
      const exprs = kind.exprs;
      // `checkTemplateExpression`
      // The comparison runs for every span, whether or not the types are used. Comparing
      // `this` with a union resolves the type of every property of the class.
      const types = pinned(new Vec<u32>(64));
      const range: [usize, usize] = exprs.range();
      const all = hir.ids;
      const from = range[0];
      const to = range[1];
      for (let i = from; i < to; i++) {
        const t = typeOfExpr(self, file, exprIdFrom(all[i]));
        types.push(t === TYPE_ID_BLANK || isAssignableToTemplateConstraintType(self, t) ? t : TYPE_ID_STRING);
      }
      // The value it evaluates to, if that can be determined from the source text alone.
      // `IsTaggedTemplateExpression(node.Parent)`: neither the tag nor the template of a
      // tagged template is evaluated.
      const parentOfExpr = checkerBound(self, file).parentOfExpr(e);
      let holds: boolean;
      done: {
        if (parentOfExpr.kind === ParentKind.Expr) {
          const p = parentOfExpr.value;
          const kind = hir.exprs[p].kind;
          if (kind.kind === ExprKindTag.TaggedTemplate && (hir.calls[kind.value].callee === e || fileInTemplateOf(hir, kind.value) === e)) {
            holds = true;
            break done;
          }
        }
        holds = false;
      }
      const isTag = holds && !isParenthesized(hir, e);
      if (!isTag) {
        const enumValue = constantValue(self, file, e);
        if (enumValue !== null && enumValue.kind === EnumValueKind.String) {
          const text = enumValue.value;
          return stringLiteral(self, text, true);
        }
      }
      // `isTemplateLiteralContext`: as an element access key it is typed by its
      // possible values.
      let constContext = isConstContext(self, file, e);
      if (!constContext) {
        const parentOfExpr = checkerBound(self, file).parentOfExpr(e);
        done2: {
          if (parentOfExpr.kind === ParentKind.Expr) {
            const kind = fileInCheckedKind(hir, parentOfExpr.value);
            if (kind.kind === ExprKindTag.Index && kind.index === e) {
              constContext = true;
              break done2;
            }
          }
          constContext = false;
        }
      }
      const expectsLiteral =
        constContext ||
        isSomeAnd(contextualType(self, file, e, 0), c => parts(self, c).some(x => isTemplateLiteralContextualType(self, x)));
      if (!expectsLiteral) return TYPE_ID_STRING;
      const range2 = fileInTemplateTexts(hir, exprs).range();
      const ids = hir.ids;
      const from2 = range2[0];
      const to2 = range2[1];
      const texts = pinned(new Vec<u32>());
      texts.reserve(Math.max(to2 - from2, 0));
      for (let i = from2; i < to2; i++) {
        texts.push(atomFrom(ids[i]));
      }
      return templateType(self, texts.all(), types.all());
    }
    case ExprKindTag.TaggedTemplate:
    case ExprKindTag.New:
      return resolvedCallWithReturn(self, file, e).ret;
    case ExprKindTag.Array: {
      const items = kind.value;
      pushCachedContextualType(self, file, e);
      const ty = typeOfArrayLiteral(self, file, e, items);
      popContextualType(self);
      return ty;
    }
    case ExprKindTag.Object: {
      const props = kind.value;
      pushCachedContextualType(self, file, e);
      const ty = typeOfObjectLiteral(self, file, e, props);
      popContextualType(self);
      return ty;
    }
    case ExprKindTag.Fn: {
      const func = kind.value;
      checkNodeDeferred(self, file, e);
      return checkFunctionExpressionOrObjectLiteralMethod(self, file, e, func);
    }
    case ExprKindTag.Class: {
      const class_ = kind.value;
      // `checkClassExpression`
      // `checkClassLikeDeclaration` has no check mode.
      const outer = suspendRecheck(self);
      checkClassLikeDeclaration(self, file, class_);
      endRecheck(self, outer);
      checkNodeDeferred(self, file, e);
      const sym = classSym(self, file, class_);
      return typeOfSymbol(self, sym);
    }
    case ExprKindTag.Dot:
    case ExprKindTag.Index:
    case ExprKindTag.Call: {
      const [ty, mayShortCircuit]: [TypeId, boolean] = typeOfLink(self, file, e);
      if (mayShortCircuit) return optional(self, ty);
      return ty;
    }
    case ExprKindTag.Unary:
      return typeOfUnary(self, file, e, kind.op, kind.operand);
    case ExprKindTag.Binary:
      return typeOfBinary(self, file, e, kind.op, kind.left, kind.right);
    case ExprKindTag.Assign: {
      const op = kind.op !== 255 ? (kind.op as BinOp) : null;
      const { target, value } = kind;
      if (op === null) {
        // `checkBinaryLikeExpression`: the left operand first. A pattern is
        // destructured, not checked as an expression.
        const isPattern =
          exprIdIsSome(target) &&
          holdsFor(hir.exprs[target].kind, kind => kind.kind === ExprKindTag.Object || kind.kind === ExprKindTag.Array) &&
          !isParenthesized(hir, target);
        if (!isPattern) typeOfExpr(self, file, target);
        const source = typeOfExpr(self, file, value);
        precheckAssignment(self, file, e, target, source);
        // `checkObjectLiteralAssignment`
        if (isPattern && self.p.files.options.strictNullChecks) {
          const kind = hir.exprs[target].kind as ExprKind;
          if (kind.kind === ExprKindTag.Object && kind.value.isEmpty()) return self.nonNullType(source);
        }
        return source;
      }
      return typeOfBinary(self, file, e, op, target, value);
    }
    case ExprKindTag.Cond: {
      const test = kind.test;
      // `checkConditionalExpression`
      const branches2 = fileInBranches(hir, kind.branches);
      const { yes, no } = branches2;
      const tested = typeOfExpr(self, file, test);
      checkTruthinessOfType(self, file, test, tested);
      precheckWith(self, c => {
        const body: Parent = { kind: ParentKind.Expr, value: yes } as Parent;
        checkTestingKnownTruthyCallableOrAwaitableOrEnumMemberType(c, file, test, body);
      });
      const yes2 = typeOfExpr(self, file, yes);
      const no2 = typeOfExpr(self, file, no);
      return unionReduced(self, [yes2, no2]);
    }
    case ExprKindTag.Spread:
      return typeOfExpr(self, file, kind.value);
    case ExprKindTag.Satisfies: {
      const { expr: x, ty } = kind;
      // `checkSatisfiesExpression`
      precheckTypeNode(self, file, ty);
      const source = typeOfExpr(self, file, x);
      const target = typeFromNode(self, file, ty);
      if (isErrorType(self, target)) return target;
      // `checkSourceFile` reports errors for the stored type. A type derived from what
      // a loop has collected so far isn't stored, and the next check doesn't see one that
      // isn't `links.resolvedType`, but their errors are reported too. In each case the
      // comparison, the elaboration and the printing of a message can close a circularity.
      const incomplete =
        self.frames.length > 0 &&
        holdsFor(self.frames.room[self.frames.length - 1], frame => (frame.incompleteFlow as boolean) || frame.hasReadUnassignedType);
      const reportedLater = pinned(new Records<Reported>());
      const output: Pinned<Records<Reported>> | null = !incomplete ? reportedLater : null;
      checkSatisfies(self, file, e, x, source, ty, output);
      return source;
    }
    case ExprKindTag.AsConst: {
      const ty = typeOfExpr(self, file, kind.value);
      return regular(self, ty);
    }
    case ExprKindTag.Await: {
      // `checkAwaitExpression`
      const ty = typeOfExpr(self, file, kind.value);
      return checkAwaitedType(self, ty, true, spanOfExpr(self, file, e), 1320);
    }
    case ExprKindTag.Yield:
      return typeOfYield(self, file, e, kind.value, kind.star);
    case ExprKindTag.As: {
      const { expr, ty } = kind;
      // `checkAssertion`. The callers of `getQuickTypeOfExpression` call `quickTypeOfExpr`
      // first.
      typeOfExpr(self, file, expr);
      precheckTypeNode(self, file, ty);
      checkNodeDeferred(self, file, e);
      return typeFromNode(self, file, ty);
    }
    case ExprKindTag.NonNull: {
      const x = kind.value;
      // `checkNonNullAssertion`
      if (isInOptionalChain(self, file, x) && isNonNullChain(self, file, e)) {
        const [ty, mayShortCircuit]: [TypeId, boolean] = typeOfLink(self, file, e);
        if (mayShortCircuit) return optional(self, ty);
        return ty;
      }
      const ty = typeOfExpr(self, file, x);
      return self.nonNullable(ty);
    }
    case ExprKindTag.Instantiation: {
      const expr = kind.expr;
      // `checkExpressionWithTypeArguments`
      const typeArgs = fileInListAt(hir, kind.typeArgs);
      precheckTypeNodes(self, file, typeArgs);
      const ty = typeOfExpr(self, file, expr);
      const args = pinned(typesFromNodes(self, file, typeArgs));
      return withTypeArguments(self, ty, args.all(), { kind: InstantiationExpressionKind.Expr, first: file, second: e });
    }
    case ExprKindTag.Jsx: {
      const j = kind.value;
      const list = hir.jsx;
      const isFragment = exprIdIsNone((list !== null ? list.all() : [])[j].tag);
      if (!isFragment) checkNodeDeferred(self, file, e);
      // `checkJsxFragment` defers nothing. It calls
      // `checkJsxOpeningLikeElementOrOpeningFragment`, then
      // `checkJsxChildren(node, CheckModeNormal)`.
      if (isFragment) {
        resolvedSignature(self, file, e);
        const outer = suspendRecheck(self);
        pinned(jsxChildTypes(self, file, e));
        endRecheck(self, outer);
      }
      const ty = jsxElementType(self, file, hir.node<ExprId>(e, exprIdToNode));
      if (isFragment && isErrorType(self, ty)) return TYPE_ID_ANY;
      return ty;
    }
    case ExprKindTag.ImportCall: {
      const args = kind.args;
      precheckWith(self, c => {
        aliasesImportCallOrMetaProperty(c, file, e);
      });
      return typeOfImportCall(self, file, e, fileInIdAt(checkerHir(self, file), args, 0));
    }
    case ExprKindTag.ImportMeta:
      // `checkImportMetaProperty`: `getGlobalImportMetaType`
      return globalRefChecked(self, ImportMeta, []);
    case ExprKindTag.NewTarget:
      return typeOfNewTarget(self, file, e);
  }
  unreachable();
}

/** `isTemplateLiteralContextualType` */
function isTemplateLiteralContextualType(self: Checker, ty: TypeId): boolean {
  // Among generic types, `keyof T` is a primitive.
  const tyData = check_Data(self, ty);
  if (
    tyData.it.kind === TypeDataKind.StringLit ||
    tyData.it.kind === TypeDataKind.Template ||
    (tyData.it.kind === TypeDataKind.EnumLit && tyData.it.value.kind === EnumValueKind.String)
  )
    return true;
  if (tyData.it.kind === TypeDataKind.Keyof) return false;
  if (!isDeferred(self, ty)) return false;
  const constraint = baseConstraint(self, ty);
  return maybeTypeOfKind(self, constraint, STRING_LIKE);
}

/**
 * `maybeTypeOfKind`: true if `ty` has one of the flags in `kind`. For a union or an intersection, true if any
 * member does. The flags of the union itself, such as `boolean`, don't count.
 */
export function maybeTypeOfKind(self: Checker, ty: TypeId, kind: u32): boolean {
  "use inline";
  return (checkerTypes(self).memberFlags(ty) & kind) !== 0;
}

/** `maybeTypeOfKindConsideringBaseConstraint` */
export function maybeTypeOfKindConsideringBaseConstraint(self: Checker, ty: TypeId, kind: u32): boolean {
  if (maybeTypeOfKind(self, ty, kind)) return true;
  const baseConstraint = baseConstraintOf(self, ty);
  return baseConstraint !== null && maybeTypeOfKind(self, baseConstraint, kind);
}

/** `getFreshTypeOfLiteralType(getBigIntLiteralType(..))` */
function freshBigintLiteral(self: Checker, text: SemaAtom, negative: boolean): TypeId {
  return intern(self, new Held({ kind: TypeDataKind.BigIntLit, text, negative, fresh: true }));
}

/** `checkImportCallExpression`, for the call `e`, which is `import(specifier)`. */
function typeOfImportCall(self: Checker, file: FileId, e: ExprId, specifier: ExprId): TypeId {
  const hir = checkerHir(self, file);
  const files = self.files;
  const node = spanOfExpr(self, file, e);
  // `getEmitSyntaxForUsageLocationWorker`. An `import()`'s emit format doesn't depend only on
  // the file.
  const usage = files.emitSyntaxOfImportCall(file);
  const mode = files.modeOfImportCall(file);
  const kind = hir.exprs[specifier].kind;
  let module: Sym | null;
  if (kind.kind === ExprKindTag.String && !isParenthesized(hir, specifier)) {
    const text = kind.value;
    // `resolveExternalModuleName`: `IsStringLiteralLike(moduleReferenceExpression)`
    module = files.moduleOfSpecifierAs(file, text, mode);
  } else {
    module = null;
  }
  // An unresolved module is an error, so the result is compatible with anything.
  if (module === null) return createPromiseReturnType(self, node, true, TYPE_ID_ANY);
  const module2 = module;
  // The value of `export =`, if the module has one.
  let ty: TypeId = typeOfAliasTarget(self, resolveExternalModuleSymbol(self, module2));
  if (!isAny(self, ty)) {
    // `createDefaultPropertyWrapperForModule`
    const default_ = pinned(
      new Prop(
        /* name */ KNOWN_default,
        /* flags */ 0,
        { kind: PropSourceKind.Type, value: ty },
        MAPPER_ID_IDENTITY,
        /* nameType */ TYPE_ID_BLANK,
      ),
    );
    const base = pinned(Shape.newIn());
    const wrapper = synth(
      self,
      new Shape(
        base.symbolDeclaredAt,
        base.symbol,
        /* props */ vecFromIterIn2<Pinned<Prop>>([default_]),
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
        /* defaultOf */ module2,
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
    // `isOnlyImportableAsDefault`: under Node a JSON module has only a default export.
    if (files.isOnlyImportableAsDefault<[FileId, ResolutionMode]>([file, usage], module2)) {
      // `getTypeWithSyntheticDefaultOnly`
      ty = wrapper;
    } else if (hasSyntheticDefaultImportType<[FileId, ResolutionMode]>(self, ty, [file, usage], module2)) {
      // `getTypeWithSyntheticDefaultImportType`: a module that may be its own default
      // export gets a synthetic default, which overrides its own.
      const withDefault = isValidSpreadType(self, ty) ? spread(self, ty, wrapper) : wrapper;
      // The symbol synthesized for it is a type literal without members, so
      // `IsEmptyAnonymousObjectType` treats it as `{}`.
      ty = mapType(self, withDefault, (c, m) => {
        const data2 = check_Data(c, m);
        if (data2.it.kind === TypeDataKind.Synth) {
          const shape = data2.it.value;
          const isSpread = literalnessIsOfExpression(shape.literal);
          const base2 = pinned(shape.cloneIn2());
          return synth(
            c,
            new Shape(
              base2.symbolDeclaredAt,
              base2.symbol,
              base2.props.moved(),
              base2.call.moved(),
              base2.construct.moved(),
              base2.index.moved(),
              isSpread ? Literalness.SyntheticDefaultLiteral : Literalness.SyntheticDefault,
              /* isRegular */ isSpread,
              base2.containsWideningType,
              base2.isJsLiteral,
              base2.isObjectRestType,
              base2.instantiationExpression,
              base2.instantiationTarget,
              /* defaultOf */ module2,
              base2.createdFrom,
              base2.spreadRank,
              base2.propertiesOf,
              base2.singleSignatureArguments,
              base2.hasNoInstantiableSymbol,
              base2.patternAt,
              base2.constructedBy,
              base2.mapper,
            ),
          );
        }
        return m;
      });
    }
  }
  return createPromiseReturnType(self, node, true, ty);
}

/**
 * `isCommonJSRequire`: `require("m")` in JavaScript, where the program itself doesn't define
 * `require`.
 */
export function isCommonjsRequire(self: Checker, file: FileId, e: ExprId): boolean {
  const hir = checkerHir(self, file);
  if (!hir.isJs || requiredSpecifier(hir, e) === null) return false;
  const kind = hir.exprs[e].kind;
  if (kind.kind !== ExprKindTag.Call) return false;
  const c = kind.value;
  const sym = symbolOfIdentifier(self, file, hir.calls[c].callee, require);
  if (sym === null) return true;
  const flags = self.files.flags(sym);
  if ((flags & SYM_FLAGS_ALIAS) !== 0) return false;
  // `GetDeclarationOfKind`. The first function declaration (for a function) or else the first
  // variable declaration has to be ambient.
  const all = listDeref<[FileId, Decl]>(self.files.declsOf(sym));
  let isFirstAmbient: boolean | null = null;
  for (const [f, decl] of all) {
    const declHir = checkerHir(self, f);
    let x: boolean | null;
    if (decl.kind === DeclKind.Fn && (flags & SYM_FLAGS_FUNCTION) !== 0) {
      const func = decl.value;
      x = (declHir.fns[func].flags & FLAGS_AMBIENT) !== 0 || declHir.kind === FileKind.Declaration;
    } else if (decl.kind === DeclKind.Var && (flags & SYM_FLAGS_FUNCTION) === 0) {
      const pat = decl.value;
      const x2 = checkerBound(self, f).patParent[pat];
      if (x2.kind === PatParentKind.Var) {
        const d = x2.value;
        x = (declHir.varDecls[d].flags & FLAGS_AMBIENT) !== 0 || declHir.kind === FileKind.Declaration;
      } else {
        // A binding element isn't a variable declaration.
        x = null;
      }
    } else {
      x = null;
    }
    if (x !== null) {
      isFirstAmbient = x;
      break;
    }
  }
  return isFirstAmbient === true;
}

/**
 * `getResolvedSymbol`. Returns the symbol an identifier resolves to as a value, or `null` for
 * `unknownSymbol` and `argumentsSymbol`.
 */
export function symbolOfIdentifier(self: Checker, file: FileId, e: ExprId, name: SemaAtom): Sym | null {
  const identifier = resolveIdentifier(self, file, e, name, false);
  const found = identifier instanceof ThrownU32 ? undefined : identifier;
  if (found === undefined) return null;
  if (found === null) return null;
  return valueSymbolOfIdentifier(self, file, e, name, found);
}

/**
 * Looks up what `resolveName` with `SymbolFlagsValue` finds in the symbol tables for an
 * identifier expression. See `valueSymbolOfIdentifier`. `Err` carries the error code from
 * `Files.resolve`.
 */
export function resolveIdentifier(self: Checker, file: FileId, e: ExprId, name: SemaAtom, ignoreErrors: boolean): Sym | null | ThrownU32 {
  const files = self.files;
  const bound = checkerBound(self, file);
  const local = bound.symbolOfExpr(e);
  if (symbolIdIsSome(local)) {
    const sym = files.sym(file, local);
    const export_: Sym | null = valueOfOtherDeclaration(self, file, e);
    if (export_ !== null) return export_;
    // `getSymbol`: an alias that doesn't resolve to a value doesn't match the value
    // meaning, and the search continues in outer scopes. If that finds nothing it is an
    // error, and the alias is the only symbol available.
    const inExports = ((SYM_FLAGS_VALUE | SYM_FLAGS_EXPORT_VALUE) & ~SYM_FLAGS_ENUM_MEMBER) >>> 0;
    if ((files.flags(sym) & SYM_FLAGS_VALUE) === 0) {
      const i = searchBy(bound.aliasIdents, x => exprIdCmp(x[0], e));
      if (!(i instanceof ThrownUsize) && !files.means(sym, inExports)) {
        // `SymbolFlagsModuleMember`: the exports of a module or a namespace are searched
        // without the aliases of enum members. A compiled program finds them.
        const isEnumMember = files.means(sym, SYM_FLAGS_ENUM_MEMBER);
        if (!(isEnumMember && files.codeGraph.isCompileBuild)) {
          const scope = bound.aliasIdents[i][1];
          const found = files.resolveName(file, scope, name, SYM_FLAGS_VALUE);
          if (found !== null || isEnumMember) return found;
        }
      }
    }
    return sym;
  }
  // `NameResolver.Resolve`: the arguments object of an enclosing function shadows any outer
  // declaration of that name.
  if (name === KNOWN_arguments && bound.isArgumentsObject(e)) return null;
  // The exports of other declarations of an enclosing module, namespace or enum, in any file,
  // are in scope too, and take precedence over the globals.
  const i = searchBy(bound.freeIdents, x => exprIdCmp(x[0], e));
  if (!(i instanceof ThrownUsize)) {
    const resolve = files.resolve(file, bound.freeIdents[i][1], name, SYM_FLAGS_VALUE, !ignoreErrors);
    let e: ThrownU32AndMemberId;
    if (resolve instanceof ThrownU32AndMemberId) {
      e = resolve;
      return new ThrownU32(e.error[0]);
    }
    return resolve;
  }
  return files.global(name, SYM_FLAGS_VALUE);
}

/**
 * `getSymbol` for `found`, the symbol `resolveIdentifier` returned for `e`, this time using
 * types. The symbol tables assume every name imported from `export = value` is a property of
 * the value. An alias that doesn't resolve to a value doesn't match the value meaning, so the
 * search continues in outer scopes. Returns `null` if `getResolvedSymbol` is `unknownSymbol`.
 */
export function valueSymbolOfIdentifier(self: Checker, file: FileId, e: ExprId, name: SemaAtom, found: Sym): Sym | null {
  "use inline";
  const valueSymbolAndFlags = valueSymbolAndFlagsOfIdentifier(self, file, e, name, found);
  if (valueSymbolAndFlags === null) return null;
  const symbol = valueSymbolAndFlags[0];
  return symbol;
}

function valueSymbolAndFlagsOfIdentifier(self: Checker, file: FileId, e: ExprId, name: SemaAtom, found: Sym): [Sym, SymFlags] | null {
  const own = self.files.flags(found);
  if (
    (own & SYM_FLAGS_ALIAS) === 0 ||
    (own & SYM_FLAGS_VALUE) !== 0 ||
    getSymbol(self, found, SYM_FLAGS_VALUE | SYM_FLAGS_EXPORT_VALUE) !== null
  )
    return [found, own];
  const bound = checkerBound(self, file);
  const all: Lasting<Lasting<[u32, u32][]>[]> = [bound.aliasIdents, bound.freeIdents];
  let scope: u32 | null = null;
  for (const item of all) {
    const f = (idents: Lasting<[ExprId, ScopeId][]>): ScopeId | null => {
      const i = searchBy(idents, x => exprIdCmp(x[0], e));
      if (!!(i instanceof ThrownUsize)) return null;
      return idents[i][1];
    };
    const scopeId = f(item);
    if (scopeId !== null) {
      scope = scopeId;
      break;
    }
  }
  if (scope === null) return null;
  const fileResolve = resolve(self, file, scope, name, SYM_FLAGS_VALUE, false);
  const sym = fileResolve instanceof ThrownU32AndMemberId ? null : fileResolve;
  if (sym === null) return null;
  return [sym, self.files.flags(sym)];
}

/** `checkIdentifier` */
function typeOfIdentifier(self: Checker, file: FileId, e: ExprId, name: SemaAtom): TypeId {
  // `Err` means `Resolve` returned nil, so `getResolvedSymbol` is `unknownSymbol`.
  const result = resolveIdentifier(self, file, e, name, false);
  if (!!(result instanceof ThrownU32)) {
    noteUnresolvedIdentifier(self, file, e, name);
    return TYPE_ID_ERROR;
  }
  const found = result;
  if (found === null) {
    if (name === KNOWN_arguments && checkerBound(self, file).isArgumentsObject(e)) {
      const hir = checkerHir(self, file);
      if (hir.isInPropertyInitializerOrClassStaticBlock(hir.node<ExprId>(e, exprIdToNode), true)) {
        const node = spanOfToken(self, file, checkerHir(self, file).exprs[e].pos);
        const isEarlyError = isInClassInitializer(hir, hir.node<ExprId>(e, exprIdToNode));
        const next = diagnosticClassEarlyErrorIf(isEarlyError, DiagnosticClass.Semantic);
        errorAt(self, node, 2815, []).class_ = next;
        return TYPE_ID_ERROR;
      }
      // `RequireSymbol`
      // The binder never reached it, so nothing is reported.
      return globalRef(self, IArguments, []);
    }
    if (name === require) {
      if (checkerHir(self, file).isJs) {
        const parentOfExpr = checkerBound(self, file).parentOfExpr(e);
        if (parentOfExpr.kind === ParentKind.Expr && requireArgument(checkerHir(self, file), parentOfExpr.value) !== null)
          return TYPE_ID_ANY;
      }
    }
    if (checkerBound(self, file).parentOfExpr(e).kind === ParentKind.None) return TYPE_ID_BLANK;
    // `getResolvedSymbol` returns `unknownSymbol`.
    noteUnresolvedIdentifier(self, file, e, name);
    return TYPE_ID_ERROR;
  }
  const valueSymbolAndFlags = valueSymbolAndFlagsOfIdentifier(self, file, e, name, found);
  if (valueSymbolAndFlags === null) {
    noteUnresolvedIdentifier(self, file, e, name);
    return TYPE_ID_ERROR;
  }
  const [sym, flags] = valueSymbolAndFlags;
  if (self.contextualBindingPatterns.length !== 0 && isReferenceWithinContextualPattern(self, file, e, sym))
    return TYPE_ID_NON_INFERRABLE_ANY;
  const cyclesBefore = self.cycles;
  const declared = typeOfSymbol(self, sym);
  // `getTypeOfVariableOrParameterOrProperty` returns the type it computed to the first caller
  // and `links.resolvedType` to every later caller. The two differ after a circularity that
  // goes through a call. A reference in the variable's own initializer is never the first
  // caller, because the declaration is. While that call is in progress, the reference makes a
  // nested call.
  let declared2: TypeId;
  done: {
    if (self.cycles !== cyclesBefore) {
      const cached = self.p.symbolTypes.get(self.task, sym);
      if (cached !== null && cached !== declared && isInOwnInitializer(self, file, e, sym) && !isTypeOfVariableInProgress(self, sym)) {
        declared2 = cached;
        break done;
      }
    }
    declared2 = declared;
  }
  const declared3 = sym.file === file && (flags & SYM_FLAGS_VARIABLE) !== 0 ? self.narrowBinding(file, e, sym.id, declared2) : declared2;
  const target = targetKind(self, file, e);
  if (target.written) {
    const isVariable = (flags & SYM_FLAGS_VARIABLE) !== 0;
    let assignmentError: u32 | null;
    if (isVariable || (checkerHir(self, file).isJs && (flags & SYM_FLAGS_VALUE_MODULE) !== 0)) {
      // `isReadonlySymbol`: `NodeFlagsConstant`, or `CheckFlagsReadonly`, which
      // `globalThis` has.
      const isReadonly = isVariable ? (flags & SYM_FLAGS_CONST) !== 0 : sym.equals(self.files.globalThisSymbol);
      assignmentError = isReadonly ? (isVariable ? 2588 : 2540) : null;
    } else if ((flags & SYM_FLAGS_ENUM) !== 0) {
      assignmentError = 2628;
    } else if ((flags & SYM_FLAGS_CLASS) !== 0) {
      assignmentError = 2629;
    } else if ((flags & SYM_FLAGS_MODULE) !== 0) {
      assignmentError = 2631;
    } else if ((flags & SYM_FLAGS_FUNCTION) !== 0) {
      assignmentError = 2630;
    } else if ((flags & SYM_FLAGS_ALIAS) !== 0) {
      assignmentError = 2632;
    } else {
      assignmentError = 2539;
    }
    if (assignmentError !== null) {
      const node = spanOfToken(self, file, checkerHir(self, file).exprs[e].pos);
      errorAt(self, node, assignmentError, [{ kind: ArgKind.Atom, value: name }]);
      return TYPE_ID_ERROR;
    }
  }
  // An import is narrowed like a variable.
  if ((flags & (SYM_FLAGS_VARIABLE | SYM_FLAGS_ALIAS)) === 0 || target.definite) {
    if (target.definite && (flags & SYM_FLAGS_VARIABLE) !== 0 && self.isInCompoundLikeAssignment(file, e))
      return baseOfLiteral(self, declared3);
    return declared3;
  }
  const narrowed = self.narrowReference(file, e, sym, declared3);
  // `getBaseTypeOfLiteralType(flowType)`, for the target of an operator that reads it and
  // then assigns it, including `++` and `--`.
  if (target.written) return baseOfLiteral(self, narrowed);
  return narrowed;
}

/** True if `e` is inside the initializer of the declaration `var sym = ..`. */
function isInOwnInitializer(self: Checker, file: FileId, e: ExprId, sym: Sym): boolean {
  if (sym.file !== file) return false;
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  return nodeIsSome(
    hir.findAncestor(hir.node<ExprId>(e, exprIdToNode), n => {
      const data = hir.data(n);
      if (data.kind === NodeDataKind.VarDecl) {
        const d = data.value;
        if (bound.patSymbol[hir.varDecls[d].pat] === sym.id) return true;
      }
      return false;
    }),
  );
}

/**
 * What the identifier `e` resolves to instead of the symbol that the binder found in `e`'s own file: the exports of
 * the module, namespace or enum around `e`, which other files declare too, come before the names declared around it.
 */
export function valueOfOtherDeclaration(self: Checker, file: FileId, e: ExprId): Sym | null {
  "use inline";
  if (self.fileWithoutAugmentation === file) return null;
  return valueInReachOfAugmentation(self, file, e);
}

/**
 * True if a `getTypeOfVariableOrParameterOrPropertyWorker` call for the variable `sym` is in
 * progress. `Query.Symbol` and `Query.Pat` are one resolution in tsgo.
 */
function isTypeOfVariableInProgress(self: Checker, sym: Sym): boolean {
  const found = self.stack.all().some(item => {
    if (item.kind === QueryKind.Symbol) return item.value.equals(sym);
    if (item.kind === QueryKind.Pat) {
      const { first: file, second: name } = item;
      const symbol = checkerBound(self, file).patSymbol[name];
      return symbolIdIsSome(symbol) && self.files.sym(file, symbol).equals(sym);
    }
    return false;
  });
  return found;
}

function valueInReachOfAugmentation(self: Checker, file: FileId, e: ExprId): Sym | null {
  "use cold";
  const x = checkerHir(self, file).exprs[e];
  const { pos, kind } = x;
  if (!isInAugmentation(self, file, pos)) return null;
  if (kind.kind !== ExprKindTag.Ident) return null;
  const name = kind.value;
  const scope = enclosingScopeOfExpr(self, file, e);
  const meaning = SYM_FLAGS_VALUE | SYM_FLAGS_EXPORT_VALUE;
  const files = self.files;
  const local = files.sym(file, checkerBound(self, file).symbolOfExpr(e));
  // An export of the block itself is among its locals, also if it can't merge with the module's.
  const filesFound = files.resolveName(file, scope, name, meaning);
  if (filesFound === null) return null;
  const found = files.exportSymbolOfValueSymbolIfExported(filesFound);
  const localExport = files.exportSymbolOfValueSymbolIfExported(local);
  return !found.equals(local) && !found.equals(localExport) ? found : null;
}

/** True if `e` is assigned and not read: the left side of `=`, or part of a pattern there. */
export function isDefiniteAssignmentTarget(self: Checker, file: FileId, e: ExprId): boolean {
  "use inline";
  const assignmentTarget = getAssignmentTarget(self, file, e);
  if (
    assignmentTarget !== null &&
    ((assignmentTarget.kind === AssignmentTargetKind.Assign && assignmentTarget.value === 255) ||
      assignmentTarget.kind === AssignmentTargetKind.ForInOrOf)
  )
    return true;
  return false;
}

/** `getAssignmentTargetKind` */
export function targetKind(self: Checker, file: FileId, e: ExprId): TargetKind {
  "use inline";
  const target = getAssignmentTarget(self, file, e);
  return new TargetKind(
    target !== null &&
      ((target.kind === AssignmentTargetKind.Assign &&
        (target.value === 255 ||
          (target.value !== 255 &&
            ((target.value as BinOp) === BinOp.And ||
              (target.value as BinOp) === BinOp.Or ||
              (target.value as BinOp) === BinOp.Nullish)))) ||
        target.kind === AssignmentTargetKind.ForInOrOf),
    target !== null,
  );
}

/**
 * Whether `pos` is in a `declare module "m"`, a `declare global`, or a namespace or enum that another file declares
 * too. `fileWithoutAugmentation` is `file` from now on if it has none.
 */
function isInAugmentation(self: Checker, file: FileId, pos: u32): boolean {
  const reachOfAugmentations: [FileId, u32, u32] | null = self.reachOfAugmentations;
  if (reachOfAugmentations !== null) {
    const of = reachOfAugmentations[0];
    const start = reachOfAugmentations[1];
    const end = reachOfAugmentations[2];
    if (of === file && !(pos >= start && pos < end)) return false;
  }
  const hir = checkerHir(self, file);
  const list = hir.modules;
  if ((list !== null ? list.all() : []).length === 0 && (hir.enums !== null ? hir.enums.all() : []).length === 0) {
    self.fileWithoutAugmentation = file;
    return false;
  }
  const known = self.augmentationRanges;
  const entry = known.entry(file);
  let ones: One<Lasting<TextRange[]>>;
  if (entry.kind === EntryKind.Occupied) {
    const it = entry.value;
    const at = it.at;
    ones = oneOf<Lasting<TextRange[]>>(it.rows.values.room, at);
  } else {
    const it = entry.value;
    const bound = checkerBound(self, file);
    const list = hir.modules;
    const all: Lasting<Module[]> = list !== null ? list.all() : [];
    const moduleSymbol = bound.moduleSymbol;
    const all2: Lasting<u32[]> = moduleSymbol !== null ? moduleSymbol.all() : [];
    const count = Math.min(all.length, all2.length);
    const enums = hir.enums;
    const enums2: Lasting<Enum[]> = enums !== null ? enums.all() : [];
    const enumSymbol = bound.enumSymbol;
    const all3: Lasting<u32[]> = enumSymbol !== null ? enumSymbol.all() : [];
    const count2 = Math.min(enums2.length, all3.length);
    const ranges = pinned(new Vec<TextRange>());
    {
      for (let i = 0; i < count; i++) {
        const module = all[i];
        const symbol2 = all2[i];
        if (!(
          module.name.kind !== ModuleNameKind.Ident ||
          (symbolIdIsSome(symbol2) && (bound.symbol(symbol2).flags & SYM_FLAGS_MERGED) !== 0)
        ))
          continue;
        ranges.push(hir.stmts[module.stmt].loc);
      }
      for (let i = 0; i < count2; i++) {
        const enum2 = enums2[i];
        const symbol2 = all3[i];
        if (!(symbolIdIsSome(symbol2) && (bound.symbol(symbol2).flags & SYM_FLAGS_MERGED) !== 0)) continue;
        ranges.push(hir.stmts[enum2.stmt].loc);
      }
    }
    sharedSortUnstableByKey(ranges.all(), (loc): [u32, u32] => [loc.pos, loc.end], u32AndReverseU32CmpOrd2);
    ranges.dedupAt((i, k) => ranges.room[i].end <= ranges.room[k].end);
    const at = it.rows.add(it.hash, it.key, ranges.all());
    ones = oneOf<Lasting<TextRange[]>>(it.rows.values.room, at);
  }
  const all: Lasting<TextRange[]> = ones[0];
  const textRanges: Lasting<TextRange[]> = ones[0];
  if (!(all.length > 0 && textRanges.length > 0)) {
    self.fileWithoutAugmentation = file;
    return false;
  }
  const first = all[0];
  const last = textRanges[textRanges.length - 1];
  const reach = first.pos;
  const lastReach = last.end;
  self.reachOfAugmentations = [file, reach, lastReach];
  const onesTextRanges: Lasting<TextRange[]> = ones[0];
  const before = partitionPoint(onesTextRanges, 0, onesTextRanges.length, (loc): boolean => loc.pos <= pos);
  return before > 0 && pos < ones[0][before - 1].end;
}

/**
 * `getAssignmentTargetKind(e) != AssignmentKindNone`: `e` is assigned, by `=` or in a pattern
 * on its left, by an operator that reads it first, or by `++` and `--`.
 */
export function isAssignmentTarget(self: Checker, file: FileId, e: ExprId): boolean {
  return getAssignmentTarget(self, file, e) !== null;
}

/** `GetAssignmentTarget` */
function getAssignmentTarget(self: Checker, file: FileId, e: ExprId): AssignmentTarget | null {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const around = (at: ExprId): ControlFlow<AssignmentTarget | null, ExprId> => bound.getAssignmentTargetOrPatternAround(hir, at);
  return walkOutwards<AssignmentTarget | null>(self, WalkOutwards.AssignmentTarget, file, e, around)[1];
}

/**
 * Follows `around` from `e` until it breaks. Returns the last expression reached and what it
 * broke with. Where a walk ends is cached, so `around` may depend on the syntax alone.
 */
function walkOutwards<End>(
  self: Checker,
  walk: WalkOutwards,
  file: FileId,
  e: ExprId,
  around: (a: ExprId) => ControlFlow<End, ExprId>,
): [ExprId, End] {
  "use inline";
  const controlFlow = around(e);
  if (controlFlow.kind === ControlFlowKind.Continue) {
    const outer = controlFlow.value;
    return walkFurtherOutwards<End>(self, walk, file, outer, around);
  }
  const end = controlFlow.value;
  return [e, end];
}

function walkFurtherOutwards<End>(
  self: Checker,
  walk: WalkOutwards,
  file: FileId,
  at: ExprId,
  around: (a: ExprId) => ControlFlow<End, ExprId>,
): [ExprId, End] {
  "use noinline";
  const key = ((((Math.imul(file, WALK_OUTWARDS_COUNT) >>> 0) + walk) >>> 0) + 1) >>> 0;
  const passed = pinned(new Vec<u32>(64));
  let end: End;
  for (;;) {
    const controlFlow = around(at);
    if (controlFlow.kind !== ControlFlowKind.Continue) {
      const controlFlowEnd = controlFlow.value;
      end = controlFlowEnd;
      break;
    }
    const outer = controlFlow.value;
    const outermost = self.recentWalksOutwards.get(key, at);
    if (outermost !== null) {
      at = outermost;
    } else {
      passed.push(at);
      at = outer;
    }
  }
  if (passed.length !== 0) {
    const recent = self.recentWalksOutwards;
    for (const inner of passed.all()) recent.put(key, inner, at);
  }
  return [at, end];
}

/** `isMethodAccessForCall`. A call doesn't see through `x!`. */
function isCalled(self: Checker, file: FileId, e: ExprId): boolean {
  "use inline";
  const hir = checkerHir(self, file);
  const parentOfExpr = checkerBound(self, file).parentOfExpr(e);
  if (parentOfExpr.kind === ParentKind.Expr) {
    const parent = parentOfExpr.value;
    const kind = hir.exprs[parent].kind;
    const holds =
      kind.kind === ExprKindTag.Call && hir.calls[kind.value].callee === e
        ? true
        : kind.kind === ExprKindTag.New && hir.calls[kind.value].callee === e
          ? true
          : false;
    if (holds) return true;
  }
  return false;
}

/** Returns the class that `func` is a member of. */
export function classOfMemberFn(self: Checker, file: FileId, func: FnId): ClassId | null {
  const owner = checkerBound(self, file).fns[func].owner;
  if (owner.kind !== FnOwnerKind.Member) return null;
  const m = owner.value;
  const x = checkerBound(self, file).memberOwner[m];
  if (x.kind !== MemberOwnerKind.Class) return null;
  return x.value;
}

/**
 * `GetThisContainer(e, false, false)`. Returns `e`'s nearest enclosing non-arrow function, or
 * the class whose field initializer contains `e` and whether that field is static. Returns
 * `null` for any other container.
 */
export function thisContainer(self: Checker, file: FileId, e: ExprId): FnId | ThrownClassIdAndBool | null {
  const hir = checkerHir(self, file);
  return functionOrClassOf(hir, hir.getThisContainer(hir.node<ExprId>(e, exprIdToNode), false, false));
}

function functionOrClassOf(hir: Pinned<FileInInArena>, container: Node): FnId | ThrownClassIdAndBool | null {
  const function_ = fnIdSome(hir.functionOf(container));
  if (function_ !== null) return function_;
  if (function_ === null && hir.withKind(container) === Kind.PropertyDeclaration)
    return new ThrownClassIdAndBool([hir.classOf(hir.parent(container)), hir.isStatic(container)]);
  return null;
}

/** `thisContainer` for a node directly in `parent`. `Parent.Expr(e)` represents `e` itself. */
export function thisContainerFrom(self: Checker, file: FileId, parent: Parent): FnId | ThrownClassIdAndBool | null {
  const hir = checkerHir(self, file);
  let container: Node;
  if (parent.kind === ParentKind.Expr) {
    const e = parent.value;
    container = hir.getThisContainer(hir.node<ExprId>(e, exprIdToNode), false, false);
  } else if (
    parent.kind === ParentKind.ClassDecorator ||
    parent.kind === ParentKind.MemberDecorator ||
    parent.kind === ParentKind.ParamDecorator
  ) {
    const class_ = checkerBound(self, file).classOfDecorator(parent);
    container = hir.getThisContainer(hir.node<ClassId>(class_, classIdToNode), false, false);
  } else {
    container = hir.thisContainerFrom(hir.node<Parent>(parent, parentToNode), false, false);
  }
  return functionOrClassOf(hir, container);
}

export function classSym(self: Checker, file: FileId, c: ClassId): Sym {
  "use inline";
  return self.files.sym(file, checkerBound(self, file).classSymbol[c]);
}

/** `checkThisBeforeSuper` */
function checkThisBeforeSuper(self: Checker, file: FileId, e: ExprId, container: FnId, code: u32): void {
  const hir = checkerHir(self, file);
  const flow = checkerBound(self, file).flowOfExpr(e);
  const class_ = classOfMemberFn(self, file, container);
  if (
    class_ !== null &&
    exprIdIsSome(hir.classes[class_].extends_) &&
    !classDeclarationExtendsNull(self, classSym(self, file, class_)) &&
    flowIdIsSome(flow)
  ) {
    if (!self.isPostSuper(file, flow, pinned(new Vec<[u32, u32]>()))) errorAt(self, spanOfToken(self, file, hir.exprs[e].pos), code, []);
  }
}

/** `t.symbol == c.globalThisSymbol` */
function isGlobalThisType(self: Checker, ty: TypeId): boolean {
  "use inline";
  const tyData = check_Data(self, ty);
  if (tyData.it.kind === TypeDataKind.Anon && tyData.it.origin.kind === OriginKind.GlobalThis) return true;
  return false;
}

/** `checkThisExpression` */
export function checkThisExpression(self: Checker, file: FileId, e: ExprId): TypeId {
  const hir = checkerHir(self, file);
  const this_ = hir.node<ExprId>(e, exprIdToNode);
  let container: Node = hir.getThisContainer(this_, true, true);
  let capturedByArrowFunction: boolean = false;
  let thisInComputedPropertyName: boolean = false;
  if (hir.withKind(container) === Kind.Constructor) checkThisBeforeSuper(self, file, e, hir.functionOf(container), 17009);
  for (;;) {
    if (hir.withKind(container) === Kind.ArrowFunction) {
      container = hir.getThisContainer(container, false, !thisInComputedPropertyName);
      capturedByArrowFunction = true;
    }
    if (hir.withKind(container) !== Kind.ComputedPropertyName) break;
    container = hir.getThisContainer(container, !capturedByArrowFunction, false);
    thisInComputedPropertyName = true;
  }
  // `checkThisInStaticClassFieldInitializerInDecoratedClass`
  if (
    hir.withKind(container) === Kind.PropertyDeclaration &&
    hir.isStatic(container) &&
    moduleOptions(self, file).experimentalDecorators &&
    nodeIsSome(hir.findAncestor(this_, n => n === hir.initializer(container)))
  ) {
    const list = hir.decorators;
    const all: Lasting<[DecoratorOwner, u32][]> = list !== null ? list.all() : [];
    if (all.some(x => equalsDecoratorOwner(x[0], { kind: DecoratorOwnerKind.Class, value: hir.classOf(hir.parent(container)) })))
      errorAt(self, spanOfExpr(self, file, e), 2816, []);
  }
  const withKind = hir.withKind(container);
  if (thisInComputedPropertyName) errorAt(self, spanOfExpr(self, file, e), 2465, []);
  else if (withKind === Kind.ModuleDeclaration) errorAt(self, spanOfExpr(self, file, e), 2331, []);
  else if (withKind === Kind.EnumDeclaration) errorAt(self, spanOfExpr(self, file, e), 2332, []);
  const t = tryGetThisTypeAtEx(self, file, this_, container);
  if (t === null) {
    if (!moduleOptions(self, file).noImplicitThis) return TYPE_ID_ANY;
    const ty = tryGetThisTypeAt(self, file, container);
    const isShadowed = ty !== null && !isGlobalThisType(self, ty);
    const [from, to]: [u32, u32] = getErrorRangeForNode(self, file, container);
    const shadowed: Pinned<Reported> | null = isShadowed ? newDiagnostic(self, [file, from, to], 2738, []) : null;
    const diagnostic = errorAt(self, spanOfExpr(self, file, e), 2683, []);
    if (shadowed !== null) diagnostic.addRelatedInfo(shadowed);
    return TYPE_ID_ANY;
  }
  if (capturedByArrowFunction && moduleOptions(self, file).noImplicitThis && isGlobalThisType(self, t))
    errorAt(self, spanOfExpr(self, file, e), 7041, []);
  // `getFlowTypeOfReference(node, thisType)`
  if (container !== NODE_FILE) return self.flowTypeOfReference(file, e, t);
  return t;
}

/** `tryGetThisTypeAt` */
function tryGetThisTypeAt(self: Checker, file: FileId, node: Node): TypeId | null {
  const container = checkerHir(self, file).getThisContainer(node, false, false);
  return tryGetThisTypeAtEx(self, file, node, container);
}

/** `tryGetThisTypeAtEx`, before control flow narrowing. */
function tryGetThisTypeAtEx(self: Checker, file: FileId, node: Node, container: Node): TypeId | null {
  const hir = checkerHir(self, file);
  if (kindIsFunctionLike(hir.withKind(container))) {
    const func = hir.functionOf(container);
    const f = hir.fns[func];
    // In a parameter default only a declared `this` parameter counts.
    if (paramIdIsSome(f.thisParam) || !hir.isInParameterInitializerBeforeContainingFunction(node)) {
      // `getSignatureOfFullSignatureType` comes before `getSignatureFromDeclaration`.
      const fullSignature = declFullSignature(self, file, func);
      if (fullSignature !== null) {
        const this_ = sigThisType(self, fullSignature);
        if (this_ !== null) return this_;
      }
      if (fullSignature === null && paramIdIsSome(f.thisParam)) return typeOfThisParameter(self, file, func);
      // FOR SPEED: among functions that don't declare a `this` parameter, only an
      // accessor gets one in its `getSignatureFromDeclaration` signature. It comes from
      // the other accessor.
      const kind = f.kind;
      if (kind === FnKind.Getter || kind === FnKind.Setter) {
        const sig = sigOfFn(self, file, func);
        const this_ = sigThisType(self, sig);
        if (this_ !== null) return this_;
      }
      const owner = checkerBound(self, file).fns[func].owner;
      if (owner.kind === FnOwnerKind.Expr) {
        const owner2 = owner.value;
        const this_ = contextualThisParameterTypeAt(self, file, func, owner2, node);
        if (this_ !== null) return this_;
      }
    }
  }
  const class_ = hir.classOf(hir.parent(container));
  if (classIdIsSome(class_)) {
    const sym = classSym(self, file, class_);
    return hir.isStatic(container) ? typeOfSymbol(self, sym) : intern(self, new Held({ kind: TypeDataKind.ThisParam, value: sym }));
  }
  if (container !== NODE_FILE) return null;
  // `undefinedType` in a file with an `ExternalModuleIndicator`, `globalThis` in any other
  // file, including a CommonJS module.
  return !hir.hasModuleSyntax
    ? intern(self, new Held({ kind: TypeDataKind.Anon, origin: { kind: OriginKind.GlobalThis }, mapper: MAPPER_ID_IDENTITY }))
    : TYPE_ID_UNDEFINED;
}

/**
 * `getTypeOfSymbol(signature.thisParameter)`, which is `getTypeForVariableLikeDeclaration`.
 * Uses the declared type if there is one. Otherwise tries the getter's type (for a setter),
 * then `getContextualThisParameterType`, then falls back to `any`.
 */
export function typeOfThisParameter(self: Checker, file: FileId, func: FnId): TypeId {
  const trees = treesOfAnyFile(self, file);
  const f = trees.hir.fns[func];
  const declared = f.thisTy_2(trees.hir);
  if (typeNodeIdIsSome(declared)) return declaredTypeOfThisParameter(self, file, f.thisParam, declared);
  // "For a parameter of a set accessor, use the type of the get accessor if one is present"
  if (f.kind === FnKind.Setter) {
    const siblingAccessor = siblingAccessorAtThisMoment(self, file, func, FnKind.Getter);
    if (siblingAccessor !== null) {
      const [getterFile, getter] = siblingAccessor;
      if (paramIdIsNone(f.accessorThisParameter())) {
        const ty = returnTypeOfFn(self, getterFile, getter);
        return widenedForDeclaration(self, ty, null);
      }
      // "Use the type from the *getter*". If the getter has no `this` parameter,
      // `getterSignature.thisParameter` is this one. That's a circularity, which isn't
      // reported for a parameter without an initializer.
      if (paramIdIsSome(checkerHir(self, getterFile).fns[getter].thisParam)) return typeOfThisParameter(self, getterFile, getter);
      return TYPE_ID_ANY;
    }
  }
  const owner = checkerBound(self, file).fns[func].owner;
  if (owner.kind === FnOwnerKind.Expr) {
    const owner2 = owner.value;
    const isWithoutContext = self.thisParametersWithoutContext.has([file, func]);
    const assigned = assignedTypeOfThisParameter(self, file, func);
    if (assigned !== null && !isWithoutContext) return assigned;
    if (assigned === null) {
      // What is reported while type arguments are inferred is dropped.
      // `pushTypeResolution` finds the parameter: after type argument inference the function can be its
      // own contextual type. `reportCircularityError` reports nothing for a parameter without an
      // initializer.
      if (self.thisParametersInProgress.all().some(other => other[0] === file && other[1] === func)) return TYPE_ID_ANY;
      self.thisParametersInProgress.push([file, func]);
      const contextual = contextualThisParameterType(self, file, func, owner2);
      if (self.thisParametersInProgress.length > 0) self.thisParametersInProgress.pop();
      if (contextual !== null) return contextual;
      self.thisParametersWithoutContext.insert([file, func]);
    }
  }
  // `reportImplicitAny`. The binder doesn't bind the name, so `reportImplicitAnyOfName`
  // doesn't handle it.
  const hir = checkerHir(self, file);
  const this_ = hir.params[f.thisParam];
  if (
    moduleOptions(self, file).noImplicitAny &&
    (this_.flags & FLAGS_REPARSED) === 0 &&
    !(hir.isJs && !isCheckJs(self, file)) &&
    !isPrivateWithinAmbient(self, file, func) &&
    declFullSignature(self, file, func) === null
  ) {
    const start = hir.pats[this_.pat].pos;
    const args: Arg = { kind: ArgKind.Bytes, value: letters("this") };
    const args2: Arg = { kind: ArgKind.Type, value: TYPE_ID_ANY };
    errorAt(self, [file, start, (start + 4) >>> 0], 7006, [args, args2]);
  }
  return TYPE_ID_ANY;
}

/**
 * `getTypeOfVariableOrParameterOrProperty` for the `this` parameter `p`, whose type annotation
 * is `declared`. A `typeof this` in the annotation requests the parameter's own type.
 */
function declaredTypeOfThisParameter(self: Checker, file: FileId, p: ParamId, declared: TypeNodeId): TypeId {
  const pat = treesOfAnyFile(self, file).hir.params[p].pat;
  const get2 = self.p.patTypes.get(self.task, [file, pat]);
  if (get2 !== null) {
    const known = get2[0];
    return known;
  }
  const known = self.p.typeNodeTypes.get(self.task, [file, declared]);
  if (known !== null) return known;
  const raw = provisional(self, { kind: QueryKind.Pat, first: file, second: pat });
  if (raw !== null) return int(raw & 0xffffffffn);
  const error = TYPE_ID_ERROR;
  const serial = self.work;
  if (!enter(self, { kind: QueryKind.Pat, first: file, second: pat })) {
    if (!self.foundCycle) return TYPE_ID_BLANK;
    if (!isParameterOfContextSensitiveSignature(self, file, p)) cacheCircularityErrorTypeOfPat(self, file, pat, error);
    return error;
  }
  const ty = typeFromNode(self, file, declared);
  const left = leave(self, { kind: QueryKind.Pat, first: file, second: pat });
  if (!self.leftACycle) {
    // `getTypeOfVariableOrParameterOrProperty` assigns `links.type` unless it has been assigned meanwhile.
    if (
      innermostInFlight(self, { kind: QueryKind.Pat, first: file, second: pat }) !== null &&
      ty !== TYPE_ID_BLANK &&
      assignsLinksSince(self, serial)
    ) {
      self.task.stopWritingImmediately();
      noteResult(self, { kind: QueryKind.Pat, first: file, second: pat });
      const stored = newStored();
      self.p.patTypes.insert(self.task, [file, pat], [ty, false], stored);
    } else if (left instanceof ThrownTaskOpen) cacheProvisionally(self, { kind: QueryKind.Pat, first: file, second: pat }, u64(ty));
    return ty;
  }
  if (!isParameterOfContextSensitiveSignature(self, file, p)) {
    const stored = cycleResult(self);
    self.p.patTypes.rewrite(self.task, [file, pat], [error, true], stored);
  }
  const [start, end]: [u32, u32] = getErrorRangeForNode(self, file, checkerHir(self, file).node<ParamId>(p, paramIdToNode));
  // The parameter of a `@this` tag has no name.
  const name = checkerHir(self, file).pats[pat].kind.kind === PatKindTag.Missing ? letters("(Missing)") : letters("this");
  const name2: Arg = { kind: ArgKind.Bytes, value: name };
  reportCircularityError(self, { kind: QueryKind.Pat, first: file, second: pat }, [file, start, end], name2, error, false);
  return error;
}

/** `checkNewTargetMetaProperty` */
function typeOfNewTarget(self: Checker, file: FileId, e: ExprId): TypeId {
  // `GetNewTargetContainer` is nil anywhere else: 17013.
  const func = thisContainer(self, file, e);
  if (!(func !== null && !(func instanceof ThrownClassIdAndBool))) return TYPE_ID_ERROR;
  switch (checkerHir(self, file).fns[func].kind) {
    case FnKind.Constructor: {
      const class_ = classOfMemberFn(self, file, func);
      if (class_ !== null) {
        const sym = classSym(self, file, class_);
        return typeOfSymbol(self, sym);
      }
      return TYPE_ID_ANY;
    }
    case FnKind.Decl: {
      const symbol = checkerBound(self, file).fnSymbol[func];
      if (symbolIdIsNone(symbol)) return TYPE_ID_ANY;
      const sym = self.files.sym(file, symbol);
      return typeOfSymbol(self, sym);
    }
    case FnKind.Expr: {
      const owner = checkerBound(self, file).fns[func].owner;
      if (owner.kind === FnOwnerKind.Expr) {
        const owner2 = owner.value;
        return typeOfExpr(self, file, owner2);
      }
      return TYPE_ID_ANY;
    }
    default:
      return TYPE_ID_ERROR;
  }
}

/**
 * `getContextualThisParameterType` for `owner`, a function expression or an object literal
 * method.
 */
export function contextualThisParameterType(self: Checker, file: FileId, func: FnId, owner: ExprId): TypeId | null {
  return contextualThisParameterTypeAt(self, file, func, owner, NODE_NONE);
}

/**
 * `getContextualThisParameterType` as `tryGetThisTypeAtEx` requests it for the `this`
 * expression `node`. `checkExpressionCached(containingLiteral)` returns the results of
 * different calls for a `this` in `func`'s signature and a `this` in its body.
 */
function contextualThisParameterTypeAt(self: Checker, file: FileId, func: FnId, owner: ExprId, node: Node): TypeId | null {
  const isContextSensitive = isContextSensitiveFunctionOrMethod(self, file, func, owner);
  // `getThisTypeOfDeclaration`: the `this` type assigned by `assignContextualParameterTypes`.
  // `getContextualSignature` isn't cached, and the enclosing call may have been resolved
  // since the signature was assigned.
  if (isContextSensitive) {
    const sig = assignedContextualSignature(self, file, func);
    if (sig !== null) {
      const this_ = sigThisType(self, sig);
      if (this_ !== null) return this_;
    }
  }
  if (checkerHir(self, file).fns[func].kind === FnKind.Arrow) return null;
  if (isContextSensitive) {
    const sig = contextContextualSignature(self, file, func);
    if (sig !== null) {
      const this_ = sigThisType(self, sig);
      if (this_ !== null) return this_;
    }
  }
  if (!moduleOptions(self, file).noImplicitThis && !checkerHir(self, file).isJs) return null;
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const parentOfExpr = bound.parentOfExpr(owner);
  if (parentOfExpr.kind === ParentKind.Prop) {
    const p = parentOfExpr.value;
    const containing = bound.propOwner[p];
    // `getContainingObjectLiteral`: for a method, an accessor, or a function that is the
    // whole value of a property.
    const kind = hir.props[p].kind;
    let isMember: boolean;
    switch (kind) {
      case PropKind.Method:
      case PropKind.Getter:
      case PropKind.Setter:
        isMember = true;
        break;
      case PropKind.Init:
        isMember = !isParenthesized(hir, owner);
        break;
      default:
        isMember = false;
        break;
    }
    if (isMember && exprIdIsSome(containing) && hir.exprs[containing].kind.kind === ExprKindTag.Object) {
      if (self.task.file !== file) discardTaskIfInCallAround(self, file, containing);
      // `getThisTypeOfObjectLiteralFromContextualType`. `this` comes from a `ThisType<T>`
      // in the literal's contextual type, or in that of a literal that directly contains
      // it as a property value.
      const context = apparentTypeOfContextualType(self, file, containing, 0);
      let literal: ExprId = containing;
      let expected: TypeId | null = context;
      for (;;) {
        if (expected === null) break;
        // `getThisTypeFromContextualType` is a `mapType`.
        if (typeIdIsNever(expected)) return expected;
        const marked = pinned(new Vec<u32>());
        for (const part of parts(self, expected)) {
          const partData = check_Data(self, part);
          const typeIds: Lasting<TypeId[]> = partData.it.kind === TypeDataKind.Intersection ? partData.it.value : [part];
          // `getThisTypeArgument`: the first one. The apparent type of an
          // intersection has the `this` argument after it.
          let this_: u32 | null = null;
          for (const piece of typeIds) {
            const f = (given: TypeId): TypeId | null => {
              const globalRef = isGlobalRef(self, given, ThisType, 1);
              if (globalRef === null) return null;
              return globalRef.length > 0 ? globalRef[0] : null;
            };
            const typeId = f(piece);
            if (typeId !== null) {
              this_ = typeId;
              break;
            }
          }
          if (this_ !== null) marked.push(this_);
        }
        if (marked.length !== 0) {
          const this_ = checkerUnion(self, marked.all());
          const level = getInferenceContext(self, file, containing);
          const mapper = level !== null ? withInferenceContext<MapperId>(self, level, (c, n) => fixingMapper(c, n, this_)) : null;
          return instantiate(self, this_, mapper ?? MAPPER_ID_IDENTITY);
        }
        const parentOfExpr = bound.parentOfExpr(literal);
        if (parentOfExpr.kind !== ParentKind.Prop) break;
        const outer = parentOfExpr.value;
        if (hir.props[outer].kind !== PropKind.Init || isParenthesized(hir, literal)) break;
        literal = bound.propOwner[outer];
        if (exprIdIsNone(literal) || hir.exprs[literal].kind.kind !== ExprKindTag.Object) break;
        expected = apparentTypeOfContextualType(self, file, literal, 0);
      }
      // Otherwise it's the literal's contextual type, or else the literal's type.
      const this_ = context !== null ? self.nonNullable(context) : checkContainingObjectLiteralCached(self, file, containing, func, node);
      return checkerWidened(self, this_);
    }
  }
  // In `obj.xxx = function () {}`, with any assignment operator, `this` is `obj`.
  const boundParentOfExpr = bound.parentOfExpr(owner);
  if (boundParentOfExpr.kind === ParentKind.Expr) {
    const parent = boundParentOfExpr.value;
    const kind = hir.exprs[parent].kind;
    if (kind.kind === ExprKindTag.Assign) {
      const target = kind.target;
      if (kind.value === owner && exprIdIsSome(target) && !isParenthesized(hir, target)) {
        const exprKind = fileInCheckedKind(hir, target);
        if (exprKind.kind === ExprKindTag.Dot || exprKind.kind === ExprKindTag.Index) {
          const obj = exprKind.obj;
          // Not in `exports.Point = function (x) { this.x = x }`.
          if (hir.isJs && bound.commonjsIndicator !== null && !isParenthesized(hir, obj)) {
            const kind = hir.exprs[obj].kind;
            if (kind.kind === ExprKindTag.Ident) {
              const name = kind.value;
              const sym = symbolOfIdentifier(self, file, obj, name);
              if (sym !== null && (self.files.flags(sym) & SYM_FLAGS_MODULE_EXPORTS) !== 0) return null;
            }
          }
          const this_ = typeOfExpr(self, file, obj);
          return checkerWidened(self, this_);
        }
      }
    }
  }
  return null;
}

/**
 * `checkExpressionCached(containingLiteral)` in `getContextualThisParameterType(func)`. It has
 * no re-entrancy guard, and when calls nest, the outermost one assigns `links.resolvedType`
 * last. `node` is the `this` expression it's requested for, if any.
 */
function checkContainingObjectLiteralCached(self: Checker, file: FileId, literal: ExprId, func: FnId, node: Node): TypeId {
  const ty = typeOfExpr(self, file, literal);
  const tyData = check_Data(self, ty);
  if (!(
    tyData.it.kind === TypeDataKind.Anon &&
    tyData.it.origin.kind === OriginKind.ObjectLiteral &&
    tyData.it.origin.part4.kind === ObjectLiteralCheckKind.ForParent
  ))
    return ty;
  const { third: isJsLiteral, part3: inConstContext, part5: objectFlags, part6: isFresh } = tyData.it.origin;
  const mapper = tyData.it.mapper;
  const hir = checkerHir(self, file);
  // `contextuallyCheckFunctionExpressionOrObjectLiteralMethod` ends with
  // `checkSignatureDeclaration` (an accessor is deferred). That requests the type of an
  // unannotated `this` parameter (`assignNonContextualParameterTypes`). Without a `this`
  // parameter, it requests the type of any `typeof this` in a parameter, the return type or a
  // type parameter.
  const kind = hir.exprs[literal].kind;
  if (kind.kind !== ExprKindTag.Object) return ty;
  const props = kind.value;
  const kind2 = hir.fns[func].kind;
  const isRequestedBySignature =
    (kind2 === FnKind.Method || kind2 === FnKind.Expr) &&
    (paramIdIsSome(hir.fns[func].thisParam) ? typeNodeIdIsNone(hir.fns[func].thisTy_2(hir)) : isTypeQueryInSignature(hir, node, func));
  let createdBy: ObjectLiteralCheck;
  if (isRequestedBySignature) {
    createdBy = { kind: ObjectLiteralCheckKind.ForThisParameter, value: func };
  } else {
    if (isObjectLiteralCachedForParent(self, file, literal)) return ty;
    // The call for the first such function contains the calls for the others.
    const findFirst = (): FnId | null => {
      const from = props.start;
      const end = (props.start + props.len) >>> 0;
      let found: u32 | null = null;
      for (let i = from; i < end; i++) {
        const f = (p: PropId): FnId | null => {
          const value = hir.props[p].value;
          if (value >= hir.exprs.length) return null;
          const kind = hir.exprs[value].kind;
          if (kind.kind === ExprKindTag.Fn) {
            const f = kind.value;
            if (!isParenthesized(hir, value)) {
              const kind = hir.fns[f].kind;
              return (kind === FnKind.Method || kind === FnKind.Expr) &&
                (paramIdIsSome(hir.fns[f].thisParam)
                  ? typeNodeIdIsNone(hir.fns[f].thisTy_2(hir))
                  : hasTypeQueryOfThis(hir, hir.node<FnId>(f, fnIdToNode), f))
                ? f
                : null;
            }
          }
          return null;
        };
        const fnId = f(propIdFrom(i));
        if (fnId !== null) {
          found = fnId;
          break;
        }
      }
      return found;
    };
    const first = self.functionsTypedWithLiterals.getOrInsertWith([file, literal], () => findFirst());
    createdBy = first !== null ? { kind: ObjectLiteralCheckKind.ForThisParameter, value: first } : { kind: ObjectLiteralCheckKind.ForThis };
  }
  return intern(
    self,
    new Held({
      kind: TypeDataKind.Anon,
      origin: {
        kind: OriginKind.ObjectLiteral,
        first: file,
        second: literal,
        third: isJsLiteral,
        part3: inConstContext,
        part4: createdBy,
        part5: objectFlags,
        part6: isFresh,
      },
      mapper,
    }),
  );
}

/**
 * True if `node` is the `this` of a type query that `checkSignatureDeclaration(func)`
 * checks. The body's check is deferred.
 */
function isTypeQueryInSignature(hir: Pinned<FileInInArena>, node: Node, func: FnId): boolean {
  if (nodeIsNone(node) || !hir.isInTypeQuery(node)) return false;
  for (;;) {
    const parent = hir.parent(node);
    if (nodeIsNone(parent)) return false;
    if (kindIsFunctionLike(hir.withKind(parent))) {
      if (hir.withBody(parent) === node) return false;
      if (hir.functionOf(parent) === func) return true;
    }
    node = parent;
  }
}

/** True if `node` contains a type query's `this` whose `this` container is `func`. */
function hasTypeQueryOfThis(hir: Pinned<FileInInArena>, node: Node, func: FnId): boolean {
  const body = kindIsFunctionLike(hir.withKind(node)) ? hir.withBody(node) : NODE_NONE;
  return hir.forEachChild(node, child => {
    if (child === body) return false;
    const data = hir.data(child);
    const x =
      data.kind === NodeDataKind.Expr && hir.exprs[data.value].kind.kind === ExprKindTag.This
        ? holdsFor(hir.getThisContainer(child, false, false), container => hir.isInTypeQuery(child) && hir.functionOf(container) === func)
        : hasTypeQueryOfThis(hir, child, func);
    return x;
  });
}

/**
 * Call when a `this` in a member of `literal` gets its type in the check of another file. While a call with that argument is
 * resolved, it has another type than later. The check of `file` may find types that follow from the call before it resolves
 * it, and then it doesn't get there meanwhile.
 */
function discardTaskIfInCallAround(self: Checker, file: FileId, literal: ExprId): void {
  "use cold";
  const pos = startOf(self, file, literal);
  const all = self.stack.all();
  let found: usize | null = null;
  let count = 0;
  for (const item of all) {
    if (
      item.kind === QueryKind.Call &&
      item.first === file &&
      pos >= startOf(self, file, item.second) &&
      pos < endOfExpr(self, file, item.second)
    ) {
      found = count;
      break;
    }
    count++;
  }
  const at: usize | null = found;
  if (at !== null) {
    discardTaskUnlessFirstAt(self, at);
  }
}

/**
 * True if the object literal `e`'s parent passes `e` itself to `checkExpressionCached`, so the
 * type it gets for `e` is `links.resolvedType`. The callers that do:
 * `checkDeclarationInitializer`, `getTypeOfVariableOrParameterOrPropertyWorker` for an export
 * assignment, `getAssignmentDeclarationInitializerType` for an assignment to `module.exports`
 * or to a property of `exports`, `checkAndAggregateReturnExpressionTypes`.
 */
function isObjectLiteralCachedForParent(self: Checker, file: FileId, e: ExprId): boolean {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  // `SkipParentheses`
  const parentOfExpr = bound.parentOfExpr(e);
  if (
    parentOfExpr.kind === ParentKind.Stmt &&
    stmtIdIsSome(parentOfExpr.value) &&
    hir.stmts[parentOfExpr.value].kind.kind === StmtKindTag.Return
  )
    return true;
  // `GetRightMostAssignedExpression`
  let rightmost: ExprId = e;
  while (!isParenthesized(hir, rightmost)) {
    const parentOfExpr = bound.parentOfExpr(rightmost);
    if (parentOfExpr.kind !== ParentKind.Expr) break;
    const parent = parentOfExpr.value;
    if (!exprIdIsSome(parent)) break;
    const kind = hir.exprs[parent].kind;
    if (kind.kind !== ExprKindTag.Assign) break;
    if (kind.value !== rightmost) break;
    const declarationKind = assignmentDeclarationKind(hir, parent);
    if (declarationKind.kind === JsDeclarationKindTag.ModuleExports || declarationKind.kind === JsDeclarationKindTag.ExportsProperty)
      return true;
    rightmost = parent;
  }
  const boundParentOfExpr = bound.parentOfExpr(e);
  switch (boundParentOfExpr.kind) {
    case ParentKind.Expr: {
      const parent = boundParentOfExpr.value;
      // "`return await` is also safe to unwrap here"
      if (!(exprIdIsSome(parent) && hir.exprs[parent].kind.kind === ExprKindTag.Await)) return false;
      const parentOfExpr = bound.parentOfExpr(parent);
      if (!(
        parentOfExpr.kind === ParentKind.Stmt &&
        stmtIdIsSome(parentOfExpr.value) &&
        hir.stmts[parentOfExpr.value].kind.kind === StmtKindTag.Return
      ))
        return false;
      const enclosingFn = enclosingFnOfExpr(self, file, parent);
      return enclosingFn !== null && (hir.fns[enclosingFn].flags & FLAGS_ASYNC) !== 0;
    }
  }
  if (isParenthesized(hir, e)) return false;
  switch (boundParentOfExpr.kind) {
    case ParentKind.VarInit:
    case ParentKind.ParamDefault:
    case ParentKind.PatPropDefault:
    case ParentKind.PatElemDefault:
      return true;
    case ParentKind.MemberInit: {
      const m = boundParentOfExpr.value;
      return hir.members[m].init === e;
    }
    case ParentKind.Stmt: {
      const s = boundParentOfExpr.value;
      if (!stmtIdIsSome(s)) return false;
      const kind = hir.stmts[s].kind;
      return kind.kind === StmtKindTag.ExportDefault || kind.kind === StmtKindTag.ExportAssign;
    }
  }
  return false;
}

/** `isContextSensitiveFunctionOrObjectLiteralMethod`. An accessor never is one. */
export function isContextSensitiveFunctionOrMethod(self: Checker, file: FileId, func: FnId, owner: ExprId): boolean {
  const kind = checkerHir(self, file).fns[func].kind;
  return !(kind === FnKind.Getter || kind === FnKind.Setter) && callIsContextSensitive(self, file, owner);
}

/** True if `typeOfExpr` has `e`'s type cached. */
function hasTypeOfExpr(self: Checker, file: FileId, e: ExprId): boolean {
  if (isRechecking(self)) {
    return self.recheckedExprs.has([file, e]);
  }
  return cachedTypeOfExpr(self, file, e) !== null;
}

/**
 * `checkPropertyAssignment`, `checkObjectLiteralMethod` and similar functions for the member
 * `p`, as `checkObjectLiteral` calls them.
 */
export function checkLiteralMember(self: Checker, file: FileId, p: PropId): TypeId {
  if (!isRechecking(self)) return typeOfLiteralProp(self, file, p);
  // `getTypeOfAccessors` resolves an accessor once.
  const kind = checkerHir(self, file).props[p].kind;
  if (kind === PropKind.Getter || kind === PropKind.Setter) return typeOfLiteralProp(self, file, p);
  const known = self.recheckedMembers.lookUp([file, p]);
  if (known !== undefined) {
    return known;
  }
  const query: Query = { kind: QueryKind.LiteralProp, first: file, second: p } as Query;
  const raw: u64 | null = provisionalUnassignedType(self, query);
  if (raw !== null) return int(raw & 0xffffffffn);
  if (!enter(self, query)) return TYPE_ID_BLANK;
  const outer = beginRecheck(self);
  const ty = typeOfLiteralPropUncached(self, file, p);
  endRecheck(self, outer);
  // An uncached check (`checkExpression`) stores nothing in `literalPropTypes`.
  settleReportedWithoutEntry(self);
  const result = leave(self, query);
  if (!(result instanceof ThrownTaskOpen)) {
    self.recheckedMembers.insert([file, p], ty);
  } else if (result instanceof ThrownTaskOpen && hasLeftUnassignedType(self)) {
    cacheProvisionally(self, query, u64(ty));
  }
  const prop = checkerHir(self, file).props[p];
  const propKind = prop.kind;
  if (propKind === PropKind.Init || propKind === PropKind.Method) {
    const literal = checkerBound(self, file).propOwner[p];
    addIntraExpressionInferenceSite(self, file, literal, prop.value, ty);
  }
  return ty;
}

/**
 * `addIntraExpressionInferenceSite`, guarded by the conditions its three callers test first.
 * `node`, whose type is `ty`, is a member or an element of `literal`. This doesn't test
 * whether `literal` has a contextual type, because without one `inferFromIntraExpressionSites`
 * finds nothing.
 */
function addIntraExpressionInferenceSite(self: Checker, file: FileId, literal: ExprId, node: ExprId, ty: TypeId): void {
  const checkMode = check_CheckMode(self);
  if (
    (checkMode & CHECK_MODE_INFERENTIAL) === CHECK_MODE_INFERENTIAL &&
    (checkMode & CHECK_MODE_SKIP_CONTEXT_SENSITIVE) !== CHECK_MODE_SKIP_CONTEXT_SENSITIVE &&
    exprIdIsSome(node) &&
    callIsContextSensitive(self, file, node)
  ) {
    const level = getInferenceContext(self, file, literal);
    if (level !== null) {
      const n = self.inferenceContexts.room[level].context;
      if (n !== null) n.intraExpressionInferenceSites.push([file, node, ty]);
    }
  }
}

/**
 * `checkObjectLiteral` gives the property it creates for the member `p` both `p`'s
 * declarations and the type it just computed (`links.resolvedType`). `PropSource.Literal`
 * reads `p`'s cached type, so it can represent that property only if the two types are the
 * same. The cached type comes from the check with nothing pushed, and isn't requested while
 * something is pushed.
 *
 * Also returns `PropFlags.DECLARED_IN_LITERAL` if `PropSource.Literal` can't be used. An accessor isn't
 * checked (`checkNodeDeferred`): it has its declared type under any contextual type, and its
 * return type may be circular through whatever the literal is assigned to.
 */
export function sourceOfLiteralMember(self: Checker, file: FileId, p: PropId, name: SemaAtom): [PropSource, PropFlags] {
  if (isRechecking(self)) {
    const kind = checkerHir(self, file).props[p].kind;
    if (!(kind === PropKind.Getter || kind === PropKind.Setter)) {
      const ty = checkLiteralMember(self, file, p);
      if (self.inferenceContexts.length !== 0 || ty !== typeOfLiteralProp(self, file, p)) {
        const source = pinned(literalMemberOfType(file, p, name, ty)).source;
        return [source, PROP_FLAGS_DECLARED_IN_LITERAL];
      }
    }
  }
  return [{ kind: PropSourceKind.Literal, first: file, second: p }, 0];
}

/**
 * `sourceOfLiteralMember`. `isWritten` means `p`'s cached type won't be the type it has in
 * this check, see `objectLiteralInFlowLoop`.
 */
function sourceOfLiteralMemberIn(self: Checker, file: FileId, p: PropId, name: SemaAtom, isWritten: boolean): [PropSource, PropFlags] {
  if (isWritten) {
    const kind = checkerHir(self, file).props[p].kind;
    if (!(kind === PropKind.Getter || kind === PropKind.Setter)) {
      const ty = checkLiteralMember(self, file, p);
      const source = pinned(literalMemberOfType(file, p, name, ty)).source;
      return [source, PROP_FLAGS_DECLARED_IN_LITERAL];
    }
  }
  return sourceOfLiteralMember(self, file, p, name);
}

/**
 * `checkObjectLiteral` creates a new type for the literal's symbol every time. `lazyType` has the
 * first check's members, so it's reused if the members are the same.
 */
function recheckObjectLiteral(self: Checker, file: FileId, e: ExprId, inConstContext: boolean, lazyType: TypeId): TypeId {
  const shape = pinned(buildObjectLiteralShape(self, file, e, inConstContext, false));
  const isEmptyResolvedType = shape.props.length === 0 && shape.index.length === 0;
  if (
    isEmptyResolvedType ||
    (self.inferenceContexts.length === 0 && checkerMembers(self, lazyType)?.resolved.shape.wasBuiltFrom(shape) === true)
  )
    return lazyType;
  return objectLiteralWithShape(self, lazyType, shape);
}

/**
 * `checkObjectLiteral` when a member has read a loop's incomplete type
 * (`getTypeAtFlowLoopLabel`) or `anySignature`. The properties get the types just computed.
 * `lazyType`'s members are resolved lazily, from the loop's complete type or the resolved
 * signature.
 */
function objectLiteralInFlowLoop(self: Checker, file: FileId, e: ExprId, inConstContext: boolean, lazyType: TypeId): TypeId {
  "use inline";
  const shape = pinned(buildObjectLiteralShape(self, file, e, inConstContext, true));
  if (shape.props.length === 0 && shape.index.length === 0) return lazyType;
  return objectLiteralWithShape(self, lazyType, shape);
}

/**
 * Returns the type that another check of `lazyType`'s literal produces, with `shape` as its
 * members.
 */
function objectLiteralWithShape(self: Checker, lazyType: TypeId, shape: Pinned<Shape>): TypeId {
  shape.literal = isNonInferrable(self, lazyType) ? Literalness.Partial : Literalness.Literal;
  shape.symbolDeclaredAt = symbolDeclarationOfObjectType(self, lazyType);
  shape.mapper = mapperOfObjectLiteralType(self, lazyType);
  shape.isJsLiteral = hasJsLiteralFlag(self, lazyType);
  shape.containsWideningType = checkerContainsWideningType(self, lazyType);
  return synth(self, shape);
}

/**
 * `getSpreadType(left, right, symbol, objectFlags, readonly)`. `ty` is the resulting type of
 * a literal that contains a spread. Gives it the literal's symbol and object flags.
 * Those flags propagate from the types of the members in the source, even from a member that a
 * later spread overrides. What the last call of `getSpreadType` created has them already.
 */
function withSymbolOfLiteral(self: Checker, ty: TypeId, symbol: SymbolOfSpread): TypeId {
  const it = check_Data(self, ty).it;
  switch (it.kind) {
    case TypeDataKind.Union:
      return mapType(self, ty, (c, m) => withSymbolOfLiteral(c, m, symbol));
    case TypeDataKind.Intersection: {
      const parts = it.value;
      // A generic type isn't spread. It becomes `getIntersectionType([left, right])`.
      const parts2 = mappedList<u32, u32>(parts, item => withSymbolOfLiteral(self, item, symbol));
      return intersection(self, parts2.all());
    }
    case TypeDataKind.Synth: {
      const shape = it.value;
      if (literalnessIsOfExpression(shape.literal) && !symbol.isOn(shape)) {
        const shape2 = pinned(shape.cloneIn2());
        symbol.putOn(shape2);
        return synth(self, shape2);
      }
      break;
    }
  }
  return ty;
}

/** `checkSuperExpression` */
function checkSuperExpression(self: Checker, file: FileId, e: ExprId): TypeId {
  const hir = checkerHir(self, file);
  const sup = hir.node<ExprId>(e, exprIdToNode);
  const node = spanOfExpr(self, file, e);
  const isCallExpression = hir.withKind(hir.parent(sup)) === Kind.CallExpression && hir.expression(hir.parent(sup)) === sup;
  const immediateContainer = hir.getSuperContainer(sup);
  let container: Node = immediateContainer;
  while (!isCallExpression && hir.withKind(container) === Kind.ArrowFunction) container = hir.getSuperContainer(container);
  const isConstructor = hir.withKind(container) === Kind.Constructor;
  const class_ = classIdSome(hir.classOf(hir.parent(container)));
  const isInObjectLiteral = hir.withKind(hir.parent(container)) === Kind.ObjectLiteralExpression;
  const isStatic = hir.isStatic(container);
  // `isLegalUsageOfSuperExpression`
  let isLegal: boolean;
  if (isCallExpression) {
    isLegal = isConstructor;
  } else {
    let holds: boolean = class_ !== null || isInObjectLiteral;
    if (holds) {
      switch (hir.withKind(container)) {
        case Kind.MethodDeclaration:
        case Kind.MethodSignature:
        case Kind.GetAccessor:
        case Kind.SetAccessor:
        case Kind.PropertyDeclaration:
          holds = true;
          break;
        case Kind.ClassStaticBlockDeclaration:
          holds = isStatic;
          break;
        case Kind.PropertySignature:
        case Kind.Constructor:
          holds = !isStatic;
          break;
        default:
          holds = false;
      }
    }
    isLegal = holds;
  }
  if (!isLegal) {
    const isComputedPropertyName = (n: Node): ControlFlow<boolean, true> => {
      const x = n === container;
      if (x) return { kind: ControlFlowKind.Break, value: false };
      if (!x && hir.withKind(n) === Kind.ComputedPropertyName) return { kind: ControlFlowKind.Break, value: true };
      return { kind: ControlFlowKind.Continue, value: true };
    };
    const code = nodeIsSome(hir.findAncestorOrQuit(sup, isComputedPropertyName))
      ? 2466
      : isCallExpression
        ? 2337
        : class_ === null && !isInObjectLiteral
          ? 2660
          : 2338;
    const next = superErrorClass(hir, sup);
    errorAt(self, node, code, []).class_ = next;
    return TYPE_ID_ERROR;
  }
  if (!isCallExpression && hir.withKind(immediateContainer) === Kind.Constructor)
    checkThisBeforeSuper(self, file, e, hir.functionOf(container), 17011);
  // "for object literal assume that type of 'super' is 'any'"
  if (class_ === null) return TYPE_ID_ANY;
  if (exprIdIsNone(hir.classes[class_].extends_)) {
    const next = superErrorClass(hir, sup);
    errorAt(self, node, 2335, []).class_ = next;
    return TYPE_ID_ERROR;
  }
  const sym = classSym(self, file, class_);
  const constructor_ = baseConstructorTypeOfClass(self, sym);
  // `classDeclarationExtendsNull`
  if (constructor_ === nullWidening(self)) {
    if (isCallExpression) return TYPE_ID_ERROR;
    return constructor_;
  }
  const all = listDeref<TypeId>(baseTypes(self, sym));
  if (all.length === 0) return TYPE_ID_ERROR;
  const base = all[0];
  // `isInConstructorArgumentInitializer`
  const isArgument = (n: Node): ControlFlow<boolean, true> => {
    const kind = hir.withKind(n);
    if (kindIsFunctionLikeDeclaration(kind)) return { kind: ControlFlowKind.Break, value: false };
    if (kind === Kind.Parameter && hir.parent(n) === container) return { kind: ControlFlowKind.Break, value: true };
    return { kind: ControlFlowKind.Continue, value: true };
  };
  if (isConstructor && nodeIsSome(hir.findAncestorOrQuit(sup, isArgument))) {
    errorAt(self, node, 2336, []);
    return TYPE_ID_ERROR;
  }
  if (isStatic || isCallExpression) return constructor_;
  const this_ = intern(self, new Held({ kind: TypeDataKind.ThisParam, value: sym }));
  return typeWithThisArgument(self, base, this_);
}

/** `checkArrayLiteral` */
function typeOfArrayLiteral(self: Checker, file: FileId, e: ExprId, items: IdList<ExprId>): TypeId {
  const hir = checkerHir(self, file);
  const isConst = isConstContext(self, file, e);
  // `IsAssignmentTarget`
  const inPattern = isAssignmentTarget(self, file, e);
  const context = apparentTypeOfContextualType(self, file, e, 0);
  const inTupleContext = isInTupleContext(self, file, e, context);
  const isForced = (check_CheckMode(self) & CHECK_MODE_FORCE_TUPLE) !== 0;
  const expectsTuple = isConst || inPattern || inTupleContext || isForced;
  const exact = self.p.files.options.exactOptionalPropertyTypes;
  // `hasOmittedExpression`
  let hasHole: boolean = false;
  const types = pinned(roomy<u32>(items.len, 64));
  const flags = pinned(roomy<Wide>(items.len, 128));
  const range = items.range();
  const all = hir.ids;
  const [from, to] = range;
  for (let i = from; i < to; i++) {
    const item = exprIdFrom(all[i]);
    const kind = hir.exprs[item].kind;
    switch (kind.kind) {
      case ExprKindTag.Spread: {
        const inner = kind.value;
        const spread = typeOfExpr(self, file, inner);
        // An array-like type represents its elements, which are expanded once we know
        // what's being built from them.
        if (isArrayLike(self, spread)) {
          types.push(spread);
          flags.push(ELEM_FLAGS_VARIADIC);
        } else {
          let typeId: TypeId;
          if (inPattern) {
            typeId = restElementOfTarget(self, spread);
          } else {
            const errorNode = spanOfParenthesizedExpr(self, file, inner);
            typeId = checkIteratedTypeOfSpread(self, spread, errorNode);
          }
          types.push(typeId);
          flags.push(ELEM_FLAGS_REST);
        }
        break;
      }
      case ExprKindTag.Missing:
        if (exact) {
          // A hole is optional only under exactOptionalPropertyTypes, and then so is
          // everything after it.
          hasHole = true;
          types.push(TYPE_ID_MISSING);
          flags.push(ELEM_FLAGS_OPTIONAL);
          break;
        }
        types.push(undefinedWidening(self));
        flags.push(ELEM_FLAGS_REQUIRED);
        break;
      default: {
        const ty = typeOfExpr(self, file, item);
        // `checkExpressionForMutableLocation`. An assertion has the asserted type.
        // `isConstContext` depends on the array's const context and also on the
        // element's own contextual type, which only matters for a literal.
        let ty2: TypeId;
        if (isConst || (isValidConstAssertionArgument(self, file, item) && isConstContext(self, file, item))) {
          ty2 = regular(self, ty);
        } else {
          const kind = hir.exprs[item].kind;
          if (kind.kind === ExprKindTag.As || kind.kind === ExprKindTag.AsConst) {
            ty2 = ty;
          } else {
            const expected = instantiatedContextualType(self, file, item);
            ty2 = widenLiteralForContext(self, ty, expected);
          }
        }
        if (inTupleContext) addIntraExpressionInferenceSite(self, file, e, item, ty2);
        types.push(hasHole ? optionalProperty(self, ty2) : ty2);
        flags.push(hasHole ? ELEM_FLAGS_OPTIONAL : ELEM_FLAGS_REQUIRED);
      }
    }
  }
  if (expectsTuple) {
    // Readonly, unless the contextual type is mutable.
    const target = arrayOf(self, TYPE_ID_ANY);
    // `someType` tests `never` itself, which is assignable to any array type.
    const isReadonly2 =
      isConst &&
      context !== TYPE_ID_NEVER &&
      !(context !== null && parts(self, context).some(x => !isAny(self, x) && !isNullish(self, x) && isAssignable(self, x, target)));
    const ty = normalizedTuple(self, types.all(), flags.all(), isReadonly2);
    if (inPattern) return ty;
    return createArrayLiteralType(self, ty);
  }
  // `getIndexedAccessTypeOrUndefined(e, numberType) ?? anyType`
  const typesAll = types.all();
  const wides = flags.all();
  const count = Math.min(typesAll.length, wides.length);
  for (let i = 0; i < count; i++) {
    const flag = wides[i];
    if (flag.and(ELEM_FLAGS_VARIADIC).equals(ELEM_FLAGS_VARIADIC)) {
      const next = indexedAccessIfAny(self, typesAll[i], TYPE_ID_NUMBER) ?? TYPE_ID_ANY;
      typesAll[i] = next;
    }
  }
  const nothing = self.p.files.options.strictNullChecks ? TYPE_ID_IMPLICIT_NEVER : TYPE_ID_UNDEFINED_WIDENING;
  const element = types.length === 0 ? nothing : unionReduced(self, types.all());
  const ty = arrayOf(self, element);
  return createArrayLiteralType(self, ty);
}

/**
 * `createArrayLiteralType`. `cloneTypeReference(t)` makes a second type with `ty`'s target and
 * type arguments, plus `ObjectFlagsArrayLiteral`. `cachedTypes` has one per `ty`.
 */
function createArrayLiteralType(self: Checker, ty: TypeId): TypeId {
  const data = check_Data(self, ty);
  if (!(data.it.kind === TypeDataKind.Ref || data.it.kind === TypeDataKind.Tuple)) return ty;
  return checkerTypes(self).internKeyWith(
    { kind: TypeKeyKind.Data, value: data },
    new ProvenanceKey(
      /* alias */ null,
      { kind: OriginKeyKind.None },
      /* isEnum */ false,
      /* storedUnder */ null,
      /* isArrayLiteral */ true,
      /* isArrayPattern */ false,
      /* hasOtherInstantiation */ false,
    ),
  );
}

/** `inTupleContext` for the array literal `e`, whose contextual type is `context`. */
function isInTupleContext(self: Checker, file: FileId, e: ExprId, context: TypeId | null): boolean {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  // `isSpreadIntoCallOrNew`
  const parentOfExpr = bound.parentOfExpr(e);
  if (parentOfExpr.kind === ParentKind.Expr) {
    const spread = parentOfExpr.value;
    if (hir.exprs[spread].kind.kind === ExprKindTag.Spread) {
      const parentOfExpr = bound.parentOfExpr(spread);
      if (parentOfExpr.kind === ParentKind.Expr) {
        const call = parentOfExpr.value;
        const kind = hir.exprs[call].kind;
        if (kind.kind === ExprKindTag.Call || kind.kind === ExprKindTag.New || kind.kind === ExprKindTag.ImportCall) return true;
      }
    }
  }
  if (context === null) return false;
  // `getApparentTypeOfContextualType` maps the members without union reduction, so `unknown`
  // or `any` doesn't absorb a tuple next to it, and `someType` tests every mapped member. A
  // type parameter maps to its constraint, a mapped type to itself.
  return parts(self, context).some(x => {
    const apparent = isDeferred(self, x) ? baseConstraint(self, x) : x;
    return parts(self, apparent).some(x => isHomomorphicGenericMapped(self, x) || isTupleLike(self, x));
  });
}

/**
 * `isGenericMappedType(t) && t.nameType == nil && getHomomorphicTypeVariable(t.target ?? t) !=
 * nil`: `{ [P in keyof T]: X }` that is generic in `T` and has no name type, which maps a
 * tuple to a tuple.
 */
function isHomomorphicGenericMapped(self: Checker, ty: TypeId): boolean {
  const tyData = check_Data(self, ty);
  if (!(tyData.it.kind === TypeDataKind.Anon && tyData.it.origin.kind === OriginKind.Mapped)) return false;
  const { first: file, second: node } = tyData.it.origin;
  return (
    typeNodeIdIsNone(mappedDecl(self, file, node).nameTy) &&
    isGeneric(self, ty) &&
    homomorphicTypeVariable(self, file, node, MAPPER_ID_IDENTITY) !== null
  );
}

/**
 * Returns the element type of `...c` in a destructuring assignment's target, where `c`'s type
 * `target` isn't array-like (`checkArrayLiteral`). That's its number index type, else its
 * iterated type, else `unknown`. Having neither isn't an error here.
 */
function restElementOfTarget(self: Checker, target: TypeId): TypeId {
  "use inline";
  const element = indexTypeOfType(self, target, TYPE_ID_NUMBER);
  if (element !== null) return element;
  return iteratedTypeOrElementType(self, IterationUse.DestructuringInFlow, target, TYPE_ID_UNDEFINED, null) ?? TYPE_ID_UNKNOWN;
}

/**
 * In a compile build object literals of an untyped file may be widened each by itself (`areWidenedEachByItself`), and
 * then none has the names of the others. A name that only some of them have reads as `getWidenedType` would have it: what
 * those hold, or `undefined`.
 */
export function typeOfNameThatSomeLiteralsHave(self: Checker, literals: TypeId, name: SemaAtom): TypeId | null {
  if (propertyThatSomeLiteralsHave(self, literals, name) === null) return null;
  const held = pinned(new Vec<u32>(64));
  for (const member of parts(self, literals)) {
    const typeId = typeOfProperty(self, member, name);
    if (typeId !== null) held.push(typeId);
  }
  held.push(TYPE_ID_UNDEFINED);
  return checkerUnion(self, held.all());
}

/**
 * The property `name` of the first of the object literals of an untyped file in the union `literals` that has one, in a
 * compile build.
 */
export function propertyThatSomeLiteralsHave(self: Checker, literals: TypeId, name: SemaAtom): [Pinned<Prop>, MapperId] | null {
  if (!self.p.files.codeGraph.isCompileBuild || !isUnion(self, literals) || !isJsLiteralType(self, literals)) return null;
  const all = parts(self, literals);
  let found: [Pinned<Prop>, u32] | null = null;
  for (const item of all) {
    const ref = propRef(self, item, name);
    if (ref !== null) {
      found = ref;
      break;
    }
  }
  return found;
}

/** `isJSLiteralType` */
export function isJsLiteralType(self: Checker, ty: TypeId): boolean {
  // The flag has no effect under noImplicitAny.
  if (self.p.files.options.noImplicitAny && !self.p.files.codeGraph.isCompileBuild) return false;
  const it = check_Data(self, ty).it;
  if (it.kind === TypeDataKind.Union) {
    const members = it.value;
    return members.every(x => isJsLiteralType(self, x));
  }
  if (it.kind === TypeDataKind.Intersection) {
    const members = it.value;
    return members.some(x => isJsLiteralType(self, x));
  }
  if (isDeferred(self, ty)) {
    const constraint = baseConstraint(self, ty);
    return constraint !== ty && isJsLiteralType(self, constraint);
  }
  return hasJsLiteralFlag(self, ty);
}

/** `t.objectFlags&ObjectFlagsJSLiteral != 0` */
export function hasJsLiteralFlag(self: Checker, ty: TypeId): boolean {
  const tyData = check_Data(self, ty);
  if (
    tyData.it.kind === TypeDataKind.Anon &&
    (tyData.it.origin.kind === OriginKind.ObjectLiteral || tyData.it.origin.kind === OriginKind.WidenedLiteral)
  ) {
    return tyData.it.origin.third;
  }
  if (tyData.it.kind === TypeDataKind.Synth) return tyData.it.value.isJsLiteral;
  return false;
}

/**
 * `checkObjectLiteral`. True if `literal`'s type gets `ObjectFlagsJSLiteral`: it's in a
 * JavaScript file, and it either has no contextual type or is empty and has expando members. A
 * type that `getSpreadType` creates never has the flag.
 */
function checkerIsJsLiteral(self: Checker, file: FileId, literal: ExprId): boolean {
  // `isJSLiteralType`, `hasExcessProperties`: nothing reads the flag under noImplicitAny.
  if (reportsImplicitAny(self, file)) return false;
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  // `isInJSFile(node) && !isInJsonFile(node)`: what a loader has made of data is as closed as a JSON file.
  if (!hir.isJs || isMadeByLoader(self, file)) return false;
  const symbol = bound.symbolOfExpr(literal);
  if (symbolIdIsSome(symbol)) {
    const kind = hir.exprs[literal].kind;
    if (kind.kind === ExprKindTag.Object && kind.value.isEmpty() && bound.table(bound.symbol(symbol).exports).length !== 0) return true;
  }
  const callArgument = enclosingCallArgument(self, file, literal);
  if (callArgument === null) return contextualType(self, file, literal, 0) === null;
  const [call, argument] = callArgument;
  // `getContextualTypeForArgumentAtIndex`. An argument always has a contextual type. It's
  // `any` if the signature has no parameter for it.
  if (argument === literal) return false;
  const kind = hir.exprs[call].kind;
  const isIife = kind.kind === ExprKindTag.Call && hir.exprs[hir.calls[kind.value].callee].kind.kind === ExprKindTag.Fn;
  // `getContextuallyTypedParameterType`: a parameter of an immediately invoked function expression gets the type of its
  // argument as checked under `anySignature`, so the contextual type of that argument is `any`.
  if (isIife) self.iifeResolving.push([file, call]);
  const context = contextualType(self, file, literal, 0);
  if (isIife) self.iifeResolving.length > 0 ? self.iifeResolving.pop() : null;
  return context === null;
}

/**
 * Returns the nearest call, `new` or tagged template that has `e` inside one of its arguments
 * with only expressions in between, along with that argument.
 */
function enclosingCallArgument(self: Checker, file: FileId, e: ExprId): [ExprId, ExprId] | null {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const callOrExpressionAround = (child: ExprId): ControlFlow<[ExprId, ExprId] | null, ExprId> => {
    const parentOfExpr = bound.parentOfExpr(child);
    let parent: ExprId;
    if (parentOfExpr.kind === ParentKind.Expr && exprIdIsSome(parentOfExpr.value)) {
      parent = parentOfExpr.value;
    } else if (parentOfExpr.kind === ParentKind.Prop) {
      const prop = parentOfExpr.value;
      parent = bound.propOwner[prop];
    } else {
      return { kind: ControlFlowKind.Break, value: null };
    }
    const kind = hir.exprs[parent].kind;
    if (kind.kind === ExprKindTag.Call || kind.kind === ExprKindTag.New || kind.kind === ExprKindTag.TaggedTemplate) {
      const call = kind.value;
      return { kind: ControlFlowKind.Break, value: hir.calls[call].callee !== child ? [parent, child] : null };
    }
    return { kind: ControlFlowKind.Continue, value: parent };
  };
  return walkOutwards<[ExprId, ExprId] | null>(self, WalkOutwards.CallArgument, file, e, callOrExpressionAround)[1];
}

/** `checkObjectLiteral` */
function typeOfObjectLiteral(self: Checker, file: FileId, e: ExprId, props: Span<PropId>): TypeId {
  const hir = checkerHir(self, file);
  if (!isRechecking(self)) checkGrammarObjectLiteralExpression(self, file, e, props, true);
  // `checkObjectLiteral` starts with `getApparentTypeOfContextualType`. Here the shape
  // requests it when it's built, which is too late for the errors the assignment's target
  // reports.
  if (patternImplyingContextualType(self, file, e) === PatternKind.Assignment) apparentTypeOfContextualType(self, file, e, 0);
  const reads = self.taints;
  const reads2 = self.anySignatureReads;
  // "Spreads may cause an early bail; ensure computed names are always checked (this is cached)"
  const from = props.start;
  const end = (props.start + props.len) >>> 0;
  for (let i = from; i < end; i++) {
    const p = propIdFrom(i);
    const key = hir.props[p].key;
    if (key.kind === PropKeyKind.Computed) {
      const key2 = key.value;
      typeOfExpr(self, file, key2);
    }
  }
  let objectFlags: ObjectFlags = 0;
  const fromStart = props.start;
  const end2 = (props.start + props.len) >>> 0;
  if (!anyFrom(fromStart, end2, i => hir.props[propIdFrom(i)].kind === PropKind.Spread)) {
    const propsFrom = props.start;
    const end = (props.start + props.len) >>> 0;
    for (let i = propsFrom; i < end; i++) {
      const p = propIdFrom(i);
      const other = precheckMember(self, file, p);
      objectFlags |= other;
    }
    return createObjectLiteralType(self, file, e, props, objectFlags, [reads, reads2]);
  }
  // With spreads, its members depend on the spread types, so they're resolved eagerly.
  const scope = enclosingScopeOfExpr(self, file, e);
  const literalMapper = identityMapperWithAdopted(self, file, scope);
  const context = objectLiteralContext(self, file, e);
  const isConst = context.inConstContext;
  let left: TypeId = TYPE_ID_EMPTY_OBJECT;
  let rank: u32 = 0;
  const pending = pinned(Shape.newIn());
  const replaced = pinned(ReplacedMembers.default());
  // Start of the members that follow the last spread.
  let run: u32 = props.start;
  const propsFrom = props.start;
  const end3 = (props.start + props.len) >>> 0;
  for (let i = propsFrom; i < end3; i++) {
    const p = propIdFrom(i);
    const prop = hir.props[p];
    if (prop.kind === PropKind.Spread) {
      const members = Span.new<PropId>(run, (p - run) >>> 0);
      replaced.dropFrom(pending);
      const segment = createObjectLiteralSegment(self, file, members, pending, isConst);
      if (segment !== null) {
        const ref = new Ref<u32>(rank);
        const spreadType = getSpreadType(self, left, segment, isConst, ref, null);
        rank = ref.value;
        left = spreadType;
      }
      run = (p + 1) >>> 0;
      const spread = typeOfExpr(self, file, prop.value);
      const spread2 = reduced(self, spread);
      // 2698 and `spread = c.errorType`. `checkSpread` reports it, except in two cases.
      // The walk doesn't check a destructuring target as an expression. And the reference
      // may have such a type only under `CheckModeInferential`, where
      // `getNarrowableTypeForReference` doesn't substitute constraints.
      if (!isValidSpreadType(self, spread2)) {
        if ((check_CheckMode(self) & CHECK_MODE_INFERENTIAL) === CHECK_MODE_INFERENTIAL) {
          reportSpreadInInference(self, file, e, p);
        } else if (isDefiniteAssignmentTarget(self, file, e) && isTargetOfAssignmentInProgress(self, file, e)) {
          error<PropId>(self, file, p, 2698, [], propIdToNode);
        }
        left = TYPE_ID_ERROR;
        continue;
      }
      const spread3 = tryMergeUnionOfObjectTypeAndEmptyObject(self, spread2);
      // `checkSpreadPropOverrides`. `getPropertiesOfType` creates a union's properties,
      // which resolves each member's type for them. `checkSpreadOverrides` reports
      // 2783.
      if (self.p.files.options.strictNullChecks) reducedApparentTypeAsObject(self, spread3);
      if (isErrorType(self, left)) continue;
      const isLast = (p + 1) >>> 0 === (props.start + props.len) >>> 0;
      const symbol: SymbolOfSpread | null = isLast ? new SymbolOfSpread([file, hir.exprs[e].pos, e], literalMapper, objectFlags) : null;
      const ref = new Ref<u32>(rank);
      const spreadType = getSpreadType(self, left, spread3, isConst, ref, symbol);
      rank = ref.value;
      left = spreadType;
      continue;
    }
    const other = precheckMember(self, file, p);
    objectFlags |= other;
    const name = nameOfLiteralMember(self, file, p);
    if (name === null) continue;
    const [source, flags]: [PropId, PropFlags] = propertyOfLiteralMemberIn(self, file, p, name, context);
    replaced.noteMember(name, pending.props.length);
    const isWritten = hasReadUnfinishedTypeSince(self, [reads, reads2]);
    const [propSourceSource, sourceFlags] = sourceOfLiteralMemberIn(self, file, source, name, isWritten);
    pending.props.push(new Prop(name, (flags | sourceFlags) >>> 0, propSourceSource, literalMapper, /* nameType */ TYPE_ID_BLANK));
  }
  checkSpreadOverrides(self, file, props);
  // The members after the last spread aren't added to an error type.
  if (isErrorType(self, left)) return TYPE_ID_ERROR;
  // No spread has added anything, so no member precedes one.
  if (left === TYPE_ID_EMPTY_OBJECT) return createObjectLiteralType(self, file, e, props, objectFlags, [reads, reads2]);
  const symbol = new SymbolOfSpread([file, hir.exprs[e].pos, e], literalMapper, objectFlags);
  const members = Span.new<PropId>(run, (((props.start + props.len) >>> 0) - run) >>> 0);
  replaced.dropFrom(pending);
  const segment = createObjectLiteralSegment(self, file, members, pending, isConst);
  if (segment !== null) {
    const ref = new Ref<u32>(rank);
    const spreadType = getSpreadType(self, left, segment, isConst, ref, symbol);
    rank = ref.value;
    left = spreadType;
  }
  left = withSymbolOfLiteral(self, left, symbol);
  // "remap the raw emptyObjectType fed in at the top into a fresh empty object literal type,
  // unique to this use site"
  return mapType(self, left, (c, t) => {
    if (t !== TYPE_ID_EMPTY_OBJECT) return t;
    const isJsLiteral = checkerIsJsLiteral(c, file, e);
    const base = pinned(Shape.newIn());
    const empty = synth(
      c,
      new Shape(
        base.symbolDeclaredAt,
        base.symbol,
        base.props.moved(),
        base.call.moved(),
        base.construct.moved(),
        base.index.moved(),
        Literalness.Literal,
        base.isRegular,
        base.containsWideningType,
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
        base.mapper,
      ),
    );
    return withSymbolOfLiteral(c, empty, symbol);
  });
}

/**
 * `createObjectLiteralType` where its result is the type of the literal `e`. The members are
 * the non-spread entries of `props`. For `reads`, see `hasReadUnfinishedTypeSince`.
 */
function createObjectLiteralType(
  self: Checker,
  file: FileId,
  e: ExprId,
  props: Span<PropId>,
  objectFlags: ObjectFlags,
  reads: [u64, u32],
): TypeId {
  const isWritten = hasReadUnfinishedTypeSince(self, reads);
  const scope = enclosingScopeOfExpr(self, file, e);
  const mapper = identityMapperWithAdopted(self, file, scope);
  const isJsLiteral = checkerIsJsLiteral(self, file, e);
  const inConstContext = isConstContext(self, file, e);
  const lazyType = intern(
    self,
    new Held({
      kind: TypeDataKind.Anon,
      origin: {
        kind: OriginKind.ObjectLiteral,
        first: file,
        second: e,
        third: isJsLiteral,
        part3: inConstContext,
        part4: { kind: ObjectLiteralCheckKind.ForParent },
        part5: objectFlags,
        part6: true,
      },
      mapper,
    }),
  );
  if (isRechecking(self)) return recheckObjectLiteral(self, file, e, inConstContext, lazyType);
  if (isWritten) return objectLiteralInFlowLoop(self, file, e, inConstContext, lazyType);
  // `getObjectLiteralIndexInfo` requests the members' types, accessors included, while
  // the literal is checked. `lazyType`'s members are resolved lazily.
  pinned(indexInfosOfObjectLiteral(self, file, props, false));
  return lazyType;
}

/**
 * One iteration of `checkObjectLiteral`'s member loop, for the non-spread member `p`. Checks
 * its value, so that a cycle through it is found while the literal is checked. An accessor is
 * deferred (`checkNodeDeferred`). `typeOfLiteralProp` resolves the literal type's members
 * lazily, so the type is cacheable even if a member type isn't. Returns
 * `t.objectFlags & ObjectFlagsPropagatingFlags`.
 */
function precheckMember(self: Checker, file: FileId, p: PropId): ObjectFlags {
  const hir = checkerHir(self, file);
  const prop = hir.props[p];
  let objectFlags: ObjectFlags = 0;
  if (exprIdIsNone(prop.value)) return objectFlags;
  if (hir.exprs[prop.value].kind.kind === ExprKindTag.Fn) checkNodeDeferred(self, file, prop.value);
  const kind = prop.kind;
  if (kind === PropKind.Getter || kind === PropKind.Setter) return objectFlags;
  const ty = checkLiteralMember(self, file, p);
  if (checkerContainsWideningType(self, ty)) objectFlags |= OBJECT_FLAGS_CONTAINS_WIDENING_TYPE;
  if (isNonInferrable(self, ty)) objectFlags |= OBJECT_FLAGS_NON_INFERRABLE_TYPE;
  return objectFlags;
}

/**
 * True if a member of the object literal being checked has read a loop's incomplete type, a type that the next check doesn't
 * see (`noteUnassignedType`) or `anySignature` since `(taints, anySignatureReads)` was `reads`. See
 * `objectLiteralInFlowLoop`.
 */
function hasReadUnfinishedTypeSince(self: Checker, reads: [u64, u32]): boolean {
  // `recheckInFlowLoop` taints the frame before anything is read.
  const isInFlowLoop =
    self.taints !== reads[0] &&
    self.frames.length > 0 &&
    holdsFor(self.frames.room[self.frames.length - 1], frame => (frame.incompleteFlow as boolean) || frame.hasReadUnassignedType);
  // Or a member is `any` because it read `anySignature`. A type resolution in progress stores
  // the literal's type with that `any`: `const a = { k: ((p) => p)(a) }` is `{ k: any }`. See
  // `anySignatureWhileArgumentsAreChecked`.
  return isInFlowLoop || self.anySignatureReads !== reads[1];
}

/** `checkFunctionExpressionOrObjectLiteralMethod` */
function checkFunctionExpressionOrObjectLiteralMethod(self: Checker, file: FileId, e: ExprId, func: FnId): TypeId {
  const checkMode = check_CheckMode(self);
  if ((checkMode & CHECK_MODE_SKIP_CONTEXT_SENSITIVE) === CHECK_MODE_SKIP_CONTEXT_SENSITIVE && callIsContextSensitive(self, file, e)) {
    if (typeNodeIdIsNone(checkerHir(self, file).fns[func].ret) && !hasContextSensitiveParameters(self, file, func)) {
      const contextualSignature = contextContextualSignature(self, file, func);
      if (contextualSignature !== null) {
        const returned = sigReturn(self, contextualSignature);
        if (couldContainTypeVariables(self, returned)) {
          const cached = self.p.contextFreeTypes.get(self.task, [file, func]);
          if (cached !== null) return cached;
          const ret = returnTypeOfFnUncached(self, file, func, checkMode);
          const returnOnlySignature = checkerTypes(self).internSynthSig(
            new SynthSig(
              /* typeParams */ arenaBoxEmpty<TypeId>(),
              /* params */ arenaBoxEmpty<SigParam>(),
              ret,
              /* this_ */ null,
              /* of */ arenaBoxEmpty<SigId>(),
              /* isUnion */ true,
            ),
          );
          const base = pinned(Shape.newIn());
          const returnOnlyType = synth(
            self,
            new Shape(
              base.symbolDeclaredAt,
              base.symbol,
              base.props.moved(),
              /* call */ vecFromIterIn2<u32>([returnOnlySignature]),
              base.construct.moved(),
              base.index.moved(),
              Literalness.Partial,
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
          // A result that depends on a circular query is provisional.
          if (isInnermostTainted(self)) return returnOnlyType;
          const stored = newStored();
          self.p.contextFreeTypes.insert(self.task, [file, func], returnOnlyType, stored);
          return returnOnlyType;
        }
      }
    }
    return anyFunctionType(self);
  }
  contextuallyCheckFunctionExpressionOrObjectLiteralMethod(self, file, e, func, checkMode);
  const scope = checkerBound(self, file).fns[func].scope;
  const parent = checkerBound(self, file).scopes[scope].parent;
  const mapper = identityMapperWithAdopted(self, file, parent);
  return internKey(self, { kind: TypeKeyKind.Fns, decls: [[file, func]], mapper });
}

/** `contextuallyCheckFunctionExpressionOrObjectLiteralMethod` */
export function contextuallyCheckFunctionExpressionOrObjectLiteralMethod(
  self: Checker,
  file: FileId,
  e: ExprId,
  func: FnId,
  checkMode: CheckMode,
): void {
  if (isContextChecked(self, file, e, func)) return;
  const contextualSignature = contextContextualSignature(self, file, func);
  // Computing the contextual type can re-enter this function during overload resolution of
  // the enclosing call.
  if (isContextChecked(self, file, e, func)) return;
  // `links.flags |= NodeCheckFlagsContextChecked`, before anything else is read. The entry has
  // `getContextualSignature` until the signature for `assignContextualParameterTypes` exists.
  const checking = self.contextChecking.push(file, func, [contextualSignature, false]);
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const f = hir.fns[func];
  // `getSignaturesOfType(getTypeOfSymbol(..))`. `resolveAnonymousTypeMembers` starts with
  // `getExportsOfSymbol`, which binds the names of `f[key] = value`. So that happens under
  // whatever is resolving this expression's type.
  const symbol = bound.symbolOfFunction(hir, func);
  if (symbolIdIsSome(symbol) && tableIdIsSome(bound.symbol(symbol).exports)) {
    const exported = self.files.sym(file, symbol);
    lateBoundMembers(self, exported, true);
    // `getNamedMembers` resolves an `export =` or `export default`, which is misplaced here.
    if (!isLateBoundFunction(self, file, func, symbol)) {
      const all = pinned(exportsInOrder(self, exported)).all();
      for (const [, export_] of all) {
        if (self.files.isNonLocalAlias(export_)) symbolIsValue(self, export_);
      }
    }
  }
  // This creates the signature.
  if (hir.isJs) isUntypedSignatureInJsFile(self, file, func);
  const isInferential = (checkMode & CHECK_MODE_INFERENTIAL) !== 0;
  const isContextSensitive = callIsContextSensitive(self, file, e);
  let assigned: [SigId | null, boolean] = [null, false];
  if (contextualSignature !== null) {
    const level = getInferenceContext(self, file, e);
    if (isContextSensitive) {
      // A type in JavaScript that nothing requests isn't checked either.
      const read =
        (hir.isJs as boolean) && level === null
          ? pinned(new Vec<u32>(64))
          : pinned(typesAssignedFromContextualSignature(self, file, func, contextualSignature));
      let instantiated: SigId | null;
      if (level !== null) {
        if (isInferential && self.inferenceContexts.room[level].context !== null)
          inferFromAnnotatedParametersAndReturn(self, file, func, contextualSignature, level);
        instantiated = withInferenceContext<SigId>(self, level, (c, n) =>
          instantiateSignatureInInferenceContext(c, n, contextualSignature, read.all(), isInferential),
        );
      } else {
        instantiated = null;
      }
      assigned = [instantiated ?? contextualSignature, instantiated !== null];
    } else if (
      isInferential &&
      f.typeParams.isEmpty() &&
      listDeref<SigParam>(sigParams(self, contextualSignature)).length > f.params.len + bitOf(typeNodeIdIsSome(f.thisTy_2(hir))) &&
      level !== null &&
      self.inferenceContexts.room[level].context !== null
    ) {
      // `len(node.Parameters())` counts a declared `this` parameter.
      inferFromAnnotatedParametersAndReturn(self, file, func, contextualSignature, level);
    }
  }
  self.contextChecking.checks.room[checking] = self.contextChecking.checks.room[checking].withAssigned(assigned);
  // tsgo sets `NodeCheckFlagsContextChecked` no matter what's in progress. When a call is
  // resolved again and its callee is in a cycle, the callee is `any`, while the resolution it
  // interrupted continues with the type it computes itself
  // (`getTypeOfVariableOrParameterOrProperty` returns `t`, not `links.resolvedType`). That
  // outer resolution finds a signature, and finds the parameters as
  // `assignNonContextualParameterTypes` left them.
  const isArgumentOfUntypedCall =
    contextualSignature === null &&
    isSomeAnd(
      self.untypedCallResolvedAgain,
      untypedCallResolvedAgain =>
        untypedCallResolvedAgain[0] === file &&
        equalsParent(checkerBound(self, file).parentOfExpr(e), { kind: ParentKind.Expr, value: untypedCallResolvedAgain[1] }),
    );
  // Results derived from a loop's incomplete type are final too (`taintFrom`): nothing
  // resets the flag or a parameter's `links.resolvedType` when the loop completes.
  const isCheckedAgain =
    self.frames.length > 0 &&
    holdsFor(
      self.frames.room[self.frames.length - 1],
      frame => (frame.marks.tainted as boolean) && (!frame.incompleteFlow || frame.marks.dropsReported),
    );
  const isCheckFinal = isArgumentOfUntypedCall || !isCheckedAgain;
  // `assignContextualParameterTypes`, `assignNonContextualParameterTypes`
  if (isContextSensitive) {
    // `assignContextualParameterTypes` skips an annotated `this` parameter. What
    // `assignNonContextualParameterTypes` assigns to one without an annotation stays: later the enclosing call
    // is resolved, and `getContextualSignature` is another.
    if (contextualSignature === null && paramIdIsSome(f.thisParam)) {
      self.assignedParameters.push(self.stack.length);
      const this_ = typeOfThisParameter(self, file, func);
      self.assignedParameters.length > 0 ? self.assignedParameters.pop() : null;
      if (typeNodeIdIsNone(f.thisTy_2(hir)) && f.kind !== FnKind.Setter)
        self.contextChecking.checks.room[checking] = self.contextChecking.checks.room[checking].withAssignedThis(this_);
    }
    const from = f.params.start;
    const end = (f.params.start + f.params.len) >>> 0;
    const count = end - from;
    for (let i = 0; i < count; i++) {
      const p = paramIdFrom(from + i);
      self.assignedParameters.push(self.stack.length);
      if (contextualSignature === null) self.assignedFromDeclarations.push(self.stack.length);
      typeOfParam(self, file, p);
      self.assignedParameters.length > 0 ? self.assignedParameters.pop() : null;
      if (contextualSignature === null) self.assignedFromDeclarations.length > 0 ? self.assignedFromDeclarations.pop() : null;
      self.contextChecking.checks.room[checking] = self.contextChecking.checks.room[checking].withAssignedParameterCount(i + 1);
      // `assignContextualParameterTypes` skips an annotated parameter.
      if (contextualSignature === null || typeNodeIdIsNone(hir.params[p].ty)) assignBindingElementTypes(self, file, hir.params[p].pat);
    }
  }
  const unmarkedRejections = self.unmarkedRejections;
  self.contextChecking.checks.room[checking] = self.contextChecking.checks.room[checking].withAssignedParameterCount(f.params.len);
  let lacksFirstLook: boolean = self.expected === Requested.Types && self.task.file === file;
  if (lacksFirstLook) {
    lacksFirstLook = !self.contextCheckedHere.has([file, func]);
  }
  if (
    contextualSignature !== null &&
    typeNodeIdIsNone(f.ret) &&
    (lacksFirstLook || self.p.fnReturnTypes.get(self.task, [file, func]) === null) &&
    enter(self, { kind: QueryKind.ReturnAtFirstLook, first: file, second: func })
  ) {
    const ty = returnTypeOfFnUncached(self, file, func, checkMode);
    // Under a check mode, `checkExpressionCachedEx` doesn't touch `flowLoopStack`, and a
    // return type derived from a loop's incomplete type is stored like any other. So
    // nothing resolves it from outside the loop, where walking back to the call that `e` is
    // an argument of would close a cycle. This doesn't apply if the parameters will be
    // assigned again.
    const isStoredInFlowLoop = (isCheckFinal || !isContextSensitive) && (checkMode & (~CHECK_MODE_SKIP_GENERIC_FUNCTIONS & 255)) !== 0;
    const q: Query = { kind: QueryKind.ReturnAtFirstLook, first: file, second: func } as Query;
    if (isInnermostTainted(self)) logWideningErrors(self);
    const result = leave(self, q);
    let stored: Stored | null;
    if (!(result instanceof ThrownTaskOpen)) {
      const stored2: Stored = result as u64;
      stored = stored2;
    } else {
      const leftFrame = self.leftFrame;
      const stored2 = isStoredInFlowLoop ? incompleteFlowResult(self, q) : null;
      // While the results it depends on are in progress, requests for it don't push a
      // resolution.
      if (stored2 === null) {
        self.leftFrame = leftFrame;
        // `signature.resolvedReturnType` is assigned in a cycle as well.
        done4: {
          if (ty !== TYPE_ID_BLANK) {
            const stored2: Stored | null = storedInCycle(self);
            if (stored2 !== null) {
              stored = stored2;
              break done4;
            }
          }
          const returned: Query = { kind: QueryKind.Return, first: file, second: func } as Query;
          cacheProvisionally(self, returned, u64(ty));
          stored = null;
        }
      } else {
        stored = stored2;
      }
    }
    // `if signature.resolvedReturnType == nil`: the first value wins.
    if (stored !== null) {
      const stored2 = stored as u64;
      self.p.fnReturnTypes.insert(self.task, [file, func], [ty, false], stored2);
      noteResult(self, { kind: QueryKind.Return, first: file, second: func });
    }
  }
  if (contextualSignature !== null) noteContextualSignatureAtCheck(self, file, func, contextualSignature);
  // `checkSignatureDeclaration` has no check mode.
  const outer = suspendRecheck(self);
  precheckSignature(self, file, func);
  endRecheck(self, outer);
  const assignedThis = self.contextChecking.checks.room[checking].assignedThis;
  self.contextChecking.pop();
  // Behind a barrier (`eager`), a cycle isn't marked, and the query TypeScript makes instead of the one in progress there
  // makes the first look at the return type.
  const holds =
    self.unmarkedRejections !== unmarkedRejections &&
    contextualSignature !== null &&
    typeNodeIdIsNone(f.ret) &&
    isSomeAnd(innermostBarrier(self), innermostBarrier2 => innermostBarrier2 < self.frames.length);
  const isInterrupted = holds && !isContextSensitive;
  if (isCheckFinal && !isInterrupted) {
    self.p.contextChecked.insert(self.task, [file, func], assigned, newStored());
    self.contextCheckedHere.insert([file, func]);
    if (assignedThis !== null) {
      const name = checkerHir(self, file).params[f.thisParam].pat;
      self.p.patTypes.insert(self.task, [file, name], [assignedThis, false], newStored());
      return;
    }
    return;
  }
  const at: usize | null = self.fullyMarked.outermostTainted(self.frames.all());
  if (at !== null) {
    const innermostBarrier2: usize | null = innermostBarrier(self);
    const barrier: usize | null =
      innermostBarrier2 !== null && isInterrupted && innermostBarrier2 < self.frames.length ? innermostBarrier2 : null;
    const at2 = barrier !== null ? Math.max(barrier, at) : at;
    const serial = self.frames.room[at2].serial;
    const under: [usize, u64, [FileId, FnId], [SigId | null, boolean], TypeId | null] = [at2, serial, [file, func], assigned, assignedThis];
    self.contextCheckedUnder.push(under);
  }
}

/** `assignBindingElementTypes` */
function assignBindingElementTypes(self: Checker, file: FileId, pattern: PatId): void {
  const hir = checkerHir(self, file);
  const kind = hir.pats[pattern].kind;
  if (kind.kind === PatKindTag.Object) {
    const props = kind.value;
    const from = props.start;
    const end = (props.start + props.len) >>> 0;
    for (let i = from; i < end; i++) {
      const p = patPropIdFrom(i);
      assignBindingElementType(self, file, hir.patProps[p].value);
    }
    return;
  }
  if (kind.kind === PatKindTag.Array) {
    const elems = kind.value;
    const from = elems.start;
    const end = (elems.start + elems.len) >>> 0;
    for (let i = from; i < end; i++) {
      const e = patElemIdFrom(i);
      assignBindingElementType(self, file, hir.patElems[e].pat);
    }
  }
}

function assignBindingElementType(self: Checker, file: FileId, element: PatId): void {
  // A hole in an array pattern.
  if (patIdIsNone(element) || checkerHir(self, file).pats[element].kind.kind === PatKindTag.Missing) return;
  self.assignedParameters.push(self.stack.length);
  typeOfPat(self, file, element);
  if (self.assignedParameters.length > 0) self.assignedParameters.pop();
  assignBindingElementTypes(self, file, element);
}

/** Returns `func`'s entry in `contextCheckedUnder`. */
export function contextCheckedUnderTaint(self: Checker, file: FileId, func: FnId): [SigId | null, boolean] | null {
  if (self.contextCheckedUnder.length === 0) return null;
  const frames = self.frames;
  self.contextCheckedUnder.retain(([at, serial]) => {
    return at < frames.length && frames.room[at].serial === serial;
  });
  const all = self.contextCheckedUnder.all();
  let found: [usize, u64, [u32, u32], [u32 | null, boolean], u32 | null] | null = null;
  for (const item of all) {
    const pair = item[2];
    if (pair[0] === file && pair[1] === func) {
      found = item;
      break;
    }
  }
  return found !== null ? found[3] : null;
}

/** `links.resolvedType` of `func`'s `this` parameter, which has no annotation. */
function assignedTypeOfThisParameter(self: Checker, file: FileId, func: FnId): TypeId | null {
  const inProgress = self.contextChecking.get(file, func);
  if (inProgress !== null) return inProgress.assignedThis;
  if (contextCheckedUnderTaint(self, file, func) !== null) {
    const all = self.contextCheckedUnder.all();
    let found: [usize, u64, [u32, u32], [u32 | null, boolean], u32 | null] | null = null;
    for (const item of all) {
      const pair = item[2];
      if (pair[0] === file && pair[1] === func) {
        found = item;
        break;
      }
    }
    return found !== null ? found[4] : null;
  }
  const id = checkerHir(self, file).fns[func].thisParam;
  const name = checkerHir(self, file).params[id].pat;
  const get2 = self.p.patTypes.get(self.task, [file, name]);
  if (get2 === null) return null;
  return get2[0];
}

/**
 * `links.flags&NodeCheckFlagsContextChecked != 0`. The first contextual check of a function
 * also updates the inference context of the enclosing call. Another thread's check updated
 * that thread's context, so its entry in `Program.contextChecked` counts only if no
 * inference context of this checker covers `e`.
 */
function isContextChecked(self: Checker, file: FileId, e: ExprId, func: FnId): boolean {
  // `contextCheckedHere` is a subset of `Program.contextChecked`.
  if (self.contextChecking.contains(file, func) || contextCheckedUnderTaint(self, file, func) !== null) return true;
  if (!(self.p.contextChecked.get(self.task, [file, func]) !== null)) return false;
  let holds = self.inferenceContexts.length === 0;
  if (!holds) {
    holds = self.contextCheckedHere.has([file, func]);
  }
  if (holds) return true;
  const inferenceContext = getInferenceContext(self, file, e);
  return !(inferenceContext !== null && self.inferenceContexts.room[inferenceContext].context !== null);
}

/**
 * `links.resolvedType == nil` for parameter `index` of the context-sensitive function `func`,
 * meaning `assignParameterType` hasn't returned for it. Before the first check that's true of
 * every parameter.
 */
export function isParameterTypeUnassigned(self: Checker, file: FileId, func: FnId, index: usize): boolean {
  const checking = self.contextChecking.get(file, func);
  if (checking !== null) return index >= checking.assignedParameterCount;
  return contextCheckedUnderTaint(self, file, func) === null && self.p.contextChecked.get(self.task, [file, func]) === null;
}

/**
 * `NodeCheckFlagsContextChecked`, with the signature passed to
 * `assignContextualParameterTypes`.
 */
export function contextChecked(self: Checker, file: FileId, func: FnId): SigId | null | undefined {
  "use inline";
  const signature = assignedSignature(self, file, func);
  return signature !== null ? signature[0] : undefined;
}

/**
 * Returns `sig`'s function if its type parameters are a contextual signature's, cloned for it
 * by `instantiateSignature(contextualSignature,
 * inferenceContext.mapper)`. In tsgo no other signature has that list (`core.Same`). Here a
 * clone is identified by its declaration and the mapper, so the list equals the one in the
 * parameter type instantiated the same way.
 */
export function functionWithTypeParametersClonedForIt(self: Checker, sig: SigId): [FileId, FnId] | null {
  const declared = declaredSig(self, sig);
  const decl = sigDecl(self, declared);
  if (decl === null) return null;
  const [file, func] = decl;
  if (!checkerHir(self, file).fns[func].typeParams.isEmpty()) return null;
  if (takesContext(self, file, func) === null) return null;
  const signature = assignedSignature(self, file, func);
  if (signature === null) return null;
  return signature[1] ? [file, func] : null;
}

function assignedSignature(self: Checker, file: FileId, func: FnId): [SigId | null, boolean] | null {
  const inProgress = self.contextChecking.get(file, func);
  if (inProgress !== null) return inProgress.assigned;
  const assigned = contextCheckedUnderTaint(self, file, func);
  if (assigned !== null) return assigned;
  return self.p.contextChecked.get(self.task, [file, func]);
}

/**
 * Returns the types `assignContextualParameterTypes` reads from `context` for `func`, in the
 * same order.
 */
function typesAssignedFromContextualSignature(checker: Checker, file: FileId, func: FnId, context: SigId): Vec<TypeId> {
  const hir = checkerHir(checker, file);
  const read = pinned(new Vec<u32>(64));
  const typeParams = sigTypeParams(checker, context);
  if (listDeref<TypeId>(typeParams).length !== 0 && !hir.fns[func].typeParams.isEmpty()) return read.moved();
  // `sig.typeParameters = context.typeParameters`: their constraints are instantiated with
  // the mapper as well.
  for (const own of listDeref<TypeId>(typeParams)) {
    const constraint = constraintOfTypeParam(checker, own);
    if (constraint !== null) read.push(constraint);
  }
  if (typeNodeIdIsNone(hir.fns[func].thisTy_2(hir))) readThisParameterOfInstantiation(checker, context, read);
  const params = sigParamsAssignedTo(checker, context, file, func);
  const sigParams = listDeref<SigParam>(params);
  const rest = sigParams.length > 0 && sigParams[sigParams.length - 1].rest ? sigParams[sigParams.length - 1] : null;
  const self = hir.fns[func].params;
  const from = self.start;
  const end = (self.start + self.len) >>> 0;
  const count = end - from;
  for (let i = 0; i < count; i++) {
    const p = paramIdFrom(from + i);
    if (typeNodeIdIsSome(hir.params[p].ty)) continue;
    // `signatureHasRestParameter`
    if ((hir.params[p].flags & FLAGS_REST) !== 0 && i + 1 === hir.fns[func].params.len) {
      // `getRestTypeAtPosition`
      const sigParams = listDeref<SigParam>(params);
      for (let i2 = i; i2 < sigParams.length; i2++) {
        const param = sigParams[i2];
        readParameterOfInstantiation(checker, context, param, read);
      }
    }
    // `tryGetTypeAtPosition`
    const sigParams = listDeref<SigParam>(params);
    const param = i < sigParams.length ? sigParams[i] : rest;
    if (param !== null) readParameterOfInstantiation(checker, context, param, read);
  }
  return read.moved();
}

/**
 * Adds to `read` the types a mapper is applied to when the type of `sig`'s parameter `param`
 * is read from `instantiateSignature(sig, mapper)`. `instantiateSymbol` returns the symbol
 * itself if its type is resolved and can't contain type variables. `inferTypes` to `sig`'s
 * type resolves it, so it's resolved in every call except the first one checked. For any other
 * symbol, `instantiateSymbol` goes back to the declared parameter and combines `sig`'s mapper
 * with the new one. The new mapper is then applied to what `sig`'s mapper has for every type
 * parameter in the declared type, even one that `param.ty` no longer mentions: the other
 * branch of a conditional type, `U` in `[V, any & F<U>]`.
 */
function readParameterOfInstantiation(self: Checker, sig: SigId, param: SigParam, read: Pinned<Vec<TypeId>>): void {
  read.push(param.ty);
  const declaration = param.declaration;
  if (declaration !== null) {
    const [file, declaration2] = declaration;
    const own = mapperCombinedByInstantiateSymbol(self, sig, param.ty);
    if (own !== null) {
      const declared = typeOfParam(self, file, declaration2);
      readTypeArgumentsFor(self, declared, own, read);
    }
  }
}

/** `readParameterOfInstantiation` for `sig.thisParameter`. */
function readThisParameterOfInstantiation(self: Checker, sig: SigId, read: Pinned<Vec<TypeId>>): void {
  const thisType = sigThisType(self, sig);
  if (thisType === null) return;
  read.push(thisType);
  const decl = sigDecl(self, sig);
  if (decl !== null) {
    const [file, func] = decl;
    if (paramIdIsSome(checkerHir(self, file).fns[func].thisParam)) {
      const own = mapperCombinedByInstantiateSymbol(self, sig, thisType);
      if (own !== null) {
        const declared = typeOfThisParameter(self, file, func);
        readTypeArgumentsFor(self, declared, own, read);
      }
    }
  }
}

/**
 * Returns `links.mapper` for a parameter of `sig` whose type is `resolved`, or `null` if
 * `instantiateSymbol` returns the parameter itself.
 */
function mapperCombinedByInstantiateSymbol(self: Checker, sig: SigId, resolved: TypeId): MapperId | null {
  "use inline";
  const decl = sigDecl(self, sig);
  if (decl === null) return null;
  const own = decl[2];
  return isInstantiating(self, own) && couldContainTypeVariables(self, resolved) ? own : null;
}

/** Adds to `read` what `own` maps each type parameter in `declared` to. */
function readTypeArgumentsFor(self: Checker, declared: TypeId, own: MapperId, read: Pinned<Vec<TypeId>>): void {
  const mapping = checkerTypes(self).mapping(own);
  const typeParams = pinned(new Vec<u32>(64));
  typeParams.reserve(mapping.length);
  for (const item of mapping) typeParams.push(item[0]);
  const mentioned = pinned(paramsMentionedIn(self, declared, typeParams.all()));
  const all = mentioned.all();
  const count = Math.min(mapping.length, all.length);
  for (let i = 0; i < count; i++) {
    const item = mapping[i];
    const isMentioned = all[i];
    if (isMentioned && !read.all().includes(item[1])) read.push(item[1]);
  }
}

/**
 * `instantiateSignature(sig, n.mapper)`, or with `n.nonFixingMapper` if `mayNotFix` and
 * `sig` ends in `...args: T`. The mapper is built for the parts of the instantiation that will
 * be `read`.
 */
function instantiateSignatureInInferenceContext(
  self: Checker,
  n: Pinned<Inference>,
  sig: SigId,
  read: Lasting<TypeId[]>,
  mayNotFix: boolean,
): SigId {
  const params = sigParams(self, sig);
  let isFixing = !mayNotFix;
  if (!isFixing) {
    const rest = effectiveRestType(self, listDeref(params));
    let holds: boolean;
    if (rest !== null) {
      const again = check_Data(self, rest);
      holds = again.it.kind === TypeDataKind.TypeParam;
    } else {
      holds = false;
    }
    isFixing = !holds;
  }
  const pairs = pinned(new Vec<[u32, u32]>());
  for (const ty of read) {
    const mapper = isFixing ? fixingMapper(self, n, ty) : nonFixingMapper(self, n, ty);
    for (const pair of checkerTypes(self).mapping(mapper)) {
      if (!pairs.all().some(other => other[0] === pair[0] && other[1] === pair[1])) pairs.push(pair);
    }
  }
  if (pairs.length === 0) return sig;
  const mapper = checkerTypes(self).mapper(pairs);
  return instantiateSig(self, sig, mapper);
}

/** `checkExpressionCachedEx` */
export function checkExpressionCachedEx(self: Checker, file: FileId, e: ExprId, checkMode: CheckMode): TypeId {
  // FOR SPEED: these only pass the mode to `getResolvedSignature`, which caches its first
  // result.
  let inner: ExprId = e;
  for (;;) {
    const kind = checkerHir(self, file).exprs[inner].kind;
    if (!(kind.kind === ExprKindTag.Await || kind.kind === ExprKindTag.NonNull)) break;
    inner = kind.value;
  }
  const kind = checkerHir(self, file).exprs[inner].kind;
  const isTheSameUnderEveryMode =
    (kind.kind === ExprKindTag.Call ||
      kind.kind === ExprKindTag.New ||
      kind.kind === ExprKindTag.TaggedTemplate ||
      kind.kind === ExprKindTag.Jsx) &&
    (checkMode & CHECK_MODE_SKIP_GENERIC_FUNCTIONS) !== CHECK_MODE_SKIP_GENERIC_FUNCTIONS;
  if (checkMode === 0 || isTheSameUnderEveryMode) {
    const outer = suspendRecheck(self);
    const ty = typeOfExpr(self, file, e);
    endRecheck(self, outer);
    if ((checkMode & CHECK_MODE_INFERENTIAL) === CHECK_MODE_INFERENTIAL)
      return instantiateTypeWithSingleGenericCallSignature(self, file, e, ty, checkMode);
    return ty;
  }
  return checkExpressionUncached(self, file, e, checkMode);
}

/** `checkExpressionEx` for a caller that isn't rechecking. Doesn't read or store cached types. */
export function checkExpressionUncached(self: Checker, file: FileId, e: ExprId, checkMode: CheckMode): TypeId {
  // Results computed under one mode aren't valid under another.
  const foundOutside: [
    Pinned<HashMap<[FileId, ExprId], TypeId, typeof OfFileIdAndExprId>>,
    Pinned<HashMap<[FileId, PropId], TypeId, typeof OfFileIdAndPropId>>,
  ] = setRecheckedAside(self);
  const outer = beginRecheck(self);
  const ty = checkExpressionEx(self, file, e, checkMode);
  endRecheck(self, outer);
  restoreRechecked(self, foundOutside);
  return ty;
}

/**
 * Whether a part of `checkExpression` that resolves more than the type of the expression is run where tsgo reaches it.
 * A check always does. It once let that part wait for the walk of the file where nothing was in resolution. The walk of a
 * file then stored the type of an expression without going around a ring that an earlier file goes around, closed no cycle,
 * and so was trusted ahead of the order of the program: what `bun check` reported hung on which thread came first.
 * Whoever asks for types alone (`Requested.Types`, `Requested.EarlyErrors`) walks next to no file, and a build asks for the
 * types of a file behind its walk and of other files ahead of theirs. There nobody runs it ahead: the walk of the file does,
 * so that the answer hangs on no order of tasks.
 */
function runsChecksAheadOfTheWalk(self: Checker): boolean {
  "use inline";
  const expected = self.expected;
  return !(expected === Requested.Types || expected === Requested.EarlyErrors) && !self.files.codeGraph.isCompileBuild;
}

/**
 * `checkSourceElement` for a type node in an expression, run at the point where
 * `checkExpression` reaches it: `checkAssertion`, `checkSatisfiesExpression`, `resolveCall`,
 * `checkExpressionWithTypeArguments`, `checkSignatureDeclaration`. It resolves more than
 * `getTypeFromTypeNode` does, and some of that may already be in resolution:
 * `class C { x = { a: null! as { p: C["x"] } } }`. Errors are dropped here. `checkExpression`
 * visits the node again and reports them.
 */
function precheckTypeNode(self: Checker, file: FileId, node: TypeNodeId): void {
  if (typeNodeIdIsNone(node)) return;
  // FOR SPEED: `checkSourceElementWorker` has no case for these, and `checkTypeReferenceNode`
  // without type arguments only requests the type.
  const kind = checkerHir(self, file).types[node].kind;
  let onlyNeedsType: boolean;
  matched: {
    switch (kind.kind) {
      case TypeNodeKindTag.Ref:
        if (kind.args.isEmpty()) {
          onlyNeedsType = true;
          break matched;
        }
        break;
      case TypeNodeKindTag.Error:
      case TypeNodeKindTag.Heritage:
      case TypeNodeKindTag.Keyword:
      case TypeNodeKindTag.StringLit:
      case TypeNodeKindTag.NumberLit:
      case TypeNodeKindTag.BigIntLit:
      case TypeNodeKindTag.BoolLit:
        return;
    }
    onlyNeedsType = !runsChecksAheadOfTheWalk(self);
  }
  if (onlyNeedsType) {
    resolveTypeQueriesWithin(self, file, node);
    const outer = self.lookedAtTypeNode;
    self.lookedAtTypeNode = [file, node];
    typeFromNode(self, file, node);
    self.lookedAtTypeNode = outer;
    return;
  }
  const reported = self.reported.length;
  checkTypeNode(self, file, node);
  self.reported.truncate(reported);
}

/** `checkSourceElements` for the type arguments of an expression. See `precheckTypeNode`. */
export function precheckTypeNodes(self: Checker, file: FileId, nodes: IdList<TypeNodeId>): void {
  const range = nodes.range();
  const all = checkerHir(self, file).ids;
  const [from, to] = range;
  for (let i = from; i < to; i++) {
    const node = typeNodeIdFrom(all[i]);
    precheckTypeNode(self, file, node);
  }
}

/**
 * `checkSourceElement` visits a type node's children before it requests the node's type. For a
 * `typeof x` in a loop, `x`'s flow analysis reaches `node` again. `node` isn't in progress at
 * that point, and the type it gets there is the one that's cached:
 * `x = cond ? b : ((null! as (typeof x)["p"]), a)`.
 */
function resolveTypeQueriesWithin(self: Checker, file: FileId, node: TypeNodeId): void {
  // FOR SPEED: most files have no `typeof` type, and most type nodes here are a name.
  if (!checkerBound(self, file).hasTypeQueries()) return;
  const kind = checkerHir(self, file).types[node].kind;
  if (kind.kind === TypeNodeKindTag.Ref && kind.args.isEmpty()) return;
  const hir = checkerHir(self, file);
  const pending = pinned(vecOf<u32>([hir.node<TypeNodeId>(node, typeNodeIdToNode)]));
  while (pending.length > 0) {
    const at = pending.pop();
    const data = hir.data(at);
    if (data.kind === NodeDataKind.Type) {
      const inner = data.value;
      if (hir.types[inner].kind.kind === TypeNodeKindTag.Typeof) {
        if (inner !== node) {
          // `c.currentNode`, which is where a limit error is reported.
          const outer = self.lookedAtTypeNode;
          self.lookedAtTypeNode = [file, inner];
          typeFromNode(self, file, inner);
          self.lookedAtTypeNode = outer;
        }
        continue;
      }
    }
    const from = pending.length;
    hir.forEachChild(at, child => {
      pending.push(child);
      return false;
    });
    reversePart(pending.room, from, pending.length);
  }
}

/**
 * Runs `check`, a part of `checkExpression` that here belongs to the walk or to a pass over
 * the file, at the point where tsgo reaches it, because what `check` resolves may be in
 * resolution. Errors it reports directly are dropped. The walk or the pass runs it again and
 * reports them.
 */
function precheckWith(self: Checker, check_: (a: Checker) => void): void {
  if (runsChecksAheadOfTheWalk(self)) {
    const reported = self.reported.length;
    const requests = self.reportedIterationRequests.length;
    check_(self);
    self.reported.truncate(reported);
    settleIterationRequests(self, requests, true);
  }
}

/**
 * `checkBinaryLikeExpression` for `e`, which is `target = ..`. Runs
 * `checkDestructuringAssignment` or `checkAssignmentOperator`. The comparison resolves
 * property types: `declare let t: { p: typeof a }; const a = (t = { p: 1 });`.
 */
function precheckAssignment(self: Checker, file: FileId, e: ExprId, target: ExprId, source: TypeId): void {
  const hir = checkerHir(self, file);
  if (exprIdIsNone(target)) return;
  precheckWith(self, c => {
    const kind = hir.exprs[target].kind;
    if (!(kind.kind === ExprKindTag.Object || kind.kind === ExprKindTag.Array) || isParenthesized(hir, target)) {
      checkPlainAssignmentOperator(c, file, e, source);
      return;
    }
    if (!isAssignmentElementWithInitializer(c, file, e)) {
      checkDestructuringAssignment(c, file, target, source);
      return;
    }
  });
}

/**
 * `checkSignatureDeclaration`. A function expression's declared signature is checked with the
 * function, and its body later. `checkSignatureDeclaration` reports the errors.
 */
function precheckSignature(self: Checker, file: FileId, func: FnId): void {
  const hir = checkerHir(self, file);
  const f = hir.fns[func];
  // `checkTypeParameter`
  const from = f.typeParams.start;
  const end = (f.typeParams.start + f.typeParams.len) >>> 0;
  for (let i = from; i < end; i++) {
    const tp = typeParamIdFrom(i);
    precheckTypeNode(self, file, hir.typeParams[tp].constraint);
    precheckTypeNode(self, file, hir.typeParams[tp].default_);
    const ty = typeParam(self, file, tp);
    baseConstraint(self, ty);
    typeFromNode(self, file, hir.typeParams[tp].default_);
  }
  precheckTypeNode(self, file, f.thisTy_2(hir));
  typeFromNode(self, file, f.thisTy_2(hir));
  // `checkParameter`, `checkVariableLikeDeclaration`. The annotation is checked before the
  // parameter is in resolution.
  const fromStart = f.params.start;
  const end2 = (f.params.start + f.params.len) >>> 0;
  for (let i = fromStart; i < end2; i++) {
    const p = paramIdFrom(i);
    const param = hir.params[p];
    precheckTypeNode(self, file, param.ty);
    const isName = hir.pats[param.pat].kind.kind === PatKindTag.Ident;
    if (isName) {
      // `assignParameterType` has already typed an unannotated parameter.
      if (typeNodeIdIsSome(param.ty)) typeOfParam(self, file, p);
    } else {
      precheckBindingName(self, file, param.pat);
      typeOfPat(self, file, param.pat);
    }
    if (exprIdIsSome(param.default_) && !isBindingPatternInAmbientOrTypeNode(self, file, param.pat)) {
      typeOfExpr(self, file, param.default_);
      precheckWith(self, c => {
        checkParameterInitializer(c, file, p);
      });
    }
    if (isName && (param.flags & FLAGS_REST) !== 0) {
      precheckWith(self, c => {
        checkRestParameterType(c, file, func, p);
      });
    }
  }
  // `checkSourceElement(returnTypeNode)` doesn't request the type of every kind of node:
  // `(): keyof T => ..`.
  precheckTypeNode(self, file, f.ret);
  precheckWith(self, c => {
    checkGeneratorReturnType(c, file, func);
    checkAsyncFunctionReturnType(c, file, func);
    checkGeneratorReturnAnnotation(c, file, func);
  });
}

/**
 * The `node.Name()` part of `checkVariableLikeDeclaration`. `checkBindingName` reports the
 * errors.
 */
function precheckBindingName(self: Checker, file: FileId, pat: PatId): void {
  if (patIdIsNone(pat)) return;
  const hir = checkerHir(self, file);
  const kind = hir.pats[pat].kind;
  switch (kind.kind) {
    case PatKindTag.Missing:
      return;
    case PatKindTag.Ident:
      typeOfPat(self, file, pat);
      return;
    case PatKindTag.Object: {
      const props = kind.value;
      const from = props.start;
      const end = (props.start + props.len) >>> 0;
      for (let i = from; i < end; i++) {
        const p = patPropIdFrom(i);
        const key = hir.patProps[p].key;
        if (key.kind === PropKeyKind.Computed) {
          const key2 = key.value;
          typeOfExpr(self, file, key2);
        }
        precheckBindingElement(self, file, pat, hir.patProps[p].value, hir.patProps[p].default_);
      }
      return;
    }
    case PatKindTag.Array: {
      const elems = kind.value;
      const from = elems.start;
      const end = (elems.start + elems.len) >>> 0;
      for (let i = from; i < end; i++) {
        const e = patElemIdFrom(i);
        precheckBindingElement(self, file, pat, hir.patElems[e].pat, hir.patElems[e].default_);
      }
      return;
    }
  }
}

/** `checkBindingElement` for the element `name` of `pattern`. */
function precheckBindingElement(self: Checker, file: FileId, pattern: PatId, name: PatId, initializer: ExprId): void {
  // A hole in an array pattern.
  if (patIdIsNone(name)) return;
  precheckWith(self, c => {
    checkBindingElementAccessibility(c, file, pattern, name);
  });
  precheckBindingName(self, file, name);
  if (exprIdIsSome(initializer) && !isBindingPatternInAmbientOrTypeNode(self, file, name)) {
    typeOfExpr(self, file, initializer);
    precheckWith(self, c => {
      checkBindingElementInitializer(c, file, name, initializer, null);
    });
  }
}

/**
 * `createObjectLiteralType` for `run`, the consecutive members between two spreads of an
 * object literal. `namedMembers` has the ones with a statically known name, and is emptied.
 * Returns `null` if `run` is empty.
 */
function createObjectLiteralSegment(
  self: Checker,
  file: FileId,
  run: Span<PropId>,
  namedMembers: Pinned<Shape>,
  readonly: boolean,
): TypeId | null {
  if (run.isEmpty()) return null;
  namedMembers.index.become(indexInfosOfObjectLiteral(self, file, run, readonly));
  namedMembers.literal = Literalness.Written;
  const old = pinned(namedMembers.moved());
  namedMembers.become(Shape.newIn());
  return synth(self, old);
}

/**
 * `member.Name` at the point where `checkObjectLiteral` adds the member `p` to
 * `propertiesTable`. It creates a new symbol, named after a computed name's type, for
 * everything except an accessor, which keeps `getSymbolOfDeclaration(memberDecl)`. Returns
 * `null` for a name that's only known at run time, and for `InternalSymbolNameComputed`, which
 * isn't a property.
 */
export function nameOfLiteralMember(self: Checker, file: FileId, p: PropId): SemaAtom | null {
  const prop = checkerHir(self, file).props[p];
  const kind = prop.kind;
  if (kind === PropKind.Getter || kind === PropKind.Setter) return declaredMemberName(self, file, prop.key);
  return memberName(self, file, prop.key);
}

/** `GetDeclarationOfKind(getSymbolOfDeclaration(memberDecl), kind)` for the member `p` of an object literal. */
export function accessorOfLiteral(self: Checker, file: FileId, p: PropId, kind: PropKind): PropId | null {
  const hir = checkerHir(self, file);
  const all = listDeref<[FileId, Decl]>(declarationsOfMember(self, file, { kind: DeclKind.Property, value: p }));
  let found: u32 | null = null;
  for (const [, declaration] of all) {
    const propId = declaration.kind === DeclKind.Property && hir.props[declaration.value].kind === kind ? declaration.value : null;
    if (propId !== null) {
      found = propId;
      break;
    }
  }
  return found;
}

/** `getSymbolOfDeclaration(memberDecl).Flags` for the member `p` of an object literal. */
export function flagsOfLiteralMember(self: Checker, file: FileId, p: PropId): SymFlags {
  return flagsOfDeclarationsOfMember(self, file, { kind: DeclKind.Property, value: p });
}

/**
 * Describes what `checkObjectLiteral` adds to `propertiesTable` for the member `p`. For an
 * accessor that's `member`, which is `getSymbolOfDeclaration(memberDecl)`. For anything else
 * it's a new symbol with `SymbolFlagsProperty|member.Flags`. Returns the declaration that
 * determines its type (`getTypeOfAccessors` uses the getter if `member` has one) and the flags
 * derived from `member.Flags`.
 */
function propertyOfLiteralMember(self: Checker, file: FileId, p: PropId): [PropId, PropFlags] {
  const memberFlags = flagsOfLiteralMember(self, file, p);
  let flags: PropFlags = 0;
  // `isReadonlySymbol`: an accessor without a setter.
  if ((memberFlags & SYM_FLAGS_ACCESSOR) !== 0 && (memberFlags & SYM_FLAGS_SET_ACCESSOR) === 0) flags = (flags | PROP_FLAGS_READONLY) >>> 0;
  // Or a `SymbolFlagsProperty` with the modifier (1042), which
  // `getDeclarationModifierFlagsFromSymbol` takes from the getter, else from
  // `ValueDeclaration`.
  const hir = checkerHir(self, file);
  const list = hir.modifiersOfProps;
  const holds =
    (list !== null ? list.all() : []).length !== 0 &&
    ((memberFlags & SYM_FLAGS_PROPERTY) !== 0 ||
      holdsFor(hir.props[p].kind, kind => !(kind === PropKind.Getter || kind === PropKind.Setter)));
  if (holds) {
    const getter = accessorOfLiteral(self, file, p, PropKind.Getter);
    let declaration: PropId | null;
    if (getter !== null) {
      declaration = getter;
    } else {
      const declarations = declarationsOfMember(self, file, { kind: DeclKind.Property, value: p });
      const all = listDeref<[FileId, Decl]>(declarations);
      let found: u32 | null = null;
      for (const [, x] of all) {
        const propId = x.kind === DeclKind.Property ? x.value : null;
        if (propId !== null) {
          found = propId;
          break;
        }
      }
      declaration = found;
    }
    if (declaration !== null) {
      const modifiers = fileInModifiersToFlags(hir, fileInPropModifiers(hir, declaration));
      if ((modifiers & FLAGS_READONLY) !== 0) flags = (flags | PROP_FLAGS_READONLY) >>> 0;
    }
  }
  // `getSpreadSymbol`: an accessor without a getter, whose copy has type `undefined`.
  if ((memberFlags & SYM_FLAGS_ACCESSOR) >>> 0 === SYM_FLAGS_SET_ACCESSOR) flags = (flags | PROP_FLAGS_WRITE_ONLY) >>> 0;
  switch (hir.props[p].kind) {
    case PropKind.Getter:
      return [p, (flags | PROP_FLAGS_ACCESSOR) >>> 0];
    case PropKind.Setter: {
      const getter = accessorOfLiteral(self, file, p, PropKind.Getter);
      return [getter ?? p, (flags | PROP_FLAGS_ACCESSOR) >>> 0];
    }
    case PropKind.Method:
      if (isOptionalMethod(self, file, p)) return [p, (flags | PROP_FLAGS_METHOD | PROP_FLAGS_OPTIONAL) >>> 0];
      return [p, (flags | PROP_FLAGS_METHOD) >>> 0];
    default:
      return [p, flags];
  }
}

/** The start of `checkObjectLiteral`, for the literal `e`. */
function objectLiteralContext(self: Checker, file: FileId, e: ExprId): ObjectLiteralContext {
  "use inline";
  const inConstContext = isConstContext(self, file, e);
  return objectLiteralContextIn(self, file, e, inConstContext);
}

/** `objectLiteralContext`, given `isConstContext(e)`. */
function objectLiteralContextIn(self: Checker, file: FileId, e: ExprId, inConstContext: boolean): ObjectLiteralContext {
  const inDestructuringPattern = isAssignmentTarget(self, file, e);
  let implied: TypeId | null;
  if (patternImplyingContextualType(self, file, e) !== null) {
    const context = apparentTypeOfContextualType(self, file, e, 0);
    implied = context !== null && patternOfType(self, context) === false ? context : null;
  } else {
    implied = null;
  }
  return new ObjectLiteralContext(inDestructuringPattern, implied, inConstContext);
}

/**
 * `propertyOfLiteralMember`, plus what the new symbol gets from the literal's context. An
 * accessor keeps its symbol.
 */
function propertyOfLiteralMemberIn(
  self: Checker,
  file: FileId,
  p: PropId,
  name: SemaAtom,
  context: ObjectLiteralContext,
): [PropId, PropFlags] {
  const property = propertyOfLiteralMember(self, file, p);
  const source = property[0];
  let flags: PropFlags = property[1];
  if ((flags & PROP_FLAGS_ACCESSOR) !== 0) return [source, flags];
  if (context.inConstContext) flags = (flags | PROP_FLAGS_READONLY) >>> 0;
  const exprId = checkerHir(self, file).props[p].value;
  const holds =
    (context.inDestructuringPattern && exprIdIsSome(exprId) && checkerHasDefaultValue(self, file, exprId)) ||
    (context.implied !== null &&
      isSomeAnd(propRef(self, context.implied, name), propRef2 => (propRef2[0].flags & PROP_FLAGS_OPTIONAL) !== 0));
  if (holds) flags = (flags | PROP_FLAGS_OPTIONAL) >>> 0;
  return [source, flags];
}

/**
 * `getOptionalSymbolFlagForNode`. True if `p` is an object literal method declared as
 * `name?() {}` (1162).
 */
function isOptionalMethod(self: Checker, file: FileId, p: PropId): boolean {
  const hir = checkerHir(self, file);
  const prop = hir.props[p];
  if (prop.kind !== PropKind.Method || exprIdIsNone(prop.value)) return false;
  const kind = hir.exprs[prop.value].kind;
  if (kind.kind !== ExprKindTag.Fn) return false;
  const func = kind.value;
  // The `?` is the token before the `<` of the type parameters, or before the `(` of the parameters.
  const func2 = hir.fns[func];
  const fromStart = func2.typeParams.start;
  const end = (func2.typeParams.start + func2.typeParams.len) >>> 0;
  let beforeSignature: Bytes;
  if (fromStart < end) {
    const first = typeParamIdFrom(fromStart);
    const all = cowDeref_U8s(hir.text);
    const to = hir.typeParams[first].pos;
    if (to > all.length) return false;
    const beforeName = cut(all, 0, to);
    let before = trimTriviaEnd(beforeName);
    // Skip the first type parameter's modifiers.
    while (!endsWithText(before, "<")) {
      let count = 0;
      for (let i = before.length - 1; i >= 0; i--) {
        if (!isAsciiLetter(before[i])) break;
        count++;
      }
      if (count === 0) return false;
      before = trimTriviaEnd(cut(before, 0, before.length - count));
    }
    beforeSignature = cut(before, 0, before.length - 1);
  } else {
    const all = cowDeref_U8s(hir.text);
    if (func2.anchor <= all.length) {
      const before = cut(all, 0, func2.anchor);
      beforeSignature = before;
    } else {
      return false;
    }
  }
  return endsWithText(trimTriviaEnd(beforeSignature), "?");
}

/**
 * `getObjectLiteralIndexInfo` for each of string, number and symbol that's the type of a
 * computed name among `run`, some members of an object literal (`checkObjectLiteral`). The
 * value type covers every member of `run` with a name of that kind.
 */
function indexInfosOfObjectLiteral(self: Checker, file: FileId, run: Span<PropId>, readonly: boolean): Vec<IndexInfo> {
  const hir = checkerHir(self, file);
  // Strings, numbers, symbols.
  let expected: [boolean, boolean, boolean] = [false, false, false];
  const from = run.start;
  const end = (run.start + run.len) >>> 0;
  for (let i = from; i < end; i++) {
    const p = propIdFrom(i);
    const key2 = hir.props[p].key;
    if (key2.kind !== PropKeyKind.Computed) continue;
    const k = key2.value;
    if (memberName(self, file, hir.props[p].key) !== null) continue;
    const key = typeOfExpr(self, file, k);
    if (isAssignable(self, key, TYPE_ID_NUMBER)) {
      expected = [expected[0], true, expected[2]];
    } else if (isAssignable(self, key, TYPE_ID_SYMBOL)) {
      expected = [expected[0], expected[1], true];
    } else {
      // A key of any other type is an error and contributes nothing.
      const anyKey = checkerUnion(self, GET_INDEX_TYPE_EX_TABLE);
      const more = isAssignable(self, key, anyKey);
      expected = [either(expected[0], more), expected[1], expected[2]];
    }
  }
  if (!(true === expected[0] || true === expected[1] || true === expected[2])) return new Vec<IndexInfo>();
  // For each member: the member that determines its type, `isSymbolWithSymbolName`,
  // `isSymbolWithNumericName`, and `prop.Declarations[0]` if `isSymbolWithComputedName`.
  const memberInfos = pinned(roomy<[u32, boolean, boolean, u32 | null]>(run.len));
  const fromStart = run.start;
  const end2 = (run.start + run.len) >>> 0;
  for (let i = fromStart; i < end2; i++) {
    const p = propIdFrom(i);
    const prop = hir.props[p];
    let source: PropId = p;
    const name = memberName(self, file, prop.key);
    let isSymbol: boolean;
    let isNumeric: boolean;
    if (name !== null) {
      // A getter and a setter form one property, and the getter determines its type.
      if (prop.kind === PropKind.Setter) {
        const getter = accessorOfLiteral(self, file, p, PropKind.Getter);
        if (getter !== null) source = getter;
      }
      isSymbol = atoms(self).isSymbolName(name);
      isNumeric = isNumericName(self, name);
    } else {
      const propKey = prop.key;
      if (propKey.kind !== PropKeyKind.Computed) continue;
      const key = typeOfExpr(self, file, propKey.value);
      isSymbol = isAssignable(self, key, TYPE_ID_SYMBOL);
      isNumeric = isAssignable(self, key, TYPE_ID_NUMBER);
    }
    const first = firstDeclarationOfLiteralMember(self, file, p);
    let hasComputedName: boolean = hir.props[first].key.kind === PropKeyKind.Computed;
    if (!hasComputedName) {
      const all = cowDeref_U8s(hir.text);
      const at = hir.props[first].pos;
      hasComputedName = at < all.length && all[at] === ch("[");
    }
    memberInfos.push([source, isSymbol, isNumeric, hasComputedName ? first : null]);
  }
  const infos = pinned(new Vec<IndexInfo>());
  for (let i = 0; i < GET_INDEX_TYPE_EX_TABLE.length; i++) {
    const key = GET_INDEX_TYPE_EX_TABLE[i];
    if (!at3(expected, i)) continue;
    const values = pinned(new Vec<u32>());
    const components = pinned(new Vec<IndexComponent>());
    const all = memberInfos.all();
    for (const [source, isSymbol, isNumeric, computed] of all) {
      const counts = i === 0 ? !isSymbol : i === 1 ? isNumeric : isSymbol;
      if (counts) {
        // `getTypeOfSymbol(prop)` is called for these members only.
        values.push(checkLiteralMember(self, file, source));
        if (computed !== null) components.push({ kind: IndexComponentKind.Property, first: file, second: computed });
      }
    }
    const base = IndexInfo.new(key, values.length === 0 ? TYPE_ID_UNDEFINED : unionReduced(self, values.all()), readonly);
    infos.push(
      new IndexInfo(
        base.key,
        base.value,
        base.readonly,
        base.isEnumNumberIndexInfo,
        base.declaration,
        checkerTypes(self).internComponents(components.all()),
      ),
    );
  }
  return infos.moved();
}

/**
 * For `inConstContext`, see `Origin.ObjectLiteral`. For `isWritten`, see
 * `sourceOfLiteralMemberIn`.
 */
export function buildObjectLiteralShape(self: Checker, file: FileId, e: ExprId, inConstContext: boolean, isWritten: boolean): Shape {
  const hir = checkerHir(self, file);
  const kind = hir.exprs[e].kind;
  if (kind.kind !== ExprKindTag.Object) return Shape.newIn();
  const props = kind.value;
  const context = props.isEmpty()
    ? new ObjectLiteralContext(false, null, inConstContext)
    : objectLiteralContextIn(self, file, e, inConstContext);
  const shape = pinned(Shape.newIn());
  shape.props.reserve(props.len);
  // The names in `shape.props`, tracked only for a literal with many members.
  const hasMany = props.len > 16;
  const names = pinned(HashSet.default2<SemaAtom, typeof OfU32>(OfU32));
  let hasRepeatedName: boolean = false;
  const from = props.start;
  const end = (props.start + props.len) >>> 0;
  for (let i = from; i < end; i++) {
    const p = propIdFrom(i);
    const name = nameOfLiteralMember(self, file, p);
    if (name === null) continue;
    const [source, flags]: [PropId, PropFlags] = propertyOfLiteralMemberIn(self, file, p, name, context);
    const isAccessor = (flags & PROP_FLAGS_ACCESSOR) !== 0;
    // `propertiesTable[member.Name] = member`: the last member with a given name wins.
    const mayExist = !hasMany || !names.insert(name);
    if (mayExist) {
      const all = shape.props.all();
      const existing = positionFrom(0, all.length, i2 => all[i2].name === name);
      if (existing !== null) {
        // The other accessor of the same symbol.
        if (isAccessor) {
          const shapeSource = shape.props.room[existing].source;
          if (shapeSource.kind === PropSourceKind.Literal && shapeSource.second === source) continue;
        }
        shape.props.remove(existing);
        hasRepeatedName = true;
      }
    }
    const [propSourceSource, sourceFlags] = sourceOfLiteralMemberIn(self, file, source, name, isWritten);
    shape.props.push(new Prop(name, (flags | sourceFlags) >>> 0, propSourceSource, MAPPER_ID_IDENTITY, /* nameType */ TYPE_ID_BLANK));
  }
  // FOR SPEED: in any other literal every member is the first declaration of its symbol. The
  // binder adds a declaration to the symbol of that name where it can, and so does
  // `bindThisPropertyAssignment`.
  if (hasRepeatedName || (hir.isJs && symbolIdIsSome(checkerBound(self, file).symbolOfExpr(e))))
    getNamedMembers(self, shape.props, given => true, []);
  shape.index.become(indexInfosOfObjectLiteral(self, file, props, context.inConstContext));
  // "Expando object literals have empty properties but filled exports"
  const owner = checkerBound(self, file).symbolOfExpr(e);
  return withExpandos(self, shape, file, owner);
}

/**
 * Returns the kind of pattern whose implied type can be the object literal `e`'s contextual
 * type. That requires `e` to be the initializer of a pattern without a type annotation, a
 * default in one, or part of such an expression. Otherwise the contextual type doesn't have to
 * be requested.
 */
function patternImplyingContextualType(self: Checker, file: FileId, e: ExprId): PatternKind | null {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const patternOrExpressionAround = (at: ExprId): ControlFlow<PatternKind | null, ExprId> => {
    const parentOfExpr = bound.parentOfExpr(at);
    let patternKind: PatternKind | null;
    switch (parentOfExpr.kind) {
      case ParentKind.VarInit: {
        const d = parentOfExpr.value;
        if (typeNodeIdIsNone(hir.varDecls[d].ty)) {
          const pat = hir.varDecls[d].pat;
          const kind = hir.pats[pat].kind;
          patternKind = kind.kind === PatKindTag.Object || kind.kind === PatKindTag.Array ? PatternKind.Binding : null;
          break;
        }
        patternKind = null;
        break;
      }
      case ParentKind.ParamDefault: {
        const p = parentOfExpr.value;
        if (typeNodeIdIsNone(hir.params[p].ty)) {
          const pat = hir.params[p].pat;
          const kind = hir.pats[pat].kind;
          patternKind = kind.kind === PatKindTag.Object || kind.kind === PatKindTag.Array ? PatternKind.Binding : null;
          break;
        }
        patternKind = null;
        break;
      }
      case ParentKind.PatPropDefault: {
        const p = parentOfExpr.value;
        const pat = hir.patProps[p].value;
        const kind = hir.pats[pat].kind;
        patternKind = kind.kind === PatKindTag.Object || kind.kind === PatKindTag.Array ? PatternKind.Binding : null;
        break;
      }
      case ParentKind.PatElemDefault: {
        const p = parentOfExpr.value;
        const pat = hir.patElems[p].pat;
        const kind = hir.pats[pat].kind;
        patternKind = kind.kind === PatKindTag.Object || kind.kind === PatKindTag.Array ? PatternKind.Binding : null;
        break;
      }
      case ParentKind.Prop: {
        const p = parentOfExpr.value;
        const owner = bound.propOwner[p];
        if (exprIdIsSome(owner) && hir.exprs[owner].kind.kind === ExprKindTag.Object) {
          return { kind: ControlFlowKind.Continue, value: owner };
        }
        patternKind = null;
        break;
      }
      case ParentKind.Expr: {
        const parent = parentOfExpr.value;
        const kind = hir.exprs[parent].kind;
        switch (kind.kind) {
          case ExprKindTag.Assign:
            if (
              kind.op === 255 ||
              (kind.op !== 255 &&
                ((kind.op as BinOp) === BinOp.And || (kind.op as BinOp) === BinOp.Or || (kind.op as BinOp) === BinOp.Nullish))
            ) {
              const target = kind.target;
              if (kind.value === at) {
                // `getContextualTypeForBinaryOperand`
                patternKind =
                  exprIdIsSome(target) &&
                  holdsFor(hir.exprs[target].kind, kind => kind.kind === ExprKindTag.Object || kind.kind === ExprKindTag.Array)
                    ? PatternKind.Assignment
                    : null;
                break;
              }
            }
            patternKind = null;
            break;
          case ExprKindTag.Array:
          case ExprKindTag.Spread:
          case ExprKindTag.NonNull:
          case ExprKindTag.AsConst:
          case ExprKindTag.Cond:
          case ExprKindTag.Binary:
            return { kind: ControlFlowKind.Continue, value: parent };
          default:
            patternKind = null;
        }
        break;
      }
      default:
        patternKind = null;
    }
    return { kind: ControlFlowKind.Break, value: patternKind };
  };
  return walkOutwards<PatternKind | null>(self, WalkOutwards.ImplyingPattern, file, e, patternOrExpressionAround)[1];
}

/**
 * True if `e`, which is part of an assignment target, belongs to an assignment that's being
 * checked. tsgo checks a target pattern as an expression only in
 * `getContextualTypeForAssignmentExpression`, so only if the assigned value requests its
 * contextual type. `checkExpression` does it for every target, after the assignment.
 */
function isTargetOfAssignmentInProgress(self: Checker, file: FileId, e: ExprId): boolean {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  let at: ExprId = e;
  while (exprIdIsSome(at)) {
    const parentOfExpr = bound.parentOfExpr(at);
    if (parentOfExpr.kind === ParentKind.Expr && exprIdIsSome(parentOfExpr.value)) {
      const parent = parentOfExpr.value;
      if (hir.exprs[parent].kind.kind === ExprKindTag.Assign) {
        return isInFlight(self, { kind: QueryKind.Expr, first: file, second: parent });
      }
      at = parent;
    } else if (parentOfExpr.kind === ParentKind.Prop) {
      const p = parentOfExpr.value;
      at = bound.propOwner[p];
    } else {
      return false;
    }
  }
  return false;
}

/** Returns an object literal property's type, as a mutable location. */
export function typeOfLiteralProp(self: Checker, file: FileId, p: PropId): TypeId {
  const known = self.p.literalPropTypes.get(self.task, [file, p]);
  if (known !== null) return known;
  const raw = provisional(self, { kind: QueryKind.LiteralProp, first: file, second: p });
  if (raw !== null) return int(raw & 0xffffffffn);
  if (self.isFlowLoopOrExhaustiveStateInProgress()) {
    const ty = recheckLiteralPropInFlowLoop(self, file, p);
    if (ty !== null) return ty;
  }
  const kind = checkerHir(self, file).props[p].kind;
  const isAccessor = kind === PropKind.Getter || kind === PropKind.Setter;
  // `getTypeOfAccessors` has a re-entrancy guard, whatever is being checked again.
  const outer = isAccessor ? suspendRecheck(self) : null;
  const entered = enter(self, { kind: QueryKind.LiteralProp, first: file, second: p });
  if (outer !== null) endRecheck(self, outer);
  if (!entered) {
    // `getTypeOfAccessors`
    if (self.foundCycle) return TYPE_ID_ERROR;
    return TYPE_ID_BLANK;
  }
  const ty = typeOfLiteralPropUncached(self, file, p);
  const isFinal = !(self.frames.length > 0 && self.frames.room[self.frames.length - 1].hasReadMembersInPlace);
  const left = leave(self, { kind: QueryKind.LiteralProp, first: file, second: p });
  if (self.leftACycle) {
    const stored = cycleResult(self);
    const assigned = self.p.literalPropTypes.insert(self.task, [file, p], TYPE_ID_ANY, stored);
    const hir = checkerHir(self, file);
    const kind = hir.exprs[hir.props[p].value].kind;
    if (kind.kind === ExprKindTag.Fn) {
      const accessor = kind.value;
      const owner: Query | null = { kind: QueryKind.LiteralProp, first: file, second: p };
      reportCircularReturnType(self, owner, file, accessor);
    }
    return assigned;
  }
  // `getTypeOfAccessors`: `links.resolvedType` is assigned only if it's nil, and the caller
  // gets that value. A nested visit may have assigned it.
  if (isAccessor) {
    const known = self.p.literalPropTypes.get(self.task, [file, p]);
    if (known !== null) return known;
  }
  if (!(left instanceof ThrownTaskOpen) && !isFinal) return ty;
  if (!(left instanceof ThrownTaskOpen)) {
    // When two visits of `p` nest, the outer one assigns last, as for an expression.
    let holds = self.literalMembersAssignedWithin.all.length !== 0;
    if (holds) {
      holds = self.literalMembersAssignedWithin.has([file, p]);
    }
    if (holds) return ty;
    return self.p.literalPropTypes.rewrite(self.task, [file, p], ty, left);
  }
  if (!(left instanceof ThrownTaskOpen)) unreachable();
  if (!isLeftWithErrors(self)) noteMemberCachedInCycle(self, file, p, ty);
  cacheProvisionally(self, { kind: QueryKind.LiteralProp, first: file, second: p }, u64(ty));
  return ty;
}

/**
 * `recheckInFlowLoop` for the member `p`. `checkPropertyAssignment`,
 * `checkShorthandPropertyAssignment` and `checkObjectLiteralMethod` have no re-entrancy guard
 * either. An accessor has one (`getTypeOfAccessors`).
 */
function recheckLiteralPropInFlowLoop(self: Checker, file: FileId, p: PropId): TypeId | null {
  const kind = checkerHir(self, file).props[p].kind;
  if (kind === PropKind.Getter || kind === PropKind.Setter) return null;
  const all = self.stack.all();
  const first = lastPositionFrom(0, all.length, i => equalsQuery(all[i], { kind: QueryKind.LiteralProp, first: file, second: p }));
  if (first === null) return null;
  const pushedAt = self.flowLoopPushedSince(first);
  if (pushedAt === null) return null;
  const resolutionStart = self.resolutionStart;
  self.resolutionStart = self.stack.length;
  const entered = enter(self, { kind: QueryKind.LiteralProp, first: file, second: p });
  self.resolutionStart = resolutionStart;
  if (!entered) return TYPE_ID_BLANK;
  taintFrom(self, pushedAt);
  const ty = typeOfLiteralPropUncached(self, file, p);
  // `objectLiteralInFlowLoop` reads it again.
  if (leave(self, { kind: QueryKind.LiteralProp, first: file, second: p }) instanceof ThrownTaskOpen) {
    cacheProvisionally(self, { kind: QueryKind.LiteralProp, first: file, second: p }, u64(ty));
  }
  return ty;
}

/**
 * `checkShorthandPropertyAssignment`'s `expr`. For `{ a = d }` it checks `a` in a
 * destructuring pattern and `d`, the `ObjectAssignmentInitializer`, anywhere else. For any
 * other member, returns its value.
 */
export function checkedExpressionOfLiteralMember(self: Checker, file: FileId, p: PropId): ExprId {
  const hir = checkerHir(self, file);
  const prop = hir.props[p];
  const at = prop.value;
  const exprKind = at < hir.exprs.length ? hir.exprs[at].kind : null;
  if (exprKind !== null && exprKind.kind === ExprKindTag.Assign && exprKind.op === 255) {
    const { target, value } = exprKind;
    if (prop.kind === PropKind.Shorthand) {
      if (isAssignmentTarget(self, file, prop.value)) return target;
      return value;
    }
  }
  return prop.value;
}

function typeOfLiteralPropUncached(self: Checker, file: FileId, p: PropId): TypeId {
  const hir = checkerHir(self, file);
  const prop = hir.props[p];
  if (exprIdIsNone(prop.value)) {
    // `checkJsxAttribute`: `trueType` for an attribute without an initializer, regardless
    // of its contextual type.
    const owner = checkerBound(self, file).propOwner[p];
    if (exprIdIsSome(owner) && hir.exprs[owner].kind.kind === ExprKindTag.Jsx) return TYPE_ID_FRESH_TRUE;
    return TYPE_ID_BLANK;
  }
  const kind = prop.kind;
  switch (kind) {
    case PropKind.Getter: {
      const kind = hir.exprs[prop.value].kind;
      if (kind.kind !== ExprKindTag.Fn) return TYPE_ID_BLANK;
      const f = kind.value;
      // `getTypeOfAccessors` calls `getReturnTypeFromBody` on whatever body there is. A
      // block whose `{` is missing returns nothing.
      if ((hir.fns[f].flags & FLAGS_MISSING_BODY) !== 0 && typeNodeIdIsNone(hir.fns[f].ret) && annotatedSetterType(self, file, f) === null)
        return TYPE_ID_VOID;
      // `getAnnotatedAccessorType` of the getter, then of the setter, then
      // `getReturnTypeFromBody`. The last is called directly, because the getter's
      // `getReturnTypeOfSignature` is a separate resolution that a cycle through the
      // property doesn't mark.
      return returnTypeOfFnUncached(self, file, f, 0);
    }
    case PropKind.Setter: {
      const kind = hir.exprs[prop.value].kind;
      if (kind.kind !== ExprKindTag.Fn) return TYPE_ID_BLANK;
      const f = kind.value;
      // `getTypeOfAccessors` of a symbol without a getter: `getAnnotatedAccessorType(setter)`.
      const node = hir.fns[f].effectiveSetAccessorTypeAnnotationNode(hir);
      if (typeNodeIdIsSome(node)) return typeFromNode(self, file, node);
      return TYPE_ID_ANY;
    }
    case PropKind.Method:
      if (isOptionalMethod(self, file, p)) {
        // `getTypeOfFuncClassEnumModuleWorker`: `getOptionalType` for an optional method.
        const ty = typeOfExpr(self, file, prop.value);
        return optionalProperty(self, ty);
      }
      break;
  }
  // `checkPropertyAssignment`, `checkShorthandPropertyAssignment`, `checkObjectLiteralMethod`
  const expr = checkedExpressionOfLiteralMember(self, file, p);
  const ty = typeOfExpr(self, file, expr);
  // `checkExpressionForMutableLocation`. `checkJsxAttribute` passes the initializer,
  // and a `JsxExpression` is neither a valid argument of a const assertion nor an
  // assertion.
  const isExpression = exprIdIsSome(expr) && jsxExpressionAround(hir, expr) === null;
  let expressionType: TypeId;
  if (isExpression && isConstContext(self, file, expr)) {
    expressionType = regular(self, ty);
  } else {
    if (isExpression && holdsFor(hir.exprs[expr].kind, kind => kind.kind === ExprKindTag.As || kind.kind === ExprKindTag.AsConst)) {
      expressionType = ty;
    } else {
      const expected = instantiatedContextualType(self, file, prop.value);
      expressionType = widenLiteralForContext(self, ty, expected);
    }
  }
  // `node.Type()`
  const list = hir.jsdocTypes;
  if ((list !== null ? list.all() : []).length === 0) return expressionType;
  const annotation = fileInJsdocType(hir, { kind: JsDocTypeOwnerKind.Prop, value: p });
  if (typeNodeIdIsNone(annotation)) return expressionType;
  const annotated = typeFromNode(self, file, annotation);
  if (!isAssignmentTarget(self, file, prop.value) || isTargetOfAssignmentInProgress(self, file, prop.value))
    checkTypeAssignableToAndOptionallyElaborate(
      self,
      expressionType,
      annotated,
      [file, prop.pos, endOfProp(self, file, p)],
      [file, expr],
      false,
      null,
      null,
    );
  return annotated;
}

function typeOfUnary(self: Checker, file: FileId, e: ExprId, op: UnOp, operand: ExprId): TypeId {
  switch (op) {
    case UnOp.Typeof: {
      typeOfExpr(self, file, operand);
      const literals: Lasting<TypeId[]> = [
        stringLiteral(self, KNOWN_string, false),
        stringLiteral(self, KNOWN_number, false),
        stringLiteral(self, KNOWN_bigint, false),
        stringLiteral(self, KNOWN_boolean, false),
        stringLiteral(self, KNOWN_symbol, false),
        stringLiteral(self, KNOWN_undefined, false),
        stringLiteral(self, KNOWN_object, false),
        stringLiteral(self, KNOWN_function, false),
      ];
      return checkerUnion(self, literals);
    }
    case UnOp.Void:
      // `checkVoidExpression`: the operand is deferred.
      checkNodeDeferred(self, file, e);
      return undefinedWidening(self);
    case UnOp.Delete:
      typeOfExpr(self, file, operand);
      checkDeleteExpression(self, file, e, operand);
      return TYPE_ID_BOOLEAN;
    case UnOp.Not: {
      const ty = typeOfExpr(self, file, operand);
      if (ty === TYPE_ID_SILENT_NEVER) return ty;
      checkTruthinessOfType(self, file, operand, ty);
      // `getTypeFacts(operandType, TypeFactsTruthy | TypeFactsFalsy)`
      const canBeTruthy = self.canBeTruthy(ty);
      const canBeFalsy = self.canBeFalsy(ty);
      if (canBeTruthy && !canBeFalsy) return TYPE_ID_FRESH_FALSE;
      if (!canBeTruthy && canBeFalsy) return TYPE_ID_FRESH_TRUE;
      return TYPE_ID_BOOLEAN;
    }
    case UnOp.Minus:
    case UnOp.Plus:
    case UnOp.BitNot: {
      const ty = typeOfExpr(self, file, operand);
      if (ty === TYPE_ID_SILENT_NEVER) return ty;
      const hir = checkerHir(self, file);
      // `checkPrefixUnaryExpression`: only a literal directly after the sign produces a
      // literal type.
      const isBare = !isParenthesized(hir, operand);
      const kind = hir.exprs[operand].kind;
      switch (kind.kind) {
        case ExprKindTag.Number: {
          const n = kind.value;
          if (isBare && (op as UnOp) === UnOp.Minus) return numberLiteral(self, -hir.numbers[n], true);
          const n2 = kind.value;
          if (isBare && (op as UnOp) === UnOp.Plus) return numberLiteral(self, hir.numbers[n2], true);
          break;
        }
        case ExprKindTag.BigInt: {
          const text = kind.value;
          if (isBare && (op as UnOp) === UnOp.Minus) {
            // `NewPseudoBigInt`: zero has no sign.
            const digits = atoms(self).bytes(text);
            const negative = !digits.every(x => x === ch("0") || x === ch("n"));
            return freshBigintLiteral(self, text, negative);
          }
          break;
        }
      }
      checkNonNullType(self, file, operand, ty);
      const isSymbol = ES_SYMBOL_LIKE;
      const isBigint = BIGINT_LIKE;
      if (maybeTypeOfKindConsideringBaseConstraint(self, ty, isSymbol)) {
        const operator = op === UnOp.Plus ? "+" : op === UnOp.Minus ? "-" : "~";
        errorAt(self, spanOfParenthesizedExpr(self, file, operand), 2469, [{ kind: ArgKind.Text, value: operator }]);
      }
      if ((op as UnOp) !== UnOp.Plus) return unaryResultType(self, ty);
      if (maybeTypeOfKindConsideringBaseConstraint(self, ty, isBigint)) {
        const base = baseOfLiteral(self, ty);
        errorAt(self, spanOfParenthesizedExpr(self, file, operand), 2736, [
          { kind: ArgKind.Bytes, value: letters("+") },
          { kind: ArgKind.Type, value: base },
        ]);
      }
      return TYPE_ID_NUMBER;
      break;
    }
    default: {
      const ty = typeOfExpr(self, file, operand);
      if (ty === TYPE_ID_SILENT_NEVER) return ty;
      const nonNullOperand = checkNonNullType(self, file, operand, ty);
      if (checkArithmeticOperandType(self, file, operand, nonNullOperand, 2356, false))
        checkReferenceExpression(self, file, operand, 2357, 2777);
      return unaryResultType(self, ty);
    }
  }
}

/** `getUnaryResultType` */
function unaryResultType(self: Checker, operand: TypeId): TypeId {
  if (!maybeTypeOfKind(self, operand, BIGINT_LIKE)) return TYPE_ID_NUMBER;
  if (maybeTypeOfKind(self, operand, NUMBER_LIKE)) return checkerUnion(self, UNARY_RESULT_TYPE_TABLE);
  return TYPE_ID_BIGINT;
}

/**
 * True if `e`'s `checkMode` has `CheckModeTypeOnly`. A recheck carries its mode. Otherwise the
 * mode comes from `getTypeOfExpression`'s node, if every node between it and `e` passes it
 * down (`checkModePassedTo`).
 */
function isCheckedTypeOnly(self: Checker, file: FileId, e: ExprId): boolean {
  if (isRechecking(self)) return (self.modeOfRecheck & CHECK_MODE_TYPE_ONLY) !== 0;
  const typeOnlyNode = self.typeOnlyNode;
  if (typeOnlyNode === null) return false;
  const [rootFile, root] = typeOnlyNode;
  if (rootFile !== file) return false;
  const bound = checkerBound(self, file);
  let node: ExprId = e;
  while (node !== root) {
    const passed = checkModePassedTo(self, file, node, CHECK_MODE_TYPE_ONLY);
    if ((passed & CHECK_MODE_TYPE_ONLY) !== CHECK_MODE_TYPE_ONLY) return false;
    const parentOfExpr = bound.parentOfExpr(node);
    if (parentOfExpr.kind === ParentKind.Expr) {
      node = parentOfExpr.value;
    } else if (parentOfExpr.kind === ParentKind.Prop) {
      const p = parentOfExpr.value;
      node = bound.propOwner[p];
    } else {
      return false;
    }
  }
  return true;
}

/**
 * `checkBinaryLikeExpression`, which checks the left operand and then the right, regardless of
 * the operator. `e` is `errorNode`, which is `left op right` or `left op= right`.
 */
function typeOfBinary(self: Checker, file: FileId, e: ExprId, op: BinOp, left: ExprId, right: ExprId): TypeId {
  const isAssignment = checkerHir(self, file).exprs[e].kind.kind === ExprKindTag.Assign;
  // `&&=`, `||=`, `??=`: whatever the result type, the right operand is assigned to the left.
  if (isAssignment && (op === BinOp.And || op === BinOp.Or || op === BinOp.Nullish)) {
    const [l, r]: [TypeId, TypeId] = checkOperands(self, file, left, right);
    checkAssignmentOperator(self, file, op, left, right, l, r);
  }
  switch (op) {
    case BinOp.Lt:
    case BinOp.Le:
    case BinOp.Gt:
    case BinOp.Ge: {
      const [l, r]: [TypeId, TypeId] = checkOperands(self, file, left, right);
      if (checkForDisallowedEsSymbolOperand(self, file, e, op, left, right, l, r)) {
        const l2 = checkNonNullType(self, file, left, l);
        const r2 = checkNonNullType(self, file, right, r);
        const l3 = baseForComparison(self, l2);
        const r3 = baseForComparison(self, r2);
        reportOperatorErrorUnless(self, file, e, op, l3, r3, canBeOrdered);
      }
      return TYPE_ID_BOOLEAN;
    }
    case BinOp.EqEq:
    case BinOp.NotEq:
    case BinOp.EqEqEq:
    case BinOp.NotEqEq: {
      // `checkMode&CheckModeTypeOnly == 0`: while a loop analysis is in progress the
      // operand types may be narrower than the final ones. Outside a loop analysis this
      // check also replaces the later one in the normal mode, so it reports, unless it's
      // a recheck.
      const [l, r]: [TypeId, TypeId] = checkOperands(self, file, left, right);
      const isTypeOnly = isCheckedTypeOnly(self, file, e);
      const pushedAt = self.flowLoopPushedAt();
      if (pushedAt !== null && isTypeOnly) {
        // Nothing was reported, so nothing is stored, and the normal-mode check comes
        // through here again.
        taintFrom(self, pushedAt);
      } else if (!(isTypeOnly && isRechecking(self))) {
        const hir = checkerHir(self, file);
        const isEquality = op === BinOp.EqEq || op === BinOp.EqEqEq;
        // A JavaScript file reports only `===` and `!==`.
        if (
          (isLiteralExpressionOfObject(hir, left) || isLiteralExpressionOfObject(hir, right)) &&
          (!hir.isJs || op === BinOp.EqEqEq || op === BinOp.NotEqEq)
        ) {
          const always = isEquality ? "false" : "true";
          errorAt(self, spanOfExpr(self, file, e), 2839, [{ kind: ArgKind.Text, value: always }]);
        }
        checkNanEquality(self, file, e, isEquality, left, right);
        if (isTypeOnly && hasResolutionFrom(self, 0) && !canBeEqual(self, l, r)) {
          leaveErrorsToNormalCheck(self, file);
        } else {
          reportOperatorErrorUnless(self, file, e, op, l, r, canBeEqual);
        }
      }
      return TYPE_ID_BOOLEAN;
    }
    case BinOp.In:
    case BinOp.Instanceof: {
      // `checkInExpression`, `checkInstanceOfExpression`
      const [l, r]: [TypeId, TypeId] = checkOperands(self, file, left, right);
      if (l === TYPE_ID_SILENT_NEVER || r === TYPE_ID_SILENT_NEVER) return TYPE_ID_SILENT_NEVER;
      if ((op as BinOp) === BinOp.In) checkInExpression(self, file, left, right, l, r);
      else checkInstanceOfExpression(self, file, e, left, right);
      return TYPE_ID_BOOLEAN;
    }
    case BinOp.Comma: {
      const l = typeOfExpr(self, file, left);
      const r = typeOfExpr(self, file, right);
      return typeCreatedByCopiedFactory(self, file, e, l) ?? r;
    }
    case BinOp.And: {
      const l = typeOfExpr(self, file, left);
      if (!isAssignment) checkTruthinessOfType(self, file, left, l);
      if (!self.canBeTruthy(l)) {
        typeOfExpr(self, file, right);
        return l;
      }
      const r = typeOfExpr(self, file, right);
      if (!isAssignment) {
        precheckWith(self, c => {
          checkTestingKnownTruthyLeftOperand(c, file, e, true, left);
        });
      }
      // Without strictNullChecks, the falsy part is taken from the right side's base
      // type. An unresolved left side is passed through as is.
      const falsySource = self.p.files.options.strictNullChecks || l === TYPE_ID_BLANK ? l : baseOfLiteral(self, r);
      const falsy = self.definitelyFalsyPart(falsySource);
      return checkerUnion(self, [falsy, r]);
    }
    case BinOp.Or: {
      const l = typeOfExpr(self, file, left);
      if (!isAssignment) checkTruthinessOfType(self, file, left, l);
      if (!self.canBeFalsy(l)) {
        typeOfExpr(self, file, right);
        return l;
      }
      const r = typeOfExpr(self, file, right);
      if (!isAssignment) {
        precheckWith(self, c => {
          checkTestingKnownTruthyLeftOperand(c, file, e, false, left);
        });
      }
      const truthy = self.removeDefinitelyFalsy(l);
      const truthy2 = self.nonNullable(truthy);
      return unionReduced(self, [truthy2, r]);
    }
    case BinOp.Nullish: {
      if (!isAssignment) checkNullishCoalesceOperands(self, file, e, left, right);
      const l = typeOfExpr(self, file, left);
      if (!self.canBeNullish(l)) {
        typeOfExpr(self, file, right);
        return l;
      }
      const r = typeOfExpr(self, file, right);
      if (!isAssignment) {
        precheckWith(self, c => {
          checkTestingKnownTruthyLeftOperand(c, file, e, false, left);
        });
      }
      const present = self.nonNullable(l);
      return unionReduced(self, [present, r]);
    }
    case BinOp.Add: {
      const l = typeOfExpr(self, file, left);
      const r = typeOfExpr(self, file, right);
      let l2: TypeId = l;
      let r2: TypeId = r;
      if (l2 === TYPE_ID_SILENT_NEVER || r2 === TYPE_ID_SILENT_NEVER) return TYPE_ID_SILENT_NEVER;
      // The constraint of a type parameter is only inspected to see whether it is
      // resolved.
      const lb = constraintForOperator(self, l2);
      const rb = constraintForOperator(self, r2);
      if (lb === TYPE_ID_BLANK || rb === TYPE_ID_BLANK) {
        // A string plus anything yields a string. `never` also counts as a number.
        let known: u32;
        let by: u32;
        if (lb === TYPE_ID_BLANK) {
          known = r2;
          by = rb;
        } else {
          known = l2;
          by = lb;
        }
        const isString = by !== TYPE_ID_BLANK && !typeIdIsNever(by) && isAssignableToKind(self, known, isStringLike, TYPE_ID_STRING, true);
        if (isString) return TYPE_ID_STRING;
        return TYPE_ID_BLANK;
      }
      if (
        !isAssignableToKind(self, l2, isStringLike, TYPE_ID_STRING, false) &&
        !isAssignableToKind(self, r2, isStringLike, TYPE_ID_STRING, false)
      ) {
        l2 = checkNonNullType(self, file, left, l2);
        r2 = checkNonNullType(self, file, right, r2);
      }
      let result: TypeId;
      if (
        isAssignableToKind(self, l2, isNumberLike, TYPE_ID_NUMBER, true) &&
        isAssignableToKind(self, r2, isNumberLike, TYPE_ID_NUMBER, true)
      ) {
        result = TYPE_ID_NUMBER;
      } else if (
        isAssignableToKind(self, l2, isBigintLike, TYPE_ID_BIGINT, true) &&
        isAssignableToKind(self, r2, isBigintLike, TYPE_ID_BIGINT, true)
      ) {
        result = TYPE_ID_BIGINT;
      } else if (
        isAssignableToKind(self, l2, isStringLike, TYPE_ID_STRING, true) ||
        isAssignableToKind(self, r2, isStringLike, TYPE_ID_STRING, true)
      ) {
        result = TYPE_ID_STRING;
      } else if (isErrorType(self, l2) || isErrorType(self, r2)) {
        result = TYPE_ID_ERROR;
      } else if (isAny(self, l2) || isAny(self, r2)) {
        result = TYPE_ID_ANY;
      } else {
        reportOperatorError(self, file, e, op, l2, r2, mayBeAdded);
        return TYPE_ID_ANY;
      }
      // Symbol operands are only checked once the two operands can be added.
      if (checkForDisallowedEsSymbolOperand(self, file, e, op, left, right, l2, r2) && isAssignment)
        checkAssignmentOperator(self, file, op, left, right, l2, result);
      return result;
    }
    default: {
      const l = typeOfExpr(self, file, left);
      const r = typeOfExpr(self, file, right);
      if (l === TYPE_ID_SILENT_NEVER || r === TYPE_ID_SILENT_NEVER) return TYPE_ID_SILENT_NEVER;
      const l2 = checkNonNullType(self, file, left, l);
      const r2 = checkNonNullType(self, file, right, r);
      if (
        (op === BinOp.BitAnd || op === BinOp.BitOr || op === BinOp.BitXor) &&
        isEveryTypeOfKind(self, l2, BOOLEAN_LITERAL) &&
        isEveryTypeOfKind(self, r2, BOOLEAN_LITERAL) &&
        !typeIdIsNever(l2) &&
        !typeIdIsNever(r2)
      ) {
        reportBooleanOperands(self, file, e, op, right);
        return TYPE_ID_NUMBER;
      }
      const leftOk = checkArithmeticOperandType(self, file, left, l2, 2362, true);
      const rightOk = checkArithmeticOperandType(self, file, right, r2, 2363, true);
      let result: TypeId;
      if (
        ((isAny(self, l2) || l2 === TYPE_ID_UNKNOWN) && (isAny(self, r2) || r2 === TYPE_ID_UNKNOWN)) ||
        (!maybeTypeOfKind(self, l2, BIGINT_LIKE) && !maybeTypeOfKind(self, r2, BIGINT_LIKE))
      ) {
        result = TYPE_ID_NUMBER;
      } else if (bothAreBigintLike(self, l2, r2)) {
        if ((op as BinOp) === BinOp.UShr) {
          reportOperatorError(self, file, e, op, l2, r2, null);
        } else if ((op as BinOp) === BinOp.Pow && scriptTargetCmp(languageVersion(self), ScriptTarget.ES2016) < 0) {
          errorAt(self, spanOfExpr(self, file, e), 2791, []);
        }
        result = TYPE_ID_BIGINT;
      } else {
        reportOperatorError(self, file, e, op, l2, r2, bothAreBigintLike);
        result = TYPE_ID_ERROR;
      }
      if (leftOk && rightOk) {
        if (isAssignment) checkAssignmentOperator(self, file, op, left, right, l2, result);
        if (op === BinOp.Shl || op === BinOp.Shr || op === BinOp.UShr) checkShiftCount(self, file, e, op, left, right);
      }
      return result;
    }
  }
}

/**
 * `isTypeAssignableToKindEx` for one of number, bigint, string and symbol. `like` tests
 * whether a type is directly of that kind, and `target` is the type that every type of that
 * kind is assignable to.
 */
export function isAssignableToKind(
  self: Checker,
  source: TypeId,
  like: (a: Checker, b: TypeId) => boolean,
  target: TypeId,
  strict: boolean,
): boolean {
  if (like(self, source)) return true;
  if (strict && (isAny(self, source) || source === TYPE_ID_UNKNOWN || isNullish(self, source))) return false;
  return isAssignable(self, source, target);
}

function constraintForOperator(self: Checker, ty: TypeId): TypeId {
  return mapType(self, ty, (c, m) => {
    const m2 = isDeferred(c, m) ? baseConstraint(c, m) : m;
    // An operator treats `string & { brand: 1 }` as a string.
    const data2 = check_Data(c, m2);
    if (data2.it.kind === TypeDataKind.Intersection) {
      const parts = data2.it.value;
      return parts.find(item => isPrimitive(c, item)) ?? m2;
    }
    return m2;
  });
}

/**
 * `getJsxNamespaceAt`. A `JSX` alias that doesn't resolve counts as absent, so this falls back
 * to the global one.
 */
export function jsxNamespaceAt(self: Checker, file: FileId, location: Node): Sym | null {
  const files = self.files;
  const hir = checkerHir(self, file);
  // `getJsxNamespaceContainerForImplicitImport`: the module that creates elements, if it
  // resolves.
  const jsxRuntime = files.jsxRuntime(file);
  const module = jsxRuntime !== null ? files.moduleOfSpecifier(file, jsxRuntime) : null;
  let member: Sym | null;
  if (module !== null) {
    member = files.moduleExport(module, JSX);
  } else {
    const isOpeningFragment = hir.withKind(location) === Kind.JsxOpeningFragment;
    const name = jsxNamespace(moduleOptions(self, file), atoms(self), hir, isOpeningFragment);
    const data = hir.data(nodeRow(location));
    const scope = data.kind === NodeDataKind.Expr ? arenaFewMapGet(checkerBound(self, file).exprScope, data.value, u32Cmp) : null;
    const filesName = files.resolveName(file, scope ?? 0, name, SYM_FLAGS_NAMESPACE);
    const sym = filesName !== null ? files.resolveAliasIfNeeded(filesName) : null;
    member = sym !== null ? files.namespaceMember(sym, JSX) : null;
  }
  if (member !== null) {
    if (files.means(member, SYM_FLAGS_NAMESPACE)) {
      const found = files.resolveAliasIfNeeded(member);
      if (found !== null) return found;
    }
  }
  const global = files.global(JSX, SYM_FLAGS_NAMESPACE);
  return global !== null ? files.resolveAliasIfNeeded(global) : null;
}

/**
 * The types in the message of an error can lead to what's being resolved, and TypeScript doesn't report it under
 * `CheckModeTypeOnly`. So nothing is stored for `getTypeOfExpression`'s node, and its check in the normal mode
 * reports the error.
 */
function leaveErrorsToNormalCheck(self: Checker, file: FileId): void {
  "use cold";
  const typeOnlyNode: [FileId, ExprId] | null = self.typeOnlyNode;
  const root: Query | null = typeOnlyNode !== null ? { kind: QueryKind.Expr, first: file, second: typeOnlyNode[1] } : null;
  const innermost = Math.max(self.stack.length - 1, 0);
  const all = self.stack.all();
  const from: usize | null = lastPositionFrom(0, all.length, i => root !== null && equalsQuery(root, all[i]));
  markTaintedFrom(self, from ?? innermost);
}

/**
 * `getJsxElementTypeAt`. Without a `JSX.Element` it's the error type, which is compatible with
 * anything.
 */
export function jsxElementType(self: Checker, file: FileId, location: Node): TypeId {
  return jsxType(self, file, location, Element) ?? TYPE_ID_ERROR;
}
