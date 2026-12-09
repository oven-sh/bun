"use on demand";
"use among threads";
import { Buf } from "../../../rust/buf.ts";
import { cut, isAsciiDigit } from "../../../rust/bytes.ts";
import { Ref, USIZE_MAX, holdsFor, orderOf, unreachable } from "../../../rust/core.ts";
import { allFrom, anyFrom, either, lastPositionFrom, positionFrom } from "../../../rust/lists.ts";
import { type One, oneOf } from "../../../rust/pointers.ts";
import { Records, recordsMade, recordsOver } from "../../../rust/records.ts";
import { Vec, isSameList, mappedList, pinned, roomy, vecCopied } from "../../../rust/vec.ts";
import { Wide } from "../../../rust/wide.ts";
import { bitOf, ch, int, letters, subarray, u64, wrapU64 } from "dough";
import {
  addDiagnostic,
  chainReceiver,
  checkExpressionEx,
  checkIteratedTypeOfSpread,
  checkerUnion,
  classSym,
  filter,
  instantiateTypeWithSingleGenericCallSignature,
  intersection,
  isArrayLike,
  isConstTypeVariable,
  isLiteralContext,
  iteratedTypeOfSpread,
  mapType,
  maybeTypeOfKind,
  newDiagnostic,
  precheckTypeNodes,
  targetKind,
  typeOfExpr,
  undefinedWidening,
  unionReduced,
  unionUnreduced,
  withFlowLoopsVisible,
} from "../../ahead.ts";
import { arenaBoxEmpty } from "../../bun-alloc/index.ts";
import { itoa } from "../../bun-core/fmt.ts";
import { fileIdAndExprIdHash } from "../../common/answers.ts";
import { vecFromIterIn2 } from "../../model/alloc.ts";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import "../../model/rustc-hash.ts";
import { ATOM_NONE, KNOWN_Function, type SemaAtom, TemplateStringsArray } from "../atom.ts";
import {
  DeclKind,
  FnOwnerKind,
  type MemberOwner,
  MemberOwnerKind,
  type Parent,
  ParentKind,
  ScopeKindTag,
  equalsMemberOwner,
  equalsParent,
  requiredSpecifier,
  scopeIdIsNone,
  symbolIdIsSome,
} from "../bind/index.ts";
import { moduleOptions } from "./aot/compiled-file.ts";
import { typeConstructedByFunction } from "./aot/constructor-functions.ts";
import {
  contextualElementAt,
  contextualType as contextContextualType,
  getInferenceContext,
  indexOfNode,
  inferInVisibleContext,
  instantiateContextualType,
  popContextualType,
  pushContextualType,
  restoreRechecked,
  setRecheckedAside,
  spreadIndices,
  withInferenceContext,
  withReturnContext,
} from "./context.ts";
import {
  constraintOfTypeParam,
  contextualParamTypeAt,
  defaultOfTypeParam,
  identityMapperForInstantiationExpression,
  minArgs,
  optionalCallSignature,
  paramTypeAskedAt,
  paramTypeAt,
  requestTypeOfParameter,
  sigDecl,
  sigOfFn,
  sigParams,
  sigParamsUpTo,
  sigParamsWithFirst,
  sigPredicate,
  sigReturn,
  sigThisType,
  sigTypeParams,
  typeFromNode,
  typeParamDecl,
  typesFromNodes,
} from "./decl.ts";
import { decoratorArgumentCount, decoratorCallSignature, replaceResolvedDecorator } from "./decorators.ts";
import { checkNonNullType, spanOfParenthesizedExpr } from "./errors.ts";
import {
  checkNonNullCallee,
  checkTypeArguments,
  hasCorrectTypeArgumentArity,
  inaccessibleConstructor,
  isSignatureApplicable,
  isUntypedFunctionCall,
  reportCallResolutionErrors,
  thisArgumentOfCall,
} from "./errors-call.ts";
import { inferJsxTypeArguments, isJsxAttributesContextSensitive, resolveJsxOpeningLikeElement } from "./errors-jsx.ts";
import { startOfType } from "./errors-type-nodes.ts";
import { NO_LENGTH } from "./explain.ts";
import type { Checker } from "./flow.ts";
import {
  CHECK_MODE_CONTEXTUAL,
  CHECK_MODE_INFERENTIAL,
  CHECK_MODE_SKIP_CONTEXT_SENSITIVE,
  CHECK_MODE_SKIP_GENERIC_FUNCTIONS,
  CONTEXT_FLAGS_SKIP_BINDING_PATTERNS,
  type CheckMode,
  InferenceContextInfo,
  QueryKind,
  arrayOf,
  atoms,
  beginRecheck,
  beginScope,
  cacheProvisionally,
  checkerBound,
  checkerHir,
  checkerTypes,
  clonedTypeParam,
  closeCycleAbove,
  closeRingFrom,
  data,
  endRecheck,
  endScopeByCounters,
  enter,
  equalsQuery,
  firstResolutionFrom,
  globalRef,
  globalRefChecked,
  hasAnyFlag,
  hasTypeVariables,
  isAny,
  isCycleBehindResult,
  isDeferred,
  isErrorType,
  isNullish,
  isObjectType,
  isResolution,
  isStackLow,
  isTuple,
  isUnion,
  leave,
  list as check_List,
  lowestTaintSince,
  markTaintedFrom,
  mayBeInFlight,
  noteAnySignature,
  noteStateWasRead,
  numberLiteral,
  optional,
  parts,
  positionInProgress,
  provisional,
  pullsContextualTypes,
  readonlyArrayOf,
  regular,
  someType,
  storedInCycle,
  stringLiteral,
  suspendRecheck,
  synth,
  taintFrom,
  tuple,
  typeParam,
  widenLiteral,
} from "./index.ts";
import {
  Inference,
  PRIORITY_RETURN,
  couldContainTypeVariables,
  elementTypeOfSlice,
  fixingMapper,
  infer,
  inferenceMapper,
  inferenceMapperComparing,
  instantiateOnlySig,
  mayBePrimitiveOrKey,
  newInference,
  parameterTypePairs,
  paramsMentionedIn,
  recycleInference,
} from "./infer.ts";
import {
  hasInstantiableSymbol,
  instantiate,
  instantiateProp,
  instantiateSig,
  mapperFrom,
  normalizedTuple,
  singleSignatureType,
} from "./instantiate.ts";
import { indexTypeOfType, indexedAccess, indexedAccessWithFlags } from "./mapped.ts";
import { prepareQueryForExpr } from "./order.ts";
import { resolveByPrinting } from "./print.ts";
import { ThrownTaskOpen } from "./records.ts";
import {
  Relation,
  baseConstraintOf,
  fixedLength as relateFixedLength,
  hasEffectiveRestParameter,
  isAbstractSignature,
  isAssignable,
  isInstantiable,
  isMutableArrayOrTuple,
  isSubtype,
  knownMinArgumentCount,
  minArgumentCountFor,
  nonArrayRestType,
  parameterCount,
  propertyInType,
} from "./relate.ts";
import {
  apparentType,
  baseConstraint,
  checkerMembers,
  isConstEnumObject,
  isSymbolOrSymbolForCall,
  outerMapperOfSig,
  signatures,
  superConstructorSigs,
  typeArguments,
  typeOfProp,
} from "./shape.ts";
import {
  ArgKind as CheckSinkArgKind,
  MAX_SERIALIZATION_LEVEL,
  type Reported,
  addDiagnosticOf,
  error,
  noteReported,
  settleReportedWithoutEntry,
  takeReportedFrom,
} from "./sink.ts";
import { checkerSpans, endOfExpr, endOfTypeArgs, skipTrivia, skipTriviaBack, startOfTokenBefore } from "./spans.ts";
import { type Stored, newStored } from "./task.ts";
import {
  BinOp,
  type CallId,
  Chain,
  type DecoratorOwner,
  type ExprId,
  type ExprKind,
  ExprKindTag,
  FLAGS_GENERATOR,
  FLAGS_OPTIONAL,
  FLAGS_REST,
  FN_ID_NONE,
  FnBodyKind,
  type FnId,
  FnKind,
  INCOMPLETE_TEMPLATE,
  IdList,
  type JsxId,
  Keyword,
  type MemberKind,
  type ParamId,
  type PropId,
  PropKeyKind,
  PropKind,
  StmtKindTag,
  type TypeNodeId,
  TypeNodeKindTag,
  classIdIsNone,
  exprIdFrom,
  exprIdIsNone,
  exprIdIsSome,
  fileInBranches,
  fileInCopiedFactoryOf,
  fileInListAt,
  fileInTemplateOf,
  fnIdIsSome,
  hasBody,
  listAtIsEmpty,
  paramIdFrom,
  paramIdIsNone,
  paramIdIsSome,
  paramIdSome,
  propIdFrom,
  propKeyName,
  stmtIdFrom,
  typeNodeIdFrom,
  typeNodeIdIsNone,
  typeNodeIdIsSome,
} from "../hir.ts";
import { fileInCheckedKind } from "../hir/expr-flags.ts";
import "../local.ts";
import { type FileInInArena, type Node, exprIdToNode, nodeToNode } from "../node.ts";
import { type FileId, Sym } from "../program.ts";
import "../table.ts";
import {
  ACCESS_FLAGS_CONTEXTUAL,
  ELEM_FLAGS_REQUIRED,
  ELEM_FLAGS_REST,
  ELEM_FLAGS_VARIADIC,
  IndexInfo,
  type InstantiationExpression,
  InstantiationExpressionKind,
  LABELED_DECLARATION_NONE,
  LITERAL,
  type LabeledDeclaration,
  Literalness,
  MAPPER_ID_IDENTITY,
  type MapperId,
  OBJECT_FLAGS_CONTAINS_OBJECT_OR_ARRAY_LITERAL,
  OriginKind,
  type Prop,
  Shape,
  SigDataKind,
  type SigId,
  SigParam,
  SynthSig,
  TYPE_ID_ANY,
  TYPE_ID_BLANK,
  TYPE_ID_ERROR,
  TYPE_ID_FALSE,
  TYPE_ID_NEVER,
  TYPE_ID_NUMBER,
  TYPE_ID_OBJECT,
  TYPE_ID_SILENT_NEVER,
  TYPE_ID_TRUE,
  TYPE_ID_UNKNOWN,
  TYPE_ID_VOID,
  TypeDataKind,
  type TypeId,
  elemFlagsLabeledDeclaration,
  elemFlagsWithLabel,
  equalsInstantiationExpression,
} from "../types.ts";
import { type List, ListKind, fxHash, listDefault, listDeref } from "../util.ts";
import { OfFileIdAndExprId, type OfFileIdAndPropId } from "../../common/manuals.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";

function equalsSigParent(sigParent: SigParent, sigParent2: SigParent): boolean {
  switch (sigParent.kind) {
    case SigParentKind.Block:
      return (
        sigParent2.kind === SigParentKind.Block && sigParent.first === sigParent2.first && equalsParent(sigParent.second, sigParent2.second)
      );
    case SigParentKind.Type:
      return (
        sigParent2.kind === SigParentKind.Type &&
        sigParent.first === sigParent2.first &&
        equalsMemberOwner(sigParent.second, sigParent2.second)
      );
    case SigParentKind.Lone:
      return sigParent2.kind === SigParentKind.Lone && sigParent.first === sigParent2.first && sigParent.second === sigParent2.second;
  }
}

function equalsSigSymbol(sigSymbol: SigSymbol, sigSymbol2: SigSymbol): boolean {
  switch (sigSymbol.kind) {
    case SigSymbolKind.Function:
      return sigSymbol2.kind === SigSymbolKind.Function && sigSymbol.value.equals(sigSymbol2.value);
    case SigSymbolKind.Member:
      return (
        sigSymbol2.kind === SigSymbolKind.Member &&
        sigSymbol.first.equals(sigSymbol2.first) &&
        sigSymbol.second === sigSymbol2.second &&
        sigSymbol.third === sigSymbol2.third
      );
    case SigSymbolKind.Literal:
      return (
        sigSymbol2.kind === SigSymbolKind.Literal &&
        sigSymbol.first === sigSymbol2.first &&
        equalsMemberOwner(sigSymbol.second, sigSymbol2.second) &&
        sigSymbol.third === sigSymbol2.third &&
        sigSymbol.part3 === sigSymbol2.part3
      );
    case SigSymbolKind.Lone:
      return sigSymbol2.kind === SigSymbolKind.Lone && sigSymbol.first === sigSymbol2.first && sigSymbol.second === sigSymbol2.second;
  }
}

function getFirstOfSigSymbol(sigSymbol: SigSymbol): Sym {
  switch (sigSymbol.kind) {
    case SigSymbolKind.Member:
      return sigSymbol.first;
    default:
      unreachable();
  }
}

export class ResolvedCall implements Value {
  constructor(
    /** The chosen signature, instantiated with its type arguments. */
    readonly sig: SigId | null,
    readonly ret: TypeId,
  ) {}

  pack(): u64 {
    "use inline";
    const sig = this.sig;
    return wrapU64((sig !== null ? u64(sig) + 1n : 0n) << 32n) | (u64(this.ret) + 1n);
  }

  static unpack(raw: u64): ResolvedCall {
    "use inline";
    return new ResolvedCall(raw >> 32n !== 0n ? (int(raw >> 32n) - 1) >>> 0 : null, (int(raw & 0xffffffffn) - 1) >>> 0);
  }
}

export const enum ArgKind {
  Expr,
  /**
   * `createSyntheticExpression`: a type, and its label (`tupleNameSource`) or `NONE`. The last
   * field is the node it's positioned at: the argument whose tuple it's an element of, the
   * template whose text pieces it represents, or the decorator's expression.
   */
  Type,
  /**
   * `createSyntheticExpression` with `isSpread`, for a variable element of a tuple: any number
   * of values of the first type. The second is the type of the list that is spread. The third
   * is the label of the element (`tupleNameSource`), or `NONE`. The last is the argument that
   * spreads the tuple.
   */
  Spread,
  /**
   * A `SpreadElement` that `getEffectiveCallArguments` leaves unchanged, since its operand isn't
   * a tuple. The fields are the type it iterates, the type of its operand without a contextual
   * type, the operand, and the element itself.
   */
  SpreadElement,
}
export type Arg =
  | { readonly kind: ArgKind.Expr; readonly value: ExprId }
  | { readonly kind: ArgKind.Type; readonly first: TypeId; readonly second: LabeledDeclaration; readonly third: ExprId }
  | {
      readonly kind: ArgKind.Spread;
      readonly first: TypeId;
      readonly second: TypeId;
      readonly third: LabeledDeclaration;
      readonly part3: ExprId;
    }
  | {
      readonly kind: ArgKind.SpreadElement;
      readonly first: TypeId;
      readonly second: TypeId;
      readonly third: ExprId;
      readonly part3: ExprId;
    };

/** The node where an error about it is reported. */
export function argNode(self: Arg): ExprId {
  "use inline";
  const e =
    self.kind === ArgKind.Expr
      ? self.value
      : self.kind === ArgKind.Type
        ? self.third
        : self.kind === ArgKind.Spread
          ? self.part3
          : self.kind === ArgKind.SpreadElement
            ? self.part3
            : unreachable();
  return e;
}

/** `isSpreadArgument` */
export function argIsSpread(self: Arg): boolean {
  "use inline";
  if (self.kind === ArgKind.Spread || self.kind === ArgKind.SpreadElement) return true;
  return false;
}

/**
 * The node `resolveCall` resolves (`IsCallLikeExpression`). The accompanying expression is the key
 * for the node in the tables: the call, `new` or tagged template, the binary expression, or the
 * decorator's expression.
 */
export const enum CallLikeKind {
  Call,
  /** `left instanceof right`, resolved as `right[Symbol.hasInstance](left)`. */
  InstanceOf,
  Decorator,
  /** `JsxOpeningLikeElement`, `JsxOpeningFragment` */
  Jsx,
}
export type CallLike =
  | { readonly kind: CallLikeKind.Call; readonly value: CallId }
  | { readonly kind: CallLikeKind.InstanceOf; readonly left: ExprId; readonly right: ExprId }
  | { readonly kind: CallLikeKind.Decorator; readonly value: DecoratorOwner }
  | { readonly kind: CallLikeKind.Jsx; readonly value: JsxId };

/**
 * `Yes` if the caller of `resolveCall` reads `ret`. Otherwise `ret` is `any` and the signature's
 * return type isn't resolved, because `checkCallExpression` returns `anyType` for `new` of a call
 * signature before it calls `getReturnTypeOfSignature`.
 */
export const enum ExpectsReturn {
  No,
  Yes,
}

/** `SignatureKind` */
export const enum SignatureKind {
  Call,
  Construct,
}

/**
 * `allowMembers` of `getSingleSignature`. With `No`, a type that has a property or an index
 * signature has no single signature.
 */
export const enum AllowMembers {
  No,
  Yes,
}

/** `CallState` */
export class CallState implements Value {
  constructor(
    readonly file: FileId,
    /** The key for `node` in the tables. */
    readonly call: ExprId,
    readonly node: CallLike,
    readonly typeArgs: Lasting<TypeId[]>,
    readonly args: Lasting<Arg[]>,
    /** `getThisArgumentOfCall` */
    readonly thisArg: ExprId | null,
    readonly candidates: Inline<Pinned<Vec<SigId>>>,
    public argCheckMode: CheckMode,
    readonly isSingleNonGenericCandidate: boolean,
    /**
     * FOR SPEED: there's one candidate, it isn't generic, and the call isn't being resolved again.
     * The contextual type pushed for an argument is the parameter type of the resolved signature,
     * so an argument that tsgo checks uncached (`checkExpression`) and again in the deferred check
     * is checked once.
     */
    public checksArgumentsOnce: boolean,
    readonly candidatesForArgumentError: Inline<Pinned<Vec<SigId>>>,
    public candidateForArgumentArityError: SigId | null,
    public candidateForTypeArgumentError: SigId | null,
  ) {}
}

/** The checker state that `pushInferenceContext` replaces and `popInferenceContext` restores. */
class OutsideInferenceContext implements Value {
  constructor(
    readonly modeOfRecheck: CheckMode,
    readonly rechecked: [
      Pinned<HashMap<[FileId, ExprId], TypeId, typeof OfFileIdAndExprId>>,
      Pinned<HashMap<[FileId, PropId], TypeId, typeof OfFileIdAndPropId>>,
    ],
    /** The argument for `endRecheck`. */
    readonly recheck: [usize, usize],
  ) {}
}

const enum SigSymbolKind {
  Function,
  Member,
  Literal,
  Lone,
}
type SigSymbol =
  | { readonly kind: SigSymbolKind.Function; readonly value: Sym }
  | { readonly kind: SigSymbolKind.Member; readonly first: Sym; readonly second: MemberKind; readonly third: SemaAtom | null }
  | {
      readonly kind: SigSymbolKind.Literal;
      readonly first: FileId;
      readonly second: MemberOwner;
      readonly third: MemberKind;
      readonly part3: SemaAtom | null;
    }
  | { readonly kind: SigSymbolKind.Lone; readonly first: FileId; readonly second: FnId };

const enum SigParentKind {
  Block,
  Type,
  Lone,
}
type SigParent =
  | { readonly kind: SigParentKind.Block; readonly first: FileId; readonly second: Parent }
  | { readonly kind: SigParentKind.Type; readonly first: FileId; readonly second: MemberOwner }
  | { readonly kind: SigParentKind.Lone; readonly first: FileId; readonly second: FnId };

/** An entry of `Checker.flowLoopChecks`. */
export class FlowLoopCheck implements Value {
  constructor(
    /** `Checker.flowLoopPushedAt` when it began. */
    public pushedAt: usize,
    /** `Checker.inferenceContexts.len()` when it began. */
    public contexts: usize,
    /** The type is computed, and `checkExpression` visits the expression. */
    public isWalk: boolean,
    /** The last signature of each call, with the index from which computing it tainted frames. */
    readonly calls: Inline<Pinned<HashMap<[FileId, ExprId], [ResolvedCall, usize], typeof OfFileIdAndExprId>>>,
  ) {}

  moved(): FlowLoopCheck {
    return new FlowLoopCheck(this.pushedAt, this.contexts, this.isWalk, this.calls.moved());
  }

  become(this: Pinned<FlowLoopCheck>, other: FlowLoopCheck): void {
    this.pushedAt = other.pushedAt;
    this.contexts = other.contexts;
    this.isWalk = other.isWalk;
    this.calls.become(other.calls);
  }
}

/** An entry of `Checker.resolvedMeanwhile`. */
export class ResolvedMeanwhile implements Value {
  constructor(
    readonly file: FileId,
    readonly call: ExprId,
    readonly resolved: ResolvedCall,
    /** The height of `Checker.stack` when this was pushed. */
    readonly height: usize,
    /** The errors of the call are being reported. */
    readonly isReport: boolean,
    /** What `Checker.resolvedMeanwhileOfClass` held for the class of the call when this was pushed. */
    readonly nextOfClass: u32,
  ) {}
}

/** The index of a call in `Checker.resolvedMeanwhileOfClass`. */
function classOfCall(file: FileId, call: ExprId): usize {
  return int(fxHash<[FileId, ExprId]>([file, call], fileIdAndExprIdHash) >> 56n);
}

/** `isContextSensitive`. For `JsxAttributes`, see `isJsxAttributesContextSensitive`. */
export function isContextSensitive(self: Checker, file: FileId, e: ExprId): boolean {
  if (isStackLow(self)) return false;
  const hir = checkerHir(self, file);
  const kind = hir.exprs[e].kind;
  switch (kind.kind) {
    case ExprKindTag.Fn: {
      const f = kind.value;
      // There is no case for an accessor.
      const kind2 = hir.fns[f].kind;
      return !(kind2 === FnKind.Getter || kind2 === FnKind.Setter) && isContextSensitiveFunctionLikeDeclaration(self, hir, file, f);
    }
    case ExprKindTag.Yield: {
      const exprId = kind.value;
      return exprIdIsSome(exprId) && isContextSensitive(self, file, exprId);
    }
    case ExprKindTag.Object:
    case ExprKindTag.Array:
      return isContextSensitiveLiteral(self, file, e);
    case ExprKindTag.Cond: {
      const branches2 = fileInBranches(hir, kind.branches);
      const { yes, no } = branches2;
      return isContextSensitive(self, file, yes) || isContextSensitive(self, file, no);
    }
    case ExprKindTag.Binary:
      if (kind.op === BinOp.Or || kind.op === BinOp.Nullish) {
        const { left, right } = kind;
        return isContextSensitive(self, file, left) || isContextSensitive(self, file, right);
      }
      break;
  }
  return false;
}

/** An instantiation expression whose error is being printed. */
export class InstantiationExpressionInError implements Value {
  constructor(
    public node: InstantiationExpression,
    /** The type of its operand. */
    public operand: TypeId,
    public result: TypeId,
    public stackHeight: usize,
    /** The type in the message has led back to it. */
    public isReachedAgain: boolean,
  ) {}

  moved(): InstantiationExpressionInError {
    return new InstantiationExpressionInError(this.node, this.operand, this.result, this.stackHeight, this.isReachedAgain);
  }

  become(this: Pinned<InstantiationExpressionInError>, other: InstantiationExpressionInError): void {
    this.node = other.node;
    this.operand = other.operand;
    this.result = other.result;
    this.stackHeight = other.stackHeight;
    this.isReachedAgain = other.isReachedAgain;
  }
}

function isContextSensitiveLiteral(self: Checker, file: FileId, e: ExprId): boolean {
  const { recentContextSensitiveLiterals: recent, contextSensitivityDepth: depth } = self;
  if (depth >= IS_CONTEXT_SENSITIVE_LITERAL_MANY) {
    const known = recent.get((file + 1) >>> 0, e);
    if (known !== null) return known !== 0;
  }
  const hir = checkerHir(self, file);
  const timesCutShort = self.timesCutShort;
  self.contextSensitivityDepth = (depth + 1) >>> 0;
  const kind = hir.exprs[e].kind;
  let answer: boolean;
  if (kind.kind === ExprKindTag.Object) {
    const props = kind.value;
    // There is no case for a `SpreadAssignment` or a `ShorthandPropertyAssignment`.
    const from = props.start;
    const end = (props.start + props.len) >>> 0;
    answer = anyFrom(from, end, i => {
      const p = propIdFrom(i);
      const kind = hir.props[p].kind;
      return (
        (kind === PropKind.Init || kind === PropKind.Method) &&
        exprIdIsSome(hir.props[p].value) &&
        isContextSensitive(self, file, hir.props[p].value)
      );
    });
  } else if (kind.kind === ExprKindTag.Array) {
    const range = kind.value.range();
    const all = hir.ids;
    const [from, to] = range;
    answer = anyFrom(from, to, i => isContextSensitive(self, file, exprIdFrom(all[i])));
  } else {
    answer = false;
  }
  self.contextSensitivityDepth = depth;
  // An answer that was cut short by a low stack depends on the caller, so it isn't cached.
  if (depth >= IS_CONTEXT_SENSITIVE_LITERAL_MANY && self.timesCutShort === timesCutShort) recent.put((file + 1) >>> 0, e, bitOf(answer));
  return answer;
}

/** Results aren't cached for literals fewer levels inside the one that was asked about. */
const IS_CONTEXT_SENSITIVE_LITERAL_MANY: u32 = 8;

/** `isContextSensitiveFunctionLikeDeclaration` */
function isContextSensitiveFunctionLikeDeclaration(self: Checker, hir: Pinned<FileInInArena>, file: FileId, f: FnId): boolean {
  const all = checkerBound(self, file).fns;
  const info = f < all.length ? all[f] : null;
  const known = info !== null ? info.isContextSensitive : null;
  if (known !== null) return known;
  // Every enclosing function asks this about each function nested in it, each time down to
  // the innermost one, so the answer for a deep nest is cached. It only depends on the syntax
  // tree. A function that only returns another function has that function's answer, unless
  // its own parameters decide, so this loops instead of recursing.
  const timesCutShort = self.timesCutShort;
  const askedBefore = self.contextSensitivityVisits;
  let at: FnId = f;
  let passed: i32 = 0;
  let answer: boolean;
  for (;;) {
    self.contextSensitivityVisits = wrapU64(self.contextSensitivityVisits + 1n);
    const k = at;
    const known = self.contextSensitiveFunctions.lookUp([file, k]);
    if (known !== undefined) {
      answer = known;
      break;
    }
    if (hasContextSensitiveParametersIn(self, hir, file, at)) {
      answer = true;
      break;
    }
    const returned = soleReturnedFunction(self, hir, file, at);
    if (returned === null) {
      answer = hasContextSensitiveReturnExpression(self, hir, file, at) || hasContextSensitiveYieldExpression(self, hir, file, at);
      break;
    }
    at = returned;
    passed = (passed + 1) | 0;
  }
  // An answer that was cut short by a low stack depends on the caller, so it isn't cached.
  if (
    wrapU64(self.contextSensitivityVisits - askedBefore) > IS_CONTEXT_SENSITIVE_FUNCTION_LIKE_DECLARATION_MANY &&
    self.timesCutShort === timesCutShort
  ) {
    const known = self.contextSensitiveFunctions;
    let at: FnId | null = f;
    const end = passed + 1;
    for (let i = 0; i < end; i++) {
      if (at === null) break;
      known.insert([file, at], answer);
      at = soleReturnedFunction(self, hir, file, at);
    }
  }
  return answer;
}

/** Results aren't cached for fewer nested functions than this. */
const IS_CONTEXT_SENSITIVE_FUNCTION_LIKE_DECLARATION_MANY: u64 = 8n;

/**
 * Returns the function expression that's the only thing `f` returns, if
 * `hasContextSensitiveReturnExpression` and `hasContextSensitiveYieldExpression` look at
 * nothing else.
 */
function soleReturnedFunction(self: Checker, hir: Pinned<FileInInArena>, file: FileId, f: FnId): FnId | null {
  const func = hir.fns[f];
  if (!func.typeParams.isEmpty() || typeNodeIdIsSome(func.ret) || (func.flags & FLAGS_GENERATOR) !== 0) return null;
  const body = func.body;
  let value: ExprId;
  switch (body.kind) {
    case FnBodyKind.None:
      return null;
    case FnBodyKind.Expr:
      value = body.value;
      break;
    case FnBodyKind.Block: {
      const bound = checkerBound(self, file);
      const range = bound.fns[f].returns.range();
      const all = bound.ids;
      const [from, to] = range;
      let returns = subarray(all, from, to);
      const left = returns;
      if (left.length > 0) returns = subarray(left, 1);
      const stmtKind = left.length > 0 ? hir.stmts[left[0]].kind : null;
      const left2 = returns;
      if (left2.length > 0) returns = subarray(left2, 1);
      if (stmtKind !== null && stmtKind.kind === StmtKindTag.Return && left2.length === 0 && exprIdIsSome(stmtKind.value)) {
        value = stmtKind.value;
      } else {
        return null;
      }
      break;
    }
  }
  const kind = hir.exprs[value].kind;
  if (kind.kind === ExprKindTag.Fn) {
    const returned = kind.value;
    const kind2 = hir.fns[returned].kind;
    if (!(kind2 === FnKind.Getter || kind2 === FnKind.Setter)) return returned;
  }
  return null;
}

/** `HasContextSensitiveParameters` */
export function hasContextSensitiveParameters(self: Checker, file: FileId, f: FnId): boolean {
  return hasContextSensitiveParametersIn(self, checkerHir(self, file), file, f);
}

function hasContextSensitiveParametersIn(self: Checker, hir: Pinned<FileInInArena>, file: FileId, f: FnId): boolean {
  const func = hir.fns[f];
  if (!func.typeParams.isEmpty()) return false;
  // `node.Parameters()`, of which the `this` parameter is the first.
  if (paramIdIsSome(func.thisParam) && typeNodeIdIsNone(func.thisTy_2(hir))) return true;
  const from = func.params.start;
  const end = (func.params.start + func.params.len) >>> 0;
  for (let i = from; i < end; i++) {
    const p = paramIdFrom(i);
    if (typeNodeIdIsNone(hir.params[p].ty)) return true;
  }
  return func.kind !== FnKind.Arrow && paramIdIsNone(func.thisParam) && checkerBound(self, file).fns[f].containsThis;
}

/** `hasContextSensitiveReturnExpression` */
function hasContextSensitiveReturnExpression(self: Checker, hir: Pinned<FileInInArena>, file: FileId, f: FnId): boolean {
  const func = hir.fns[f];
  if (!func.typeParams.isEmpty() || typeNodeIdIsSome(func.ret)) return false;
  const body = func.body;
  switch (body.kind) {
    case FnBodyKind.None:
      return false;
    case FnBodyKind.Expr: {
      const body2 = body.value;
      return isContextSensitive(self, file, body2);
    }
    case FnBodyKind.Block: {
      const bound = checkerBound(self, file);
      const range = bound.fns[f].returns.range();
      const all = bound.ids;
      const [from, to] = range;
      let found: boolean = false;
      for (let i = from; i < to; i++) {
        const s = stmtIdFrom(all[i]);
        const kind = hir.stmts[s].kind;
        if (kind.kind === StmtKindTag.Return && exprIdIsSome(kind.value) && isContextSensitive(self, file, kind.value)) {
          found = true;
          break;
        }
      }
      return found;
    }
  }
  unreachable();
}

/** `hasContextSensitiveYieldExpression` */
function hasContextSensitiveYieldExpression(self: Checker, hir: Pinned<FileInInArena>, file: FileId, f: FnId): boolean {
  if ((hir.fns[f].flags & FLAGS_GENERATOR) === 0) return false;
  const bound = checkerBound(self, file);
  const range = bound.fns[f].yields.range();
  const all = bound.ids;
  const [from, to] = range;
  return anyFrom(from, to, i => isContextSensitive(self, file, exprIdFrom(all[i])));
}

/** `links.resolvedSignature` of `call`, if it's cached, with the signature's return type. */
export function cachedResolvedSignature(self: Checker, file: FileId, call: ExprId): ResolvedCall | null {
  "use inline";
  const sig = self.p.calls.lookUp(self.task, [file, call]);
  if (sig === undefined) return null;
  const ret = self.p.callReturnTypes.get(self.task, [file, call]);
  if (ret === null) return null;
  return new ResolvedCall(sig, ret);
}

/**
 * `links.resolvedSignature = result`. The first value wins, and is returned: "it's possible
 * that this inner resolution sets the resolvedSignature first. In such a case we ignore the
 * local result and reuse the correct one that was cached."
 */
function cacheCall(self: Checker, file: FileId, call: ExprId, resolved: ResolvedCall, stored: Stored): ResolvedCall {
  if (self.task.file === file) {
    if (self.serializationLevel >= MAX_SERIALIZATION_LEVEL) {
      self.signaturesResolvedWithErrorsDiscarded.push(call);
    } else {
      // An outer resolution, around the one that assigned first, has reported its errors.
      self.signaturesResolvedWithErrorsDiscarded.retain(given => given !== call);
    }
  }
  const ret = self.p.callReturnTypes.insert(self.task, [file, call], resolved.ret, stored);
  const sig = self.p.calls.insert(self.task, [file, call], resolved.sig, stored);
  return new ResolvedCall(sig, ret);
}

/**
 * `anySignature`, which `getContextuallyTypedParameterType` assigns to
 * `links.resolvedSignature` of an immediately invoked function expression while it checks the
 * arguments. A type resolution stores what it computes from it:
 * `const a = { k: ((p) => p)(a) }` is `{ k: any }`. `checkExpression` of the call stores
 * nothing, so the expressions above the innermost resolution are checked again later.
 */
function anySignatureWhileArgumentsAreChecked(self: Checker): ResolvedCall {
  "use cold";
  const all = self.stack.all();
  const resolution = lastPositionFrom(0, all.length, i => isResolution(self, all[i]));
  markTaintedFrom(self, resolution !== null ? resolution + 1 : 0);
  noteAnySignature(self);
  return new ResolvedCall(null, TYPE_ID_ANY);
}

export function pushResolvedMeanwhile(self: Checker, file: FileId, call: ExprId, resolved: ResolvedCall, isReport: boolean): void {
  "use inline";
  const at = classOfCall(file, call);
  self.resolvedMeanwhile.push(
    new ResolvedMeanwhile(
      file,
      call,
      resolved,
      /* height */ self.stack.length,
      isReport,
      /* nextOfClass */ self.resolvedMeanwhileOfClass[at],
    ),
  );
  self.resolvedMeanwhileOfClass[at] = self.resolvedMeanwhile.length;
}

export function popResolvedMeanwhile(self: Checker): void {
  "use inline";
  const entry = (self.resolvedMeanwhile.length > 0 ? self.resolvedMeanwhile.pop() : null)!;
  self.resolvedMeanwhileOfClass[classOfCall(entry.file, entry.call)] = entry.nextOfClass;
}

/** Returns the position of the innermost entry of `resolvedMeanwhile` for the call. */
function findResolvedMeanwhile(self: Checker, file: FileId, call: ExprId): usize | null {
  let next: u32 = self.resolvedMeanwhileOfClass[classOfCall(file, call)];
  while (next !== 0) {
    const entry = self.resolvedMeanwhile.room[next - 1];
    if (entry.file === file && entry.call === call) return next - 1;
    next = entry.nextOfClass;
  }
  return null;
}

/** True if `links.resolvedSignature` of `call` is assigned. */
export function isResolvedSignatureAssigned(self: Checker, file: FileId, call: ExprId): boolean {
  "use cold";
  return findResolvedMeanwhile(self, file, call) !== null || self.p.calls.lookUp(self.task, [file, call]) !== undefined;
}

/** `enter` for a resolution of `call`. Returns whether `call` was in progress, or `null` if it's rejected. */
function enterCall(self: Checker, file: FileId, call: ExprId): boolean | null {
  // `resolvingSignature`
  const mayBe = mayBeInFlight(self, { kind: QueryKind.Call, first: file, second: call });
  const inProgressAt = mayBe ? positionInProgress(self, { kind: QueryKind.Call, first: file, second: call }, 0) : null;
  const resolutionStart = self.resolutionStart;
  // There's no re-entrancy guard. A call that a back edge of a loop reaches while it's being
  // resolved is resolved again, any number of times. See `recheckInFlowLoop`. A call
  // that's re-entered through a resolution is also resolved again, because that resolution is
  // the guard.
  if (
    inProgressAt !== null &&
    (self.flowLoopPushedSince(inProgressAt) !== null || firstResolutionFrom(self, inProgressAt) < self.stack.length)
  )
    self.resolutionStart = self.stack.length;
  const entered = enter(self, { kind: QueryKind.Call, first: file, second: call });
  self.resolutionStart = resolutionStart;
  return entered ? inProgressAt !== null : null;
}

function forgetSignatureResolvedWithin(self: Checker, file: FileId, call: ExprId): void {
  if (self.signaturesResolvedWithin.rows.keys.length !== 0) {
    self.signaturesResolvedWithin.delete([file, call]);
    self.signaturesAssignedWithin.delete([file, call]);
  }
}

/**
 * `links.resolvedSignature` of a call in progress that a nested resolution of it has assigned. Every request from then on
 * gets that. `null` if there's none.
 */
function signatureResolvedWithin(self: Checker, file: FileId, call: ExprId): ResolvedCall | null {
  "use cold";
  const known = self.signaturesAssignedWithin.lookUp([file, call]);
  if (known === undefined) return null;
  const sig = known.sig;
  const isAssigned =
    sig !== null
      ? known.ret !== TYPE_ID_SILENT_NEVER
      : !((known.ret as u32) === TYPE_ID_SILENT_NEVER || (known.ret as u32) === TYPE_ID_BLANK);
  if (!isAssigned) return null;
  if (positionInProgress(self, { kind: QueryKind.Call, first: file, second: call }, 0) === null) return null;
  self.task.stopWritingImmediately();
  if (known.sig === null) return known;
  return withKnownSignature(self, file, call, known.sig);
}

/** `checkCallExpression` for a call with the known signature `sig`. */
function withKnownSignature(self: Checker, file: FileId, call: ExprId, sig: SigId | null): ResolvedCall {
  "use cold";
  // `new` on something that isn't a constructor yields `any`.
  const kind = checkerHir(self, file).exprs[call].kind;
  if (kind.kind === ExprKindTag.New) {
    const c = kind.value;
    if (sig !== null) {
      const decl = sigDecl(self, checkerTypes(self).sigOrigin(sig));
      if (decl !== null) {
        const of = decl[0];
        const func = decl[1];
        const kind = checkerHir(self, of).fns[func].kind;
        if (!(kind === FnKind.Constructor || kind === FnKind.ConstructSignature || kind === FnKind.ConstructorType)) {
          const callee = checkerHir(self, file).calls[c].callee;
          const constructed = typeConstructedByFunction(self, file, callee, sig);
          const ret = constructed ?? TYPE_ID_ANY;
          return new ResolvedCall(sig, ret);
        }
      }
    }
  }
  const ret = TYPE_ID_BLANK;
  return withReturnType(self, new ResolvedCall(sig, ret));
}

/**
 * Call before the type is computed of an expression that `checkExpressionInFlowLoop` then checks. Returns false if
 * no loop is being analyzed. Otherwise pop `flowLoopChecks` after that check.
 */
export function beginFlowLoopCheck(self: Checker): boolean {
  const pushedAt = self.flowLoopPushedAt();
  if (pushedAt === null) return false;
  self.flowLoopChecks.push(
    new FlowLoopCheck(pushedAt, self.inferenceContexts.length, /* isWalk */ false, /* calls */ HashMap.default2(OfFileIdAndExprId)),
  );
  return true;
}

/**
 * `getResolvedSignature` stores nothing while `flowLoopStack` isn't empty, and tsgo's `checkExpression` computes the type
 * and reports in one visit. Here `checkExpression` visits the expression after that, so it takes the signatures found by
 * then. Otherwise it resolves each call again, and all the calls around it, for the contextual type of an argument.
 */
function signatureOfFlowLoopCheck(self: Checker, file: FileId, call: ExprId): ResolvedCall | null {
  "use cold";
  if (!(self.flowLoopChecks.length > 0)) return null;
  const check_ = self.flowLoopChecks.room[self.flowLoopChecks.length - 1];
  if (!check_.isWalk || !self.isCheckingInFlowLoop || check_.contexts !== self.inferenceContexts.length) return null;
  const pushedAt = check_.pushedAt;
  const x = check_.calls.lookUp([file, call]);
  if (x === undefined) return null;
  const [resolved, taint] = x;
  if (self.flowLoopPushedAt() !== pushedAt) return null;
  taintFrom(self, taint);
  return resolved;
}

/** Call when `call`'s signature was resolved while a loop is being analyzed. `serial` is `work` when that began. */
function noteSignatureInFlowLoop(self: Checker, file: FileId, call: ExprId, resolved: ResolvedCall, serial: u64): void {
  "use cold";
  const pushedAt = self.flowLoopPushedAt();
  if (self.rejectedAt >= serial || resolved.ret === TYPE_ID_BLANK) return;
  const taint = lowestTaintSince(self, serial);
  const contexts = self.inferenceContexts.length;
  const last = self.flowLoopChecks.length - 1;
  if (self.flowLoopChecks.length > 0) {
    const check_ = self.flowLoopChecks.room[last];
    if (pushedAt === check_.pushedAt && (!check_.isWalk || check_.contexts === contexts)) {
      check_.calls.insert([file, call], [resolved, taint]);
    }
  }
}

export function resolvedSignature(self: Checker, file: FileId, call: ExprId): ResolvedCall {
  if (self.iifeResolving.length !== 0 && self.iifeResolving.all().some(other => other[0] === file && other[1] === call))
    return anySignatureWhileArgumentsAreChecked(self);
  if (self.callsToResolveAfresh !== null) {
    const resolved = reResolveSignature(self, file, call);
    if (resolved !== null) return resolved;
  }
  const sig = self.p.calls.lookUp(self.task, [file, call]);
  if (sig !== undefined) {
    // The signature was assigned in a cycle.
    const ret = self.p.callReturnTypes.get(self.task, [file, call]);
    if (ret === null) return withKnownSignature(self, file, call, sig);
    return new ResolvedCall(sig, ret);
  }
  const at = findResolvedMeanwhile(self, file, call);
  if (at !== null) return self.resolvedMeanwhile.room[at].resolved;
  if (self.signaturesResolvedWithin.rows.keys.length !== 0) {
    const known: ResolvedCall | null = signatureResolvedWithin(self, file, call);
    if (known !== null) return known;
  }
  if (self.flowLoopChecks.length !== 0) {
    const known: ResolvedCall | null = signatureOfFlowLoopCheck(self, file, call);
    if (known !== null) return known;
  }
  const raw = provisional(self, { kind: QueryKind.Call, first: file, second: call });
  if (raw !== null) {
    const known = ResolvedCall.unpack(raw);
    if (known.sig !== null && isCycleBehindResult(self, { kind: QueryKind.Call, first: file, second: call }))
      return withKnownSignature(self, file, call, known.sig);
    return known;
  }
  if (prepareQueryForExpr(self, file, call)) {
    const known = cachedResolvedSignature(self, file, call);
    if (known !== null) return known;
  }
  const resolutionStart = self.resolutionStart;
  const isInProgress = enterCall(self, file, call);
  if (isInProgress === null) return new ResolvedCall(null, TYPE_ID_BLANK);
  // `getResolvedSignature`: "temporarily reset the resolution stack", for a caller that
  // queries something in an argument whose type depends on the call it's an argument of. It's
  // queried again, this time with the call in progress. If that reaches the call as an
  // expression, the call is resolved again, without another reset. Anything that re-enters
  // then is a cycle.
  if (!isInProgress) self.resolutionStart = self.stack.length;
  const serial = self.work;
  if (!isInProgress) {
    const signatureResolvedInCallee: [FileId, ExprId] | null = self.signatureResolvedInCallee;
    let fileId: [FileId, ExprId] | null;
    if (signatureResolvedInCallee !== null && signatureResolvedInCallee[0] === file && signatureResolvedInCallee[1] === call) {
      const old = self.signatureResolvedInCallee;
      self.signatureResolvedInCallee = null;
      fileId = old;
    } else {
      fileId = null;
    }
    if (fileId === null) forgetSignatureResolvedWithin(self, file, call);
  }
  const outerErrors = self.callResolutionErrors;
  self.callResolutionErrors = null as Pinned<Records<Reported>> | null;
  const isReResolved = self.isCallReResolved;
  self.isCallReResolved = isInProgress as boolean;
  const cycles = self.cycles;
  const resolved = resolveSignature(self, file, call);
  // `resolveUntypedCall`
  const isUntypedInCycle = self.cycles !== cycles && resolved.sig === null && resolved.ret === TYPE_ID_ANY;
  self.isCallReResolved = isReResolved;
  const reported = self.callResolutionErrors;
  self.callResolutionErrors = outerErrors;
  self.resolutionStart = resolutionStart;
  pushResolvedMeanwhile(self, file, call, resolved, false);
  const resolved2 = withReturnType(self, resolved);
  popResolvedMeanwhile(self);
  // `getResolvedSignature`: `links.resolvedSignature != c.resolvingSignature`, "this inner
  // resolution sets the resolvedSignature first", and `result = links.resolvedSignature`.
  const assignedWithin: ResolvedCall | null = self.signaturesResolvedWithin.get([file, call]);
  const resolved3 = assignedWithin ?? resolved2;
  if (!isInProgress) {
    // Drop what a resolution inside `reResolveSignature` left behind.
    forgetSignatureResolvedWithin(self, file, call);
    storeErrorsOfNestedResolutions(self, file, call);
  }
  // tsgo stores `links.resolvedSignature` even while `contextualBindingPatterns` is
  // non-empty.
  const left = leave(self, { kind: QueryKind.Call, first: file, second: call });
  if (left instanceof ThrownTaskOpen && !isInProgress && !self.isInFlowLoop()) {
    const isFirst = assignedWithin === null || (reported !== null && reported.length !== 0);
    const assigned: ResolvedCall | null = assignCallInCycle(self, file, call, resolved3, isFirst, reported);
    const raw = resolved3.pack();
    cacheProvisionally(self, { kind: QueryKind.Call, first: file, second: call }, raw);
    if (assigned !== null) return assigned;
  }
  const isTaintedByPatternsOnly = self.contextualBindingPatterns.length !== 0 && self.taints === self.taintsBeforePatterns;
  const result = left as u64 | ThrownTaskOpen;
  const stored2: Stored | null = result instanceof ThrownTaskOpen ? null : result;
  const stored = stored2 ?? (isTaintedByPatternsOnly ? newStored() : null);
  if (stored === null && !isInProgress && self.rejectedAt < serial && reported !== null)
    storeErrorsOfCallInLoop(self, file, call, reported.all());
  if (isInProgress) return keepNestedResolution(self, file, call, resolved3, [left, assignedWithin, serial], reported);
  if (stored !== null && !self.isInFlowLoop()) {
    // A task that sees the call resolved also sees these, because one commit publishes them all.
    if (isUntypedInCycle) {
      const kind = checkerHir(self, file).exprs[call].kind;
      if (kind.kind === ExprKindTag.Call || kind.kind === ExprKindTag.New) {
        const c = kind.value;
        keepAccessOfAny(self, file, checkerHir(self, file).calls[c].callee, stored);
      }
    }
    if (reported !== null) self.p.callDiagnostics.insert(self.task, [file, call], reported, stored);
    return cacheCall(self, file, call, resolved3, stored);
  }
  if (reported !== null && self.isInFlowLoop()) {
    // `len(c.flowLoopStack) != 0`: the signature isn't stored, and the errors that
    // `resolveCall` reported from the temporary types stay.
    if (reported.length !== 0) noteReported(self);
    self.reported.add(reported.all());
  }
  if (self.flowLoopChecks.length !== 0) noteSignatureInFlowLoop(self, file, call, resolved3, serial);
  return resolved3;
}

function storeErrorsOfNestedResolutions(self: Checker, file: FileId, call: ExprId): void {
  const all = self.errorsOfNestedResolutions;
  const reporteds = all.all();
  const at = positionFrom(0, reporteds.length, i => {
    const r = reporteds[i];
    return r[0] === file && r[1] === call;
  });
  if (at !== null) {
    const reported = all.swapRemove(at)[2];
    self.p.diagnosticsOfReResolvedCalls.insert(self.task, [file, call], reported, newStored());
  }
}

/**
 * `resolvedSignature` for one of `callsToResolveAfresh`, run once for each. What's stored and what was
 * reported for the call stay unchanged. Returns `null` if `call` isn't one of them, or if it's requested while
 * it's being resolved this way. Then the stored result is used.
 */
function reResolveSignature(self: Checker, file: FileId, call: ExprId): ResolvedCall | null {
  "use cold";
  const callsToResolveAfresh = self.callsToResolveAfresh;
  if (callsToResolveAfresh === null) return null;
  const [of, start, end] = callsToResolveAfresh;
  if (of !== file) return null;
  const pos = checkerHir(self, file).exprs[call].pos;
  if (!(pos >= start && pos < end)) return null;
  const all = self.callsResolvedAfresh.all();
  let found: [u32, ResolvedCall | null] | null = null;
  for (const item of all) {
    if (item[0] === call) {
      found = item;
      break;
    }
  }
  if (found !== null) {
    const known = found[1];
    return known;
  }
  const resolutionStart = self.resolutionStart;
  if (!enter(self, { kind: QueryKind.Call, first: file, second: call })) return null;
  const at = self.callsResolvedAfresh.length;
  self.callsResolvedAfresh.push([call, null]);
  self.resolutionStart = self.stack.length;
  const outerErrors = self.callResolutionErrors;
  self.callResolutionErrors = null as Pinned<Records<Reported>> | null;
  const resolved = resolveSignature(self, file, call);
  self.callResolutionErrors = outerErrors;
  self.resolutionStart = resolutionStart;
  pushResolvedMeanwhile(self, file, call, resolved, false);
  const resolved2 = withReturnType(self, resolved);
  popResolvedMeanwhile(self);
  leave(self, { kind: QueryKind.Call, first: file, second: call });
  storeErrorsOfNestedResolutions(self, file, call);
  self.callsResolvedAfresh.room[at] = [self.callsResolvedAfresh.room[at][0], resolved2];
  return resolved2;
}

function effectiveArgs(self: Checker, file: FileId, args: IdList<ExprId>): Vec<Arg> {
  "use inline";
  const out = pinned(new Vec<Arg>(224));
  addEffectiveArgs(self, file, args, out);
  return out.moved();
}

function addEffectiveArgs(self: Checker, file: FileId, args: IdList<ExprId>, out: Pinned<Vec<Arg>>): void {
  const hir = checkerHir(self, file);
  const range = args.range();
  const all = hir.ids;
  const [from, to] = range;
  for (let i = from; i < to; i++) {
    const a = exprIdFrom(all[i]);
    const kind = hir.exprs[a].kind;
    if (kind.kind === ExprKindTag.Spread) {
      const inner = kind.value;
      eachSpreadArg(self, file, a, inner, arg => {
        out.push(arg);
      });
    } else {
      out.push({ kind: ArgKind.Expr, value: a });
    }
  }
}

/** Calls `push` with what the argument `a` expands to: itself, or the elements it spreads. */
export function eachEffectiveArg(self: Checker, file: FileId, a: ExprId, push: (a: Arg) => void): void {
  const kind = checkerHir(self, file).exprs[a].kind;
  if (kind.kind === ExprKindTag.Spread) {
    const inner = kind.value;
    eachSpreadArg(self, file, a, inner, push);
    return;
  }
  push({ kind: ArgKind.Expr, value: a });
}

function eachSpreadArg(self: Checker, file: FileId, a: ExprId, inner: ExprId, push: (a: Arg) => void): void {
  const ty = typeOfExpr(self, file, inner);
  const tyData = data(self, ty);
  if (tyData.it.kind === TypeDataKind.Tuple) {
    const flags = tyData.it.flags;
    // `getEffectiveCallArguments`: a `...T` in it is a spread of `T`, a `...X[]` one of `X[]`.
    const all = typeArguments(self, ty);
    const count = Math.min(all.length, flags.length);
    for (let i = 0; i < count; i++) {
      const e = all[i];
      const f = flags[i];
      if (f.and(ELEM_FLAGS_VARIADIC).equals(ELEM_FLAGS_VARIADIC)) {
        const element = indexedAccess(self, e, TYPE_ID_NUMBER);
        push({ kind: ArgKind.Spread, first: element, second: e, third: elemFlagsLabeledDeclaration(f), part3: a });
      } else if (f.and(ELEM_FLAGS_REST).equals(ELEM_FLAGS_REST)) {
        push({ kind: ArgKind.Spread, first: e, second: arrayOf(self, e), third: elemFlagsLabeledDeclaration(f), part3: a });
      } else {
        push({ kind: ArgKind.Type, first: e, second: elemFlagsLabeledDeclaration(f), third: a });
      }
    }
    return;
  }
  // `checkIteratedTypeOrElementType`: a type that isn't iterable is an error, and
  // yields `any`. The error isn't reported for a type the operand is only assumed to
  // have.
  const element = iteratedTypeOfSpread(self, ty);
  push({ kind: ArgKind.SpreadElement, first: element, second: ty, third: inner, part3: a });
}

/**
 * The part of `getContextuallyTypedParameterType` for an immediately invoked function
 * expression, whose parameters are typed from its arguments. Returns `null` if `func` isn't
 * one, and `Some(None)` if it is but the arguments determine nothing for this parameter.
 */
export function iifeParamType(self: Checker, file: FileId, func: FnId, index: usize): TypeId | null | undefined {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const owner = bound.fns[func].owner;
  if (owner.kind !== FnOwnerKind.Expr) return undefined;
  const e = owner.value;
  const parentOfExpr = bound.parentOfExpr(e);
  if (parentOfExpr.kind !== ParentKind.Expr) return undefined;
  const parent = parentOfExpr.value;
  const kind = hir.exprs[parent].kind;
  let call: u32;
  let c: u32;
  if (kind.kind === ExprKindTag.Call && hir.calls[kind.value].callee === e) {
    const c2 = kind.value;
    call = parent;
    c = c2;
  } else if (kind.kind === ExprKindTag.Binary && kind.left === e) {
    const right = kind.right;
    const copiedFactory = fileInCopiedFactoryOf(hir, parent);
    if (copiedFactory === null) return undefined;
    call = right;
    c = copiedFactory.call;
  } else {
    return undefined;
  }
  return iifeParamTypeFromArgs(self, file, func, index, call, hir.calls[c].args);
}

/** What the call behind `copy` returns, if it enters the copy. */
export function typeCreatedByCopiedFactory(self: Checker, file: FileId, sequence: ExprId, copy_: TypeId): TypeId | null {
  const hir = checkerHir(self, file);
  // A type that the file declares goes before what a copy without types returns.
  if (!hir.isJs || fileInCopiedFactoryOf(hir, sequence) === null) return null;
  const all = listDeref<SigId>(signatures(self, copy_, false));
  if (all.length !== 1) return null;
  const signature = all[0];
  return sigReturn(self, signature);
}

function iifeParamTypeFromArgs(self: Checker, file: FileId, func: FnId, index: usize, call: ExprId, args: IdList<ExprId>): TypeId | null {
  const hir = checkerHir(self, file);
  const fileArgs = pinned(effectiveArgs(self, file, args));
  const own = hir.params[hir.fns[func].params.at(index)];
  // `slices.Index(fn.Parameters(), parameter)`, where `this` comes first. It isn't subtracted
  // here.
  const index2 = index + bitOf(paramIdIsSome(hir.fns[func].thisParam));
  // This doesn't run under `anySignature`, so a request for the call resolves it again.
  // `assignParameterType` doesn't push a type resolution, and the arguments are checked with
  // `checkExpression`, so the parameter's resolutions don't hide any loop from them.
  if ((own.flags & FLAGS_REST) !== 0)
    return withFlowLoopsVisible(self, c => spreadArgumentType(c, file, fileArgs.all(), index2, TYPE_ID_ANY, null, 0));
  const arg = index2 < fileArgs.length ? fileArgs.room[index2] : null;
  if (arg !== null && arg.kind === ArgKind.Expr) {
    const a = arg.value;
    // `links.resolvedSignature = c.anySignature`: the contextual type of the argument is
    // what is being computed.
    self.iifeResolving.push([file, call]);
    const ty = withFlowLoopsVisible(self, c => typeOfExpr(c, file, a));
    if (self.iifeResolving.length > 0) self.iifeResolving.pop();
    return widenLiteral(self, ty);
  }
  if (arg !== null && (arg.kind === ArgKind.Type || arg.kind === ArgKind.Spread || arg.kind === ArgKind.SpreadElement)) return arg.first;
  if (arg === null && exprIdIsSome(own.default_)) return null;
  return undefinedWidening(self);
}

/**
 * Call where a resolution of `call` ends that another one encloses. A call that's requested while it's being resolved is
 * resolved again, and `resolveCall` reports its errors in the state at that time.
 */
function keepNestedResolution(
  self: Checker,
  file: FileId,
  call: ExprId,
  resolved: ResolvedCall,
  given: [Stored | ThrownTaskOpen, ResolvedCall | null, u64],
  reported: Pinned<Records<Reported>> | null,
): ResolvedCall {
  "use cold";
  const left = given[0];
  const assignedWithin = given[1];
  const serial = given[2];
  if (reported !== null && self.rejectedAt < serial) {
    const all = self.errorsOfNestedResolutions;
    const reporteds = all.all();
    let found: One<[u32, u32, Pinned<Records<Reported>>]> | null = null;
    for (let i = 0; i < reporteds.length; i++) {
      if (reporteds[i][0] === file && reporteds[i][1] === call) {
        found = oneOf<[u32, u32, Pinned<Records<Reported>>]>(reporteds, i);
        break;
      }
    }
    const result: One<[u32, u32, Pinned<Records<Reported>>]> | null = found;
    if (result !== null) {
      const known = result[0][2];
      for (const item of reported.all()) {
        if (!anyFrom(0, known.length, i => known.room[i].equals(item))) known.push(item);
      }
    } else {
      all.push([file, call, reported]);
    }
  }
  // The enclosing resolution takes the result from `Program.calls` or, if it depends on
  // a frame in progress, from `signaturesResolvedWithin`. It doesn't take a result that
  // was cut short by a rejected query.
  if (!(left instanceof ThrownTaskOpen) && !self.isInFlowLoop()) return cacheCall(self, file, call, resolved, left);
  if (left instanceof ThrownTaskOpen && self.rejectedAt < serial && !self.isInFlowLoop() && self.eager.length <= self.loopValues.length) {
    self.signaturesAssignedWithin.findOrInsert([file, call], resolved);
  }
  const isCut = resolved.sig === null && resolved.ret === TYPE_ID_BLANK && self.eager.length > self.loopValues.length;
  if (left instanceof ThrownTaskOpen && !isCut && assignedWithin === null && self.rejectedAt < serial && !self.isInFlowLoop()) {
    self.signaturesResolvedWithin.findOrInsert([file, call], resolved);
  }
  return resolved;
}

/**
 * `callIsIncomplete`: the tagged template is unterminated, or the `)` of the call is missing.
 * `closePos` is the position where the parser expected the `)`. The default library's source
 * text isn't available.
 */
function isCallIncomplete(self: Checker, file: FileId, call: ExprId, node: CallLike): boolean {
  if (node.kind !== CallLikeKind.Call) return false;
  const id = node.value;
  const hir = checkerHir(self, file);
  const closePos = hir.calls[id].closePos;
  if (hir.exprs[call].kind.kind === ExprKindTag.TaggedTemplate) return closePos === INCOMPLETE_TEMPLATE;
  if (!(closePos !== 0xffffffff && cowDeref_U8s(hir.text).length !== 0)) return false;
  const all = cowDeref_U8s(hir.text);
  return !(closePos < all.length && all[closePos] === ch(")"));
}

/** `hasCorrectArity` */
function hasCorrectArity(self: Checker, s: Pinned<CallState>, sig: SigId, params: List<SigParam>): boolean {
  const { file, call, node } = s;
  const args = s.args;
  // The attributes are a single argument, regardless of the component's other parameters.
  if (node.kind === CallLikeKind.Jsx) return true;
  const callLike = node as CallLike;
  const actual =
    callLike.kind === CallLikeKind.Decorator ? decoratorArgumentCount(self, file, callLike.value, listDeref(params)) : args.length;
  const spread = positionFrom(0, args.length, i => argIsSpread(args[i]));
  const isIncomplete = (c: Checker): boolean => isCallIncomplete(c, file, call, node);
  const isOpen = params.kind === ListKind.Own;
  return hasCorrectArityForCount(self, sig, listDeref(params), isOpen, actual, spread, isIncomplete);
}

/** In a loop the signature of a call isn't stored, but the errors of one in a cycle are reported. */
function storeErrorsOfCallInLoop(self: Checker, file: FileId, call: ExprId, reported: Lasting<Reported[]>): void {
  "use cold";
  const all = self.p.diagnosticsOfReResolvedCalls;
  if (
    reported.length !== 0 &&
    self.eager.length <= self.loopValues.length &&
    self.isInFlowLoop() &&
    all.get(self.task, [file, call]) === null
  ) {
    all.insert(
      self.task,
      [file, call],
      recordsOver<Reported>(recordsMade<Reported>(reported.length, i => pinned(reported[i].clone()))),
      newStored(),
    );
  }
}

/**
 * `cacheCall`, for a call that `leave` has returned `Err` for. `links.resolvedSignature` is assigned in a cycle as well. The
 * return type isn't part of it.
 */
function assignCallInCycle(
  self: Checker,
  file: FileId,
  call: ExprId,
  resolved: ResolvedCall,
  isFirst: boolean,
  reported: Pinned<Records<Reported>> | null,
): ResolvedCall | null {
  "use cold";
  if (self.isInFlowLoop()) return null;
  const hasFailed = reported !== null && reported.length !== 0;
  const resolvedSig = resolved.sig;
  const isAssigned =
    resolvedSig !== null
      ? resolved.ret !== TYPE_ID_SILENT_NEVER &&
        (isFirst || !hasContextSensitiveArgumentWithin(self, file, call)) &&
        (hasFailed || !hasContextSensitiveArgument(self, file, call))
      : !((resolved.ret as u32) === TYPE_ID_SILENT_NEVER || (resolved.ret as u32) === TYPE_ID_BLANK);
  if (!isAssigned) return null;
  const stored: Stored | null = storedInCycle(self);
  if (stored === null) return null;
  if (reported !== null)
    self.p.callDiagnostics.insert(
      self.task,
      [file, call],
      recordsOver<Reported>(recordsMade<Reported>(reported.length, i => pinned(reported.room[i].clone()))),
      stored,
    );
  const sig = self.p.calls.insert(self.task, [file, call], resolved.sig, stored);
  if (sig === null) self.p.callReturnTypes.insert(self.task, [file, call], resolved.ret, stored);
  keepAccessesOfAny(self, file, call, stored);
  return new ResolvedCall(sig, resolved.ret);
}

/** See `Program.accessesOfAnyInCycles`. */
function keepAccessesOfAny(self: Checker, file: FileId, call: ExprId, stored: Stored): void {
  const hir = checkerHir(self, file);
  const kind = hir.exprs[call].kind;
  if (!(kind.kind === ExprKindTag.Call || kind.kind === ExprKindTag.New)) return;
  const c = kind.value;
  const callee = hir.calls[c].callee;
  const range = hir.calls[c].args.range();
  const all = hir.ids;
  const from = range[0];
  const to = range[1];
  const all2: Lasting<u32[]> = [callee];
  {
    for (let i = from; i < to; i++) {
      const e = exprIdFrom(all[i]);
      const kind = hir.exprs[e].kind;
      const isAccess =
        kind.kind === ExprKindTag.Dot || kind.kind === ExprKindTag.Index || (kind.kind === ExprKindTag.Ident && e === callee);
      if (isAccess) {
        const equalsCheckQuery2 = self.provisional.lookUp({ kind: QueryKind.Expr, first: file, second: e });
        if (equalsCheckQuery2 !== undefined && equalsCheckQuery2.raw === u64(TYPE_ID_ANY)) keepAccessOfAny(self, file, e, stored);
      }
    }
    for (const e of all2) {
      const kind = hir.exprs[e].kind as ExprKind;
      const isAccess =
        kind.kind === ExprKindTag.Dot || kind.kind === ExprKindTag.Index || (kind.kind === ExprKindTag.Ident && e === callee);
      if (isAccess) {
        const equalsCheckQuery2 = self.provisional.lookUp({ kind: QueryKind.Expr, first: file, second: e });
        if (equalsCheckQuery2 !== undefined && equalsCheckQuery2.raw === u64(TYPE_ID_ANY)) keepAccessOfAny(self, file, e, stored);
      }
    }
  }
}

/**
 * `hasCorrectArity` for a call with `actual` arguments. `spread` is the index of the first
 * spread argument. `isOpen` means `sigParams` couldn't store `params`, so a cycle through a
 * parameter's type has to be found where tsgo requests that type. `isIncomplete` computes
 * `callIsIncomplete`.
 */
function hasCorrectArityForCount(
  self: Checker,
  sig: SigId,
  params: Lasting<SigParam[]>,
  isOpen: boolean,
  actual: usize,
  spread: usize | null,
  isIncomplete: (a: Checker) => boolean,
): boolean {
  // Which parameters accept `void` only matters if a required one is omitted. That
  // `getMinArgumentCount` requests their types only matters for `getTypeOfParameter` of a
  // pattern, for a type that `params` lacks, and if `isOpen`.
  const rest = params.length > 0 && params[params.length - 1].rest ? params[params.length - 1] : null;
  if (
    !isOpen &&
    spread === null &&
    !(rest !== null && isTuple(self, rest.ty)) &&
    !params.some(x => x.isNamedByPattern() || (x.ty === TYPE_ID_BLANK && !x.optional))
  ) {
    if (actual > params.length) return rest !== null;
    if (
      allFrom(actual, params.length, i => {
        const p = params[i];
        return p.optional || (p.rest && !p.isRequiredRest);
      }) ||
      isIncomplete(self)
    ) {
      return true;
    }
  }
  const count = parameterCount(self, params);
  const isKnown = knownMinArgumentCount(self, sig) !== null;
  const least = minArgumentCountFor(self, sig, params);
  if (isOpen && !isKnown) {
    // `getParameterCount`, then `getMinArgumentCount`: from the last required parameter
    // down to one that doesn't accept `void`.
    const required = subarray(params, 0, minArgs(params));
    const from = Math.max(least - 1, 0);
    const all: Lasting<SigParam[]> = rest !== null ? [rest] : [];
    for (const param of all) requestTypeOfParameter(self, param);
    for (let i = required.length - 1; i >= from; i--) {
      const param = required[i];
      requestTypeOfParameter(self, param);
    }
  }
  const hasRest = hasEffectiveRestParameter(self, params);
  // The spread argument comes after all required parameters, and either reaches a rest
  // parameter or at least starts within the parameter list.
  if (spread !== null) return spread >= least && (hasRest || spread < count);
  if (actual > count && !hasRest) return false;
  if (isIncomplete(self)) return true;
  // `acceptsVoid`: only a parameter that accepts `void` may be omitted. That can't be
  // determined for a parameter whose type isn't known.
  for (let i = actual; i < least; i++) {
    if (isOpen && i < params.length) {
      const param = params[i];
      requestTypeOfParameter(self, param);
    }
    const ty = paramTypeAskedAt(self, sig, params, i);
    if (ty === null) return false;
    if (!someType(self, ty, (given, m) => m === TYPE_ID_VOID || m === TYPE_ID_BLANK)) return false;
  }
  return true;
}

function resolveSignature(self: Checker, file: FileId, call: ExprId): ResolvedCall {
  const hir = checkerHir(self, file);
  const kind = hir.exprs[call].kind;
  if (kind.kind === ExprKindTag.Jsx) return resolveJsxOpeningLikeElement(self, file, call, kind.value);
  // `resolveTaggedTemplateExpression`: a call whose first argument is the pieces of text.
  const kind2 = hir.exprs[call].kind;
  if (kind2.kind === ExprKindTag.TaggedTemplate) {
    const c = kind2.value;
    const call2 = hir.calls[c];
    const { callee: tag, args: exprs, typeArgs } = call2;
    const callee = typeOfExpr(self, file, tag);
    const apparent = apparentType(self, callee);
    if (isErrorType(self, apparent)) return resolveErrorCall(self, file, exprs);
    if (callee === TYPE_ID_BLANK) {
      const base = resolveUntypedCall(self, file, exprs);
      return new ResolvedCall(base.sig, callee);
    }
    const sigs = signatures(self, callee, false);
    if (listDeref<SigId>(sigs).length === 0) {
      const constructs = listDeref<SigId>(signatures(self, callee, true)).length;
      if (isUntypedFunctionCall(self, callee, apparent, 0, constructs)) return resolveUntypedCall(self, file, exprs);
      // `invocationError`
      resolveByPrinting(self, apparent);
      return resolveErrorCall(self, file, exprs);
    }
    const typeArgs2 = fileInListAt(hir, typeArgs);
    precheckTypeNodes(self, file, typeArgs2);
    const typeArgs3 = pinned(typesFromNodes(self, file, typeArgs2));
    const node: CallLike = { kind: CallLikeKind.Call, value: c };
    const args = pinned(effectiveCallArguments(self, file, call, node));
    const thisArg = thisArgumentOfCall(self, file, call, node);
    return resolveCall(self, file, call, node, listDeref<SigId>(sigs), typeArgs3.all(), args.all(), thisArg, ExpectsReturn.Yes, null);
  }
  const kind3 = hir.exprs[call].kind;
  if (kind3.kind === ExprKindTag.Binary && kind3.op === BinOp.Instanceof) {
    return resolveInstanceofExpression(self, file, call, kind3.left, kind3.right);
  }
  const kind4 = hir.exprs[call].kind;
  let id: u32;
  let isNew: boolean;
  if (kind4.kind === ExprKindTag.Call) {
    id = kind4.value;
    isNew = false;
  } else if (kind4.kind === ExprKindTag.New) {
    id = kind4.value;
    isNew = true;
  } else {
    return new ResolvedCall(null, TYPE_ID_BLANK);
  }
  // `checkCallExpression`: if the callee is `super` the expression has type `void`, whatever
  // it resolves to. `super` only represents the base class's constructors as a callee. The
  // `super` of `new super()` is the same as in `super.x`.
  if (hir.exprs[hir.calls[id].callee].kind.kind === ExprKindTag.Super) {
    const resolved = isNew ? resolveCallOrNew(self, file, call, id, true) : resolveSuperCall(self, file, call, id);
    return new ResolvedCall(resolved.sig, TYPE_ID_VOID);
  }
  return resolveCallOrNew(self, file, call, id, isNew);
}

function keepAccessOfAny(self: Checker, file: FileId, access: ExprId, stored: Stored): void {
  const p = self.p;
  p.hasAccessesOfAnyInCyclesAt[0] = true;
  p.accessesOfAnyInCycles.insert(self.task, [file, access], true, stored);
}

/**
 * What `assignContextualParameterTypes` assigns in a cycle isn't stored, so the next resolution of such a call assigns it
 * again, unless it has failed.
 */
function hasContextSensitiveArgument(self: Checker, file: FileId, call: ExprId): boolean {
  "use cold";
  const hir = checkerHir(self, file);
  const kind = hir.exprs[call].kind;
  if (kind.kind === ExprKindTag.Call || kind.kind === ExprKindTag.New) {
    const c = kind.value;
    const range = hir.calls[c].args.range();
    const all = hir.ids;
    const from = range[0];
    const to = range[1];
    return anyFrom(from, to, i => isContextSensitive(self, file, exprIdFrom(all[i])));
  }
  return true;
}

/** The same for the calls among the arguments. */
function hasContextSensitiveArgumentWithin(self: Checker, file: FileId, call: ExprId): boolean {
  "use cold";
  const hir = checkerHir(self, file);
  const kind = hir.exprs[call].kind;
  if (kind.kind === ExprKindTag.Call || kind.kind === ExprKindTag.New) {
    const c = kind.value;
    const range = hir.calls[c].args.range();
    const all = hir.ids;
    const from = range[0];
    const to = range[1];
    let found: boolean = false;
    for (let i = from; i < to; i++) {
      const a = exprIdFrom(all[i]);
      const holds =
        isContextSensitive(self, file, a) ||
        holdsFor(
          hir.exprs[a].kind as ExprKind,
          kind => (kind.kind === ExprKindTag.Call || kind.kind === ExprKindTag.New) && hasContextSensitiveArgumentWithin(self, file, a),
        );
      if (holds) {
        found = true;
        break;
      }
    }
    return found;
  }
  return true;
}

/**
 * False if an error is all that the arguments of a call can add to its resolution, and nobody reports it. Lowering
 * reports none. But if `file` hasn't been checked yet, its check finds the resolved call and doesn't check the
 * arguments itself.
 */
function needsArgumentCheck(self: Checker, file: FileId): boolean {
  "use inline";
  return !self.answersLowering || (self.task.file !== file && self.p.isCheckPending(file));
}

/**
 * `resolveUntypedCall`: the arguments have no contextual type, and they are checked anyway.
 * Anything there that re-enters a resolution in progress is a cycle. The result is
 * `anySignature`.
 */
function resolveUntypedCall(self: Checker, file: FileId, args: IdList<ExprId>): ResolvedCall {
  if (!needsArgumentCheck(self, file)) return new ResolvedCall(null, TYPE_ID_ANY);
  // `getResolvedSignature` resets `resolutionStart` only the first time. When the call is
  // resolved again, the arguments are already being checked, and they're checked again,
  // uncached (`checkExpression`), with no re-entrancy guard.
  const outer = self.resolutionStart !== self.stack.length ? beginRecheck(self) : null;
  const range = args.range();
  const all = checkerHir(self, file).ids;
  const [from, to] = range;
  for (let i = from; i < to; i++) {
    const arg = exprIdFrom(all[i]);
    const ty = typeOfExpr(self, file, arg);
    // `checkSpreadExpression`
    const kind = checkerHir(self, file).exprs[arg].kind;
    if (kind.kind === ExprKindTag.Spread) {
      const operand = kind.value;
      checkIteratedTypeOfSpreadElement(self, file, ty, operand);
    }
  }
  if (outer !== null) endRecheck(self, outer);
  return new ResolvedCall(null, TYPE_ID_ANY);
}

/**
 * `resolveErrorCall`: same, but the result is `unknownSignature`, which returns the error
 * type.
 */
function resolveErrorCall(self: Checker, file: FileId, args: IdList<ExprId>): ResolvedCall {
  "use inline";
  const base = resolveUntypedCall(self, file, args);
  return new ResolvedCall(base.sig, TYPE_ID_ERROR);
}

/**
 * `resolveCallExpression` for `super(..)`: the callee is one of the constructors of the base
 * class, instantiated with the type arguments of the `extends` clause.
 */
function resolveSuperCall(self: Checker, file: FileId, call: ExprId, id: CallId): ResolvedCall {
  const hir = checkerHir(self, file);
  const call2 = hir.calls[id];
  const { callee, args } = call2;
  // `IsTypeAny`, which the error type of a misplaced `super` is too.
  const superType = typeOfExpr(self, file, callee);
  if (isAny(self, superType)) return resolveUntypedCall(self, file, args);
  const class_ = hir.classOf(hir.getContainingClass(hir.node<ExprId>(call, exprIdToNode)));
  if (classIdIsNone(class_) || exprIdIsNone(hir.classes[class_].extends_)) return resolveUntypedCall(self, file, args);
  const class2 = classSym(self, file, class_);
  const sigs = pinned(superConstructorSigs(self, class2));
  // `resolveCall` returns `unknownSignature` before `getEffectiveCallArguments`.
  if (sigs.length === 0) return new ResolvedCall(null, TYPE_ID_ERROR);
  const fileArgs = pinned(effectiveArgs(self, file, args));
  return resolveCall(
    self,
    file,
    call,
    { kind: CallLikeKind.Call, value: id },
    sigs.all(),
    [],
    fileArgs.all(),
    null,
    ExpectsReturn.Yes,
    null,
  );
}

/** `resolveCallExpression`, `resolveNewExpression` */
function resolveCallOrNew(self: Checker, file: FileId, call: ExprId, id: CallId, isNew: boolean): ResolvedCall {
  const hir = checkerHir(self, file);
  const data = hir.calls[id];
  const isReResolved = self.isCallReResolved;
  // `getOptionalExpressionType`
  const callee = chainReceiver(self, file, data.callee, data.chain)[0];
  // `checkCall` reports it for the type that the callee has in the end.
  let callee2: TypeId;
  if (isReResolved) {
    const since = self.reported.length;
    const fileCallee = checkNonNullCallee(self, file, data.callee, callee, isNew);
    const reported = pinned(takeReportedFrom(self, since));
    if (reported.length !== 0) {
      if (self.callResolutionErrors === null) self.callResolutionErrors = new Records<Reported>();
      self.callResolutionErrors.add(reported.all());
    }
    callee2 = fileCallee;
  } else {
    callee2 = self.nonNullType(callee);
  }
  // `silentNeverSignature`
  if (callee2 === TYPE_ID_SILENT_NEVER) return new ResolvedCall(null, callee2);
  const apparent = apparentType(self, callee2);
  if (isErrorType(self, apparent)) return resolveErrorCall(self, file, data.args);
  // `isUntypedFunctionCall`, and `IsTypeAny(expressionType)` in `resolveNewExpression`.
  if (isAny(self, callee2) || (isNew && hasAnyFlag(self, apparent))) {
    const again: [FileId, ExprId] | null = isReResolved && callee2 !== TYPE_ID_BLANK ? [file, call] : null;
    const outer = self.untypedCallResolvedAgain;
    self.untypedCallResolvedAgain = again;
    const resolved = resolveUntypedCall(self, file, data.args);
    self.untypedCallResolvedAgain = outer;
    return new ResolvedCall(resolved.sig, callee2 === TYPE_ID_BLANK ? callee2 : TYPE_ID_ANY);
  }
  const inPlace = self.membersInPlaceHits;
  let sigs = signatures(self, callee2, isNew);
  // A class that may not be constructed from here is an error.
  const holds =
    isNew &&
    listDeref<SigId>(sigs).length !== 0 &&
    (inaccessibleConstructor(self, file, call, listDeref<SigId>(sigs)[0]) !== null || hasAbstractConstructSignature(self, callee2));
  if (holds) return resolveErrorCall(self, file, data.args);
  // `new` on a type that has only call signatures is resolved as a call.
  const isCallByNew = isNew && listDeref<SigId>(sigs).length === 0;
  if (isCallByNew) sigs = signatures(self, callee2, false);
  if (listDeref<SigId>(sigs).length === 0) {
    let isUntyped2 = !isNew;
    if (isUntyped2) {
      const constructs = listDeref<SigId>(signatures(self, callee2, true)).length;
      isUntyped2 = isUntypedFunctionCall(self, callee2, apparent, 0, constructs);
    }
    if (isUntyped2) return resolveUntypedCall(self, file, data.args);
    if (self.membersInPlaceHits !== inPlace || self.declaredIndexInfosInProgress.length !== 0)
      self.p.callsBeforeSignatures.insert(self.task, [file, call], true, newStored());
    // `invocationError`
    resolveByPrinting(self, apparent);
    return resolveErrorCall(self, file, data.args);
  }
  let typeArgs: Pinned<Vec<TypeId>>;
  if (listAtIsEmpty(data.typeArgs)) {
    typeArgs = new Vec<u32>();
  } else {
    const typeArgs2 = fileInListAt(hir, data.typeArgs);
    if (hir.exprs[data.callee].kind.kind !== ExprKindTag.Super) precheckTypeNodes(self, file, typeArgs2);
    typeArgs = typesFromNodes(self, file, typeArgs2);
  }
  const args = pinned(new Vec<Arg>(224));
  addEffectiveArgs(self, file, data.args, args);
  const node: CallLike = { kind: CallLikeKind.Call, value: id };
  const thisArg = thisArgumentOfCall(self, file, call, node);
  // `resolveNewExpression` reads the return type of a call signature invoked with `new` only without `noImplicitAny` (2350).
  const expectsReturn = isCallByNew && moduleOptions(self, file).noImplicitAny ? ExpectsReturn.No : ExpectsReturn.Yes;
  const resolved = resolveCall(self, file, call, node, listDeref<SigId>(sigs), typeArgs.all(), args.all(), thisArg, expectsReturn, null);
  // `checkCallExpression`: `new` on something that isn't a constructor yields `any`.
  if (isCallByNew) {
    const constructed = typeConstructedByFunction(self, file, data.callee, resolved.sig);
    return new ResolvedCall(resolved.sig, constructed ?? TYPE_ID_ANY);
  }
  return resolved;
}

/** `resolveInstanceofExpression` */
function resolveInstanceofExpression(self: Checker, file: FileId, call: ExprId, left: ExprId, right: ExprId): ResolvedCall {
  const anySignature = new ResolvedCall(null, TYPE_ID_ANY);
  // `checkBinaryLikeExpression` has checked both operands, without a contextual type.
  typeOfExpr(self, file, left);
  const rightType = typeOfExpr(self, file, right);
  if (isAny(self, rightType)) return anySignature;
  // `resolveErrorCall`
  const unknownSignature = new ResolvedCall(null, TYPE_ID_ERROR);
  const method = symbolHasInstanceMethodOfObjectType(self, rightType);
  if (method === null) {
    const function_ = globalRef(self, KNOWN_Function, []);
    if (
      listDeref<SigId>(signatures(self, rightType, false)).length !== 0 ||
      listDeref<SigId>(signatures(self, rightType, true)).length !== 0 ||
      isSubtype(self, rightType, function_)
    )
      return anySignature;
    const since = self.reported.length;
    error<Node>(self, file, checkerHir(self, file).child(right), 2359, [], nodeToNode);
    const reported = pinned(takeReportedFrom(self, since));
    if (self.callResolutionErrors === null) self.callResolutionErrors = new Records<Reported>();
    self.callResolutionErrors.add(reported.all());
    return unknownSignature;
  }
  const apparent = apparentType(self, method);
  if (isErrorType(self, apparent)) return unknownSignature;
  const sigs = signatures(self, apparent, false);
  const constructs = listDeref<SigId>(signatures(self, apparent, true)).length;
  if (listDeref<SigId>(sigs).length === 0 || isUntypedFunctionCall(self, method, apparent, listDeref<SigId>(sigs).length, constructs))
    return anySignature;
  const node: CallLike = { kind: CallLikeKind.InstanceOf, left, right };
  const args = pinned(effectiveCallArguments(self, file, call, node));
  return resolveCall(self, file, call, node, listDeref<SigId>(sigs), [], args.all(), right, ExpectsReturn.Yes, 2860);
}

/** `getSymbolHasInstanceMethodOfObjectType` */
export function symbolHasInstanceMethodOfObjectType(self: Checker, ty: TypeId): TypeId | null {
  const name = atoms(self).symbolName(letters("hasInstance"));
  // `getPropertyOfType`: an index signature isn't a property.
  const methods = pinned(new Vec<u32>());
  for (const part of parts(self, ty)) {
    if (!isAssignable(self, part, TYPE_ID_OBJECT)) return null;
    const apparent = apparentType(self, part);
    for (const member of parts(self, apparent)) {
      const members2 = checkerMembers(self, member);
      if (members2 === null) return null;
      const property = propertyInType(self, member, members2, name);
      if (property === null) return null;
      const [prop, mapper] = property;
      methods.push(typeOfProp(self, prop, mapper));
    }
  }
  const method = checkerUnion(self, methods.all());
  return listDeref<SigId>(signatures(self, method, false)).length !== 0 ? method : null;
}

/**
 * `someSignature(constructSignatures, abstract)`: the signature synthesized for a union is
 * abstract if any member's is.
 */
export function hasAbstractConstructSignature(self: Checker, ty: TypeId): boolean {
  const ty2 = apparentType(self, ty);
  const data2 = data(self, ty2);
  if (data2.it.kind === TypeDataKind.Union) {
    const parts = data2.it.value;
    return parts.some(x => hasAbstractConstructSignature(self, x));
  }
  return listDeref<SigId>(signatures(self, ty2, true)).some(x => isAbstractSignature(self, x));
}

/** `getQuickTypeOfExpression` for `new`, regardless of errors in the call. */
export function quickTypeOfNew(self: Checker, file: FileId, e: ExprId): TypeId | null {
  const kind = checkerHir(self, file).exprs[e].kind;
  if (kind.kind !== ExprKindTag.New) return null;
  const c = kind.value;
  const callee = checkerHir(self, file).calls[c].callee;
  const called = typeOfExpr(self, file, callee);
  const funcType = checkNonNullType(self, file, callee, called);
  return returnTypeOfSingleNonGenericSignature(self, funcType, SignatureKind.Construct);
}

/** `getQuickTypeOfExpression` for a call. The arguments aren't checked. */
export function quickTypeOfCall(self: Checker, file: FileId, e: ExprId): TypeId | null {
  const hir = checkerHir(self, file);
  const kind = hir.exprs[e].kind;
  if (kind.kind !== ExprKindTag.Call) return null;
  const c = kind.value;
  const callee = hir.calls[c].callee;
  if (hir.exprs[callee].kind.kind === ExprKindTag.Super || requiredSpecifier(hir, e) !== null || isSymbolOrSymbolForCall(self, file, e))
    return null;
  if (hir.calls[c].chain !== Chain.No) return returnTypeOfSingleNonGenericSignatureOfCallChain(self, file, c);
  const called = typeOfExpr(self, file, callee);
  const funcType = checkNonNullType(self, file, callee, called);
  return returnTypeOfSingleNonGenericSignature(self, funcType, SignatureKind.Call);
}

/** `getReturnTypeOfSingleNonGenericSignature` */
function returnTypeOfSingleNonGenericSignature(self: Checker, funcType: TypeId, kind: SignatureKind): TypeId | null {
  const signature = singleSignature(self, funcType, kind, AllowMembers.Yes);
  if (signature === null) return null;
  if (listDeref<TypeId>(sigTypeParams(self, signature)).length !== 0) return null;
  return sigReturn(self, signature);
}

/**
 * `getReturnTypeOfSingleNonGenericSignatureOfCallChain`. The signature comes from the callee's
 * type as is, so there's none if the chain may short-circuit before the call.
 */
function returnTypeOfSingleNonGenericSignatureOfCallChain(self: Checker, file: FileId, c: CallId): TypeId | null {
  const x = checkerHir(self, file).calls[c];
  const { callee, chain } = x;
  const funcType = typeOfExpr(self, file, callee);
  const returnType = returnTypeOfSingleNonGenericSignature(self, funcType, SignatureKind.Call);
  if (returnType === null) return null;
  // `nonOptionalType != funcType`, `propagateOptionalTypeMarker`
  if (chainReceiver(self, file, callee, chain)[1]) return optional(self, returnType);
  return returnType;
}

/** `resolveCall` */
export function resolveCall(
  self: Checker,
  file: FileId,
  call: ExprId,
  node: CallLike,
  signatures: Lasting<SigId[]>,
  typeArgs: Lasting<TypeId[]>,
  args: Lasting<Arg[]>,
  thisArg: ExprId | null,
  expectsReturn: ExpectsReturn,
  headMessage: u32 | null,
): ResolvedCall {
  const candidates = candidatesInOrder(self, signatures);
  // `unknownSignature`
  if (listDeref<SigId>(candidates).length === 0) return new ResolvedCall(null, TYPE_ID_ERROR);
  const isSingleNonGenericCandidate =
    listDeref<SigId>(candidates).length === 1 && listDeref<TypeId>(sigTypeParams(self, listDeref<SigId>(candidates)[0])).length === 0;
  // If the arguments don't fit, `candidateForOverloadFailure` returns the candidate too, and an error is reported.
  if (isSingleNonGenericCandidate && !needsArgumentCheck(self, file))
    return resolvedTo(self, file, call, listDeref<SigId>(candidates)[0], expectsReturn);
  const s = pinned(
    new CallState(
      file,
      call,
      node,
      typeArgs,
      args,
      thisArg,
      vecCopied<u32>(listDeref<SigId>(candidates), 64),
      /* argCheckMode */ 0,
      isSingleNonGenericCandidate,
      /* checksArgumentsOnce */ false,
      /* candidatesForArgumentError */ new Vec<u32>(64),
      /* candidateForArgumentArityError */ null,
      /* candidateForTypeArgumentError */ null,
    ),
  );
  // `getResolvedSignature` resets `resolutionStart` only the first time.
  s.checksArgumentsOnce =
    s.isSingleNonGenericCandidate &&
    (node.kind === CallLikeKind.Call || node.kind === CallLikeKind.Jsx) &&
    self.resolutionStart === self.stack.length &&
    self.stack.length > 0 &&
    equalsQuery(self.stack.room[self.stack.length - 1], { kind: QueryKind.Call, first: file, second: call });
  const hasContextSensitiveArgument =
    node.kind === CallLikeKind.Decorator
      ? false
      : node.kind === CallLikeKind.Jsx
        ? isJsxAttributesContextSensitive(self, file, node.value)
        : args.some(item => item.kind === ArgKind.Expr && isContextSensitive(self, file, item.value));
  if (hasContextSensitiveArgument && !s.isSingleNonGenericCandidate) s.argCheckMode = CHECK_MODE_SKIP_CONTEXT_SENSITIVE;
  let result: SigId | null = null;
  if (s.candidates.length > 1) result = chooseOverload(self, s, Relation.Subtype);
  if (result === null) result = chooseOverload(self, s, Relation.Assignable);
  const isChosen = result !== null;
  const sig = result ?? candidateForOverloadFailure(self, s);
  const resolved = resolvedTo(self, file, call, sig, expectsReturn);
  if (!isChosen) {
    const isDecorator = node.kind === CallLikeKind.Decorator;
    // `resolvedSignature = result`, before the errors are reported.
    const outer: ResolvedCall | null = isDecorator ? replaceResolvedDecorator(self, file, call, resolved) : null;
    pushResolvedMeanwhile(self, file, call, resolved, true);
    const since = self.reported.length;
    reportCallResolutionErrors(self, s, signatures, headMessage);
    popResolvedMeanwhile(self);
    if (isDecorator) replaceResolvedDecorator(self, file, call, outer);
    // Another checker may be the one to report it.
    const reported = pinned(takeReportedFrom(self, since));
    // If `addDiagnostic` discarded them, the entry still records that
    // `getCandidateForOverloadFailure` deferred the call.
    if (reported.length !== 0 || self.serializationLevel >= MAX_SERIALIZATION_LEVEL) {
      if (self.callResolutionErrors === null) self.callResolutionErrors = new Records<Reported>();
      self.callResolutionErrors.add(reported.all());
    }
  }
  return resolved;
}

function resolvedTo(self: Checker, file: FileId, call: ExprId, sig: SigId, expectsReturn: ExpectsReturn): ResolvedCall {
  "use inline";
  // `reorderCandidates`: with `callChainFlags` a candidate is its `getOptionalCallSignature`.
  // Only the return type of the clone differs, so the chosen signature is cloned.
  const sig2 = optionalCallSignatureInChain(self, file, call, sig);
  // Not requested yet. See `withReturnType`.
  return new ResolvedCall(sig2, expectsReturn === ExpectsReturn.Yes ? TYPE_ID_BLANK : TYPE_ID_ANY);
}

/**
 * `checkCallExpression`: `getResolvedSignature(node)`, then `getReturnTypeOfSignature(signature)`.
 * Inlined, because a chain of functions without return types recurses through it at each level.
 */
export function resolvedCallWithReturn(self: Checker, file: FileId, call: ExprId): ResolvedCall {
  "use inline";
  const resolved = resolvedSignature(self, file, call);
  // Only a call that was assigned its signature while it's in progress has no return type yet.
  if (resolved.ret === TYPE_ID_BLANK) return returnOfCallInProgress(self, file, call, resolved);
  return resolved;
}

function returnOfCallInProgress(self: Checker, file: FileId, call: ExprId, resolved: ResolvedCall): ResolvedCall {
  "use cold";
  // The call hides the resolutions below it (`resolutionStart`), so `onReentry` may not see that this path is a cycle. It
  // only counts as one if the errors of a call on the path are being reported: the functions of valid programs lead back
  // to calls too, with the same result wherever they were entered.
  const at = findResolvedMeanwhile(self, file, call);
  if (at !== null && anyFrom(at, self.resolvedMeanwhile.length, i => self.resolvedMeanwhile.room[i].isReport)) {
    const height = self.resolvedMeanwhile.room[at].height;
    closeRingFrom(self, Math.max(height - 1, 0));
  }
  return withReturnType(self, resolved);
}

/**
 * `checkCallExpression`: `getReturnTypeOfSignature(signature)`. It runs after
 * `getResolvedSignature` has restored `resolutionStart`, so the resolutions in progress around
 * the call are visible to it.
 */
export function withReturnType(self: Checker, resolved: ResolvedCall): ResolvedCall {
  if (resolved.sig !== null && resolved.ret === TYPE_ID_BLANK) {
    const sig = resolved.sig;
    return new ResolvedCall(resolved.sig, sigReturn(self, sig));
  }
  return resolved;
}

/** `chooseOverload` */
function chooseOverload(self: Checker, s: Pinned<CallState>, relation: Relation): SigId | null {
  s.candidatesForArgumentError.length = 0;
  s.candidateForArgumentArityError = null as u32 | null;
  s.candidateForTypeArgumentError = null as u32 | null;
  if (s.isSingleNonGenericCandidate) {
    const candidate = s.candidates.room[0];
    const params = sigParamsWithFirst(self, candidate, 0);
    if (s.typeArgs.length !== 0 || !hasCorrectArity(self, s, candidate, params)) return null;
    if (!isSignatureApplicable(self, s, candidate, relation, 0, null)) {
      s.candidatesForArgumentError.push(candidate);
      return null;
    }
    return candidate;
  }
  const end = s.candidates.length;
  let inferenceContext: Pinned<Inference> | null = null;
  for (let index = 0; index < end; index++) {
    const candidate = s.candidates.room[index];
    const typeParams = sigTypeParams(self, candidate);
    const params = sigParamsWithFirst(self, candidate, 0);
    if (
      !hasCorrectTypeArgumentArity(self, listDeref<TypeId>(typeParams), s.typeArgs.length) ||
      !hasCorrectArity(self, s, candidate, params)
    )
      continue;
    const hasGenericRest = nonArrayRestType(self, listDeref<SigParam>(params)) !== null;
    let checkCandidate: SigId = candidate;
    recycleInference(self, inferenceContext);
    inferenceContext = null;
    if (listDeref<TypeId>(typeParams).length !== 0) {
      if (s.typeArgs.length !== 0) {
        const filled = checkTypeArguments(self, candidate, listDeref<TypeId>(typeParams), s.typeArgs, null);
        if (filled === null) {
          s.candidateForTypeArgumentError = candidate;
          continue;
        }
        const mapper = mapperFrom(self, listDeref<TypeId>(typeParams), filled.all());
        checkCandidate = instantiateSig(self, candidate, mapper);
      } else {
        const context = newInference(self, listDeref<TypeId>(typeParams), candidate);
        context.anyDefault = checkerHir(self, s.file).isJs;
        const checkMode = s.argCheckMode | CHECK_MODE_SKIP_GENERIC_FUNCTIONS;
        const mapper = inferTypeArguments(self, s, candidate, checkMode, context);
        if (context.skippedGenericFunction) s.argCheckMode |= CHECK_MODE_SKIP_GENERIC_FUNCTIONS;
        checkCandidate = signatureInstantiation(self, candidate, mapper, context.inferredTypeParams.all());
        inferenceContext = context;
      }
      // The instantiation of a generic rest type can change the arity.
      if (hasGenericRest) {
        const instantiated = sigParamsWithFirst(self, checkCandidate, 0);
        if (!hasCorrectArity(self, s, checkCandidate, instantiated)) {
          s.candidateForArgumentArityError = checkCandidate;
          continue;
        }
      }
    }
    if (!isSignatureApplicable(self, s, checkCandidate, relation, s.argCheckMode, null)) {
      s.candidatesForArgumentError.push(checkCandidate);
      continue;
    }
    if (s.argCheckMode !== 0) {
      s.argCheckMode = 0;
      if (inferenceContext !== null) {
        const mapper = inferTypeArguments(self, s, candidate, 0, inferenceContext);
        checkCandidate = signatureInstantiation(self, candidate, mapper, inferenceContext.inferredTypeParams.all());
        if (hasGenericRest) {
          const instantiated = sigParamsWithFirst(self, checkCandidate, 0);
          if (!hasCorrectArity(self, s, checkCandidate, instantiated)) {
            s.candidateForArgumentArityError = checkCandidate;
            continue;
          }
        }
      }
      if (!isSignatureApplicable(self, s, checkCandidate, relation, 0, null)) {
        s.candidatesForArgumentError.push(checkCandidate);
        continue;
      }
    }
    s.candidates.room[index] = checkCandidate;
    recycleInference(self, inferenceContext);
    return checkCandidate;
  }
  recycleInference(self, inferenceContext);
  return null;
}

/** `inferTypeArguments`. The mapper is `getInferredTypes(context)`. */
function inferTypeArguments(
  self: Checker,
  s: Pinned<CallState>,
  signature: SigId,
  checkMode: CheckMode,
  context: Pinned<Inference>,
): MapperId {
  const { file, call } = s;
  const args = s.args;
  const node2 = s.node;
  if (node2.kind === CallLikeKind.Jsx) {
    const j = node2.value;
    const list = checkerHir(self, file).jsx;
    if (exprIdIsSome((list !== null ? list.all() : [])[j].tag))
      return inferJsxTypeArguments(self, file, call, signature, checkMode, context);
  }
  if (s.node.kind === CallLikeKind.Call) {
    let skipBindingPatterns: boolean = true;
    const end = context.params.length;
    for (let i = 0; i < end; i++) skipBindingPatterns = skipBindingPatterns && hasDefault(self, context.params.room[i]);
    const contextFlags = skipBindingPatterns ? CONTEXT_FLAGS_SKIP_BINDING_PATTERNS : 0;
    const contextualType = contextContextualType(self, file, call, contextFlags);
    if (contextualType !== null) {
      const inferenceTargetType = returnTypeInChain(self, file, call, signature);
      if (couldContainTypeVariables(self, inferenceTargetType)) {
        const outerContext = getInferenceContext(self, file, call);
        let isFromBindingPattern = !skipBindingPatterns;
        if (isFromBindingPattern) {
          self.requestedAssignmentTarget = null;
          isFromBindingPattern =
            contextContextualType(self, file, call, CONTEXT_FLAGS_SKIP_BINDING_PATTERNS) !== contextualType ||
            isContextualTypeNewlyCreated(self, contextualType);
        }
        if (!isFromBindingPattern) {
          // `getMapperFromContext(cloneInferenceContext(outerContext, InferenceFlagsNoDefault))`
          const typeId =
            outerContext !== null
              ? withInferenceContext<TypeId>(self, outerContext, (c, outer) => {
                  const clone = cloneInferenceContext(c, outer, true);
                  const outerMapper = fixingMapper(c, clone, contextualType);
                  recycleInference(c, clone);
                  return instantiate(c, contextualType, outerMapper);
                })
              : null;
          const instantiatedType = typeId ?? contextualType;
          const generic = singleCallSignature(self, instantiatedType);
          let inferenceSourceType: TypeId;
          if (generic !== null && listDeref<TypeId>(sigTypeParams(self, generic)).length !== 0) {
            const plain = withoutFillingInTypeArguments(self, generic);
            inferenceSourceType = typeOfSignature(self, plain, false);
          } else {
            inferenceSourceType = instantiatedType;
          }
          infer(self, context, inferenceSourceType, inferenceTargetType, PRIORITY_RETURN);
        }
        const returnContext = newInference(self, context.params.all(), signature);
        returnContext.anyDefault = context.anyDefault;
        const returnSourceType =
          outerContext !== null ? instantiateWithOuterReturnMapper(self, outerContext, contextualType) : contextualType;
        infer(self, returnContext, returnSourceType, inferenceTargetType, 0);
        recycleInference(self, context.returnContext);
        context.returnContext = cloneInferredPartOfContext(self, returnContext);
        recycleInference(self, returnContext);
      }
    }
  }
  // `getTypeAtPosition(signature, i)` for every argument.
  const params = sigParamsUpTo(self, signature, args.length);
  const restType = nonArrayRestType(self, listDeref<SigParam>(params));
  const argCount = restType !== null ? Math.min(parameterCount(self, listDeref<SigParam>(params)) - 1, args.length) : args.length;
  if (restType !== null) {
    const all = context.params.all();
    const k = positionFrom(0, all.length, i => all[i] === restType);
    if (k !== null && !anyFrom(argCount, args.length, i => argIsSpread(args[i])))
      context.candidates.room[k].impliedArity = args.length - argCount;
  }
  const thisType = sigThisType(self, signature);
  if (thisType !== null && couldContainTypeVariables(self, thisType)) {
    const thisArgumentType = checkerThisArgumentType(self, file, s.thisArg);
    infer(self, context, thisArgumentType, thisType, 0);
  }
  const hir = checkerHir(self, file);
  const count = Math.min(args.length, argCount);
  for (let i = 0; i < count; i++) {
    const arg = args[i];
    if (hir.exprs[argNode(arg)].kind.kind === ExprKindTag.Missing) continue;
    const paramType = paramTypeAt(self, listDeref<SigParam>(params), i);
    if (paramType !== null && couldContainTypeVariables(self, paramType)) {
      const argType = checkArgument(self, file, arg, paramType, context, checkMode);
      infer(self, context, argType, paramType, 0);
    }
  }
  if (restType !== null && couldContainTypeVariables(self, restType)) {
    const spreadType = spreadArgumentType(self, file, args, argCount, restType, context, checkMode);
    infer(self, context, spreadType, restType, 0);
  }
  return inferenceMapper(self, context);
}

/**
 * True if the `getContextualType` call that just returned `contextualType` created it, so no
 * other call returns an identical type. An assigned value's contextual type is
 * `getTypeOfExpression(left)`. `checkObjectLiteral` creates a type on every call, and
 * `flowTypeCache` only caches it if the check needed control flow analysis.
 */
function isContextualTypeNewlyCreated(self: Checker, contextualType: TypeId): boolean {
  const old = self.requestedAssignmentTarget;
  self.requestedAssignmentTarget = null;
  if (old === null) return false;
  const [file, left] = old;
  return containsTypeOfLiteralIn(self, contextualType, file, left) && isCheckedWithoutFlowAnalysis(self, file, left);
}

/** True if `ty` is the type of an object literal inside `within`, or is composed of one. */
function containsTypeOfLiteralIn(self: Checker, ty: TypeId, file: FileId, within: ExprId): boolean {
  const objectFlags = checkerTypes(self).objectFlags(ty);
  if ((objectFlags & OBJECT_FLAGS_CONTAINS_OBJECT_OR_ARRAY_LITERAL) !== OBJECT_FLAGS_CONTAINS_OBJECT_OR_ARRAY_LITERAL) return false;
  const tyData = data(self, ty);
  let of: u32;
  let literal: u32;
  matched: {
    let parts: Lasting<TypeId[]>;
    arm: {
      switch (tyData.it.kind) {
        case TypeDataKind.Anon:
          if (tyData.it.origin.kind === OriginKind.ObjectLiteral) {
            const { first: of2, second: literal2 } = tyData.it.origin;
            of = of2;
            literal = literal2;
            break matched;
          }
          break;
        case TypeDataKind.Synth: {
          const shape = tyData.it.value;
          const symbolDeclaredAt = shape.symbolDeclaredAt;
          if (symbolDeclaredAt === null) return false;
          const [of2, , symbolDeclaredAtLiteral] = symbolDeclaredAt;
          if (!exprIdIsSome(symbolDeclaredAtLiteral)) return false;
          of = of2;
          literal = symbolDeclaredAtLiteral;
          break matched;
        }
        case TypeDataKind.Union:
          parts = tyData.it.value;
          break arm;
        case TypeDataKind.Intersection:
          parts = tyData.it.value;
          break arm;
        case TypeDataKind.Ref:
        case TypeDataKind.Tuple:
          return typeArguments(self, ty).some(x => containsTypeOfLiteralIn(self, x, file, within));
      }
      return false;
    }
    return parts.some(x => containsTypeOfLiteralIn(self, x, file, within));
  }
  const hir = checkerHir(self, file);
  return of === file && hir.exprs[within].pos <= hir.exprs[literal].pos && hir.exprs[literal].end <= hir.exprs[within].end;
}

/**
 * True if `checkExpression(e)` leaves `flowInvocationCount` unchanged, whatever has been
 * resolved by then. False if that isn't known.
 */
function isCheckedWithoutFlowAnalysis(self: Checker, file: FileId, e: ExprId): boolean {
  if (exprIdIsNone(e)) return false;
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const kind = hir.exprs[e].kind;
  switch (kind.kind) {
    case ExprKindTag.Missing:
    case ExprKindTag.Null:
    case ExprKindTag.True:
    case ExprKindTag.False:
    case ExprKindTag.Number:
    case ExprKindTag.String:
    case ExprKindTag.BigInt:
    case ExprKindTag.Regex:
      return true;
    case ExprKindTag.Template:
      return kind.exprs.isEmpty();
    case ExprKindTag.Ident: {
      // `checkIdentifier` returns the declared type of a variable that's being assigned. A
      // declaration that comes earlier has been checked, so that type is resolved.
      const symbol = bound.symbolOfExpr(e);
      if (!(symbolIdIsSome(symbol) && targetKind(self, file, e).definite)) return false;
      const declarations = bound.symbol(symbol).decls;
      if (declarations.length === 0) return false;
      const found = declarations.every(item => {
        const holds =
          item.kind === DeclKind.Var && hir.pats[item.value].pos < hir.exprs[e].pos
            ? true
            : item.kind === DeclKind.Param && hir.pats[item.value].pos < hir.exprs[e].pos
              ? true
              : false;
        return holds;
      });
      return found;
    }
    case ExprKindTag.Spread: {
      const operand = kind.value;
      return isCheckedWithoutFlowAnalysis(self, file, operand);
    }
    case ExprKindTag.NonNull: {
      const operand = kind.value;
      return isCheckedWithoutFlowAnalysis(self, file, operand);
    }
    case ExprKindTag.Assign:
      if (kind.op === 255) {
        const { target, value } = kind;
        return isCheckedWithoutFlowAnalysis(self, file, target) && isCheckedWithoutFlowAnalysis(self, file, value);
      }
      break;
    case ExprKindTag.Array: {
      const elements = kind.value;
      const range = elements.range();
      const all = hir.ids;
      const [from, to] = range;
      return allFrom(from, to, i => isCheckedWithoutFlowAnalysis(self, file, exprIdFrom(all[i])));
    }
    case ExprKindTag.Object: {
      const props = kind.value;
      const from = props.start;
      const end = (props.start + props.len) >>> 0;
      let found: boolean = true;
      for (let i = from; i < end; i++) {
        const p = propIdFrom(i);
        const prop = hir.props[p];
        let holds: boolean;
        if (exprIdIsNone(prop.value)) {
          holds = false;
        } else {
          const key = prop.key;
          if (key.kind === PropKeyKind.Computed && !isCheckedWithoutFlowAnalysis(self, file, key.value)) {
            holds = false;
          } else {
            const kind = prop.kind;
            const kind2 = hir.exprs[prop.value].kind;
            if (kind === PropKind.Shorthand && kind2.kind === ExprKindTag.Assign) {
              // `checkObjectLiteral`: not the default, in a destructuring pattern.
              holds = isCheckedWithoutFlowAnalysis(self, file, kind2.target);
            } else if (kind === PropKind.Init || kind === PropKind.Shorthand || kind === PropKind.Spread) {
              holds = isCheckedWithoutFlowAnalysis(self, file, prop.value);
            } else {
              holds = false;
            }
          }
        }
        if (!holds) {
          found = false;
          break;
        }
      }
      return found;
    }
  }
  return false;
}

/** `checkExpressionWithContextualType` for an argument. */
export function checkArgument(
  self: Checker,
  file: FileId,
  arg: Arg,
  contextualType: TypeId,
  inferenceContext: Pinned<Inference> | null,
  checkMode: CheckMode,
): TypeId {
  let ty: u32;
  let node: u32;
  matched: {
    let ty2: TypeId;
    let node2: ExprId;
    arm: {
      switch (arg.kind) {
        case ArgKind.Expr:
          return checkExpressionWithContextualType(self, file, arg.value, contextualType, inferenceContext, checkMode);
        case ArgKind.Type: {
          const { first: ty, third: node } = arg;
          ty2 = ty;
          node2 = node;
          break arm;
        }
        case ArgKind.Spread: {
          const { first: ty, part3: node } = arg;
          ty2 = ty;
          node2 = node;
          break arm;
        }
        case ArgKind.SpreadElement: {
          const { second: list, third: operand, part3: node2 } = arg;
          // `checkSpreadExpression`
          ty = checkIteratedTypeOfSpreadElement(self, file, list, operand);
          node = node2;
          break matched;
        }
      }
      unreachable();
    }
    // `checkSyntheticExpression`. `checkConstEnumAccess`: its parent doesn't permit a
    // `const` enum, and `IsValidTypeOnlyAliasUseSite` holds for it.
    if (isConstEnumObject(self, ty2)) error<ExprId>(self, file, node2, 2475, [], exprIdToNode);
    ty = ty2;
    node = node2;
  }
  const ty2 = ty;
  const node2 = node;
  // A synthetic expression isn't a node here. Whatever is pushed for it is pushed for the
  // node it's positioned at, in which nothing is checked meanwhile.
  pushContextualType(self, file, node2, contextualType, false);
  const ty3 = checkWithInferenceContext(
    self,
    file,
    node2,
    contextualType,
    inferenceContext,
    checkMode,
    (c: Checker, checkMode2: CheckMode): TypeId => {
      if ((checkMode2 & (CHECK_MODE_INFERENTIAL | CHECK_MODE_SKIP_GENERIC_FUNCTIONS)) === 0) return ty2;
      return instantiateTypeWithSingleGenericCallSignature(c, file, node2, ty2, checkMode2);
    },
  );
  popContextualType(self);
  return ty3;
}

/** `getSignatureInstantiationWithoutFillingInTypeArguments(signature, signature.typeParameters)` */
export function withoutFillingInTypeArguments(self: Checker, generic: SigId): SigId {
  const params = sigParams(self, generic);
  const ret = sigReturn(self, generic);
  const this_ = sigThisType(self, generic);
  return checkerTypes(self).internSynthSig(
    new SynthSig(
      /* typeParams */ arenaBoxEmpty<TypeId>(),
      check_List(self, listDeref(params)),
      ret,
      this_,
      /* of */ check_List<SigId>(self, [generic]),
      /* isUnion */ true,
    ),
  );
}

/** `cloneInferenceContext`. `noDefault` adds `InferenceFlagsNoDefault`. */
function cloneInferenceContext(self: Checker, n: Pinned<Inference>, noDefault: boolean): Pinned<Inference> {
  const clone = newInference(self, [], n.sig);
  for (let i = 0; i < n.params.length; i++) clone.addParam(n.params.room[i]).copyFrom(n.candidates.room[i]);
  clone.anyDefault = n.anyDefault;
  clone.noDefault = n.noDefault || noDefault;
  return clone;
}

/** `cloneInferredPartOfContext` */
function cloneInferredPartOfContext(self: Checker, n: Pinned<Inference>): Pinned<Inference> | null {
  let part: Pinned<Inference> | null = null;
  for (let i = 0; i < n.params.length; i++) {
    const c = n.candidates.room[i];
    // `hasInferenceCandidates`
    if (c.covariant.length === 0 && c.contravariant.length === 0) continue;
    part ??= newInference(self, [], n.sig);
    part.addParam(n.params.room[i]).copyFrom(c);
  }
  if (part === null) return null;
  part.anyDefault = n.anyDefault;
  part.noDefault = n.noDefault;
  return part;
}

/** `createOuterReturnMapper(context)`, applied to `ty`. The clone is created once. */
function instantiateWithOuterReturnMapper(self: Checker, level: usize, ty: TypeId): TypeId {
  const typeId = withInferenceContext<TypeId>(self, level, (c, context) => {
    const contextClone = context.outerReturnContext;
    context.outerReturnContext = null as Pinned<Inference> | null;
    const clone = contextClone !== null ? contextClone : cloneInferenceContext(c, context, false);
    // `MergedTypeMapper.Map`: `m2.Map(m1.Map(t))` for a type parameter.
    const pairs = pinned(new Vec<[u32, u32]>());
    const mentioned = pinned(paramsMentionedIn(c, ty, context.params.all()));
    const all = context.params.all();
    const mentionedAll = mentioned.all();
    const count = Math.min(all.length, mentionedAll.length);
    for (let i = 0; i < count; i++) {
      const param = all[i];
      if (!mentionedAll[i]) continue;
      const first = withReturnContext(c, level, (c2, returned) => {
        const mapper = fixingMapper(c2, returned, param);
        return instantiate(c2, param, mapper);
      });
      const first2 = first ?? param;
      let second: TypeId;
      if (clone.params.all().includes(first2)) {
        const mapper = fixingMapper(c, clone, first2);
        second = instantiate(c, first2, mapper);
      } else {
        second = first2;
      }
      pairs.push([param, second]);
    }
    context.outerReturnContext = clone;
    const mapper = checkerTypes(c).mapper(pairs);
    return instantiate(c, ty, mapper);
  });
  return typeId ?? ty;
}

/** `getSignatureInstantiation`, with `inferredTypeParameters` */
function signatureInstantiation(self: Checker, signature: SigId, mapper: MapperId, inferredTypeParams: Lasting<TypeId[]>): SigId {
  const sig = instantiateSig(self, signature, mapper);
  if (inferredTypeParams.length === 0) return sig;
  const ret = sigReturn(self, sig);
  const callOrConstructSignature = singleCallOrConstructSignature(self, ret);
  if (callOrConstructSignature === null) return sig;
  const [returned, construct] = callOrConstructSignature;
  const params = sigParams(self, returned);
  const ret2 = sigReturn(self, returned);
  const this_ = sigThisType(self, returned);
  // `cloneSignature`: it has the same declaration as `returned`.
  const generalized = checkerTypes(self).internSynthSig(
    new SynthSig(
      check_List(self, inferredTypeParams),
      check_List(self, listDeref(params)),
      ret2,
      this_,
      /* of */ check_List<SigId>(self, [returned]),
      /* isUnion */ true,
    ),
  );
  const returnedType = sigReturn(self, sig);
  const ret3 = singleSignatureType(self, generalized, construct, returnedType, mapper);
  return checkerTypes(self).internSig({ kind: SigDataKind.WithReturn, sig, ret: ret3 });
}

/**
 * `addImplementationSuccessElaboration`: returns the implementation of the overload `failed`,
 * if `chooseOverload` accepts it.
 */
export function addImplementationSuccessElaboration(self: Checker, s: Pinned<CallState>, failed: SigId): SigId | null {
  const declared = declaredSig(self, failed);
  const decl = sigDecl(self, declared);
  if (decl === null) return null;
  const [file, func] = decl;
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  // `failed.declaration.Symbol()`, as the binder left it: a declaration with a late-bound
  // name is the only one of its symbol.
  const owner = bound.fns[func].owner;
  const symbol = owner.kind === FnOwnerKind.Member ? bound.memberSymbol[owner.value] : bound.fnSymbol[func];
  const boundSymbol = bound.symbols.get(symbol);
  if (boundSymbol === null) return null;
  const declarations = boundSymbol.decls;
  if (declarations.length < 2) return null;
  let implementation: u32 | null = null;
  for (const declaration of declarations) {
    const function_ =
      declaration.kind === DeclKind.Fn
        ? declaration.value
        : declaration.kind === DeclKind.Member
          ? hir.members[declaration.value].func
          : FN_ID_NONE;
    if (fnIdIsSome(function_) && hasBody(hir.fns[function_])) {
      implementation = function_;
      break;
    }
  }
  if (implementation === null) return null;
  const candidate = sigOfFn(self, file, implementation);
  const sigIds = pinned(new Vec<u32>(64));
  sigIds.push(candidate);
  const localState = pinned(
    new CallState(
      s.file,
      s.call,
      s.node,
      s.typeArgs,
      s.args,
      s.thisArg,
      /* candidates */ sigIds.moved(),
      s.argCheckMode,
      listDeref<TypeId>(sigTypeParams(self, candidate)).length === 0,
      /* checksArgumentsOnce */ false,
      s.candidatesForArgumentError.clone(),
      s.candidateForArgumentArityError,
      s.candidateForTypeArgumentError,
    ),
  );
  return chooseOverload(self, localState, Relation.Assignable) !== null ? candidate : null;
}

/** `getEffectiveCallArguments` */
export function effectiveCallArguments(self: Checker, file: FileId, call: ExprId, node: CallLike): Vec<Arg> {
  const hir = checkerHir(self, file);
  switch (node.kind) {
    case CallLikeKind.Call: {
      const id = node.value;
      const args = pinned(effectiveArgs(self, file, hir.calls[id].args));
      if (hir.exprs[call].kind.kind === ExprKindTag.TaggedTemplate) {
        const strings = globalRefChecked(self, TemplateStringsArray, []);
        const noLabel = LABELED_DECLARATION_NONE;
        args.insert(0, { kind: ArgKind.Type, first: strings, second: noLabel, third: fileInTemplateOf(hir, id) });
      }
      return args.moved();
    }
    case CallLikeKind.InstanceOf: {
      const left = node.left;
      const vec = pinned(new Vec<Arg>(224));
      vec.push({ kind: ArgKind.Expr, value: left });
      return vec.moved();
    }
    case CallLikeKind.Jsx: {
      const j = node.value;
      const list = hir.jsx;
      if (exprIdIsNone((list !== null ? list.all() : [])[j].tag)) {
        // `emptyFreshJsxObjectType`: "This attributes Type does not include a children property yet".
        const base = pinned(Shape.newIn());
        const empty = synth(
          self,
          new Shape(
            base.symbolDeclaredAt,
            base.symbol,
            base.props.moved(),
            base.call.moved(),
            base.construct.moved(),
            base.index.moved(),
            Literalness.JsxAttributes,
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
        const vec = pinned(new Vec<Arg>(224));
        vec.push({ kind: ArgKind.Type, first: empty, second: LABELED_DECLARATION_NONE, third: call });
        return vec.moved();
      }
      const nodeJ = node.value;
      const jsx = hir.jsx;
      if ((jsx !== null ? jsx.all() : [])[nodeJ].attrs.isEmpty() && (hir.jsx !== null ? hir.jsx.all() : [])[nodeJ].children.isEmpty())
        return new Vec<Arg>(224);
      const vec = pinned(new Vec<Arg>(224));
      vec.push({ kind: ArgKind.Expr, value: call });
      return vec.moved();
    }
    case CallLikeKind.Decorator: {
      const owner = node.value;
      // `getEffectiveDecoratorArguments`
      const expected = decoratorCallSignature(self, file, owner);
      if (expected !== null) {
        const args = pinned(new Vec<Arg>(224));
        for (const p of listDeref<SigParam>(sigParams(self, expected))) {
          args.push({ kind: ArgKind.Type, first: p.ty, second: LABELED_DECLARATION_NONE, third: call });
        }
        return args.moved();
      }
      return new Vec<Arg>(224);
    }
  }
}

/** `getCandidateForOverloadFailure` */
function candidateForOverloadFailure(self: Checker, s: Pinned<CallState>): SigId {
  const sigs = s.candidates.all();
  if (sigs.length === 1 || sigs.some(x => listDeref<TypeId>(sigTypeParams(self, x)).length !== 0))
    return pickLongestCandidateSignature(self, s);
  return unionOfSignaturesForOverloadFailure(self, sigs);
}

/** `getLongestCandidateIndex` */
function longestCandidateIndex(self: Checker, candidates: Lasting<SigId[]>, argsCount: usize): usize {
  let best: usize = 0;
  let most: usize | null = null;
  for (let i = 0; i < candidates.length; i++) {
    const candidate = candidates[i];
    const params = sigParamsWithFirst(self, candidate, 0);
    const count = parameterCount(self, listDeref(params));
    if (hasEffectiveRestParameter(self, listDeref(params)) || count >= argsCount) return i;
    if (most === null || count > most) {
      best = i;
      most = count;
    }
  }
  return best;
}

/** `pickLongestCandidateSignature` */
function pickLongestCandidateSignature(self: Checker, s: Pinned<CallState>): SigId {
  const sigs = s.candidates.all();
  const typeArgs = s.typeArgs;
  const args = s.args;
  const candidate = sigs[longestCandidateIndex(self, sigs, args.length)];
  const typeParams = sigTypeParams(self, candidate);
  if (listDeref<TypeId>(typeParams).length === 0) return candidate;
  if (typeArgs.length !== 0) {
    // `getTypeArgumentsFromNodes`: excess type arguments are dropped. A missing one is the
    // default of its type parameter, or its constraint, as declared.
    const outer = outerMapperOfSig(self, candidate);
    const count = Math.min(typeArgs.length, listDeref<TypeId>(typeParams).length);
    const filled = pinned(new Vec<u32>());
    filled.reserve(count);
    for (let i = 0; i < count; i++) filled.push(typeArgs[i]);
    const all = listDeref<TypeId>(typeParams);
    const from = filled.length;
    for (let i = from; i < all.length; i++) {
      const param = all[i];
      const ty = defaultOfTypeParam(self, param) ?? constraintOfTypeParam(self, param) ?? TYPE_ID_UNKNOWN;
      filled.push(withOuterTypeArguments(self, param, ty, outer));
    }
    const mapper = mapperFrom(self, listDeref<TypeId>(typeParams), filled.all());
    return instantiateSig(self, candidate, mapper);
  }
  // `inferSignatureInstantiationForOverloadFailure`
  const context = newInference(self, listDeref<TypeId>(typeParams), candidate);
  context.anyDefault = checkerHir(self, s.file).isJs;
  const checkMode = CHECK_MODE_SKIP_CONTEXT_SENSITIVE | CHECK_MODE_SKIP_GENERIC_FUNCTIONS;
  const mapper = inferTypeArguments(self, s, candidate, checkMode, context);
  recycleInference(self, context);
  return instantiateSig(self, candidate, mapper);
}

/**
 * `createUnionOfSignaturesForOverloadFailure`: it accepts what any of `sigs` accepts, and
 * returns what all of them return.
 */
function unionOfSignaturesForOverloadFailure(self: Checker, sigs: Lasting<SigId[]>): SigId {
  // `tryGetTypeAtPosition` for every position, and `tryGetRestTypeOfSignature`.
  const lists = mappedList<SigId, List<SigParam>>(sigs, item => sigParamsUpTo(self, item, USIZE_MAX));
  // `getNonRestParameterCount`
  const lists2 = lists.all();
  let best: usize | null = null;
  let top: usize | null = null;
  for (const item of lists2) {
    const list = listDeref<SigParam>(item);
    const listItem = list.length - bitOf(list.length > 0 && list[list.length - 1].rest);
    if (top === null || orderOf(listItem, top) < 0) {
      best = listItem;
      top = listItem;
    }
  }
  const least = best ?? 0;
  const lists3 = lists.all();
  let best2: usize | null = null;
  let top2: usize | null = null;
  for (const item of lists3) {
    const list = listDeref<SigParam>(item);
    const listItem = list.length - bitOf(list.length > 0 && list[list.length - 1].rest);
    if (top2 === null || orderOf(listItem, top2) >= 0) {
      best2 = listItem;
      top2 = listItem;
    }
  }
  const most = best2 ?? 0;
  const params = pinned(roomy<SigParam>(most + 1));
  for (let i = 0; i < most; i++) {
    // `createCombinedSymbolForOverloadFailure`: `createSymbolWithType` of the first source.
    let source: SigParam | null = null;
    const types = pinned(new Vec<u32>());
    for (const list of lists.all()) {
      // The parameter at that index, or the rest parameter that covers it.
      const list2 = listDeref<SigParam>(list);
      let named: SigParam | null;
      if (i < list2.length - bitOf(list2.length > 0 && list2[list2.length - 1].rest)) {
        const sigParams = listDeref<SigParam>(list);
        named = i < sigParams.length ? sigParams[i] : null;
      } else {
        const sigParams = listDeref<SigParam>(list);
        named = sigParams.length > 0 && sigParams[sigParams.length - 1].rest ? sigParams[sigParams.length - 1] : null;
      }
      source = source ?? named ?? null;
      // `tryGetTypeAtPosition`
      if (i < parameterCount(self, listDeref<SigParam>(list)) || hasEffectiveRestParameter(self, listDeref<SigParam>(list))) {
        const ty = paramTypeAt(self, listDeref<SigParam>(list), i);
        if (ty !== null) types.push(ty);
      }
    }
    const ty = unionReduced(self, types.all());
    params.push(
      new SigParam(
        source !== null ? source.name : ATOM_NONE,
        ty,
        /* optional */ i >= least,
        /* rest */ false,
        /* isRequiredRest */ false,
        source !== null ? source.declaration : null,
      ),
    );
  }
  // `createCombinedSymbolForOverloadFailure(restParameterSymbols, ..)`
  const lists4 = lists.all();
  let sigParam: SigParam | null = null;
  for (const item of lists4) {
    const sigParams = listDeref<SigParam>(item);
    if (sigParams.length > 0 && sigParams[sigParams.length - 1].rest) {
      sigParam = sigParams[sigParams.length - 1];
      break;
    }
  }
  if (sigParam !== null) {
    const lists2 = lists.all();
    const elements = pinned(new Vec<u32>());
    for (const item of lists2) {
      const getRestTypeOfSignature = tryGetRestTypeOfSignature(self, listDeref<SigParam>(item));
      if (getRestTypeOfSignature === null) continue;
      elements.push(getRestTypeOfSignature);
    }
    const element = unionReduced(self, elements.all());
    params.push(
      new SigParam(
        sigParam.name,
        /* ty */ arrayOf(self, element),
        /* optional */ false,
        /* rest */ true,
        /* isRequiredRest */ false,
        sigParam.declaration,
      ),
    );
  }
  const these = pinned(new Vec<u32>());
  for (const sig of sigs) {
    const thisType = sigThisType(self, sig);
    if (thisType !== null) these.push(thisType);
  }
  const this_ = these.length === 0 ? null : unionReduced(self, these.all());
  const returns = mappedList<SigId, u32>(sigs, item => sigReturn(self, item));
  const ret = intersection(self, returns.all());
  // It has the first signature's declaration.
  return checkerTypes(self).internSynthSig(
    new SynthSig(
      /* typeParams */ arenaBoxEmpty<TypeId>(),
      check_List(self, params.all()),
      ret,
      this_,
      /* of */ check_List<SigId>(self, [sigs[0]]),
      /* isUnion */ true,
    ),
  );
}

/** `tryGetRestTypeOfSignature`, for a signature with the parameters `params`. */
function tryGetRestTypeOfSignature(self: Checker, params: Lasting<SigParam[]>): TypeId | null {
  if (!(params.length > 0 && params[params.length - 1].rest)) return null;
  let restType: TypeId = params[params.length - 1].ty;
  const restTypeData = data(self, restType);
  if (restTypeData.it.kind === TypeDataKind.Tuple) {
    const flags = restTypeData.it.flags;
    // `getRestTypeOfTupleType`
    const elems = typeArguments(self, restType);
    const fixedLength = relateFixedLength(flags);
    const elementType = elementTypeOfSlice(self, elems, flags, fixedLength, 0, false);
    if (elementType === null) return null;
    restType = elementType;
  }
  return indexTypeOfType(self, restType, TYPE_ID_NUMBER);
}

/**
 * `getInstantiationExpressionType`, `f<Args>` without a call: `ty` restricted to the
 * signatures that accept that many type arguments, instantiated with them. `node` is its node,
 * which the created object types store.
 */
export function withTypeArguments(self: Checker, ty: TypeId, args: Lasting<TypeId[]>, node: InstantiationExpression): TypeId {
  if (ty === TYPE_ID_SILENT_NEVER || isErrorType(self, ty)) return ty;
  // `instantiationExpressionTypes`. The result is stored before the error is reported, and the type in its message
  // can lead back to the expression.
  const all: Lasting<InstantiationExpressionInError[]> = self.instantiationExpressionsInError.all();
  const inError: Pinned<InstantiationExpressionInError> | null =
    all.find(item => equalsInstantiationExpression(item.node, node) && item.operand === ty) ?? null;
  if (inError !== null) {
    inError.isReachedAgain = true;
    const result = inError.result;
    closeCycleAbove(self, inError.stackHeight);
    return result;
  }
  // `hasSomeApplicableSignature`, `nonApplicableType`
  let typeId: [boolean, TypeId | null] = [false, null];
  const ref = new Ref<[boolean, u32 | null]>(typeId);
  const result = instantiatedType(self, ty, args, node, ref);
  typeId = ref.value;
  const errorType: TypeId | null = typeId[0] ? typeId[1] : ty;
  if (errorType !== null) {
    const loc = rangeOfTypeArgumentList(self, node);
    if (loc !== null) {
      self.instantiationExpressionsInError.push(
        new InstantiationExpressionInError(node, /* operand */ ty, result, self.stack.length, /* isReachedAgain */ false),
      );
      const error = pinned(newDiagnostic(self, loc, 2635, [{ kind: CheckSinkArgKind.Type, value: errorType }]));
      const printed: Pinned<InstantiationExpressionInError> | null =
        self.instantiationExpressionsInError.length > 0 ? self.instantiationExpressionsInError.pop() : null;
      if (printed !== null && printed.isReachedAgain) {
        // The innermost query may have been evaluated and stored in between, without the error.
        addDiagnosticOf(self, self.stack.length > 0 ? self.stack.room[self.stack.length - 1] : null, error);
      } else {
        addDiagnostic(self, error);
      }
    }
  }
  return result;
}

/**
 * From `SkipTrivia(text, typeArguments.Pos())` to `typeArguments.End()`, for
 * `node.TypeArgumentList()`.
 */
function rangeOfTypeArgumentList(self: Checker, node: InstantiationExpression): [FileId, u32, u32] | null {
  const [file, nodes]: [FileId, IdList<TypeNodeId>] = typeArgumentNodes(self, node);
  const hir = checkerHir(self, file);
  const range = nodes.range();
  const ids = hir.ids;
  const [rangeFrom, to] = range;
  if (rangeFrom < to) {
    const first = typeNodeIdFrom(ids[rangeFrom]);
    const start = startOfType(hir, first);
    return [file, start, endOfTypeArgs(self, file, nodes)];
  }
  // An empty list begins and ends after the `<`, which follows the expression.
  let lessThan: usize;
  if (node.kind === InstantiationExpressionKind.Expr) {
    const e = node.second;
    const kind = hir.exprs[e].kind;
    if (kind.kind === ExprKindTag.Instantiation) {
      const expr = kind.expr;
      lessThan = skipTrivia(cowDeref_U8s(hir.text), endOfExpr(self, file, expr));
    } else {
      return null;
    }
  } else {
    const node2 = node.second;
    const kind = hir.types[node2].kind;
    if (kind.kind === TypeNodeKindTag.Typeof) {
      const expr = kind.expr;
      lessThan = skipTrivia(cowDeref_U8s(hir.text), endOfExpr(self, file, expr));
    } else if (kind.kind === TypeNodeKindTag.Import) {
      const emptyTypeArgumentList = emptyTypeArgumentListOfImportType(self, file, node2);
      if (emptyTypeArgumentList === null) return null;
      lessThan = emptyTypeArgumentList;
    } else {
      return null;
    }
  }
  const start = skipTrivia(cowDeref_U8s(hir.text), lessThan + 1) >>> 0;
  return [file, start, NO_LENGTH];
}

/**
 * `node.TypeArgumentList() != nil && len(node.TypeArguments()) == 0` for the `ImportType`
 * `node`, which then ends with `<>`. Returns the position of the `<`. `TypeNodeKind.Import`
 * is already as large as a `TypeNodeKind` may be, so unlike `Typeof` it has no
 * `hasTypeArguments`.
 */
export function emptyTypeArgumentListOfImportType(self: Checker, file: FileId, node: TypeNodeId): u32 | null {
  const hir = checkerHir(self, file);
  const greaterThan = startOfTokenBefore(cowDeref_U8s(hir.text), hir.types[node].end, letters(">"));
  if (greaterThan === null) return null;
  return startOfTokenBefore(cowDeref_U8s(hir.text), greaterThan, letters("<"));
}

/** `node.TypeArgumentList()` */
function typeArgumentNodes(self: Checker, node: InstantiationExpression): [FileId, IdList<TypeNodeId>] {
  if (node.kind === InstantiationExpressionKind.Expr) {
    const { first: file, second: e } = node;
    const kind = checkerHir(self, file).exprs[e].kind;
    if (kind.kind === ExprKindTag.Instantiation) {
      const typeArgs = kind.typeArgs;
      return [file, fileInListAt(checkerHir(self, file), typeArgs)];
    }
    return [file, IdList.defaultTypeNodeId()];
  }
  const { first: file, second: node2 } = node;
  const kind = checkerHir(self, file).types[node2].kind;
  if (kind.kind === TypeNodeKindTag.Typeof || kind.kind === TypeNodeKindTag.Import) return [file, kind.args];
  return [file, IdList.defaultTypeNodeId()];
}

/** `getInstantiatedType` */
function instantiatedType(
  self: Checker,
  ty: TypeId,
  args: Lasting<TypeId[]>,
  node: InstantiationExpression,
  found: Ref<[boolean, TypeId | null]>,
): TypeId {
  // `hasSignatures`, `hasApplicableSignature`
  let own: [boolean, boolean] = [false, false];
  const ref = new Ref<[boolean, boolean]>(own);
  const result = instantiatedTypePart(self, ty, args, node, ref, found);
  own = ref.value;
  found.value = [either(found.value[0], own[1]), found.value[1]];
  if (own[0] && !own[1] && found.value[1] === null) found.value = [found.value[0], ty];
  return result;
}

/** `getInstantiatedTypePart` */
function instantiatedTypePart(
  self: Checker,
  ty: TypeId,
  args: Lasting<TypeId[]>,
  node: InstantiationExpression,
  own: Ref<[boolean, boolean]>,
  found: Ref<[boolean, TypeId | null]>,
): TypeId {
  if (isAny(self, ty)) return ty;
  const tyData = data(self, ty);
  if (tyData.it.kind === TypeDataKind.Union) return mapType(self, ty, (c, m) => instantiatedType(c, m, args, node, found));
  if (tyData.it.kind === TypeDataKind.Intersection) {
    const parts = tyData.it.value;
    const parts2 = mappedList<u32, u32>(parts, item => instantiatedTypePart(self, item, args, node, own, found));
    return intersection(self, parts2.all());
  }
  if (isDeferred(self, ty)) {
    const constraint = baseConstraint(self, ty);
    const actual = instantiatedTypePart(self, constraint, args, node, own, found);
    if (actual === constraint) return ty;
    return actual;
  }
  const members = checkerMembers(self, ty);
  if (members === null) return ty;
  if (!members.hasSignatures()) return ty;
  const actual = (c: Checker, sigs: Lasting<SigId[]>): [Pinned<Vec<SigId>>, boolean] => {
    // Also returns true if the result equals `sigs` (`core.Same`).
    const out = pinned(new Vec<u32>());
    let isSame: boolean = true;
    for (const sig of sigs) {
      const sig2 = instantiateSig(c, sig, members.mapper);
      const params = sigTypeParams(c, sig2);
      // `getInstantiatedSignatures`: the empty list of `f<>` fits every generic signature.
      if (listDeref<TypeId>(params).length === 0 || !hasCorrectTypeArgumentArity(c, listDeref<TypeId>(params), args.length)) {
        isSame = false;
        continue;
      }
      const errorNodes: [FileId, IdList<TypeNodeId>] | null = typeArgumentNodes(c, node);
      const filled: Pinned<Vec<TypeId>> | null = checkTypeArguments(c, sig2, listDeref(params), args, errorNodes);
      if (filled === null) {
        out.push(sig2);
        continue;
      }
      const mapper = mapperFrom(c, listDeref(params), filled.all());
      isSame = false;
      out.push(instantiateSig(c, sig2, mapper));
    }
    return [out, isSame];
  };
  const [call, isSameCall]: [Pinned<Vec<SigId>>, boolean] = actual(self, members.callSignatures());
  const [construct, isSameConstruct]: [Pinned<Vec<SigId>>, boolean] = actual(self, members.constructSignatures());
  own.value = [true, own.value[1]];
  own.value = [own.value[0], either(own.value[1], call.length !== 0 || construct.length !== 0)];
  if (isSameCall && isSameConstruct) return ty;
  const props = pinned(roomy<Pinned<Prop>>(members.resolved.shape.props.length));
  for (const prop of members.resolved.shape.props) {
    const prop2 = pinned(prop.cloneIn());
    instantiateProp(self, prop2, members.mapper);
    props.push(prop2);
  }
  const indexInfos = members.indexInfos();
  const index = mappedList<IndexInfo, IndexInfo>(
    indexInfos,
    item =>
      new IndexInfo(
        item.key,
        instantiate(self, item.value, members.mapper),
        item.readonly,
        item.isEnumNumberIndexInfo,
        item.declaration,
        item.components,
      ),
  );
  const mapper = identityMapperForInstantiationExpression(self, node);
  const base = pinned(Shape.newIn());
  return synth(
    self,
    new Shape(
      base.symbolDeclaredAt,
      base.symbol,
      props.moved(),
      call.moved(),
      construct.moved(),
      index.moved(),
      base.literal,
      base.isRegular,
      base.containsWideningType,
      base.isJsLiteral,
      base.isObjectRestType,
      /* instantiationExpression */ node,
      base.instantiationTarget,
      base.defaultOf,
      /* createdFrom */ [ty, TYPE_ID_NEVER],
      base.spreadRank,
      base.propertiesOf,
      base.singleSignatureArguments,
      base.hasNoInstantiableSymbol,
      base.patternAt,
      base.constructedBy,
      mapper,
    ),
  );
}

/**
 * Returns the symbol that the signature `func` declares and `func`'s enclosing block or type.
 * `before` is the same pair for another signature.
 */
function sigHome(self: Checker, file: FileId, func: FnId, before: [SigSymbol, SigParent] | null): [SigSymbol, SigParent] {
  const bound = checkerBound(self, file);
  const owner = bound.fns[func].owner;
  if (owner.kind === FnOwnerKind.Stmt) {
    const stmt = owner.value;
    const symbol = self.files.canonical(new Sym(file, bound.fnSymbol[func]));
    return [
      { kind: SigSymbolKind.Function, value: symbol },
      { kind: SigParentKind.Block, first: file, second: bound.parentOfStmt(stmt) },
    ];
  }
  if (owner.kind === FnOwnerKind.Member) {
    const member = owner.value;
    const boundOwner = bound.memberOwner[member];
    let of: Sym | null;
    done2: {
      if (before !== null && before[0].kind === SigSymbolKind.Member) {
        const of2 = getFirstOfSigSymbol(before[0]);
        const parent = before[1];
        if (equalsSigParent(parent, { kind: SigParentKind.Type, first: file, second: boundOwner })) {
          of = of2;
          break done2;
        }
      }
      if (boundOwner.kind === MemberOwnerKind.Interface) {
        const i = boundOwner.value;
        of = self.files.canonical(new Sym(file, bound.interfaceSymbol[i]));
      } else if (boundOwner.kind === MemberOwnerKind.Class) {
        const c = boundOwner.value;
        of = self.files.canonical(new Sym(file, bound.classSymbol[c]));
      } else {
        of = null;
      }
    }
    const m = checkerHir(self, file).members[member];
    if (of !== null) {
      return [
        { kind: SigSymbolKind.Member, first: of, second: m.kind, third: propKeyName(m.key) },
        { kind: SigParentKind.Type, first: file, second: boundOwner },
      ];
    }
    return [
      { kind: SigSymbolKind.Literal, first: file, second: boundOwner, third: m.kind, part3: propKeyName(m.key) },
      { kind: SigParentKind.Type, first: file, second: boundOwner },
    ];
  }
  return [
    { kind: SigSymbolKind.Lone, first: file, second: func },
    { kind: SigParentKind.Lone, first: file, second: func },
  ];
}

/**
 * `SignatureFlagsHasLiteralTypes`: some parameter's type node is a `LiteralType`. `this`
 * counts as a parameter. A `ParenthesizedType` around a `LiteralType` doesn't count.
 */
function hasLiteralTypes(checker: Checker, file: FileId, func: FnId): boolean {
  const hir = checkerHir(checker, file);
  const this_ = paramIdSome(hir.fns[func].thisParam);
  const all: Lasting<u32[]> = this_ !== null ? [this_] : [];
  const self = hir.fns[func].params;
  const from = self.start;
  const end = (self.start + self.len) >>> 0;
  let found: boolean = false;
  const count = all.length;
  const count2 = count + (end - from);
  for (let i = 0; i < count2; i++) {
    const p = i < count ? all[i] : paramIdFrom(from + (i - count));
    const p2 = hir.params[p];
    let holds = typeNodeIdIsSome(p2.ty);
    if (holds) {
      const kind = hir.types[p2.ty].kind;
      switch (kind.kind) {
        case TypeNodeKindTag.StringLit:
        case TypeNodeKindTag.NumberLit:
        case TypeNodeKindTag.BigIntLit:
        case TypeNodeKindTag.BoolLit:
          holds = true;
          break;
        case TypeNodeKindTag.Keyword:
          if (kind.value === Keyword.Null) {
            holds = true;
            break;
          }
          holds = false;
          break;
        default:
          holds = false;
      }
    }
    if (holds) {
      const { ty: node, pos: floor } = p2;
      const spans = checkerSpans(checker, file);
      const pos = spans.typePos(node);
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
      const { ty: node2, pos: floor2 } = p2;
      const spans2 = checkerSpans(checker, file);
      const pos2 = spans2.typePos(node2);
      let at2: usize = pos2;
      const next2 = (): usize | null => {
        for (;;) {
          const end = skipTriviaBack(spans2.text, at2);
          if (end === 0 || end <= floor2) return null;
          at2 = end - 1;
          const c = spans2.text[at2];
          if (c === ch("(")) return at2;
          if (!(c === ch("|") || c === ch("&") || c === ch("!"))) return null;
        }
      };
      let found2: usize | null = null;
      for (let item = next2(); item !== null; item = next2()) {
        found2 = item;
        break;
      }
      if (found2 === null) {
        found = true;
        break;
      }
    }
  }
  return found;
}

/**
 * The signature whose declaration `sig` has (`Signature.declaration`).
 * `getDefaultConstructSignatures` clones or instantiates the base class's signatures. Both
 * preserve the declaration and whether the signature has literal types.
 */
export function declaredSig(self: Checker, sig: SigId): SigId {
  let sig2: SigId = checkerTypes(self).sigOrigin(sig);
  for (let i = 0; i < 64; i++) {
    const sig = checkerTypes(self).sig(sig2);
    if (!(sig.kind === SigDataKind.DefaultConstruct && sig.base !== null)) break;
    const of = sig.base;
    sig2 = checkerTypes(self).sigOrigin(of);
  }
  return sig2;
}

/**
 * `reorderCandidates`: the order in which overloads are tried. For a symbol with several
 * declaration sites, the signatures of a later site go first. Signatures with literal types go
 * before all others.
 */
function candidatesInOrder(self: Checker, sigs: Lasting<SigId[]>): List<SigId> {
  if (sigs.length === 0) return listDefault<SigId>();
  if (sigs.length === 1) {
    const only = sigs[0];
    return { kind: ListKind.One, value: only };
  }
  const first = sigs[0];
  const p = self.p;
  const cached = p.candidateOrders.get(self.task, first);
  if (cached !== null) {
    const ordered = cachedCandidateOrder(cached, sigs);
    if (ordered !== null) return { kind: ListKind.Permanent, value: ordered };
  }
  const scope = beginScope(self);
  const ordered = pinned(candidatesInOrderUncached(self, sigs));
  const ended = endScopeByCounters(self, scope);
  // One list is cached per signature.
  if (cached === null && !(ended instanceof ThrownTaskOpen)) {
    const all = ordered.all();
    const list = pinned(roomy<u32>(0));
    list.add(sigs);
    list.add(all);
    const both = list.all();
    const cached2 = p.candidateOrders.insertRef(self.task, first, both, ended)[1];
    // The entry that remains cached may be a different list with the same first signature.
    const ordered2 = cachedCandidateOrder(cached2, sigs);
    if (ordered2 !== null) return { kind: ListKind.Permanent, value: ordered2 };
  }
  return { kind: ListKind.Own, value: ordered.all() };
}

/** Returns the second half of an entry of `candidateOrders`, if the first half is `sigs`. */
function cachedCandidateOrder(cached: Lasting<SigId[]>, sigs: Lasting<SigId[]>): Lasting<SigId[]> | null {
  const at = Math.trunc(cached.length / 2);
  const of = subarray(cached, 0, at);
  const ordered = subarray(cached, at);
  return isSameList<u32>(of, sigs, (x, y) => x === y) ? ordered : null;
}

function candidatesInOrderUncached(self: Checker, sigs: Lasting<SigId[]>): Vec<SigId> {
  const result = pinned(roomy<u32>(sigs.length, 64));
  let last: [SigSymbol, SigParent] | null = null;
  let cutoff: usize = 0;
  let index: usize = 0;
  let specialized: usize = 0;
  for (const sig of sigs) {
    // A clone has the declaration of its original (`Signature.declaration`).
    const declared = declaredSig(self, sig);
    const sig2 = checkerTypes(self).sig(declared);
    const declaration: [FileId, FnId] | null =
      sig2.kind === SigDataKind.Decl || sig2.kind === SigDataKind.Construct ? [sig2.file, sig2.func] : null;
    const home: [SigSymbol, SigParent] | null = declaration !== null ? sigHome(self, declaration[0], declaration[1], last) : null;
    done: {
      if (last !== null) {
        const lastSymbol = last[0];
        if (!(home !== null && equalsSigSymbol(home[0], lastSymbol))) {
          cutoff = result.length;
          index = cutoff;
          break done;
        }
      }
      done2: {
        if (last !== null) {
          const lastParent = last[1];
          if (home !== null && equalsSigParent(home[1], lastParent)) {
            index++;
            break done2;
          }
        }
        index = cutoff;
      }
    }
    last = home;
    let at: usize;
    if (declaration !== null && hasLiteralTypes(self, declaration[0], declaration[1])) {
      specialized++;
      cutoff++;
      at = specialized - 1;
    } else {
      at = index;
    }
    result.insert(at, sig);
  }
  return result.moved();
}

/**
 * FOR SPEED, see `CallState.checksArgumentsOnce`: `checkExpressionCached(e)` with `param`
 * pushed as its contextual type.
 */
export function cachedArgTypeForParam(self: Checker, file: FileId, e: ExprId, param: TypeId): TypeId {
  pushContextualType(self, file, e, param, false);
  self.inferenceContexts.push(new InferenceContextInfo(file, e, null));
  const outer = suspendRecheck(self);
  const ty = typeOfExpr(self, file, e);
  endRecheck(self, outer);
  if (self.inferenceContexts.length > 0) self.inferenceContexts.pop();
  popContextualType(self);
  return ty;
}

/** `getMutableArrayOrTupleType` */
function mutableArrayOrTuple(self: Checker, t: TypeId): TypeId {
  if (isUnion(self, t)) return mapType(self, t, (c, member) => mutableArrayOrTuple(c, member));
  const base = baseConstraintOf(self, t) ?? t;
  if (isAny(self, t) || isMutableArrayOrTuple(self, base)) return t;
  const data2 = data(self, t);
  if (data2.it.kind === TypeDataKind.Tuple) {
    const flags = data2.it.flags;
    const elems = typeArguments(self, t);
    return tuple(self, elems, flags, false);
  }
  return normalizedTuple(self, [t], [ELEM_FLAGS_VARIADIC], false);
}

/**
 * `checkIteratedTypeOrElementType(IterationUseSpread, spreadType, c.undefinedType,
 * arg.Expression())` for a `SpreadElement` with that operand.
 */
function checkIteratedTypeOfSpreadElement(self: Checker, file: FileId, spreadType: TypeId, operand: ExprId): TypeId {
  const errorNode = spanOfParenthesizedExpr(self, file, operand);
  return checkIteratedTypeOfSpread(self, spreadType, errorNode);
}

/** `getSpreadArgumentType` */
export function spreadArgumentType(
  self: Checker,
  file: FileId,
  args: Lasting<Arg[]>,
  index: usize,
  rest: TypeId,
  context: Pinned<Inference> | null,
  checkMode: CheckMode,
): TypeId {
  const isConst = isConstTypeVariable(self, rest, 0);
  // "both the parameter and the argument are ...x forms"
  if (index + 1 >= args.length) {
    const arg = args.length > 0 ? args[args.length - 1] : null;
    const spreadType: TypeId | null =
      arg !== null && arg.kind === ArgKind.Spread
        ? arg.second
        : arg !== null && arg.kind === ArgKind.SpreadElement
          ? checkExpressionWithContextualType(self, file, arg.third, rest, context, checkMode)
          : null;
    if (spreadType !== null) {
      if (isArrayLike(self, spreadType)) return mutableArrayOrTuple(self, spreadType);
      const arg = args.length > 0 ? args[args.length - 1] : null;
      const element =
        arg !== null && arg.kind === ArgKind.SpreadElement
          ? checkIteratedTypeOfSpreadElement(self, file, spreadType, arg.third)
          : iteratedTypeOfSpread(self, spreadType);
      if (isConst) return readonlyArrayOf(self, element);
      return arrayOf(self, element);
    }
  }
  const length = Math.max(args.length - index, 0);
  const elems = pinned(roomy<u32>(length, 64));
  const flags = pinned(roomy<Wide>(length, 128));
  const end = args.length;
  for (let i = index; i < end; i++) {
    const arg = args[i];
    let ty: u32;
    let flag: Wide;
    switch (arg.kind) {
      case ArgKind.Spread: {
        const list = arg.second;
        if (isArrayLike(self, list)) {
          ty = list;
          flag = ELEM_FLAGS_VARIADIC;
          break;
        }
        ty = arg.first;
        flag = ELEM_FLAGS_REST;
        break;
      }
      case ArgKind.SpreadElement: {
        const list = arg.second;
        if (isArrayLike(self, list)) {
          ty = list;
          flag = ELEM_FLAGS_VARIADIC;
          break;
        }
        const { second: list2, third: operand } = arg;
        ty = checkIteratedTypeOfSpreadElement(self, file, list2, operand);
        flag = ELEM_FLAGS_REST;
        break;
      }
      default: {
        const contextual = isTuple(self, rest)
          ? (contextualElementAt(self, rest, i - index, length, null, null) ?? TYPE_ID_UNKNOWN)
          : contextualIndexedAccess(self, rest, i - index);
        const ty2 = checkArgument(self, file, arg, contextual, context, checkMode);
        const hasPrimitiveContextualType = isConst || mayBePrimitiveOrKey(self, contextual);
        ty = hasPrimitiveContextualType ? regular(self, ty2) : widenLiteral(self, ty2);
        flag = ELEM_FLAGS_REQUIRED;
      }
    }
    elems.push(ty);
    // `tupleNameSource`
    const x = args[i];
    let wide: Wide;
    if (x.kind === ArgKind.Type || x.kind === ArgKind.Spread) {
      const label = x.kind === ArgKind.Type ? x.second : x.kind === ArgKind.Spread ? x.third : unreachable();
      wide = elemFlagsWithLabel(flag, label);
    } else {
      wide = flag;
    }
    flags.push(wide);
  }
  // For a `const` type parameter it's readonly, unless `rest` may be a mutable array type
  // (`isMutableArrayLikeType`).
  let readonly = isConst;
  if (isConst) {
    const anyArray = arrayOf(self, TYPE_ID_ANY);
    for (const m of parts(self, rest)) {
      if (isMutableArrayOrTuple(self, m) || (!isAny(self, m) && !isNullish(self, m) && isAssignable(self, m, anyArray))) readonly = false;
    }
  }
  return normalizedTuple(self, elems.all(), flags.all(), readonly);
}

/** `getIndexedAccessTypeEx(rest, getNumberLiteralType(i), AccessFlagsContextual, nil, nil)` */
function contextualIndexedAccess(self: Checker, rest: TypeId, i: usize): TypeId {
  "use inline";
  return indexedAccessWithFlags(self, rest, numberLiteral(self, i, false), ACCESS_FLAGS_CONTEXTUAL) ?? TYPE_ID_UNKNOWN;
}

/**
 * Returns `ty`, the constraint or default of the type parameter `param`, instantiated with the
 * outer type arguments of the signature `param` belongs to (`outer`). For a clone
 * (`cloneTypeParameter`) that's already done.
 */
export function withOuterTypeArguments(self: Checker, param: TypeId, ty: TypeId, outer: MapperId): TypeId {
  const it = data(self, param).it;
  if (it.kind === TypeDataKind.TypeParam) {
    const enclosingMapper = it.third;
    if (enclosingMapper !== MAPPER_ID_IDENTITY) return ty;
  }
  return instantiate(self, ty, outer);
}

/**
 * `getOptionalCallSignature`: the return type of `sig` for `call`. In an optional chain that
 * may have short-circuited before the call (`nonOptionalType != funcType`), it includes
 * `undefined`.
 */
function returnTypeInChain(self: Checker, file: FileId, call: ExprId, sig: SigId): TypeId {
  const hir = checkerHir(self, file);
  const kind = hir.exprs[call].kind;
  if (kind.kind !== ExprKindTag.Call) return sigReturn(self, sig);
  const c = kind.value;
  const call2 = hir.calls[c];
  if (!chainReceiver(self, file, call2.callee, call2.chain)[1]) return sigReturn(self, sig);
  const sig2 = optionalCallSignature(self, sig);
  const ret = sigReturn(self, sig2);
  return optional(self, ret);
}

/**
 * `getOptionalCallSignature(sig, callChainFlags)` for the call `call`. Returns `sig` itself if
 * `callChainFlags` is `SignatureFlagsNone`.
 */
function optionalCallSignatureInChain(self: Checker, file: FileId, call: ExprId, sig: SigId): SigId {
  const hir = checkerHir(self, file);
  const kind = hir.exprs[call].kind;
  if (kind.kind !== ExprKindTag.Call) return sig;
  const c = kind.value;
  const call2 = hir.calls[c];
  const { callee, chain } = call2;
  if (chain === Chain.No) return sig;
  const clone = optionalCallSignature(self, sig);
  // `nonOptionalType != funcType`
  if (clone !== sig && chainReceiver(self, file, callee, chain)[1]) return clone;
  return sig;
}

/**
 * `getThisArgumentType`: the type of the object the method is accessed on, given that the
 * chain has reached it. `void` if there's no such object.
 */
export function checkerThisArgumentType(self: Checker, file: FileId, thisArg: ExprId | null): TypeId {
  if (thisArg === null) return TYPE_ID_VOID;
  const parentOfExpr = checkerBound(self, file).parentOfExpr(thisArg);
  let chain: Chain;
  if (parentOfExpr.kind === ParentKind.Expr) {
    const access = parentOfExpr.value;
    const kind = fileInCheckedKind(checkerHir(self, file), access);
    if (kind.kind === ExprKindTag.Dot || kind.kind === ExprKindTag.Index) chain = kind.chain;
    else chain = Chain.No;
  } else {
    chain = Chain.No;
  }
  return chainReceiver(self, file, thisArg, chain)[0];
}

/** `getDefaultFromTypeParameter(param) != nil` */
function hasDefault(self: Checker, param: TypeId): boolean {
  const paramData = data(self, param);
  if (paramData.it.kind === TypeDataKind.TypeParam) {
    const { first: file, second: tp, third: enclosingMapper } = paramData.it;
    if (enclosingMapper !== MAPPER_ID_IDENTITY) {
      // A clone has one if the declared type parameter does. No instantiation is requested
      // for a default that doesn't reference a type parameter or is itself a type parameter.
      const declared = typeParam(self, file, tp);
      const default_ = defaultOfTypeParam(self, declared);
      if (default_ === null) return false;
      if (default_ !== null) {
        if (!hasTypeVariables(self, default_)) return true;
        const data2 = data(self, default_);
        if (data2.it.kind === TypeDataKind.TypeParam || data2.it.kind === TypeDataKind.ThisParam) return true;
      }
    }
  }
  return defaultOfTypeParam(self, param) !== null;
}

/** Returns `ty` without `true` and `false`, if both are in it. */
export function withoutBoolean(self: Checker, ty: TypeId): TypeId {
  const tyData = data(self, ty);
  if (tyData.it.kind === TypeDataKind.Union) {
    const parts = tyData.it.value;
    if (parts.includes(TYPE_ID_TRUE) && parts.includes(TYPE_ID_FALSE))
      return filter(self, ty, (given, m) => m !== TYPE_ID_TRUE && m !== TYPE_ID_FALSE);
  }
  return ty;
}

/**
 * `resolveCallExpression` up to the test under `CheckModeSkipGenericFunctions`, as
 * `getResolvedSignature` calls it: the callee is checked with `resolvingSignature` in place
 * and the resolution stack reset. Returns true if the call is deferred.
 */
export function defersCallOfGenericFunction(self: Checker, file: FileId, e: ExprId): boolean {
  const found = self.stack.all().some(item => item.kind === QueryKind.Call && item.first === file && item.second === e);
  if (!enter(self, { kind: QueryKind.Call, first: file, second: e })) return false;
  const resolutionStart = self.resolutionStart;
  if (!found) {
    self.resolutionStart = self.stack.length;
    forgetSignatureResolvedWithin(self, file, e);
  }
  const defers = isCallOfGenericFunctionReturningFunction(self, file, e);
  self.resolutionStart = resolutionStart;
  settleReportedWithoutEntry(self);
  if (!found) {
    storeErrorsOfNestedResolutions(self, file, e);
    if (self.signaturesResolvedWithin.has([file, e])) {
      self.signatureResolvedInCallee = [file, e];
    }
  }
  leave(self, { kind: QueryKind.Call, first: file, second: e });
  return defers;
}

/**
 * `isGenericFunctionReturningFunction` for some signature of the callee of `e`, if `e` is a
 * call without type arguments.
 */
function isCallOfGenericFunctionReturningFunction(self: Checker, file: FileId, e: ExprId): boolean {
  const hir = checkerHir(self, file);
  const kind = hir.exprs[e].kind;
  if (kind.kind !== ExprKindTag.Call) return false;
  const c = kind.value;
  const data = hir.calls[c];
  if (!listAtIsEmpty(data.typeArgs) || hir.exprs[data.callee].kind.kind === ExprKindTag.Super) return false;
  const callee = chainReceiver(self, file, data.callee, data.chain)[0];
  const callee2 = self.nonNullType(callee);
  if (isAny(self, callee2)) return false;
  for (const sig of listDeref<SigId>(signatures(self, callee2, false))) {
    if (listDeref<TypeId>(sigTypeParams(self, sig)).length === 0) continue;
    // `isFunctionType`: an object type with a call signature, whatever else it has.
    const ret = sigReturn(self, sig);
    if (isObjectType(self, ret) && listDeref<SigId>(signatures(self, ret, false)).length !== 0) return true;
  }
  return false;
}

/**
 * `checkExpressionWithContextualType`: `pushContextualType`, `pushInferenceContext`,
 * `checkExpression` (which isn't memoized), and the two pops. Whatever tsgo caches for the
 * nodes inside `e` is cached here too: `resolvedSignature`, `NodeCheckFlagsContextChecked`.
 * `inferenceContext` is moved into `inferenceContexts` for the duration of the check.
 */
export function checkExpressionWithContextualType(
  self: Checker,
  file: FileId,
  e: ExprId,
  contextualType: TypeId,
  inferenceContext: Pinned<Inference> | null,
  checkMode: CheckMode,
): TypeId {
  pushContextualType(self, file, e, contextualType, false);
  const ty = checkWithInferenceContext(self, file, e, contextualType, inferenceContext, checkMode, (c, checkMode) =>
    checkExpressionEx(c, file, e, checkMode),
  );
  popContextualType(self);
  return ty;
}

/** `pushInferenceContext`, `checkExpressionEx` (which isn't memoized), `popInferenceContext`. */
export function checkWithInferenceContext(
  self: Checker,
  file: FileId,
  e: ExprId,
  contextualType: TypeId,
  inferenceContext: Pinned<Inference> | null,
  checkMode: CheckMode,
  check_: (a: Checker, b: CheckMode) => TypeId,
): TypeId {
  const [checkMode2, outside]: [CheckMode, OutsideInferenceContext] = pushInferenceContext(self, file, e, inferenceContext, checkMode);
  const ty = check_(self, checkMode2);
  return popInferenceContext(self, file, e, contextualType, inferenceContext, outside, ty);
}

/**
 * `pushInferenceContext`: puts `inferenceContext` into `inferenceContexts` and starts a
 * check that isn't memoized. Returns the mode of that check, and the argument for
 * `popInferenceContext`.
 */
function pushInferenceContext(
  self: Checker,
  file: FileId,
  e: ExprId,
  inferenceContext: Pinned<Inference> | null,
  checkMode: CheckMode,
): [CheckMode, OutsideInferenceContext] {
  let checkMode2: CheckMode = checkMode | CHECK_MODE_CONTEXTUAL;
  if (inferenceContext !== null) checkMode2 |= CHECK_MODE_INFERENTIAL;
  self.inferenceContexts.push(new InferenceContextInfo(file, e, inferenceContext));
  // A result computed under one pushed contextual type isn't valid under another, or
  // under none.
  const old = self.modeOfRecheck;
  self.modeOfRecheck = checkMode2;
  const outside = new OutsideInferenceContext(old, setRecheckedAside(self), beginRecheck(self));
  return [checkMode2, outside];
}

/**
 * `popInferenceContext`: ends the check that `pushInferenceContext` started, whose result is
 * `ty`. Returns `ty`, without its
 * freshness if `contextualType` is a context for literals.
 */
function popInferenceContext(
  self: Checker,
  file: FileId,
  e: ExprId,
  contextualType: TypeId,
  inferenceContext: Pinned<Inference> | null,
  outside: OutsideInferenceContext,
  ty: TypeId,
): TypeId {
  endRecheck(self, outside.recheck);
  restoreRechecked(self, outside.rechecked);
  self.modeOfRecheck = outside.modeOfRecheck;
  const isLiteralOfContextualType =
    maybeTypeOfKind(self, ty, LITERAL) &&
    holdsFor(instantiateContextualType(self, contextualType, file, e, 0), instantiated => isLiteralContext(self, ty, instantiated));
  const ty2 = isLiteralOfContextualType ? regular(self, ty) : ty;
  self.inferenceContexts.length--;
  if (inferenceContext !== null) inferenceContext.intraExpressionInferenceSites.length = 0;
  return ty2;
}

/**
 * `getSingleSignature`: the single call (or construct) signature of `ty`, if it has none of
 * the other kind.
 */
export function singleSignature(self: Checker, ty: TypeId, kind: SignatureKind, allowMembers: AllowMembers): SigId | null {
  if (!isObjectType(self, ty)) return null;
  const tyMembers = checkerMembers(self, ty);
  if (tyMembers === null) return null;
  const shape = tyMembers.wholeShape();
  const construct = kind === SignatureKind.Construct;
  let own: Lasting<u32[]>;
  let other: Lasting<u32[]>;
  if (construct) {
    own = shape.construct;
    other = shape.call;
  } else {
    own = shape.call;
    other = shape.construct;
  }
  if (
    own.length !== 1 ||
    other.length !== 0 ||
    (allowMembers === AllowMembers.No && !(shape.props.length === 0 && shape.index.length === 0))
  )
    return null;
  return instantiateOnlySig(self, ty, construct, own[0], tyMembers.mapper);
}

/** `getSingleCallSignature` */
export function singleCallSignature(self: Checker, ty: TypeId): SigId | null {
  return singleSignature(self, ty, SignatureKind.Call, AllowMembers.No);
}

/** `getSingleCallOrConstructSignature`. Also returns true if it's a construct signature. */
export function singleCallOrConstructSignature(self: Checker, ty: TypeId): [SigId, boolean] | null {
  const sig = singleSignature(self, ty, SignatureKind.Call, AllowMembers.No);
  if (sig !== null) return [sig, false];
  const signature = singleSignature(self, ty, SignatureKind.Construct, AllowMembers.No);
  return signature !== null ? [signature, true] : null;
}

/** `getOrCreateTypeFromSignature` */
export function typeOfSignature(self: Checker, sig: SigId, construct: boolean): TypeId {
  // It has the symbol of `sig.declaration`.
  const hasNoInstantiableSymbol = !hasInstantiableSymbol(self, sig);
  let shape: Pinned<Shape>;
  if (construct) {
    const base = pinned(Shape.newIn());
    shape = new Shape(
      base.symbolDeclaredAt,
      base.symbol,
      base.props.moved(),
      base.call.moved(),
      /* construct */ vecFromIterIn2<u32>([sig]),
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
      hasNoInstantiableSymbol,
      base.patternAt,
      base.constructedBy,
      base.mapper,
    );
  } else {
    const base = pinned(Shape.newIn());
    shape = new Shape(
      base.symbolDeclaredAt,
      base.symbol,
      base.props.moved(),
      /* call */ vecFromIterIn2<u32>([sig]),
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
      hasNoInstantiableSymbol,
      base.patternAt,
      base.constructedBy,
      base.mapper,
    );
  }
  return synth(self, shape);
}

/**
 * `instantiateSignatureInContextOf`. With `withResult`, inferences are also made from
 * `expected`'s return type, at a lower priority than from its parameters. `compare` is
 * `compareTypes`.
 */
export function instantiateSigInContext(
  self: Checker,
  sig: SigId,
  expected: SigId,
  withResult: boolean,
  compare: (a: Checker, b: TypeId, c: TypeId) => boolean,
): SigId {
  const inference = newInference(self, listDeref<TypeId>(sigTypeParams(self, sig)), sig);
  inference.sourceOuterMapper = outerMapperOfSig(self, expected);
  const all = parameterTypePairs(self, expected, sig).all();
  for (const [source, target] of all) infer(self, inference, source, target, 0);
  if (withResult) {
    // `applyToReturnTypes`: the type of one type predicate is paired with the type of the
    // other.
    done2: {
      const t = sigPredicate(self, sig);
      if (t !== null) {
        const s = sigPredicate(self, expected);
        if (s !== null && t.asserts === s.asserts && t.param === s.param) {
          const source = s.ty;
          const target = t.ty;
          if (source !== null && target !== null) {
            infer(self, inference, source, target, PRIORITY_RETURN);
            break done2;
          }
        }
      }
      const target = sigReturn(self, sig);
      if (hasTypeVariables(self, target)) {
        const source = sigReturn(self, expected);
        infer(self, inference, source, target, PRIORITY_RETURN);
      }
    }
  }
  const mapper = inferenceMapperComparing(self, inference, compare);
  recycleInference(self, inference);
  const instantiated = instantiateSig(self, sig, mapper);
  // `getSignatureInstantiation` erases the type parameters. One that's a clone and is inferred to be itself
  // (`wrap(id)` where `Id<string>` is both the type of `id` and what is expected) leaves the mapper unchanged.
  if (listDeref<TypeId>(sigTypeParams(self, instantiated)).length === 0) return instantiated;
  return withoutFillingInTypeArguments(self, instantiated);
}

/** The name of the type parameter `param`: the name `uniqueTypeParams` gave it, or else the declared name. */
export function typeParamName(self: Checker, param: TypeId): SemaAtom | null {
  const paramData = data(self, param);
  if (paramData.it.kind !== TypeDataKind.TypeParam) return null;
  const { first: file, second: tp, third: enclosingMapper } = paramData.it;
  const declared = checkerHir(self, file).typeParams[tp].name;
  return newTypeParamName(self, declared, enclosingMapper) ?? declared;
}

/**
 * The name that a clone's `enclosingMapper` gives the type parameter declared as `declared`.
 * See `uniqueTypeParams`.
 */
export function newTypeParamName(self: Checker, declared: SemaAtom, enclosingMapper: MapperId): SemaAtom | null {
  if (enclosingMapper === MAPPER_ID_IDENTITY) return null;
  const renamed = checkerTypes(self).map(enclosingMapper, stringLiteral(self, declared, true));
  if (renamed === null) return null;
  const renamedData = data(self, renamed);
  if (renamedData.it.kind === TypeDataKind.StringLit) return renamedData.it.value;
  return null;
}

/**
 * True if `param` has its own symbol, without declarations
 * (`newSymbol(SymbolFlagsTypeParameter, name)`), and therefore none of the modifiers of the
 * type parameter it was cloned from.
 */
export function isRenamedTypeParam(self: Checker, param: TypeId): boolean {
  const it = data(self, param).it;
  if (it.kind === TypeDataKind.TypeParam) {
    const { first: file, second: tp, third: enclosingMapper } = it;
    if (newTypeParamName(self, checkerHir(self, file).typeParams[tp].name, enclosingMapper) !== null) return true;
  }
  return false;
}

/**
 * `newTypeParameter(newSymbol(SymbolFlagsTypeParameter, name))`. Type parameters without a
 * declaration can't be represented, so this is a clone of `param`, renamed the way
 * `uniqueTypeParams` renames. `serial` distinguishes it from `param`'s other clones. It's
 * stored as a mapper entry, like the name.
 */
export function renamedTypeParam(self: Checker, param: TypeId, name: SemaAtom, serial: usize): TypeId | null {
  const paramData = data(self, param);
  if (paramData.it.kind !== TypeDataKind.TypeParam) return null;
  const { first: file, second: tp, third: enclosingMapper } = paramData.it;
  const declared = stringLiteral(self, checkerHir(self, file).typeParams[tp].name, true);
  const pairs = pinned(vecCopied(checkerTypes(self).mapping(enclosingMapper)));
  pairs.retain(typeId => typeId[0] !== declared);
  pairs.push([declared, stringLiteral(self, name, false)]);
  const serial2 = numberLiteral(self, serial, true);
  pairs.push([serial2, serial2]);
  return clonedTypeParam(self, file, tp, checkerTypes(self).mapper(pairs));
}

/**
 * `getUniqueTypeParameters`: returns `own`, with a renamed clone for each type parameter whose
 * name occurs in `inferred` or earlier in `own`. A renamed clone's mapper
 * (`cloneTypeParameter`) maps the fresh string literal type of the declared name to the string
 * literal type of the new name. Instantiation only looks up type parameters, so that entry
 * never reaches a type.
 * A type parameter that keeps its declared name stays unchanged. Its constraint and its
 * default refer to the old siblings.
 * `cloneMapper` resolves a clone's renamed siblings (those of the same function, class or
 * interface with the same mapper) with the clone's mapper, so one that an earlier call renamed
 * is cloned again with the same mapper.
 * Returns `null` if the renamed clones can't be represented.
 * `serial` identifies the argument. Each `getUniqueTypeParameters` call creates its own type
 * parameters, with nothing resolved yet, so one argument's clones are distinct from every
 * other argument's (`renamedTypeParam`).
 */
export function uniqueTypeParams(
  self: Checker,
  inferred: Lasting<TypeId[]>,
  own: Lasting<TypeId[]>,
  serial: usize,
): Pinned<Vec<TypeId>> | null {
  const names = pinned(new Vec<u32>());
  for (const item of inferred) {
    const paramName = typeParamName(self, item);
    if (paramName === null) continue;
    names.push(paramName);
  }
  // The position in `own`, the declared name, the new name.
  const renames = pinned(new Vec<[usize, u32, u32]>());
  for (let position = 0; position < own.length; position++) {
    const param = own[position];
    const name = typeParamName(self, param);
    if (name === null) return null;
    if (!names.all().includes(name)) {
      names.push(name);
      continue;
    }
    // `getUniqueTypeParameterName`
    const text = atoms(self).bytes(name);
    let baseLen: usize = text.length;
    while (baseLen > 1 && isAsciiDigit(text[baseLen - 1])) baseLen--;
    let index: u32 = 1;
    let unique: SemaAtom;
    for (;;) {
      const augmented = pinned(Buf.of(cut(text, 0, baseLen)));
      augmented.add(itoa<u32>(index));
      const augmented2 = atoms(self).intern(augmented.bytes());
      if (!names.all().includes(augmented2)) {
        unique = augmented2;
        break;
      }
      index = (index + 1) >>> 0;
    }
    names.push(unique);
    const paramDecl = typeParamDecl(self, param);
    if (paramDecl === null) return null;
    const declaration = paramDecl[1];
    renames.push([position, stringLiteral(self, declaration.name, true), stringLiteral(self, unique, false)]);
  }
  if (renames.length === 0) return vecCopied<u32>(own);
  // The entries are keyed by declared name, so only siblings share them. The type parameters of a signature are
  // those of a function, or of the class or interface that a construct signature belongs to. `cloneMapper` knows
  // their siblings.
  const siblingSets = pinned(roomy<[u32, u32, u32]>(own.length));
  for (const param of own) {
    const paramData = data(self, param);
    if (paramData.it.kind !== TypeDataKind.TypeParam) return null;
    const { first: file, second: tp, third: enclosingMapper } = paramData.it;
    const scope = checkerBound(self, file).typeParamScope[tp];
    if (scopeIdIsNone(scope)) return null;
    const kind = checkerBound(self, file).scopes[scope].kind;
    if (!(kind.kind === ScopeKindTag.Fn || kind.kind === ScopeKindTag.Class || kind.kind === ScopeKindTag.Interface)) return null;
    siblingSets.push([file, scope, enclosingMapper]);
  }
  const unique = pinned(roomy<u32>(own.length));
  for (let i = 0; i < own.length; i++) {
    const param = own[i];
    const paramData = data(self, param);
    if (paramData.it.kind !== TypeDataKind.TypeParam) return null;
    const { first: file, second: tp, third: enclosingMapper } = paramData.it;
    const all = renames.all();
    const renamesOfSiblings = pinned(new Vec<[u32, u32]>(64));
    for (const item of all) {
      const pair = siblingSets.room[item[0]];
      const siblingSet = siblingSets.room[i];
      if (!(pair[0] === siblingSet[0] && pair[1] === siblingSet[1] && pair[2] === siblingSet[2])) continue;
      renamesOfSiblings.push([item[1], item[2]]);
    }
    const hasNewName = renames.all().some(x => x[0] === i) || isRenamedTypeParam(self, param);
    if (renamesOfSiblings.length === 0 || !hasNewName) {
      unique.push(param);
      continue;
    }
    const pairs = pinned(vecCopied<[u32, u32]>(checkerTypes(self).mapping(enclosingMapper)));
    pairs.retain(typeId => {
      return !renamesOfSiblings.all().some(x => x[0] === typeId[0]);
    });
    pairs.add(renamesOfSiblings.all());
    const serial2 = numberLiteral(self, serial, true);
    if (!pairs.all().some(x => x[0] === serial2)) pairs.push([serial2, serial2]);
    unique.push(clonedTypeParam(self, file, tp, checkerTypes(self).mapper(pairs)));
  }
  return unique;
}

/**
 * `instantiateInstantiableTypes`: instantiates the instantiable types, including those inside
 * a union or an intersection. Object types are left unchanged. `mapperFor` returns the mapper
 * for what a type mentions.
 */
export function instantiateInstantiableTypes(self: Checker, ty: TypeId, mapperFor: (a: Checker, b: TypeId) => MapperId): TypeId {
  if (isInstantiable(self, ty)) {
    const mapper = mapperFor(self, ty);
    return instantiate(self, ty, mapper);
  }
  const tyData = data(self, ty);
  if (tyData.it.kind === TypeDataKind.Union) {
    const parts = tyData.it.value;
    const parts2 = mappedList<u32, u32>(parts, item => instantiateInstantiableTypes(self, item, mapperFor));
    return unionUnreduced(self, parts2.all());
  }
  if (tyData.it.kind === TypeDataKind.Intersection) {
    const parts = tyData.it.value;
    const parts2 = mappedList<u32, u32>(parts, item => instantiateInstantiableTypes(self, item, mapperFor));
    return intersection(self, parts2.all());
  }
  return ty;
}

/**
 * `inferFromAnnotatedParametersAndReturn`: infers to the type parameters in `contextual`, the
 * contextual signature of `func`, from the parameter annotations of `func`, up to a rest
 * parameter, and from its return type annotation.
 * `level` is the inference context's index. The context stays in `inferenceContexts` while an
 * annotation is resolved, which can call `getContextualSignature` for `func` again.
 */
export function inferFromAnnotatedParametersAndReturn(checker: Checker, file: FileId, func: FnId, contextual: SigId, level: usize): void {
  const hir = checkerHir(checker, file);
  const expected = sigParams(checker, contextual);
  const self = hir.fns[func].params;
  const from = self.start;
  const end = (self.start + self.len) >>> 0;
  const count = end - from;
  for (let i = 0; i < count; i++) {
    const p = paramIdFrom(from + i);
    if ((hir.params[p].flags & FLAGS_REST) !== 0) break;
    if (typeNodeIdIsNone(hir.params[p].ty)) continue;
    let source: TypeId = typeFromNode(checker, file, hir.params[p].ty);
    // `isOptionalDeclaration`: with a `?`. A default doesn't count.
    if ((hir.params[p].flags & FLAGS_OPTIONAL) !== 0) source = optional(checker, source);
    const target = paramTypeAt(checker, listDeref(expected), i);
    if (target !== null) inferInVisibleContext(checker, level, source, target);
  }
  if (typeNodeIdIsSome(hir.fns[func].ret)) {
    const source = typeFromNode(checker, file, hir.fns[func].ret);
    const target = sigReturn(checker, contextual);
    inferInVisibleContext(checker, level, source, target);
  }
}

/** `getContextualTypeForArgument`, `getContextualTypeForArgumentAtIndex` */
export function contextualTypeForArgument(self: Checker, file: FileId, call: ExprId, arg: ExprId): TypeId | null {
  if (self.iifeResolving.length !== 0 && self.iifeResolving.all().some(other => other[0] === file && other[1] === call)) {
    // `anySignature`: the contextual type is `any`.
    noteStateWasRead(self);
    return TYPE_ID_ANY;
  }
  const pulls = pullsContextualTypes(self);
  // An immediately invoked function provides no contextual type for an unannotated parameter,
  // because the parameter is typed from its argument (`getContextuallyTypedParameterType`
  // checks the argument under `anySignature`). Once the call is resolved the parameter has
  // that type, and it's the contextual type like any other.
  const hir = checkerHir(self, file);
  if (!pulls) {
    const kind = hir.exprs[call].kind;
    if (kind.kind === ExprKindTag.Call) {
      const c = kind.value;
      const kind2 = hir.exprs[hir.calls[c].callee].kind;
      if (kind2.kind === ExprKindTag.Fn) {
        const func = kind2.value;
        const index = indexOfNode(hir, hir.calls[c].args, arg);
        if (index !== null) {
          const params = hir.fns[func].params;
          let param: ParamId | null;
          if (index < params.len) {
            param = params.at(index);
          } else {
            const from = params.start;
            const end = (params.start + params.len) >>> 0;
            let found: u32 | null = null;
            for (let i = end - 1; i >= from; i--) {
              found = paramIdFrom(i);
              break;
            }
            param = found !== null && (hir.params[found].flags & FLAGS_REST) !== 0 ? found : null;
          }
          if (param !== null && typeNodeIdIsNone(hir.params[param].ty)) return null;
        }
      }
    }
  }
  // The pieces of text come first.
  let id: u32;
  const kind = hir.exprs[call].kind;
  let offset: usize;
  if (kind.kind === ExprKindTag.Call || kind.kind === ExprKindTag.New) {
    id = kind.value;
    offset = 0;
  } else if (kind.kind === ExprKindTag.TaggedTemplate) {
    const id2 = kind.value;
    // `getEffectiveCallArguments` requests their type, whatever the tag is.
    globalRefChecked(self, TemplateStringsArray, []);
    id = id2;
    offset = 1;
  } else {
    return null;
  }
  const indexOfNode2 = indexOfNode(hir, hir.calls[id].args, arg);
  if (indexOfNode2 === null) return null;
  let index: usize = indexOfNode2;
  // `getEffectiveCallArguments`: a spread tuple counts as its elements, anything else as one
  // argument.
  if (spreadIndices(self, file, call, hir.calls[id].args) !== null) {
    const effective = pinned(effectiveArgs(self, file, hir.calls[id].args));
    const all = effective.all();
    let found: usize | null = null;
    let count = 0;
    for (const item of all) {
      const holds =
        item.kind === ArgKind.Expr && item.value === arg ? true : item.kind === ArgKind.SpreadElement && item.part3 === arg ? true : false;
      if (holds) {
        found = count;
        break;
      }
      count++;
    }
    if (found === null) return null;
    index = found;
  }
  // `resolvingSignature`. FOR SPEED the stack isn't searched for a cached call, which is
  // never re-entered.
  const index2 = index + offset;
  const isCached = self.p.calls.lookUp(self.task, [file, call]) !== undefined;
  if (
    !isCached &&
    findResolvedMeanwhile(self, file, call) === null &&
    positionInProgress(self, { kind: QueryKind.Call, first: file, second: call }, 0) !== null
  ) {
    noteStateWasRead(self);
    return TYPE_ID_ANY;
  }
  const resolved = resolvedSignature(self, file, call);
  // `resolveUntypedCall`, `resolveErrorCall`: a signature that yields `any` has no
  // parameters.
  const sig = resolved.sig;
  if (sig === null) return hasAnyFlag(self, resolved.ret) ? TYPE_ID_ANY : null;
  const params = sigParamsWithFirst(self, sig, 0);
  const all = listDeref<SigParam>(params);
  if (all.length > 0) {
    const last = all[all.length - 1];
    if (last.rest && index2 + 1 >= listDeref<SigParam>(params).length) {
      // What `getSpreadArgumentType` pushes for an element of a tuple is more precise.
      return contextualIndexedAccess(self, last.ty, index2 + 1 - listDeref<SigParam>(params).length);
    }
  }
  // `getTypeAtPosition`: where there's no parameter the contextual type is `any`.
  return contextualParamTypeAt(self, sig, listDeref(params), index2) ?? TYPE_ID_ANY;
}
