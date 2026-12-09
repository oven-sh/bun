"use on demand";
"use among threads";
import { Buf, indexOfChar, orderOfBytes } from "../../../rust/buf.ts";
import { holdsFor, unreachable } from "../../../rust/core.ts";
import { ThrownUsize, anyFrom, lastPositionFrom, positionFrom } from "../../../rust/lists.ts";
import { type One, oneOf } from "../../../rust/pointers.ts";
import { Vec, pinned, roomy } from "../../../rust/vec.ts";
import { Wide } from "../../../rust/wide.ts";
import { bitOf, letters, subarray, u64 } from "dough";
import {
  ELABORATE_JSX_COMPONENTS_TABLE,
  GET_INDEX_TYPE_EX_TABLE,
  IterationUse,
  awaitedNoAlias,
  awaitedOrNone,
  cachedTypeOfExpr,
  chainReceiver,
  checkExpressionEx,
  checkGeneratorInstantiationAssignabilityToReturnType,
  checkerUnion,
  contextChecked,
  declarationBelongsToPrivateAmbientMember,
  filter,
  generatorReturnTypes,
  getWidenedLiteralTypeForInitializer,
  intersection,
  isArrayLike,
  isAssignmentTarget,
  iteratedTypeOrElementType,
  iterationTypeOfGeneratorFunctionReturnType,
  mapTypeUnreduced,
  maybeTypeOfKind,
  paddedForPattern,
  quickTypeOfExpr,
  reportImplicitAnyOfName,
  returnTypeNotInResolution,
  symbolOfIdentifier,
  thenableValue,
  typeNodeOfDeclaration,
  typeOfDeclarationInitializer,
  typeOfExpr,
  unionUnreduced,
  unwrapAwaitedType,
} from "../../ahead.ts";
import { fmtParseF64 } from "../../bun-core/fmt.ts";
import { OfFileIdAndExprId, OfFileIdAndPropId } from "../../common/manuals.ts";
import { init, isSafeToRecurse } from "../../model/core/util.ts";
import "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { KNOWN_Iterable, OfU32, PromiseLike, type SemaAtom } from "../atom.ts";
import {
  ClassOwnerKind,
  DeclKind,
  type FnOwner,
  FnOwnerKind,
  JsDeclarationKindTag,
  MemberOwnerKind,
  type Parent,
  ParentKind,
  PatParentKind,
  SYM_FLAGS_MODULE_EXPORTS,
  assignmentDeclarationKind,
  getValueOfDecl,
  symbolIdIsNone,
  symbolIdIsSome,
} from "../bind/index.ts";
import { lacksInstalledBunTypes, moduleOptions } from "./aot/compiled-file.ts";
import { removeCompilerSignatures } from "./aot/program-symbols.ts";
import {
  checkExpressionWithContextualType,
  contextualTypeForArgument,
  iifeParamType,
  instantiateInstantiableTypes,
  isContextSensitive,
  resolvedSignature,
  typeOfSignature,
  withOuterTypeArguments,
  withoutBoolean,
} from "./call.ts";
import { noteCheckedWithContextualType } from "./check-source-file.ts";
import {
  declaredType,
  isInstantiating,
  paramTypeAt,
  sigParams,
  sigParamsWithFirst,
  sigThisType,
  sigTypeParams,
  typeFromNode,
  typeOfParameterAskedFor,
} from "./decl.ts";
import { decoratorCallSignature } from "./decorators.ts";
import { type Passed, parentOfNode, passedOf } from "./errors.ts";
import { returnTypeFromAnnotation } from "./errors-assign.ts";
import { contextualJsxElementAttributesType } from "./errors-jsx.ts";
import { rootDeclaration } from "./errors-names-and-exports.ts";
import { getContainingFunction } from "./errors-statements.ts";
import type { Checker } from "./flow.ts";
import {
  CHECK_MODE_SKIP_CONTEXT_SENSITIVE,
  CONTEXT_FLAGS_NO_CONSTRAINTS,
  CONTEXT_FLAGS_SIGNATURE,
  CONTEXT_FLAGS_SKIP_BINDING_PATTERNS,
  type ContextFlags,
  ContextualInfo,
  type Query,
  QueryKind,
  arrayElement,
  arrayOf,
  atoms as check_Atoms,
  bailedOutFrom,
  beginRecheck,
  checkerBound,
  checkerHir,
  checkerTypes,
  data,
  endRecheck,
  generatorOf,
  getGlobalType,
  globalRefChecked,
  globalTypeOfArity,
  hasAnyFlag,
  hasTypeVariables as check_HasTypeVariables,
  innermostInFlight,
  internKey,
  isAny,
  isDeferred as check_IsDeferred,
  isHalfOfStackInUse,
  isInFlight,
  isInnermostTainted,
  isObjectType,
  isPrimitive,
  isResolving,
  isStackLow,
  isTypeVariable,
  isUnion,
  list,
  markTaintedByPatternFrom,
  nonCacheableMark,
  noteCycle,
  numberLiteral,
  optional,
  optionalProperty,
  outermostInFlight,
  parts as check_Parts,
  regular,
  removeMissingType,
  stringLiteral,
  suspendRecheck,
  synth,
  treesOfAnyFile,
  tuple,
} from "./index.ts";
import {
  Inference,
  elementTypeOfSlice,
  fixingMapper,
  hasInferenceCandidatesOrDefault,
  infer,
  nonFixingMapper,
  recycleInference,
  restTypeAtPosition,
  spareInference,
} from "./infer.ts";
import { JsxNameKind, jsxChildrenPropertyName } from "./jsx.ts";
import { containingTypeOfMappedProp, indexedAccess, isGeneric, keyTypeOfName } from "./mapped.ts";
import { isTopLevelQuery } from "./order.ts";
import {
  baseConstraintOf,
  condPiece,
  fixedLength,
  hasEffectiveRestParameter,
  isAssignable,
  isIntersection,
  mappedKeys,
  mappedNameType,
  mappedOrigin,
  mappedTypeParam,
  parameterCount,
  propertyInType,
  substituteIndexedGenericMapped,
  ternaryHolds,
} from "./relate.ts";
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
  checkerMembers,
  combineMemberSignatures,
  compareSignaturesIdentical,
  compareTypesIdentical,
  declaredMemberName,
  isNoInfer,
  isNumericName,
  memberName,
  numberName,
  outerMapperOfSig,
  propRef,
  propertyNameOfType,
  reduced as shapeReduced,
  signatures,
  structured,
  structuredMembers,
  typeArguments,
  typeOfProp,
  typeOfProperty,
  typeOfPropertyOfType,
  typeOfPropertyOrIndexSignatureOfType,
  typeParametersIdentical,
  typeWithThisArgument,
  typeWithThisArgumentEx,
} from "./shape.ts";
import { isEveryTypeOfKind, isMappedType } from "./shortcuts.ts";
import { membersToSearchForContext } from "./union-property.ts";
import {
  BinOp,
  type CallId,
  type DecoratorOwner,
  DecoratorOwnerKind,
  type ExprId,
  ExprKindTag,
  FLAGS_ASYNC,
  FLAGS_GENERATOR,
  FLAGS_OPTIONAL,
  FLAGS_REST,
  FLAGS_STATIC,
  FnBodyKind,
  type FnId,
  FnKind,
  type IdList,
  JsDocTypeOwnerKind,
  MemberKind,
  type PatId,
  PatKindTag,
  type PropId,
  type PropKey,
  PropKeyKind,
  PropKind,
  type Span,
  StmtKindTag,
  type TypeNodeId,
  TypeNodeKindTag,
  exprIdFrom,
  exprIdIsNone,
  exprIdIsSome,
  fileInIdAt,
  fileInIsInWith,
  fileInJsdocType,
  fileInTemplateOf,
  firstIdentifier,
  fnIdIsSome,
  isDynamicName,
  isEntityNameExpression,
  isParenthesized,
  isStringOrNumericLiteralLike,
  paramIdFrom,
  patElemIdFrom,
  patPropIdFrom,
  propIdFrom,
  propKeyName,
  stmtIdIsSome,
  typeNodeIdIsNone,
  typeNodeIdIsSome,
} from "../hir.ts";
import { fileInCheckedKind } from "../hir/expr-flags.ts";
import { type FileInInArena, type Node, exprIdToNode, nodeIsNone, nodeIsSome, patIdToNode } from "../node.ts";
import type { FileId, Sym } from "../program.ts";
import { ScriptTarget } from "../resolve.ts";
import {
  ELEM_FLAGS_OPTIONAL,
  ELEM_FLAGS_REQUIRED,
  ELEM_FLAGS_REST,
  ELEM_FLAGS_VARIADIC,
  INDEX,
  INSTANTIABLE,
  INSTANTIABLE_NON_PRIMITIVE,
  IndexInfo,
  Literalness,
  MAPPER_ID_IDENTITY,
  type MapperId,
  OriginKeyKind,
  OriginKind,
  PRIMITIVE,
  PROP_FLAGS_OPTIONAL,
  Prop,
  PropSourceKind,
  ProvenanceKey,
  Shape,
  SigDataKind,
  type SigId,
  type SigParam,
  SynthSig,
  TYPE_ID_ANY,
  TYPE_ID_BLANK,
  TYPE_ID_BOOLEAN,
  TYPE_ID_EMPTY_OBJECT,
  TYPE_ID_NON_INFERRABLE_ANY,
  TYPE_ID_SILENT_NEVER,
  TYPE_ID_STRING,
  TYPE_ID_SYMBOL,
  TYPE_ID_TRUE,
  TYPE_ID_UNDEFINED,
  TYPE_ID_UNKNOWN,
  TYPE_ID_VOID,
  TypeDataKind,
  type TypeId,
  TypeKeyKind,
  typeIdIsNever,
} from "../types.ts";
import { BitsOfWord, listDeref, sharedSortBy } from "../util.ts";

/**
 * `includePatternInType` of `getTypeFromBindingPattern`: the type is the contextual type of the
 * pattern's initializer.
 */
export const enum IncludePatternInType {
  No,
  Yes,
}

/** `reportErrors` */
export const enum ReportErrors {
  No,
  Yes,
}

/** `indexOfNode`: returns the index of `e` in `items`, which are in source order. */
export function indexOfNode(hir: Pinned<FileInInArena>, items: IdList<ExprId>, e: ExprId): usize | null {
  const pos = hir.exprs[e].pos;
  const high = items.len;
  let low: usize = 0;
  let high2: usize = high;
  while (low < high2) {
    const middle = low + Math.trunc((high2 - low) / 2);
    if (hir.exprs[fileInIdAt(hir, items, middle)].pos < pos) low = middle + 1;
    else high2 = middle;
  }
  // Missing nodes have no text, so several items can start at the same position.
  const end = items.len;
  let found: usize | null = null;
  for (let item = low; item < end; item++) {
    if (hir.exprs[fileInIdAt(hir, items, item)].pos !== pos) break;
    if (fileInIdAt(hir, items, item) === e) {
      found = item;
      break;
    }
  }
  if (found !== null) return found;
  const range = items.range();
  const all = hir.ids;
  const [rangeFrom, to] = range;
  return positionFrom(rangeFrom, to, i => exprIdFrom(all[i]) === e);
}

/** `contextualInfos` */
export class PushedContextualTypes implements Value {
  constructor(
    readonly infos: Inline<Pinned<Vec<ContextualInfo>>>,
    /** Among the lowest `examined` entries. */
    readonly withTypeVariables: Inline<Pinned<Vec<u32>>>,
    public examined: usize,
    public pushedByCallers: u32,
    /** Indexes into `infos` from `SEARCHED_ONE_BY_ONE` on, lowest first. */
    readonly higher: Inline<Pinned<HashMap<[FileId, ExprId], Pinned<Vec<u32>>, typeof OfFileIdAndExprId>>>,
  ) {}

  static default(): PushedContextualTypes {
    "use inline";
    return new PushedContextualTypes(
      /* infos */ new Vec<ContextualInfo>(),
      /* withTypeVariables */ new Vec<u32>(64),
      /* examined */ 0,
      /* pushedByCallers */ 0,
      /* higher */ HashMap.default2(OfFileIdAndExprId),
    );
  }

  isEmpty(this: Pinned<PushedContextualTypes>): boolean {
    return this.infos.length === 0;
  }

  hasOnlyCaches(this: Pinned<PushedContextualTypes>): boolean {
    return this.pushedByCallers === 0;
  }

  nextUnexamined(this: Pinned<PushedContextualTypes>): TypeId | null | undefined {
    "use inline";
    const at = this.examined;
    return at < this.infos.length ? this.infos.room[at].t : undefined;
  }

  withExamined(this: Pinned<PushedContextualTypes>, hasTypeVariables: boolean): void {
    "use inline";
    if (hasTypeVariables) this.withTypeVariables.push(this.examined >>> 0);
    this.examined++;
  }

  nodesWithTypeVariables(this: Pinned<PushedContextualTypes>, file: FileId): Vec<ExprId> {
    "use inline";
    const all = this.withTypeVariables.all();
    const nodes = pinned(new Vec<u32>(64));
    for (const item of all) {
      const info = this.infos.room[item];
      if (info.file !== file) continue;
      nodes.push(info.node);
    }
    return nodes.moved();
  }

  hasNodeWithTypeVariables(this: Pinned<PushedContextualTypes>, file: FileId): boolean {
    "use inline";
    let left = this.withTypeVariables.all();
    let found: boolean = false;
    for (;;) {
      const left2 = left;
      if (left2.length === 0) break;
      left = subarray(left2, 1);
      if (this.infos.room[left2[0]].file === file) {
        found = true;
        break;
      }
    }
    return found;
  }

  push(this: Pinned<PushedContextualTypes>, info: ContextualInfo): void {
    const at = this.infos.length;
    this.pushedByCallers = (this.pushedByCallers + bitOf(!info.isCache)) >>> 0;
    if (at >= PUSHED_CONTEXTUAL_TYPES_SEARCHED_ONE_BY_ONE) {
      const places = this.higher.getOrInsertWith([info.file, info.node], () => new Vec<u32>(64));
      places.push(at);
    }
    this.infos.push(info);
  }

  pop(this: Pinned<PushedContextualTypes>): void {
    if (this.infos.length === 0) return;
    const info = this.infos.pop();
    const at = this.infos.length;
    if (this.examined > at) {
      this.examined = at;
      if (this.withTypeVariables.length > 0 && this.withTypeVariables.room[this.withTypeVariables.length - 1] === at)
        this.withTypeVariables.length > 0 ? this.withTypeVariables.pop() : null;
    }
    this.pushedByCallers = (this.pushedByCallers - bitOf(!info.isCache)) >>> 0;
    if (at >= PUSHED_CONTEXTUAL_TYPES_SEARCHED_ONE_BY_ONE) this.forgetHighestPlaceOf(info);
  }

  forgetHighestPlaceOf(this: Pinned<PushedContextualTypes>, info: ContextualInfo): void {
    const { file: key, node: key2 } = info;
    const x = this.higher.find([key, key2]);
    if (x !== null) {
      const places = this.higher.rows.values.room[x];
      if (places.length > 0) places.pop();
      if (places.length === 0) {
        const x = this.higher.find([key, key2]);
        if (x !== null) this.higher.rows.remove_2(x);
      }
    }
  }

  find(this: Pinned<PushedContextualTypes>, file: FileId, node: ExprId, includeCaches: boolean): ContextualInfo | null {
    const place = this.placeOf(file, node, includeCaches);
    if (place === null) return null;
    return this.infos.room[place];
  }

  placeOf(this: Pinned<PushedContextualTypes>, file: FileId, node: ExprId, includeCaches: boolean): usize | null {
    "use inline";
    const lower = subarray(this.infos.room, 0, Math.min(this.infos.length, PUSHED_CONTEXTUAL_TYPES_SEARCHED_ONE_BY_ONE));
    const found = positionFrom(0, lower.length, i => {
      const info = lower[i];
      return info.file === file && info.node === node && (includeCaches || !info.isCache);
    });
    if (found !== null || this.infos.length <= PUSHED_CONTEXTUAL_TYPES_SEARCHED_ONE_BY_ONE) return found;
    return this.higherPlaceOf(file, node, includeCaches);
  }

  higherPlaceOf(this: Pinned<PushedContextualTypes>, file: FileId, node: ExprId, includeCaches: boolean): usize | null {
    "use cold";
    const x = this.higher.lookUp([file, node]);
    if (x === undefined) return null;
    let left = x.all();
    let found: usize | null = null;
    for (;;) {
      const left2 = left;
      if (left2.length === 0) break;
      left = subarray(left2, 1);
      const item = left2[0];
      if (includeCaches || !this.infos.room[item].isCache) {
        found = item;
        break;
      }
    }
    return found;
  }
}

const PUSHED_CONTEXTUAL_TYPES_SEARCHED_ONE_BY_ONE: usize = 64;

/**
 * `getSpreadIndices`: returns the first and the last spread among `items`, which are the
 * elements of the array literal or the arguments of the call `owner`.
 */
export function spreadIndices(self: Checker, file: FileId, owner: ExprId, items: IdList<ExprId>): [usize, usize] | null {
  const hir = checkerHir(self, file);
  const find = (): [usize, usize] | null => {
    const range = items.range();
    const all = hir.ids;
    const [from, to] = range;
    const x = positionFrom(from, to, i => {
      const i2 = exprIdFrom(all[i]);
      return hir.exprs[i2].kind.kind === ExprKindTag.Spread;
    });
    if (x === null) return null;
    const itemsRange = items.range();
    const ids = hir.ids;
    const [itemsRangeFrom, itemsRangeTo] = itemsRange;
    const x2 = lastPositionFrom(itemsRangeFrom, itemsRangeTo, i => {
      const i2 = exprIdFrom(ids[i]);
      return hir.exprs[i2].kind.kind === ExprKindTag.Spread;
    });
    if (x2 === null) return null;
    return [x, x2];
  };
  if (items.len <= 16) return find();
  return self.spreadIndicesOfMany.getOrInsertWith([file, owner], () => find());
}

/** `getContainingFunctionOrClassStaticBlock` */
export function enclosingFnOfExpr(self: Checker, file: FileId, e: ExprId): FnId | null {
  "use inline";
  return enclosingFn(self, file, checkerBound(self, file).parentOfExpr(e));
}

/** Same for a direct child of `parent`. */
export function enclosingFn(self: Checker, file: FileId, parent: Parent): FnId | null {
  // As in `enclosingScopeOfExpr`.
  const bound = checkerBound(self, file);
  for (let i = 0; i < UNCACHED_STEPS; i++) {
    const parent2 = parent;
    let parent3: Parent;
    matched: {
      switch (parent2.kind) {
        case ParentKind.Expr: {
          const e = parent2.value;
          if (exprIdIsSome(e)) {
            // FOR SPEED: most steps are these two.
            parent3 = bound.parentOfExpr(e);
            break matched;
          }
          break;
        }
        case ParentKind.Stmt: {
          const s = parent2.value;
          if (stmtIdIsSome(s)) {
            parent3 = bound.parentOfStmt(s);
            break matched;
          }
          break;
        }
        case ParentKind.FnBody:
          return parent2.value;
        case ParentKind.ParamDefault: {
          const p = parent2.value;
          return bound.paramFn[p];
        }
        case ParentKind.None:
        case ParentKind.File:
          return null;
      }
      parent3 = parentOfNode(self, file, parent);
    }
    parent = parent3;
  }
  return enclosingFnFarOut(self, file, parent);
}

const UNCACHED_STEPS: usize = 32;

function enclosingFnFarOut(self: Checker, file: FileId, parent: Parent): FnId | null {
  "use cold";
  const bound = checkerBound(self, file);
  const passed = pinned(new Vec<Passed>());
  let func: FnId | null;
  outer: for (;;) {
    const at = passedOf(parent);
    if (at !== null) {
      const known = self.fnsAround.lookUp([file, at]);
      if (known !== undefined) {
        func = known;
        break;
      }
      passed.push(at);
    }
    const parent2 = parent;
    let parent3: Parent;
    switch (parent2.kind) {
      case ParentKind.FnBody:
        func = parent2.value;
        break outer;
      case ParentKind.ParamDefault: {
        const p = parent2.value;
        func = bound.paramFn[p];
        break outer;
      }
      case ParentKind.None:
      case ParentKind.File:
        func = null;
        break outer;
      default:
        parent3 = parentOfNode(self, file, parent);
    }
    parent = parent3;
  }
  const known = self.fnsAround;
  for (const item of passed.all()) known.insert_2([file, item], func);
  return func;
}

/**
 * Resolves the calls that determine the parameter types of the functions enclosing `e`,
 * outermost first, so that a query about something inside doesn't become circular through
 * them.
 */
export function prepareEnclosing(self: Checker, file: FileId, e: ExprId): void {
  "use inline";
  prepareAncestors(self, file, e);
  prepareContext(self, file, e);
}

/**
 * `prepareParent` for the ancestors of `e`. In the file being checked, `e` and its ancestor
 * expressions are marked on the way up. A descendant of a marked expression is in the same
 * function, which has already been through `prepareOutermostFirst`.
 */
function prepareAncestors(self: Checker, file: FileId, e: ExprId): void {
  const bound = checkerBound(self, file);
  if (self.preparedExprs[0] !== file) {
    if (self.task.file !== file) {
      prepareParent(self, file, bound.parentOfExpr(e));
      return;
    }
    const prepared = self.preparedExprs[1];
    prepared.length = 0;
    prepared.resize(checkerHir(self, file).exprs.length, false);
    self.preparedExprs = [file, prepared];
  }
  let at: ExprId = e;
  for (;;) {
    const old = self.preparedExprs[1].room[at];
    self.preparedExprs[1].room[at] = true;
    if (old) break;
    const parent = bound.parentOfExpr(at);
    if (parent.kind === ParentKind.Expr) {
      at = parent.value;
    } else if (parent.kind === ParentKind.Prop) {
      const p = parent.value;
      at = bound.propOwner[p];
    } else {
      prepareParent(self, file, parent);
      return;
    }
  }
}

/** Same for a query about the parameters or the return type of `func`. */
export function prepareFn(self: Checker, file: FileId, func: FnId): void {
  "use inline";
  prepareParent(self, file, { kind: ParentKind.FnBody, value: func });
}

export function prepareParent(self: Checker, file: FileId, parent: Parent): void {
  "use inline";
  const func = enclosingFn(self, file, parent);
  if (func !== null) prepareOutermostFirst(self, file, func);
}

/**
 * Prepares the functions enclosing `func` first. If `func` has been through here before, all
 * of them are already prepared.
 */
function prepareOutermostFirst(self: Checker, file: FileId, func: FnId): void {
  // Consecutive queries are about the same function.
  if ((self.lastPrepared[0] === file && self.lastPrepared[1] === func) || !self.prepared.insert([file, func])) {
    self.lastPrepared = [file, func];
    return;
  }
  const info = checkerBound(self, file).fns[func];
  const { enclosing, owner } = info;
  if (fnIdIsSome(enclosing)) prepareOutermostFirst(self, file, enclosing);
  if (owner.kind === FnOwnerKind.Expr) {
    const owner2 = owner.value;
    prepareContext(self, file, owner2);
  }
  self.lastPrepared = [file, func];
}

/** If `e` is (part of) an argument, resolves the call. */
function prepareContext(self: Checker, file: FileId, e: ExprId): void {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  let at: ExprId = e;
  for (let i = 0; i < 64; i++) {
    const parentOfExpr = bound.parentOfExpr(at);
    switch (parentOfExpr.kind) {
      case ParentKind.Expr: {
        const parent = parentOfExpr.value;
        const kind = hir.exprs[parent].kind;
        matched2: {
          let c: CallId;
          switch (kind.kind) {
            case ExprKindTag.Call:
              c = kind.value;
              break;
            case ExprKindTag.New:
              c = kind.value;
              break;
            case ExprKindTag.Jsx:
              prepareJsx(self, file, parent);
              return;
            case ExprKindTag.Array:
            case ExprKindTag.Spread:
            case ExprKindTag.NonNull:
            case ExprKindTag.AsConst:
            case ExprKindTag.Satisfies:
            case ExprKindTag.Await:
              at = parent;
              break matched2;
            case ExprKindTag.Cond:
              if (kind.test !== at) {
                at = parent;
                break matched2;
              }
              return;
            case ExprKindTag.Binary:
              if (kind.op === BinOp.Or || kind.op === BinOp.Nullish || kind.op === BinOp.And || kind.op === BinOp.Comma) {
                at = parent;
                break matched2;
              }
              return;
            default:
              return;
          }
          if (
            hir.calls[c].callee !== at &&
            self.p.calls.lookUp(self.task, [file, parent]) === undefined &&
            !isInFlight(self, { kind: QueryKind.Call, first: file, second: parent })
          ) {
            // No query is entered on the way up through calls nested in call arguments, so nothing else
            // checks the stack.
            if (isStackLow(self)) return;
            // The call may itself be an argument, so resolve the outermost enclosing call first. As the
            // outermost query, `resolvedSignature` does that itself. Doing it twice doubles the work
            // per nesting level if the enclosing calls are non-cacheable.
            if (!isTopLevelQuery(self)) prepareContext(self, file, parent);
            resolvedSignature(self, file, parent);
          }
          return;
        }
        continue;
      }
      case ParentKind.Prop: {
        const p = parentOfExpr.value;
        const owner = bound.propOwner[p];
        if (hir.exprs[owner].kind.kind === ExprKindTag.Jsx) {
          prepareJsx(self, file, owner);
          return;
        }
        at = owner;
        continue;
      }
      case ParentKind.FnBody: {
        const f = parentOfExpr.value;
        const owner = bound.fns[f].owner;
        if (owner.kind === FnOwnerKind.Expr) at = owner.value;
        else return;
        continue;
      }
      case ParentKind.Stmt: {
        const s = parentOfExpr.value;
        if (hir.stmts[s].kind.kind === StmtKindTag.Return) {
          const fnId = enclosingFn(self, file, { kind: ParentKind.Stmt, value: s });
          const fnOwner: FnOwner | null = fnId !== null ? bound.fns[fnId].owner : null;
          if (fnOwner !== null && fnOwner.kind === FnOwnerKind.Expr) at = fnOwner.value;
          else return;
          continue;
        }
        break;
      }
    }
    return;
  }
}

/**
 * Resolves what the component of the JSX element `e` accepts, after whatever encloses the
 * element.
 */
function prepareJsx(self: Checker, file: FileId, e: ExprId): void {
  "use inline";
  if (self.p.calls.lookUp(self.task, [file, e]) === undefined && !isInFlight(self, { kind: QueryKind.Call, first: file, second: e })) {
    prepareContext(self, file, e);
    resolvedSignature(self, file, e);
  }
}

/**
 * `impliedByPattern`, as the contextual type of the pattern's initializer. Meanwhile, the
 * pattern's names that its own defaults reference have type `any`, because their types depend
 * on the initializer.
 */
export function contextImpliedByPattern(self: Checker, file: FileId, pat: PatId): TypeId | null {
  return impliedByPattern(self, file, pat, IncludePatternInType.Yes, ReportErrors.No);
}

/** `getTypeFromBindingPattern(pat, includePatternInType, reportErrors)`. `null` for a plain name. */
export function impliedByPattern(
  self: Checker,
  file: FileId,
  pat: PatId,
  forContext: IncludePatternInType,
  reportErrors: ReportErrors,
): TypeId | null {
  const holds =
    forContext === IncludePatternInType.No ||
    holdsFor(checkerHir(self, file).pats[pat].kind, kind => kind.kind === PatKindTag.Missing || kind.kind === PatKindTag.Ident);
  if (holds) return impliedByPatternInner(self, file, pat, forContext, reportErrors);
  if (self.contextualBindingPatterns.length === 0) self.taintsBeforePatterns = isInnermostTainted(self) ? 0xffffffffffffffffn : self.taints;
  self.contextualBindingPatterns.push([file, pat, self.stack.length]);
  const ty = impliedByPatternInner(self, file, pat, forContext, reportErrors);
  if (self.contextualBindingPatterns.length > 0) self.contextualBindingPatterns.pop();
  return ty;
}

/**
 * True if `e` references a binding of a pattern whose implied type is in progress, from within
 * that pattern.
 */
export function isReferenceWithinContextualPattern(self: Checker, file: FileId, e: ExprId, sym: Sym): boolean {
  "use inline";
  return self.contextualBindingPatterns.length !== 0 && sym.file === file && isReferenceWithinOneOfThePatterns(self, file, e, sym);
}

/** True if the first identifier in `e` is declared in a pattern that contains `e`. */
export function refersToEnclosingPattern(self: Checker, file: FileId, e: ExprId): boolean {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  if (exprIdIsNone(e)) return false;
  const symbol = bound.symbolOfExpr(firstIdentifier(hir, e));
  if (symbolIdIsNone(symbol)) return false;
  const all = bound.symbol(symbol).decls;
  const decl = all.length > 0 ? all[0] : null;
  if (!(decl !== null && (decl.kind === DeclKind.Var || decl.kind === DeclKind.Param))) return false;
  const declared = decl.value;
  const item = bound.patParent[declared];
  if (!(item.kind === PatParentKind.Prop || item.kind === PatParentKind.Elem)) return false;
  const pattern = item.first;
  return nodeIsSome(hir.findAncestor(hir.node<ExprId>(e, exprIdToNode), (n: Node): boolean => n === hir.node<PatId>(pattern, patIdToNode)));
}

function isReferenceWithinOneOfThePatterns(self: Checker, file: FileId, e: ExprId, sym: Sym): boolean {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const all = bound.symbol(sym.id).decls;
  const decl = all.length > 0 ? all[0] : null;
  if (!(decl !== null && (decl.kind === DeclKind.Var || decl.kind === DeclKind.Param))) return false;
  const declared = decl.value;
  const item = bound.patParent[declared];
  if (!(item.kind === PatParentKind.Prop || item.kind === PatParentKind.Elem)) return false;
  const pattern = item.first;
  const result = self.contextualBindingPatterns.all().find(item => item[0] === file && item[1] === pattern) ?? null;
  if (result === null) return false;
  const floor = result[2];
  if (nodeIsNone(hir.findAncestor(hir.node<ExprId>(e, exprIdToNode), n => n === hir.node<PatId>(pattern, patIdToNode)))) return false;
  // Results derived from it are only valid while the implied type is in progress, except from
  // the innermost resolution down. tsgo stores `links.resolvedType` and
  // `signature.resolvedReturnType` no matter what's in progress, and reports what it finds.
  const floor2 = Math.min(floor, self.stack.length);
  const count = self.stack.length - floor2;
  let innermost: usize | null = null;
  for (let item = count - 1; item >= 0; item--) {
    const q = self.stack.room[floor2 + item];
    let holds: boolean;
    switch (q.kind) {
      case QueryKind.Pat:
      case QueryKind.ParameterSymbol:
      case QueryKind.Symbol:
      case QueryKind.TypeNode:
      case QueryKind.Return:
      case QueryKind.ReturnAtFirstLook:
        holds = true;
        break;
      default:
        holds = false;
    }
    if (holds) {
      innermost = item;
      break;
    }
  }
  markTaintedByPatternFrom(self, innermost !== null ? floor2 + innermost + 1 : floor2);
  noteCycle(self);
  return true;
}

/** `getTypeFromBindingPattern` */
function impliedByPatternInner(
  self: Checker,
  file: FileId,
  pat: PatId,
  forContext: IncludePatternInType,
  reportErrors: ReportErrors,
): TypeId | null {
  if (isStackLow(self)) return TYPE_ID_BLANK;
  const hir = checkerHir(self, file);
  const kind = hir.pats[pat].kind;
  switch (kind.kind) {
    case PatKindTag.Missing:
    case PatKindTag.Ident:
      return null;
    case PatKindTag.Array: {
      const elems = kind.value;
      // `getTypeFromArrayBindingPattern`
      const end = (elems.start + elems.len) >>> 0;
      const fromStart = elems.start;
      const end2 = (elems.start + elems.len) >>> 0;
      let found: u32 | null = null;
      for (let i = end2 - 1; i >= fromStart; i--) {
        found = patElemIdFrom(i);
        break;
      }
      const restElement = found !== null && hir.patElems[found].isRest ? found : null;
      if (elems.isEmpty() || (elems.len === 1 && restElement !== null)) {
        if (self.p.files.options.target === ScriptTarget.ES5) return arrayOf(self, TYPE_ID_ANY);
        // `createIterableType`, `getGlobalIterableTypeChecked`
        return globalRefChecked(self, KNOWN_Iterable, ELABORATE_JSX_COMPONENTS_TABLE);
      }
      const elemsFrom = elems.start;
      const end3 = (elems.start + elems.len) >>> 0;
      const count = end3 - elemsFrom;
      let found2: usize | null = null;
      for (let item = count - 1; item >= 0; item--) {
        const e = patElemIdFrom(elemsFrom + item);
        if (!(
          restElement === e ||
          hir.pats[hir.patElems[e].pat].kind.kind === PatKindTag.Missing ||
          exprIdIsSome(hir.patElems[e].default_)
        )) {
          found2 = item;
          break;
        }
      }
      const minLength = found2 !== null ? found2 + 1 : 0;
      const types = pinned(roomy<u32>(elems.len));
      const flags = pinned(roomy<Wide>(elems.len));
      const from2 = elems.start;
      const end4 = (elems.start + elems.len) >>> 0;
      const count2 = end4 - from2;
      for (let i = 0; i < count2; i++) {
        const e = patElemIdFrom(from2 + i);
        const elem = hir.patElems[e];
        types.push(
          hir.pats[elem.pat].kind.kind === PatKindTag.Missing
            ? TYPE_ID_ANY
            : typeFromBindingElement(self, file, elem.pat, elem.default_, forContext, reportErrors),
        );
        flags.push(restElement === e ? ELEM_FLAGS_REST : i >= minLength ? ELEM_FLAGS_OPTIONAL : ELEM_FLAGS_REQUIRED);
      }
      const ty = tuple(self, types.all(), flags.all(), false);
      if (forContext === IncludePatternInType.No) return ty;
      // `cloneTypeReference`, `patternForType`
      return checkerTypes(self).internKeyWith(
        { kind: TypeKeyKind.Data, value: data(self, ty) },
        new ProvenanceKey(
          /* alias */ null,
          { kind: OriginKeyKind.None },
          /* isEnum */ false,
          /* storedUnder */ null,
          /* isArrayLiteral */ false,
          /* isArrayPattern */ true,
          /* hasOtherInstantiation */ false,
        ),
      );
    }
    case PatKindTag.Object: {
      const props = kind.value;
      // `getTypeFromObjectBindingPattern`
      const shape = pinned(Shape.newIn());
      let hasComputedNames: boolean = false;
      // Maps a name to its property's index in `shape.props`, if the pattern has many
      // properties.
      const hasMany = props.len > 16;
      const propIndexes = pinned(HashMap.default2<SemaAtom, usize, typeof OfU32>(OfU32));
      const from = props.start;
      const end = (props.start + props.len) >>> 0;
      for (let i = from; i < end; i++) {
        const p = patPropIdFrom(i);
        const prop = hir.patProps[p];
        if (prop.isRest) {
          shape.index.push(IndexInfo.new(TYPE_ID_STRING, TYPE_ID_ANY, false));
          continue;
        }
        // A name that's only known at run time is omitted, and so is a private name,
        // whose `getLiteralTypeFromPropertyName` is `never`.
        const key = prop.key;
        const name = key.kind === PropKeyKind.Private ? null : memberName(self, file, key);
        if (name === null) {
          hasComputedNames = true;
          continue;
        }
        const ty = typeFromBindingElement(self, file, prop.value, prop.default_, forContext, reportErrors);
        const flags = exprIdIsSome(prop.default_) ? PROP_FLAGS_OPTIONAL : 0;
        // The last of two with the same name wins.
        const implied = pinned(
          new Prop(name, flags, { kind: PropSourceKind.Type, value: ty }, MAPPER_ID_IDENTITY, /* nameType */ TYPE_ID_BLANK),
        );
        let earlier: usize | null;
        if (hasMany) {
          earlier = propIndexes.get(name);
        } else {
          const all = shape.props.all();
          earlier = positionFrom(0, all.length, i2 => all[i2].name === name);
        }
        if (earlier !== null) {
          shape.props.room[earlier].become(implied);
        } else {
          if (hasMany) propIndexes.insert(name, shape.props.length);
          shape.props.push(implied);
        }
      }
      // `getNamedMembers`: members without a declaration are ordered by name.
      const atoms = check_Atoms(self);
      sharedSortBy(shape.props.all(), (a, b) => orderOfBytes(atoms.bytes(a.name), atoms.bytes(b.name)));
      // `patternForType`
      if (forContext === IncludePatternInType.Yes) {
        shape.literal = hasComputedNames ? Literalness.PatternWithComputedNames : Literalness.Pattern;
      } else {
        // `ObjectFlagsObjectLiteral`, not fresh.
        shape.literal = Literalness.Literal;
        shape.isRegular = true;
      }
      shape.hasNoInstantiableSymbol = true;
      shape.patternAt = [file, hir.pats[pat].pos];
      return synth(self, shape);
    }
  }
  unreachable();
}

/**
 * `getTypeFromBindingElement` for the element of a pattern that binds `pat` and has the
 * initializer `default`.
 */
export function typeFromBindingElement(
  self: Checker,
  file: FileId,
  pat: PatId,
  default_: ExprId,
  forContext: IncludePatternInType,
  reportErrors: ReportErrors,
): TypeId {
  if (exprIdIsSome(default_)) {
    const contextualType = contextImpliedByPattern(self, file, pat) ?? TYPE_ID_UNKNOWN;
    // `checkDeclarationInitializer(element, CheckModeNormal, contextualType)`
    const root = rootDeclaration(checkerBound(self, file), pat);
    const quick = quickTypeOfExpr(self, file, default_);
    let ty: TypeId;
    if (quick !== null) {
      ty = quick;
    } else {
      if (root.kind === PatParentKind.Param) {
        const root2 = root.value;
        noteCheckedWithContextualType(self, file, root2, default_);
      }
      ty = checkExpressionWithContextualType(self, file, default_, contextualType, null, 0);
    }
    const rootTy = root.kind === PatParentKind.Param ? paddedForPattern(self, file, pat, ty) : ty;
    const ty2 = getWidenedLiteralTypeForInitializer(self, file, pat, rootTy);
    return optional(self, ty2);
  }
  const implied = impliedByPattern(self, file, pat, forContext, reportErrors);
  if (implied !== null) return implied;
  if (reportErrors === ReportErrors.Yes && !declarationBelongsToPrivateAmbientMember(self, file, pat))
    reportImplicitAnyOfName(self, file, pat, TYPE_ID_ANY);
  if (forContext === IncludePatternInType.Yes) return TYPE_ID_NON_INFERRABLE_ANY;
  return TYPE_ID_ANY;
}

/**
 * `patternForType`, as `checkObjectLiteral` queries it. Returns `Some` if `ty` was created
 * from an object pattern as the contextual type of its initializer, or is the type of an
 * object literal that's an assignment target. `Some(true)` means the pattern has names that
 * are only known at run time (`ObjectFlagsObjectLiteralPatternWithComputedProperties`).
 */
export function patternOfType(self: Checker, ty: TypeId): boolean | null {
  const it = data(self, ty).it;
  if (it.kind === TypeDataKind.Synth) {
    const shape = it.value;
    const literal = shape.literal;
    if (literal === Literalness.Pattern) return false;
    if (literal === Literalness.PatternWithComputedNames) return true;
    return null;
  }
  if (it.kind === TypeDataKind.Anon && it.origin.kind === OriginKind.ObjectLiteral) {
    const { first: file, second: e } = it.origin;
    if (isAssignmentTarget(self, file, e)) {
      const hir = checkerHir(self, file);
      const kind = hir.exprs[e].kind;
      if (kind.kind !== ExprKindTag.Object) return null;
      const props = kind.value;
      const keys = checkerUnion(self, GET_INDEX_TYPE_EX_TABLE);
      let hasComputedNames: boolean = false;
      const from = props.start;
      const end = (props.start + props.len) >>> 0;
      for (let i = from; i < end; i++) {
        const p = propIdFrom(i);
        const key = hir.props[p].key;
        if (key.kind === PropKeyKind.Computed) {
          const k = key.value;
          if (memberName(self, file, hir.props[p].key) === null) {
            const key = typeOfExpr(self, file, k);
            const more = isAssignable(self, key, keys);
            hasComputedNames ||= more;
          }
        }
      }
      return hasComputedNames;
    }
  }
  return null;
}

/** `patternForType[t] != nil` */
function isExpectedByPattern(self: Checker, t: TypeId): boolean {
  return checkerTypes(self).isArrayPattern(t) || patternOfType(self, t) !== null;
}

function typeImpliedByPatternWithElements(self: Checker, file: FileId, pat: PatId): TypeId | null {
  const kind = checkerHir(self, file).pats[pat].kind;
  if (kind.kind === PatKindTag.Array) {
    const elems = kind.value;
    if (elems.isEmpty()) return null;
  }
  if (kind.kind === PatKindTag.Object) {
    const props = kind.value;
    if (props.isEmpty()) return null;
  }
  return contextImpliedByPattern(self, file, pat);
}

/** `pushCachedContextualType` */
export function pushCachedContextualType(self: Checker, file: FileId, node: ExprId): void {
  const t = contextualType(self, file, node, 0);
  // `isConstContext` also requests the contextual type of the parentheses around `node`. No type is cached for those, so
  // what it depends on is checked again, even if `node` is already being checked further down the stack.
  if (isParenthesized(checkerHir(self, file), node) && findContextualNode(self, file, node, true) !== null)
    contextualTypeFromParent(self, file, node, 0);
  pushContextualType(self, file, node, t, true);
}

/** `pushContextualType` */
export function pushContextualType(self: Checker, file: FileId, node: ExprId, t: TypeId | null, isCache: boolean): void {
  self.contextual.push(new ContextualInfo(file, node, t, isCache, /* areLiteralsAroundPushed */ null));
}

/** The nodes of `file` with a pushed type that may contain type variables. */
export function pushedWithTypeVariables(self: Checker, file: FileId): Vec<ExprId> {
  examinePushedContextualTypes(self);
  return self.contextual.nodesWithTypeVariables(file);
}

export function hasPushedWithTypeVariables(self: Checker, file: FileId): boolean {
  examinePushedContextualTypes(self);
  return self.contextual.hasNodeWithTypeVariables(file);
}

function examinePushedContextualTypes(self: Checker): void {
  "use inline";
  for (let t: TypeId | null | undefined = self.contextual.nextUnexamined(); t !== undefined; t = self.contextual.nextUnexamined()) {
    const hasTypeVariables = t !== null && check_HasTypeVariables(self, t);
    self.contextual.withExamined(hasTypeVariables);
  }
}

/** `popContextualType` */
export function popContextualType(self: Checker): void {
  self.contextual.pop();
}

/**
 * `findContextualNode`. A node that's checked again while it's being checked has several
 * entries. The search starts at the one pushed first.
 */
export function findContextualNode(self: Checker, file: FileId, node: ExprId, includeCaches: boolean): ContextualInfo | null {
  return self.contextual.find(file, node, includeCaches);
}

/** `getContextualType` */
export function contextualType(self: Checker, file: FileId, e: ExprId, contextFlags: ContextFlags): TypeId | null {
  "use inline";
  const ty = contextualTypeOrUnresolved(self, file, e, contextFlags);
  if (ty === null) return null;
  return ty !== TYPE_ID_BLANK ? ty : null;
}

/** Same, but `UNRESOLVED` where what says it is being resolved. */
export function contextualTypeOrUnresolved(self: Checker, file: FileId, e: ExprId, contextFlags: ContextFlags): TypeId | null {
  const hir = checkerHir(self, file);
  // `getContextualType`: a node inside a `with` statement has no contextual type.
  const list = hir.withBodies;
  if ((list !== null ? list.all() : []).length !== 0 && fileInIsInWith(hir, hir.exprs[e].pos)) return null;
  // "Cached contextual types are obtained with no ContextFlags, so we can only consult them
  // for requests with no ContextFlags."
  const info = findContextualNode(self, file, e, contextFlags === 0);
  if (info !== null) return info.t;
  return contextualTypeFromParent(self, file, e, contextFlags);
}

/** `getContextualTypeForDecorator` */
function typeOfDecorator(self: Checker, file: FileId, decorated: DecoratorOwner): TypeId | null {
  "use inline";
  const sig = decoratorCallSignature(self, file, decorated);
  if (sig === null) return null;
  return typeOfSignature(self, sig, false);
}

function contextualTypeFromParent(self: Checker, file: FileId, e: ExprId, contextFlags: ContextFlags): TypeId | null {
  "use noinline";
  if (!isSafeToRecurse(init()) && isStackLow(self)) return null;
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  // `getContextualType` has no case for a TypeQuery or QualifiedName parent. The binder
  // parents the operand of a `typeof` type to the enclosing function or property only so that
  // `this` resolves.
  const list = bound.typeQueryOperands;
  if ((list !== null ? list.all() : []).length !== 0 && bound.isInTypeQuery(e)) return null;
  const parentOfExpr = bound.parentOfExpr(e);
  switch (parentOfExpr.kind) {
    case ParentKind.VarInit: {
      const d = parentOfExpr.value;
      const decl = hir.varDecls[d];
      if (typeNodeIdIsSome(decl.ty)) return typeFromNode(self, file, decl.ty);
      if ((contextFlags & CONTEXT_FLAGS_SKIP_BINDING_PATTERNS) === CONTEXT_FLAGS_SKIP_BINDING_PATTERNS) return null;
      return typeImpliedByPatternWithElements(self, file, decl.pat);
    }
    case ParentKind.ParamDefault: {
      const p = parentOfExpr.value;
      if (typeNodeIdIsSome(hir.params[p].ty)) return typeFromNode(self, file, hir.params[p].ty);
      const func = bound.paramFn[p];
      const ty = contextualParamType(self, file, func, (p - hir.fns[func].params.start) >>> 0);
      if (ty !== null) return ty;
      if (ty === null && (contextFlags & CONTEXT_FLAGS_SKIP_BINDING_PATTERNS) !== 0) return null;
      return typeImpliedByPatternWithElements(self, file, hir.params[p].pat);
    }
    case ParentKind.MemberInit: {
      const m = parentOfExpr.value;
      if (typeNodeIdIsSome(hir.members[m].ty)) return typeFromNode(self, file, hir.members[m].ty);
      // `getContextualTypeForStaticPropertyDeclaration`
      if ((hir.members[m].flags & FLAGS_STATIC) !== 0) {
        const item = bound.memberOwner[m];
        if (item.kind === MemberOwnerKind.Class) {
          const c = item.value;
          const boundItem = bound.classOwner[c];
          if (boundItem.kind === ClassOwnerKind.Expr) {
            const class_ = boundItem.value;
            const expected = contextualType(self, file, class_, contextFlags);
            if (expected === null) return null;
            const name = declaredMemberName(self, file, hir.members[m].key);
            if (name === null) return null;
            return contextualProperty(self, expected, name);
          }
        }
      }
      return null;
    }
    case ParentKind.FnBody:
      return contextualReturnType(self, file, parentOfExpr.value, contextFlags);
    case ParentKind.Stmt: {
      const s = parentOfExpr.value;
      const kind = hir.stmts[s].kind;
      if (kind.kind === StmtKindTag.Return) {
        const f = enclosingFn(self, file, { kind: ParentKind.Stmt, value: s });
        if (f === null) return null;
        return contextualReturnType(self, file, f, contextFlags);
      }
      if (kind.kind === StmtKindTag.ExportDefault || kind.kind === StmtKindTag.ExportAssign) {
        // `tryGetTypeFromTypeNode(parent)`
        const annotation = fileInJsdocType(hir, { kind: JsDocTypeOwnerKind.Export, value: s });
        return typeNodeIdIsSome(annotation) ? typeFromNode(self, file, annotation) : null;
      }
      return null;
    }
    case ParentKind.Prop: {
      const p = parentOfExpr.value;
      // `getContextualTypeForObjectLiteralElement`: `element.Type()`
      const list = hir.jsdocTypes;
      if ((list !== null ? list.all() : []).length !== 0) {
        const annotation = fileInJsdocType(hir, { kind: JsDocTypeOwnerKind.Prop, value: p });
        if (typeNodeIdIsSome(annotation)) return typeFromNode(self, file, annotation);
      }
      const owner = bound.propOwner[p];
      const prop = hir.props[p];
      if (hir.exprs[owner].kind.kind === ExprKindTag.Jsx) {
        if (prop.kind === PropKind.Spread) return contextualJsxElementAttributesType(self, file, owner);
        const props = apparentTypeOfContextualTypeOfJsxAttributes(self, file, owner, contextFlags);
        if (props === null) return null;
        const name = memberName(self, file, prop.key);
        if (name === null) return null;
        return contextualPropertyOfValue(self, file, e, props, name, null);
      }
      // A spread expression's contextual type is the literal's, unmodified, so a type
      // parameter stays a type parameter.
      if (prop.kind === PropKind.Spread) return contextualType(self, file, owner, contextFlags);
      const context = apparentTypeOfContextualType(self, file, owner, contextFlags);
      if (context === null) return null;
      const key = prop.key;
      if (!(key.kind === PropKeyKind.Computed && isDynamicName(hir, key.value))) {
        // `symbol.Name`, as the binder has it. A missing name is the empty string.
        const name = declaredMemberName(self, file, key);
        if (name !== null) return contextualPropertyOfValue(self, file, e, context, name, null);
        return contextualIndex(self, context, TYPE_ID_STRING);
      }
      const nameExpression = key.value;
      const exprType = typeOfExpr(self, file, nameExpression);
      const nameType = regular(self, exprType);
      const name = memberName(self, file, prop.key);
      if (name !== null) {
        // `hasLateBindableName`: `[zero]` is a number.
        if (isEntityNameExpression(hir, nameExpression)) {
          const nameType2: TypeId | null = nameType;
          return contextualPropertyOfValue(self, file, e, context, name, nameType2);
        }
        const found = contextualPropertyOfValue(self, file, e, context, name, null);
        if (found !== null) return found;
      }
      // `getLiteralTypeFromPropertyName`
      return contextualIndex(self, context, nameType === TYPE_ID_BLANK ? TYPE_ID_STRING : nameType);
    }
    case ParentKind.Expr: {
      const parent = parentOfExpr.value;
      return contextualTypeInExpr(self, file, e, parent, contextFlags);
    }
    case ParentKind.ClassDecorator:
      return typeOfDecorator(self, file, { kind: DecoratorOwnerKind.Class, value: parentOfExpr.value });
    case ParentKind.MemberDecorator:
      return typeOfDecorator(self, file, { kind: DecoratorOwnerKind.Member, value: parentOfExpr.value });
    case ParentKind.ParamDecorator:
      return typeOfDecorator(self, file, { kind: DecoratorOwnerKind.Param, value: parentOfExpr.value });
    case ParentKind.PatPropDefault: {
      const p = parentOfExpr.value;
      return contextualTypeForDefaultOfElement(self, file, hir.patProps[p].value, contextFlags);
    }
    case ParentKind.PatElemDefault: {
      const p = parentOfExpr.value;
      return contextualTypeForDefaultOfElement(self, file, hir.patElems[p].pat, contextFlags);
    }
    default:
      return null;
  }
}

/**
 * `getContextualTypeForInitializerExpression` for the default of `pat`, an element of a
 * pattern.
 */
function contextualTypeForDefaultOfElement(self: Checker, file: FileId, pat: PatId, contextFlags: ContextFlags): TypeId | null {
  "use inline";
  const ty = contextualTypeForBindingElement(self, file, pat);
  if (ty !== null) return ty;
  if (ty === null && (contextFlags & CONTEXT_FLAGS_SKIP_BINDING_PATTERNS) !== 0) return null;
  return typeImpliedByPatternWithElements(self, file, pat);
}

/**
 * `getContextualTypeForBindingElement`: the type of the value that the default of `pat`, an
 * element of a pattern, replaces.
 */
function contextualTypeForBindingElement(self: Checker, file: FileId, pat: PatId): TypeId | null {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const item = bound.patParent[pat];
  let parent: u32;
  let keyOrIndex: PropKey | ThrownUsize;
  if (item.kind === PatParentKind.Prop && !hir.patProps[item.second].isRest) {
    const { first: parent2, second: prop } = item;
    // `IsComputedNonLiteralName`: a name that has to be evaluated isn't looked up.
    const key = hir.patProps[prop].key;
    if (key.kind === PropKeyKind.Computed) {
      if (!isStringOrNumericLiteralLike(hir, key.value)) return null;
    }
    parent = parent2;
    keyOrIndex = hir.patProps[prop].key;
  } else if (item.kind === PatParentKind.Elem && !hir.patElems[item.second].isRest) {
    const { first: parent2, second: elem } = item;
    const kind = hir.pats[parent2].kind;
    if (kind.kind !== PatKindTag.Array) return null;
    const elems = kind.value;
    // A pattern in place of a name provides its own implied type.
    if (hir.pats[pat].kind.kind !== PatKindTag.Ident) return null;
    parent = parent2;
    keyOrIndex = new ThrownUsize((elem - elems.start) >>> 0);
  } else {
    return null;
  }
  const boundItem = bound.patParent[parent];
  let parentTy: TypeId;
  switch (boundItem.kind) {
    case PatParentKind.Var: {
      const d = boundItem.value;
      if (typeNodeIdIsSome(hir.varDecls[d].ty)) {
        parentTy = typeFromNode(self, file, hir.varDecls[d].ty);
        break;
      }
      const boundItemD = boundItem.value;
      if (exprIdIsSome(hir.varDecls[boundItemD].init)) {
        const declarationInitializer = checkDeclarationInitializer(self, file, parent, hir.varDecls[boundItemD].init, false);
        if (declarationInitializer === null) return null;
        parentTy = declarationInitializer;
        break;
      }
      return null;
    }
    case PatParentKind.Param: {
      const p = boundItem.value;
      if (typeNodeIdIsSome(hir.params[p].ty)) {
        parentTy = typeFromNode(self, file, hir.params[p].ty);
        break;
      }
      const boundItemP = boundItem.value;
      const func = bound.paramFn[boundItemP];
      const ty = contextualParamType(self, file, func, (boundItemP - hir.fns[func].params.start) >>> 0);
      if (ty !== null) {
        parentTy = ty;
      } else if (ty === null && exprIdIsSome(hir.params[boundItemP].default_)) {
        const declarationInitializer = checkDeclarationInitializer(self, file, parent, hir.params[boundItemP].default_, true);
        if (declarationInitializer === null) return null;
        parentTy = declarationInitializer;
      } else {
        return null;
      }
      break;
    }
    case PatParentKind.Prop:
    case PatParentKind.Elem: {
      const contextualType = contextualTypeForBindingElement(self, file, parent);
      if (contextualType === null) return null;
      parentTy = contextualType;
      break;
    }
    default:
      return null;
  }
  if (!(keyOrIndex instanceof ThrownUsize)) {
    const name = memberName(self, file, keyOrIndex);
    if (name === null) return null;
    return typeOfPropertyOfType(self, parentTy, name);
  }
  const index = keyOrIndex.error;
  return contextualElementAt(self, parentTy, index, null, null, null);
}

/**
 * `checkDeclarationInitializer(parent, CheckModeNormal, nil)` for `getContextualTypeForBindingElement`: `parent`
 * is the variable, or the parameter if `isParameter`, whose name is the pattern `name`. For `null`, see
 * `checkInitializerCached`.
 */
function checkDeclarationInitializer(self: Checker, file: FileId, name: PatId, initializer: ExprId, isParameter: boolean): TypeId | null {
  "use inline";
  const ty = checkInitializerCached(self, file, initializer);
  if (ty === null) return null;
  return isParameter ? paddedForPattern(self, file, name, ty) : ty;
}

/**
 * `getQuickTypeOfExpression`, then `checkExpressionCached`. The latter has no re-entrancy guard, so an initializer
 * that's being checked is checked again, until one of the visits returns and assigns `links.resolvedType`.
 *
 * A function whose first check (`NodeCheckFlagsContextChecked`) leads here starts a visit, which skips that
 * function and reaches the next one. So there are as many nested visits as there are such functions. tsgo's stack
 * grows on demand. Here, once half of the stack is in use, a nested visit doesn't start another visit and returns
 * `null` instead. The caller's result isn't stored, so it asks again from lower on the stack, after
 * `links.resolvedType` is assigned.
 */
function checkInitializerCached(self: Checker, file: FileId, initializer: ExprId): TypeId | null {
  const q: Query = { kind: QueryKind.Expr, first: file, second: initializer };
  const from = Math.min(self.resolutionStart, self.stack.length);
  const outermost = outermostInFlight(self, q, from);
  if (outermost === null) {
    const outer = suspendRecheck(self);
    const ty = typeOfDeclarationInitializer(self, file, initializer);
    endRecheck(self, outer);
    return ty;
  }
  // `typeOfDeclarationInitializer` would enter the expression again.
  const quick = quickTypeOfExpr(self, file, initializer);
  if (quick !== null) return quick;
  const serial = self.frames.room[outermost].serial;
  const frames = self.frames;
  self.initializersResolvedByNestedVisit.retain(it => {
    const at = it[0];
    return at < frames.length && frames.room[at].serial === it[1];
  });
  const result = self.initializersResolvedByNestedVisit.all().find(item => item[1] === serial) ?? null;
  if (result !== null) {
    const ty = result[2];
    return ty;
  }
  const innermost = innermostInFlight(self, q);
  if (innermost !== null && innermost !== outermost && isHalfOfStackInUse(self)) {
    const from2 = innermost + 1;
    let stored: usize | null = null;
    let count = 0;
    for (let i = from2; i < self.stack.length; i++) {
      const inFlight = self.stack.room[i];
      let holds: boolean;
      if (inFlight.kind === QueryKind.LiteralProp) {
        // A visit's frames don't store anything, up to the first frame that isn't rechecked.
        holds = false;
      } else if (inFlight.kind === QueryKind.Expr) {
        const { first: of, second: e } = inFlight;
        const kind = checkerHir(self, of).exprs[e].kind;
        if (
          kind.kind === ExprKindTag.Ident ||
          kind.kind === ExprKindTag.This ||
          kind.kind === ExprKindTag.Dot ||
          kind.kind === ExprKindTag.Index
        ) {
          holds = true;
        } else {
          holds = false;
        }
      } else {
        holds = true;
      }
      if (holds) {
        stored = count;
        break;
      }
      count++;
    }
    const top = Math.max(self.stack.length - 1, innermost + 1);
    bailedOutFrom(self, stored !== null ? innermost + 1 + stored : top);
    return null;
  }
  // Results rechecked under a pushed contextual type aren't valid for this recheck, which has
  // nothing pushed, and vice versa.
  const foundOutside: [
    Pinned<HashMap<[FileId, ExprId], TypeId, typeof OfFileIdAndExprId>>,
    Pinned<HashMap<[FileId, PropId], TypeId, typeof OfFileIdAndPropId>>,
  ] = setRecheckedAside(self);
  const outer = beginRecheck(self);
  const ty = checkExpressionEx(self, file, initializer, 0);
  endRecheck(self, outer);
  restoreRechecked(self, foundOutside);
  // Of two nested visits, the outer one assigns last. A visit that was rejected assigns
  // nothing.
  if (ty !== TYPE_ID_BLANK) {
    const all = self.initializersResolvedByNestedVisit.all();
    let one: One<[usize, u64, u32]> | null = null;
    for (let i = 0; i < all.length; i++) {
      if (all[i][1] === serial) {
        one = oneOf(all, i);
        break;
      }
    }
    if (one !== null) one[0] = [one[0][0], one[0][1], ty];
    else self.initializersResolvedByNestedVisit.push([outermost, serial, ty]);
  }
  return ty;
}

/**
 * `contextualProperty` for the property's value `e`. A literal or a function is queried again
 * for everything nested in it, so its result is cached if it's final.
 */
function contextualPropertyOfValue(
  self: Checker,
  file: FileId,
  e: ExprId,
  context: TypeId,
  name: SemaAtom,
  nameType: TypeId | null,
): TypeId | null {
  const kind = checkerHir(self, file).exprs[e].kind;
  if (
    !(kind.kind === ExprKindTag.Object || kind.kind === ExprKindTag.Array || kind.kind === ExprKindTag.Fn) ||
    self.contextualBindingPatterns.length !== 0
  )
    return contextualPropertyEx(self, context, name, nameType);
  const x = self.contextualProperties.lookUp([context, name, nameType]);
  if (x !== undefined) return x;
  const before = nonCacheableMark(self);
  const found = contextualPropertyEx(self, context, name, nameType);
  if (isCacheableSince(self, before)) self.contextualProperties.insert_2([context, name, nameType], found);
  return found;
}

/** `getTypeOfPropertyOfContextualType` */
export function contextualProperty(self: Checker, context: TypeId, name: SemaAtom): TypeId | null {
  return contextualPropertyEx(self, context, name, null);
}

/**
 * `getTypeOfPropertyOfContextualTypeEx`: the type of the property `name` in each member of
 * `context`. `nameType` is the key type used to look for an index signature, if it isn't the
 * name.
 */
function contextualPropertyEx(self: Checker, context: TypeId, name: SemaAtom, nameType: TypeId | null): TypeId | null {
  // `mapTypeEx`
  if (typeIdIsNever(context)) return context;
  const parts = check_Parts(self, context);
  const membersToSearch = membersToSearchForContext(self, context, name);
  const types = pinned(new Vec<u32>(64));
  if (membersToSearch !== null) {
    const all = membersToSearch.all();
    for (let part = 0; part < all.length; part++) {
      const word = all[part];
      const iterator: Pinned<BitsOfWord> = new BitsOfWord(word);
      for (let next: usize | null = iterator.next(); next !== null; next = iterator.next()) {
        const at = part * 64 + next;
        const t = contextualPropertyOfMember(self, parts[at], name, nameType);
        if (t !== null) types.push(t);
      }
    }
  } else {
    for (const part of parts) {
      const t = contextualPropertyOfMember(self, part, name, nameType);
      if (t !== null) types.push(t);
    }
  }
  if (types.length === 0) return null;
  return unionUnreduced(self, types.all());
}

/** The `mapTypeEx` callback in `getTypeOfPropertyOfContextualTypeEx`. */
function contextualPropertyOfMember(self: Checker, part: TypeId, name: SemaAtom, nameType: TypeId | null): TypeId | null {
  if (isIntersection(self, part)) return contextualPropertyOfIntersection(self, part, name, nameType);
  if (!isObjectType(self, part)) return null;
  if (isGenericMappedWithoutRemapping(self, part)) return contextualPropertyOfGenericMapped(self, part, name, nameType);
  const declared = concreteContextualProperty(self, part, name);
  if (declared !== null) return declared;
  return contextualTypeFromIndexInfos(self, part, name, nameType);
}

/**
 * Same for the intersection `whole`: the declared properties of its members and, only if none
 * declares it, their index signatures.
 */
function contextualPropertyOfIntersection(self: Checker, whole: TypeId, name: SemaAtom, nameType: TypeId | null): TypeId | null {
  // `appendContextualPropertyTypeConstituent`: `any` carries no information, and must not
  // absorb the other constituents.
  const wholeData = data(self, whole);
  if (wholeData.it.kind !== TypeDataKind.Intersection) return null;
  const members = wholeData.it.value;
  const found = pinned(new Vec<u32>(64));
  const candidates = pinned(new Vec<u32>(64));
  let ignoreIndexInfos: boolean = false;
  for (const m of members) {
    if (!isObjectType(self, m)) continue;
    // A generic mapped type contributes no index signatures.
    if (isGenericMappedWithoutRemapping(self, m)) {
      const property = contextualPropertyOfGenericMapped(self, m, name, nameType);
      const typeId = property !== null ? (hasAnyFlag(self, property) ? TYPE_ID_UNKNOWN : property) : null;
      if (typeId !== null) found.push(typeId);
      continue;
    }
    const declared = concreteContextualProperty(self, m, name);
    if (declared !== null) {
      ignoreIndexInfos = true;
      candidates.length = 0;
      found.push(hasAnyFlag(self, declared) ? TYPE_ID_UNKNOWN : declared);
    } else if (declared === null && !ignoreIndexInfos) {
      candidates.push(m);
    }
  }
  for (const m of candidates.all()) {
    const indexed = contextualTypeFromIndexInfos(self, m, name, nameType);
    const typeId = indexed !== null ? (hasAnyFlag(self, indexed) ? TYPE_ID_UNKNOWN : indexed) : null;
    if (typeId !== null) found.push(typeId);
  }
  if (found.length === 0) return null;
  if (found.length === 1) {
    const only = found.room[0];
    return only;
  }
  return intersection(self, found.all());
}

/** `isGenericMappedType(t) && getMappedTypeNameTypeKind(t) != MappedTypeNameTypeKindRemapping` */
function isGenericMappedWithoutRemapping(self: Checker, t: TypeId): boolean {
  if (!isMappedType(self, t) || !isGeneric(self, t)) return false;
  const renamed = mappedNameType(self, t);
  if (renamed !== null) {
    // An `as` clause that yields the key or `never` only filters keys.
    const key = mappedTypeParam(self, t);
    return isAssignable(self, renamed, key);
  }
  return true;
}

/**
 * `getIndexedMappedTypeSubstitutedTypeOfContextualType`: the property type a generic mapped
 * type produces for the key `name`.
 */
function contextualPropertyOfGenericMapped(self: Checker, t: TypeId, name: SemaAtom, nameType: TypeId | null): TypeId | null {
  let key: TypeId;
  if (nameType !== null) {
    key = nameType;
  } else if (nameType === null && check_Atoms(self).isSymbolName(name)) {
    // A symbol name represents that symbol.
    const keyType = keyTypeOfName(self, name);
    if (keyType === null) return null;
    key = keyType;
  } else {
    key = stringLiteral(self, name, false);
  }
  const keys = mappedKeys(self, t);
  const renamed = mappedNameType(self, t);
  if (renamed !== null && isExcludedMappedPropertyName(self, renamed, key)) return null;
  if (isExcludedMappedPropertyName(self, keys, key)) return null;
  // `getBaseConstraintOrType`
  const widest = baseConstraintOf(self, keys) ?? keys;
  if (!isAssignable(self, key, widest)) return null;
  // `undefined` is preserved where the mapped type makes properties optional.
  return substituteIndexedGenericMapped(self, t, key);
}

/** `isExcludedMappedPropertyName`: `K extends X ? never : K` means "not an `X`". */
function isExcludedMappedPropertyName(self: Checker, t: TypeId, key: TypeId): boolean {
  const data2 = data(self, t);
  if (data2.it.kind === TypeDataKind.Cond) {
    const check_ = condPiece(self, t, 0);
    const yes = condPiece(self, t, 2);
    const no = condPiece(self, t, 3);
    if (!typeIdIsNever(shapeReduced(self, yes)) || actualTypeVariable(self, no) !== actualTypeVariable(self, check_)) return false;
    const extends_ = condPiece(self, t, 1);
    return isAssignable(self, key, extends_);
  }
  if (data2.it.kind === TypeDataKind.Intersection) {
    const parts = data2.it.value;
    return parts.some(x => isExcludedMappedPropertyName(self, x, key));
  }
  return false;
}

/** `getTypeOfConcretePropertyOfContextualType` */
function concreteContextualProperty(self: Checker, part: TypeId, name: SemaAtom): TypeId | null {
  const partMembers = checkerMembers(self, part);
  if (partMembers === null) return null;
  const property = propertyInType(self, part, partMembers, name);
  if (property === null) return null;
  const [prop, mapper] = property;
  // `isCircularMappedProperty`
  const source = prop.source;
  if (source.kind === PropSourceKind.Mapped) {
    const containingType = containingTypeOfMappedProp(self, source.first, prop);
    if (isResolving(self, { kind: QueryKind.MappedProp, first: containingType, second: prop.name })) return null;
  }
  const ty = typeOfProp(self, prop, mapper);
  return removeMissingType(self, ty, (prop.flags & PROP_FLAGS_OPTIONAL) !== 0);
}

/** `getTypeFromIndexInfosOfContextualType` */
function contextualTypeFromIndexInfos(self: Checker, part: TypeId, name: SemaAtom, nameType: TypeId | null): TypeId | null {
  // An index past the fixed prefix of a tuple falls in the part covered by its rest element.
  const partData = data(self, part);
  if (partData.it.kind === TypeDataKind.Tuple) {
    const flags = partData.it.flags;
    if (isNumericName(self, name)) {
      const f642 = fmtParseF64(check_Atoms(self).bytes(name));
      if (f642 !== null && f642 >= 0) {
        const elems = typeArguments(self, part);
        const fixed = fixedLength(flags);
        const rest = elementTypeOfSlice(self, elems, flags, fixed, 0, true);
        if (rest !== null) return rest;
      }
    }
  }
  const members = structuredMembers(self, part);
  if (members === null) return null;
  // A symbol name uses the index signature for symbols.
  const info =
    nameType !== null
      ? applicableIndexInfo(self, members, nameType)
      : nameType === null && check_Atoms(self).isSymbolName(name)
        ? applicableIndexInfo(self, members, TYPE_ID_SYMBOL)
        : applicableIndexInfoForName(self, members, name);
  if (info === null) return null;
  return info.value;
}

/** `getApplicableIndexInfo`, member by member, for a name whose type `key` is all that's known. */
function contextualIndex(self: Checker, context: TypeId, key: TypeId): TypeId | null {
  // `mapTypeEx`
  if (typeIdIsNever(context)) return context;
  const types = pinned(new Vec<u32>());
  for (const part of check_Parts(self, context)) {
    const members = structuredMembers(self, part);
    if (members !== null) {
      const info = applicableIndexInfo(self, members, key);
      if (info !== null) types.push(info.value);
    }
  }
  return types.length !== 0 ? unionUnreduced(self, types.all()) : null;
}

/** `getApparentTypeOfContextualType` */
export function apparentTypeOfContextualType(self: Checker, file: FileId, e: ExprId, contextFlags: ContextFlags): TypeId | null {
  const typeId = contextualType(self, file, e, contextFlags);
  if (typeId === null) return null;
  const apparent = apparentContextualType(self, typeId, file, e, contextFlags);
  if (apparent === null) return null;
  return discriminateByObjectMembers(self, file, e, apparent);
}

/** Same for the JSX element `e`'s attributes, which aren't a separate node. */
export function apparentTypeOfContextualTypeOfJsxAttributes(
  self: Checker,
  file: FileId,
  e: ExprId,
  contextFlags: ContextFlags,
): TypeId | null {
  const contextualType = contextualJsxElementAttributesType(self, file, e);
  if (contextualType === null) return null;
  const apparent = apparentContextualType(self, contextualType, file, e, contextFlags);
  if (apparent === null) return null;
  return discriminateByJsxAttributes(self, file, e, apparent);
}

/** `getApparentTypeOfContextualType`, between `getContextualType` and the discrimination. */
function apparentContextualType(self: Checker, contextualType: TypeId, file: FileId, e: ExprId, contextFlags: ContextFlags): TypeId | null {
  const instantiated = instantiateContextualType(self, contextualType, file, e, contextFlags);
  if ((contextFlags & CONTEXT_FLAGS_NO_CONSTRAINTS) === CONTEXT_FLAGS_NO_CONSTRAINTS && isTypeVariable(self, instantiated)) return null;
  // A type parameter isn't cloned with the signature it belongs to, so the signature's outer
  // type arguments aren't applied to its constraint.
  const isDeferred = INSTANTIABLE_NON_PRIMITIVE | INDEX;
  let sig: SigId | null;
  if (maybeTypeOfKind(self, instantiated, isDeferred)) {
    const inferenceContext = getInferenceContext(self, file, e);
    if (inferenceContext !== null) {
      const f = (level: usize): SigId | null => {
        const context = self.inferenceContexts.room[level].context;
        if (context === null) return null;
        return context.sig;
      };
      sig = f(inferenceContext);
    } else {
      sig = null;
    }
  } else {
    sig = null;
  }
  const outerMapper: MapperId = sig !== null ? outerMapperOfSig(self, sig) : MAPPER_ID_IDENTITY;
  const outerMapper2 = outerMapper;
  const it = data(self, instantiated).it;
  const isUnionOfMany = it.kind === TypeDataKind.Union && it.value.length > 8;
  // FOR SPEED: each of n literals in a list of a union of n object types has that union as its contextual type.
  if (isUnionOfMany) {
    const known = self.apparentContextualUnions.lookUp([instantiated, outerMapper2]);
    if (known !== undefined) {
      return known;
    }
  }
  const before = nonCacheableMark(self);
  const apparent = mapTypeUnreduced(self, instantiated, (c, t) => {
    if (mappedOrigin(c, t) !== null) return t;
    // `getApparentType`
    let constraint: TypeId;
    if (check_IsDeferred(c, t)) {
      const constraint2 = baseConstraint(c, t);
      constraint = withOuterTypeArguments(c, t, constraint2, outerMapper2);
    } else {
      constraint = t;
    }
    if (isIntersection(c, constraint)) return apparentTypeOfIntersectionType(c, constraint, t);
    if (constraint === t) return apparentType(c, t);
    const constraint3 = typeWithThisArgument(c, constraint, t);
    return apparentType(c, constraint3);
  });
  if (isUnionOfMany) {
    const cacheableMark = nonCacheableMark(self);
    if (before[0] === cacheableMark[0] && before[1] === cacheableMark[1])
      self.apparentContextualUnions.insert([instantiated, outerMapper2], apparent);
  }
  return apparent;
}

/**
 * `getApparentTypeOfIntersectionType`. `apparentType` skips it where the members of the
 * intersection as a whole don't depend on it.
 */
export function apparentTypeOfIntersectionType(self: Checker, t: TypeId, thisArgument: TypeId): TypeId {
  const x = t === thisArgument;
  const cached: TypeId | null = x ? self.apparentTypesOfIntersections.get2(t) : self.apparentTypesWithThisArgument.get([t, thisArgument]);
  if (cached !== null) return cached;
  const before = nonCacheableMark(self);
  const result = typeWithThisArgumentEx(self, t, thisArgument, true);
  const cacheableMark = nonCacheableMark(self);
  if (!(before[0] === cacheableMark[0] && before[1] === cacheableMark[1])) return result;
  if (t === thisArgument) self.apparentTypesOfIntersections.insert(t, result);
  else self.apparentTypesWithThisArgument.insert([t, thisArgument], result);
  return result;
}

/** `instantiateContextualType` */
export function instantiateContextualType(
  self: Checker,
  contextualType: TypeId,
  file: FileId,
  e: ExprId,
  contextFlags: ContextFlags,
): TypeId {
  if (self.inferenceContexts.length === 0 || !maybeTypeOfKind(self, contextualType, INSTANTIABLE)) return contextualType;
  const level = getInferenceContext(self, file, e);
  const typeId =
    level !== null
      ? withInferenceContext<TypeId>(self, level, (c, n) => {
          if ((contextFlags & CONTEXT_FLAGS_SIGNATURE) === CONTEXT_FLAGS_SIGNATURE && hasInferenceCandidatesOrDefault(c, n)) {
            const mapperFor = (c: Checker, t: TypeId): MapperId => nonFixingMapper(c, n, t);
            const ty = instantiateInstantiableTypes(c, contextualType, mapperFor);
            if (!isAny(c, ty) && ty !== TYPE_ID_UNKNOWN) return ty;
          }
          const ty = withReturnContext(c, level, (c2, returned) => {
            const mapperFor = (c: Checker, t: TypeId): MapperId => fixingMapper(c, returned, t);
            return instantiateInstantiableTypes(c2, contextualType, mapperFor);
          });
          if (ty !== null && !isAny(c, ty) && ty !== TYPE_ID_UNKNOWN) return withoutBoolean(c, ty);
          return contextualType;
        })
      : null;
  return typeId ?? contextualType;
}

/** `instantiateContextualType(getContextualType(e, ContextFlagsNone), e, ContextFlagsNone)` */
export function instantiatedContextualType(self: Checker, file: FileId, e: ExprId): TypeId | null {
  const typeId = contextualType(self, file, e, 0);
  if (typeId === null) return null;
  return instantiateContextualType(self, typeId, file, e, 0);
}

/**
 * Takes the context at `level` out of `inferenceContexts` while `f` runs. The placeholder
 * left in its slot has its `returnMapper` and no type parameters. See `withReturnContext`.
 * Returns `null` for `pushInferenceContext(node, nil)`.
 */
export function withInferenceContext<R>(self: Checker, level: usize, f: (a: Checker, b: Pinned<Inference>) => R): R | null {
  "use inline";
  const context = takeInferenceContext(self, level);
  if (context === null) return null;
  const result = f(self, context);
  putBackInferenceContext(self, level, context);
  return result;
}

function takeInferenceContext(self: Checker, level: usize): Pinned<Inference> | null {
  const info = self.inferenceContexts.room[level];
  const context = info.context;
  if (context === null) return null;
  const placeholder = spareInference(self);
  placeholder.returnContext = context.returnContext;
  context.returnContext = null;
  self.inferenceContexts.room[level] = info.withContext(placeholder);
  return context;
}

function putBackInferenceContext(self: Checker, level: usize, context: Pinned<Inference>): void {
  const info = self.inferenceContexts.room[level];
  const placeholder = info.context!;
  recycleInference(self, context.returnContext);
  context.returnContext = placeholder.returnContext;
  placeholder.returnContext = null;
  self.inferenceContexts.room[level] = info.withContext(context);
  recycleInference(self, placeholder);
}

/** Empties `recheckedExprs` and `recheckedMembers`. Returns their contents for `restoreRechecked`. */
export function setRecheckedAside(
  self: Checker,
): [
  Pinned<HashMap<[FileId, ExprId], TypeId, typeof OfFileIdAndExprId>>,
  Pinned<HashMap<[FileId, PropId], TypeId, typeof OfFileIdAndPropId>>,
] {
  const hashMap:
    | [
        Pinned<HashMap<[FileId, ExprId], TypeId, typeof OfFileIdAndExprId>>,
        Pinned<HashMap<[FileId, PropId], TypeId, typeof OfFileIdAndPropId>>,
      ]
    | null = self.spareRechecked.length > 0 ? self.spareRechecked.pop() : null;
  const [exprs, members]: [
    Pinned<HashMap<[FileId, ExprId], TypeId, typeof OfFileIdAndExprId>>,
    Pinned<HashMap<[FileId, PropId], TypeId, typeof OfFileIdAndPropId>>,
  ] = hashMap ?? [
    pinned(HashMap.default2<[FileId, ExprId], TypeId, typeof OfFileIdAndExprId>(OfFileIdAndExprId)),
    pinned(HashMap.default2<[FileId, PropId], TypeId, typeof OfFileIdAndPropId>(OfFileIdAndPropId)),
  ];
  const old = self.recheckedExprs;
  self.recheckedExprs = exprs;
  const oldRecheckedMembers = self.recheckedMembers;
  self.recheckedMembers = members;
  return [old, oldRecheckedMembers];
}

/** Discards `recheckedExprs` and `recheckedMembers` and puts back what `setRecheckedAside` returned. */
export function restoreRechecked(
  self: Checker,
  given: [
    Pinned<HashMap<[FileId, ExprId], TypeId, typeof OfFileIdAndExprId>>,
    Pinned<HashMap<[FileId, PropId], TypeId, typeof OfFileIdAndPropId>>,
  ],
): void {
  const [exprs, members] = given;
  const exprs2 = self.recheckedExprs;
  self.recheckedExprs = exprs;
  const members2 = self.recheckedMembers;
  self.recheckedMembers = members;
  // Clearing a map costs time proportional to its capacity, so large maps are dropped instead.
  if (exprs2.rows.keys.length + members2.rows.keys.length <= 0x400) {
    exprs2.clear();
    members2.clear();
    self.spareRechecked.push([exprs2, members2]);
  }
}

/**
 * `infer` in the context at `level`. It may resolve types that ask for the contextual type of a node under this context.
 * They see what it has inferred before.
 */
export function inferInVisibleContext(self: Checker, level: usize, source: TypeId, target: TypeId): void {
  const context = takeInferenceContext(self, level);
  if (context === null) return;
  const info = self.inferenceContexts.room[level];
  const placeholder = info.context!;
  const visible = pinned(context.clone());
  visible.returnContext = placeholder.returnContext;
  placeholder.returnContext = null;
  self.inferenceContexts.room[level] = info.withContext(visible);
  recycleInference(self, placeholder);
  infer(self, context, source, target, 0);
  putBackInferenceContext(self, level, context);
}

/**
 * Takes the context of `returnMapper` out of the slot at `level` of `inferenceContexts` while
 * `f` runs. Returns `null` if `returnMapper` is nil or is already mapping something.
 */
export function withReturnContext(self: Checker, level: usize, f: (a: Checker, b: Pinned<Inference>) => TypeId): TypeId | null {
  const returned = takeReturnContext(self, level);
  if (returned === null) return null;
  const result = f(self, returned);
  putBackReturnContext(self, level, returned);
  return result;
}

function takeReturnContext(self: Checker, level: usize): Pinned<Inference> | null {
  "use inline";
  const context = self.inferenceContexts.room[level].context;
  if (context === null) return null;
  const old = context.returnContext;
  context.returnContext = null;
  return old;
}

function putBackReturnContext(self: Checker, level: usize, returned: Pinned<Inference>): void {
  "use inline";
  const context = self.inferenceContexts.room[level].context;
  if (context !== null) context.returnContext = returned;
}

/**
 * `discriminateContextualTypeByObjectMembers`: narrows the union `context` to the members the
 * object literal `literal` can match. Returns `context` unchanged if it isn't a union.
 */
function discriminateByObjectMembers(self: Checker, file: FileId, literal: ExprId, context: TypeId): TypeId {
  const kind = checkerHir(self, file).exprs[literal].kind;
  if (kind.kind !== ExprKindTag.Object) return context;
  const props = kind.value;
  if (!isUnion(self, context)) return context;
  // While the implied type of a pattern is in progress, its names don't have the types any
  // other caller sees.
  if (self.contextualBindingPatterns.length !== 0) return discriminateByMembers(self, file, props, context)[0];
  // It's requested for every member of the literal, and again for everything nested in them.
  const x = self.discriminated.lookUp([file, literal, context]);
  if (x !== undefined) {
    const narrowed = x;
    return narrowed;
  }
  const before = nonCacheableMark(self);
  const [narrowed, allValuesAreFinal]: [TypeId, boolean] = discriminateByMembers(self, file, props, context);
  if (allValuesAreFinal && isCacheableSince(self, before)) self.discriminated.insert([file, literal, context], narrowed);
  return narrowed;
}

/**
 * Same for a literal's members `props` and a `context` that's a union. Also returns true if
 * the types of all member values are cached and primitive. A value that may have a generic
 * signature is rechecked for a call that's being resolved.
 */
function discriminateByMembers(self: Checker, file: FileId, props: Span<PropId>, context: TypeId): [TypeId, boolean] {
  const hir = checkerHir(self, file);
  // `getMatchingUnionConstituentForObjectLiteral`
  const keyProperty = self.keyProperty(context);
  if (keyProperty !== null) {
    const [name, constituents] = keyProperty;
    const from = props.start;
    const end = (props.start + props.len) >>> 0;
    let found: u32 | null = null;
    for (let i = from; i < end; i++) {
      const p = propIdFrom(i);
      if (
        hir.props[p].kind === PropKind.Init &&
        propKeyName(hir.props[p].key) === name &&
        isPossiblyDiscriminantValue(hir, hir.props[p].value)
      ) {
        found = p;
        break;
      }
    }
    if (found !== null) {
      const [actual, isFinal]: [TypeId, boolean] = contextFreeDiscriminantType(self, file, hir.props[found].value);
      const k = regular(self, actual);
      const member = constituents.lookUp(k);
      if (member !== undefined) {
        if (member !== TYPE_ID_UNKNOWN) return [member, isFinal];
      }
    }
  }
  // Only names the binder knows count. A computed name is skipped.
  const items = pinned(new Vec<[u32, u32]>(64));
  const givenNames = pinned(new Vec<u32>(64));
  let allValuesAreFinal: boolean = true;
  const from = props.start;
  const end = (props.start + props.len) >>> 0;
  for (let i = from; i < end; i++) {
    const p = propIdFrom(i);
    const prop = hir.props[p];
    if (prop.kind === PropKind.Spread) continue;
    const name = propKeyName(prop.key);
    if (name === null) continue;
    givenNames.push(name);
    let counts = exprIdIsSome(prop.value);
    if (counts) {
      const kind = prop.kind as PropKind;
      if (kind === PropKind.Init) {
        counts = isPossiblyDiscriminantValue(hir, prop.value);
      } else if (kind === PropKind.Shorthand) {
        if (hir.exprs[prop.value].kind.kind === ExprKindTag.Ident) counts = true;
        else counts = false;
      } else {
        counts = false;
      }
    }
    if (counts && self.isDiscriminantProperty(context, name)) {
      const [actual, isFinal]: [TypeId, boolean] = contextFreeDiscriminantType(self, file, prop.value);
      allValuesAreFinal &&= isFinal;
      items.push([name, actual]);
    }
  }
  pushOmittedDiscriminants(self, context, givenNames.all(), items);
  return [discriminateByItems(self, context, items.all(), isAssignable), allValuesAreFinal];
}

/**
 * True if the types computed since `before` (the value `nonCacheableMark` returned then) are
 * what any caller would get at any other time, with no flag raised or query marked in between.
 */
function isCacheableSince(self: Checker, before: [u64, u64]): boolean {
  // A result that depends on a call being resolved marks the queries started since the
  // call. If the call is the innermost query there is nothing to mark.
  // These are raised for the caller, every time.
  // A computation in progress is silently skipped, or its partial result is used, by any
  // caller that reaches it in the meantime.
  const cacheableMark = nonCacheableMark(self);
  let holds: boolean = cacheableMark[0] === before[0] && cacheableMark[1] === before[1] && !isInnermostTainted(self);
  if (holds) {
    const query = self.stack.length > 0 ? self.stack.room[self.stack.length - 1] : null;
    holds = !(query !== null && query.kind === QueryKind.Call);
  }
  return (
    holds &&
    !self.relationTooComplex &&
    self.reliability === 0 &&
    self.instantiationDepth === 0 &&
    self.neverInProgress.length === 0 &&
    self.variancesInProgress.length === 0 &&
    self.awaiting.length === 0 &&
    self.constraintStack.length === 0 &&
    self.reverseMappedSourceStack.length === 0 &&
    self.flowLoops.length === 0 &&
    self.reportingNonexistent.length === 0 &&
    doQueriesInProgressAllowCaching(self)
  );
}

function doQueriesInProgressAllowCaching(self: Checker): boolean {
  const [forbidding, serial] = self.queryThatForbidsCaching;
  if (forbidding < self.frames.length && self.frames.room[forbidding].serial === serial) return false;
  const seen = self.queriesSeenToAllowCaching;
  const all = self.frames.all();
  for (let i = all.length - 1; i >= 0; i--) {
    const frame = all[i];
    if (frame.serial <= seen) break;
    switch (self.stack.room[i].kind) {
      case QueryKind.Expr:
      case QueryKind.Call:
      case QueryKind.LiteralProp:
      case QueryKind.Pat:
      case QueryKind.ParameterSymbol:
      case QueryKind.Symbol:
      case QueryKind.Return:
      case QueryKind.ReturnOfSignature:
      case QueryKind.ReturnAtFirstLook:
        break;
      default:
        self.queryThatForbidsCaching = [i, frame.serial];
        return false;
    }
  }
  self.queriesSeenToAllowCaching = self.work;
  return true;
}

/**
 * `discriminateContextualTypeByJSXAttributes`: narrows the union `context`, the contextual
 * type of the attributes of `element`, to the members the attributes can match.
 */
function discriminateByJsxAttributes(checker: Checker, file: FileId, element: ExprId, context: TypeId): TypeId {
  if (!isUnion(checker, context)) return context;
  const hir = checkerHir(checker, file);
  const kind = hir.exprs[element].kind;
  if (kind.kind !== ExprKindTag.Jsx) return context;
  const j = kind.value;
  const items = pinned(new Vec<[u32, u32]>(64));
  const givenNames = pinned(new Vec<u32>(64));
  const list = hir.jsx;
  const self = (list !== null ? list.all() : [])[j].attrs;
  const from = self.start;
  const end = (self.start + self.len) >>> 0;
  for (let i = from; i < end; i++) {
    const p = propIdFrom(i);
    const attr = hir.props[p];
    if (attr.kind === PropKind.Spread) continue;
    const name = propKeyName(attr.key);
    if (name === null) continue;
    givenNames.push(name);
    if ((exprIdIsNone(attr.value) || isPossiblyDiscriminantValue(hir, attr.value)) && checker.isDiscriminantProperty(context, name)) {
      // An attribute without a value is `true`.
      const actual = exprIdIsNone(attr.value) ? TYPE_ID_TRUE : contextFreeDiscriminantType(checker, file, attr.value)[0];
      items.push([name, actual]);
    }
  }
  // The children between the tags count as given too.
  const jsx = hir.jsx;
  const pair = (jsx !== null ? jsx.all() : [])[j].children.range();
  const all = hir.ids;
  const [pairFrom, to] = pair;
  if (
    anyFrom(pairFrom, to, i => {
      const child = exprIdFrom(all[i]);
      return hir.exprs[child].kind.kind !== ExprKindTag.Missing;
    })
  ) {
    const childrenPropertyName = jsxChildrenPropertyName(checker, file, hir.node<ExprId>(element, exprIdToNode));
    if (childrenPropertyName.kind === JsxNameKind.Name) {
      const children = childrenPropertyName.value;
      givenNames.push(children);
    }
  }
  pushOmittedDiscriminants(checker, context, givenNames.all(), items);
  return discriminateByItems(checker, context, items.all(), isAssignable);
}

/**
 * `isPossiblyDiscriminantValue`: the kinds of expression whose type doesn't depend on their
 * contextual type.
 */
function isPossiblyDiscriminantValue(hir: Pinned<FileInInArena>, e: ExprId): boolean {
  const kind = fileInCheckedKind(hir, e);
  switch (kind.kind) {
    case ExprKindTag.String:
    case ExprKindTag.Number:
    case ExprKindTag.BigInt:
    case ExprKindTag.Template:
    case ExprKindTag.True:
    case ExprKindTag.False:
    case ExprKindTag.Null:
    case ExprKindTag.Ident:
      return true;
    case ExprKindTag.Dot:
      return isPossiblyDiscriminantValue(hir, kind.obj);
    default:
      return false;
  }
}

/**
 * `getContextFreeTypeOfExpression` for such an expression. Also returns true if the type is
 * the same for any caller, because it's a literal in the source or it's cached and primitive.
 * A value that may have a generic signature is rechecked for a call that's being resolved.
 */
function contextFreeDiscriminantType(self: Checker, file: FileId, e: ExprId): [TypeId, boolean] {
  const actual = checkExpressionWithContextualType(self, file, e, TYPE_ID_ANY, null, CHECK_MODE_SKIP_CONTEXT_SENSITIVE);
  // A literal in the source doesn't depend on the caller.
  const kind = checkerHir(self, file).exprs[e].kind;
  let holds: boolean;
  switch (kind.kind) {
    case ExprKindTag.String:
    case ExprKindTag.Number:
    case ExprKindTag.BigInt:
    case ExprKindTag.True:
    case ExprKindTag.False:
    case ExprKindTag.Null:
      holds = true;
      break;
    default:
      holds = false;
  }
  const isFinal = holds || (isEveryTypeOfKind(self, actual, PRIMITIVE) && cachedTypeOfExpr(self, file, e) === actual);
  return [actual, isFinal];
}

/**
 * The second half of the discriminators: an optional discriminant property of the union
 * `context` that isn't in `givenNames` is treated as `undefined`.
 */
function pushOmittedDiscriminants(
  self: Checker,
  context: TypeId,
  givenNames: Lasting<SemaAtom[]>,
  items: Pinned<Vec<[SemaAtom, TypeId]>>,
): void {
  // `getPropertiesOfType`
  const reduced = shapeReduced(self, context);
  const visited = pinned(new Vec<Members>(64));
  for (const part of check_Parts(self, reduced)) {
    const members = checkerMembers(self, part);
    if (members === null) break;
    for (const prop of members.resolved.shape.props) {
      const name = prop.name;
      // Visit each name once.
      if (visited.all().some(x => x.resolved.prop(name) !== null)) continue;
      const membersProp = members.resolved.prop(name);
      if (membersProp !== null && membersProp !== prop) continue;
      if (givenNames.includes(name) || !self.isDiscriminantProperty(context, name)) continue;
      // `createUnionOrIntersectionProperty`: it's optional if it's optional in some
      // member.
      let isOptional: boolean = false;
      for (const m of check_Parts(self, reduced)) {
        const ref = propRef(self, m, name);
        isOptional ||= ref !== null && (ref[0].flags & PROP_FLAGS_OPTIONAL) !== 0;
      }
      // A property that some member lacks isn't a property of the union.
      if (isOptional && typeOfProperty(self, reduced, name) !== null) items.push([name, TYPE_ID_UNDEFINED]);
    }
    // `getPropertiesOfUnionOrIntersectionType`: a property that all members have is a
    // property of the first member without index signatures.
    if (structured(self, members).indexInfos().length === 0) break;
    visited.push(members);
  }
}

/**
 * `discriminateTypeByDiscriminableItems`. `items` has property names, each with the type of
 * the value given for it. `isRelatedTo` is a `TypeDiscriminator`'s `isRelatedTo`, reduced to
 * "is not `TernaryFalse`".
 */
export function discriminateByItems(
  self: Checker,
  context: TypeId,
  items: Lasting<[SemaAtom, TypeId][]>,
  isRelatedTo: (a: Checker, b: TypeId, c: TypeId) => boolean,
): TypeId {
  const types = check_Parts(self, context);
  const include = pinned(new Buf(types.length));
  for (const t of types) include.push(!isPrimitive(self, t) && !typeIdIsNever(shapeReduced(self, t)) ? IN : OUT);
  for (const [name, actual] of items) {
    // Non-matching members are removed only if some member matches. A discriminant that
    // matches nothing excludes nothing.
    let matched: boolean = false;
    for (let i = 0; i < types.length; i++) {
      const t = types[i];
      if (include.room[i] === OUT) continue;
      const expected = typeOfPropertyOrIndexSignatureOfType(self, t, name);
      if (expected === null) continue;
      // `Distributed`: `never` is one type, and it is related to every type.
      if (typeIdIsNever(actual) || check_Parts(self, actual).some(x => isRelatedTo(self, x, expected))) matched = true;
      else include.room[i] = MAYBE;
    }
    for (let i = 0; i < include.length; i++) if (include.room[i] === MAYBE) include.room[i] = matched ? OUT : IN;
  }
  if (indexOfChar(include.bytes(), OUT) === null) return context;
  const count = Math.min(types.length, include.length);
  const included = pinned(new Vec<u32>(64));
  for (let i = 0; i < count; i++) {
    const typesType = types[i];
    const slot = include.room[i];
    if (slot !== IN) continue;
    included.push(typesType);
  }
  if (included.length === 0) return context;
  return unionUnreduced(self, included.all());
}

const OUT: u8 = 0;

const IN: u8 = 1;

const MAYBE: u8 = 2;

/** `contextualType` of a `||` or `??`. A chain of them nests on the left, as deep as it is long. */
function contextualTypeOfChain(self: Checker, file: FileId, e: ExprId, contextFlags: ContextFlags): TypeId | null {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  for (;;) {
    const parentOfExpr = bound.parentOfExpr(e);
    if (parentOfExpr.kind !== ParentKind.Expr) break;
    const parent = parentOfExpr.value;
    const kind = hir.exprs[parent].kind;
    if (!(kind.kind === ExprKindTag.Binary && (kind.op === BinOp.Or || kind.op === BinOp.Nullish))) break;
    if (kind.left !== e) break;
    if (findContextualNode(self, file, e, contextFlags === 0) !== null) break;
    e = parent;
  }
  return contextualType(self, file, e, contextFlags);
}

function contextualTypeInExpr(self: Checker, file: FileId, e: ExprId, parent: ExprId, contextFlags: ContextFlags): TypeId | null {
  const hir = checkerHir(self, file);
  const kind = hir.exprs[parent].kind;
  let c: CallId;
  let ty: TypeNodeId;
  arm2: {
    switch (kind.kind) {
      case ExprKindTag.Call:
        c = kind.value;
        break;
      case ExprKindTag.New:
        c = kind.value;
        break;
      case ExprKindTag.TaggedTemplate:
        c = kind.value;
        break;
      case ExprKindTag.Yield: {
        const star = kind.star;
        // `getContextualTypeForYieldOperand`
        const func = getContainingFunction(self, file, parent);
        if (func === null) return null;
        const declared = declaredOrContextualReturnType(self, file, func, contextFlags);
        if (declared === null) return null;
        const isAsync = (hir.fns[func].flags & FLAGS_ASYNC) !== 0;
        if (!star) {
          const declared2 = membersWithIterationReturnType(self, declared, isAsync);
          const types = iterationTypeOfGeneratorFunctionReturnType(self, declared2, isAsync);
          return types.y;
        }
        // An iterable that yields the contextual yield type.
        const types = generatorReturnTypes(self, declared, isAsync);
        const yielded = types.y ?? TYPE_ID_SILENT_NEVER;
        const returned = contextualType(self, file, parent, contextFlags) ?? TYPE_ID_SILENT_NEVER;
        const next = types.n ?? TYPE_ID_UNKNOWN;
        const generator = generatorOf(self, yielded, returned, next, false);
        if (isAsync) {
          const asynchronous = generatorOf(self, yielded, returned, next, true);
          return checkerUnion(self, [generator, asynchronous]);
        }
        return generator;
      }
      case ExprKindTag.Array: {
        const items = kind.value;
        const context = apparentTypeOfContextualType(self, file, parent, contextFlags);
        if (context === null) return null;
        const index = indexOfNode(hir, items, e);
        if (index === null) return null;
        const indices = spreadIndices(self, file, parent, items);
        const first = indices !== null ? indices[0] : null;
        const last = indices !== null ? indices[1] : null;
        return contextualElementAt(self, context, index, items.len, first, last);
      }
      case ExprKindTag.Spread: {
        // An expression spread into an array or an argument list has no contextual type. A
        // spread child of an element is a `JsxExpression`.
        const parentOfExpr = checkerBound(self, file).parentOfExpr(parent);
        if (parentOfExpr.kind === ParentKind.Expr) {
          const element = parentOfExpr.value;
          if (hir.exprs[element].kind.kind === ExprKindTag.Jsx) return contextualType(self, file, parent, contextFlags);
        }
        return null;
      }
      case ExprKindTag.Cond:
        if (kind.test === e) return null;
        return contextualType(self, file, parent, contextFlags);
      case ExprKindTag.Binary: {
        const op = kind.op;
        const { left, right } = kind;
        // `getContextualTypeForBinaryOperand`
        if (op === BinOp.Or || op === BinOp.Nullish) {
          // A pattern's implied type isn't a contextual type for the right operand. The left
          // operand's type is.
          const context = contextualTypeOfChain(self, file, parent, contextFlags);
          if (e === right && (context === null || isExpectedByPattern(self, context))) return self.getTypeOfExpression(file, left);
          return context;
        }
        if ((op === BinOp.And || op === BinOp.Comma) && e === right) return contextualType(self, file, parent, contextFlags);
        return null;
      }
      case ExprKindTag.Assign: {
        const op = kind.op !== 255 ? (kind.op as BinOp) : null;
        const { target, value } = kind;
        // `binary.Type`
        const annotation = fileInJsdocType(hir, { kind: JsDocTypeOwnerKind.Assign, value: parent });
        if (typeNodeIdIsSome(annotation)) return typeFromNode(self, file, annotation);
        if (e !== value || !(op === null || (op !== null && (op === BinOp.Or || op === BinOp.Nullish || op === BinOp.And)))) return null;
        // `{ a = e }` is a `ShorthandPropertyAssignment`: `getContextualTypeForObjectLiteralElement`.
        const parentOfExpr = checkerBound(self, file).parentOfExpr(parent);
        if (parentOfExpr.kind === ParentKind.Prop && hir.props[parentOfExpr.value].kind === PropKind.Shorthand)
          return contextualType(self, file, parent, contextFlags);
        let leftmost: ExprId = target;
        outer: while (!isParenthesized(hir, leftmost)) {
          const kind = fileInCheckedKind(hir, leftmost);
          let exprId: ExprId;
          switch (kind.kind) {
            case ExprKindTag.Dot:
              exprId = kind.obj;
              break;
            case ExprKindTag.Index:
              exprId = kind.obj;
              break;
            case ExprKindTag.Call: {
              const c = kind.value;
              exprId = hir.calls[c].callee;
              break;
            }
            case ExprKindTag.TaggedTemplate: {
              const c = kind.value;
              exprId = hir.calls[c].callee;
              break;
            }
            case ExprKindTag.As:
              exprId = kind.expr;
              break;
            case ExprKindTag.Satisfies:
              exprId = kind.expr;
              break;
            case ExprKindTag.AsConst:
              exprId = kind.value;
              break;
            case ExprKindTag.NonNull:
              exprId = kind.value;
              break;
            default:
              break outer;
          }
          leftmost = exprId;
        }
        if (!isParenthesized(hir, leftmost)) {
          const kind = hir.exprs[leftmost].kind;
          if (kind.kind === ExprKindTag.Ident) {
            const name = kind.value;
            const sym = symbolOfIdentifier(self, file, leftmost, name);
            if (sym !== null && (self.files.flags(sym) & SYM_FLAGS_MODULE_EXPORTS) !== 0) return null;
          }
        }
        return contextualTypeForAssignment(self, file, parent, target);
      }
      case ExprKindTag.As:
        ty = kind.ty;
        break arm2;
      case ExprKindTag.Satisfies:
        ty = kind.ty;
        break arm2;
      case ExprKindTag.NonNull:
      case ExprKindTag.AsConst:
        return contextualType(self, file, parent, contextFlags);
      case ExprKindTag.Await: {
        // `getContextualTypeForAwaitOperand`
        const context = contextualType(self, file, parent, contextFlags);
        if (context === null) return null;
        return awaitedOrPromiseLike(self, context);
      }
      case ExprKindTag.ImportCall: {
        const args = kind.args;
        // `getContextualTypeForArgumentAtIndex`: for an `import()`, a string, an
        // `ImportCallOptions`, and `any`.
        if (e === fileInIdAt(hir, args, 0)) return TYPE_ID_STRING;
        const [from, to]: [usize, usize] = args.range();
        const range = args.range();
        const ids = hir.ids;
        const [rangeFrom, rangeTo] = range;
        const from2 = rangeFrom + 1;
        if (!(from2 < rangeTo && exprIdFrom(ids[from2]) === e)) return TYPE_ID_ANY;
        // `getGlobalImportCallOptionsType`
        const name = check_Atoms(self).lookup(letters("ImportCallOptions"));
        const sym = name !== null ? globalTypeOfArity(self, name, 0) : null;
        return sym !== null ? declaredType(self, sym) : TYPE_ID_EMPTY_OBJECT;
      }
      case ExprKindTag.Jsx: {
        const j = kind.value;
        // `getContextualTypeForChildJsxExpression`
        // `GetSemanticJsxChildren`: `{}` isn't a child. Neither are the names in the tags.
        let count: usize = 0;
        let index: usize | null = null;
        const list = hir.jsx;
        const pair = (list !== null ? list.all() : [])[j].children.range();
        const all = hir.ids;
        const [from, to] = pair;
        for (let i = from; i < to; i++) {
          const child = exprIdFrom(all[i]);
          if (hir.exprs[child].kind.kind === ExprKindTag.Missing) continue;
          if (child === e) index = count;
          count++;
        }
        if (index === null) return null;
        const props = apparentTypeOfContextualTypeOfJsxAttributes(self, file, parent, contextFlags);
        if (props === null) return null;
        const childrenPropertyName = jsxChildrenPropertyName(self, file, hir.node<ExprId>(parent, exprIdToNode));
        if (childrenPropertyName.kind !== JsxNameKind.Name) return null;
        const children = childrenPropertyName.value;
        const field = contextualProperty(self, props, children);
        if (field === null) return null;
        if (count === 1) return field;
        // With several children, the contextual type of each is the element type of the
        // list at its index.
        const key = numberLiteral(self, index, false);
        const types = pinned(roomy<u32>(check_Parts(self, field).length, 64));
        for (const t of check_Parts(self, field)) types.push(isArrayLike(self, t) ? indexedAccess(self, t, key) : t);
        return unionUnreduced(self, types.all());
      }
      default:
        return null;
    }
    if (hir.calls[c].callee === e || fileInTemplateOf(hir, c) === e) return null;
    return contextualTypeForArgument(self, file, parent, e);
  }
  return typeFromNode(self, file, ty);
}

/**
 * `getContextualTypeForAssignmentExpression`: the contextual type of the assigned value is the
 * declared type of the target, unless the assignment is itself the declaration.
 */
function contextualTypeForAssignment(self: Checker, file: FileId, assignment: ExprId, target: ExprId): TypeId | null {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const kind = fileInCheckedKind(hir, target);
  if (kind.kind === ExprKindTag.Dot || kind.kind === ExprKindTag.Index) {
    const obj = kind.obj;
    const exprKind = fileInCheckedKind(hir, obj);
    switch (exprKind.kind) {
      case ExprKindTag.Ident: {
        const name = exprKind.value;
        // `f.id = value`, where that makes `id` a property of the function `f`.
        // The values exported by `module.exports = value` and `exports.a = value` have
        // no contextual type.
        const sym = symbolOfIdentifier(self, file, obj, name);
        if (sym !== null && (self.files.flags(sym) & SYM_FLAGS_MODULE_EXPORTS) !== 0) return null;
        let isExpandoDeclaration = bound.isExpandoDeclaration(assignment);
        if (!isExpandoDeclaration) {
          isExpandoDeclaration = bound.commonjsIndicator !== null;
          if (isExpandoDeclaration) {
            const declarationKind = assignmentDeclarationKind(hir, assignment);
            isExpandoDeclaration =
              declarationKind.kind === JsDeclarationKindTag.ModuleExports || declarationKind.kind === JsDeclarationKindTag.ExportsProperty;
          }
        }
        if (isExpandoDeclaration) {
          // An annotated variable provides the contextual types of its properties.
          const symbol = bound.symbolOfExpr(obj);
          if (symbolIdIsSome(symbol)) {
            const all = bound.symbol(symbol).decls;
            let pat: u32 | null = null;
            for (const item of all) {
              const patId = item.kind === DeclKind.Var ? item.value : null;
              if (patId !== null) {
                pat = patId;
                break;
              }
            }
            if (pat !== null) {
              const item = bound.patParent[pat];
              if (item.kind === PatParentKind.Var) {
                const d = item.value;
                if (typeNodeIdIsSome(hir.varDecls[d].ty)) {
                  const declared = typeFromNode(self, file, hir.varDecls[d].ty);
                  const kind = fileInCheckedKind(hir, target);
                  if (kind.kind === ExprKindTag.Dot) return contextualProperty(self, declared, kind.name);
                  if (kind.kind === ExprKindTag.Index) {
                    const key = typeOfExpr(self, file, kind.index);
                    const name = propertyNameOfType(self, key);
                    if (name !== null) return contextualPropertyEx(self, declared, name, key);
                    return self.getTypeOfExpression(file, target);
                  }
                  return null;
                }
              }
            }
          }
          return null;
        }
        break;
      }
      case ExprKindTag.Dot:
      case ExprKindTag.Index:
        // `binary.Symbol != nil`: `bindExportsOrObjectDefineProperty` and
        // `bindModuleExportsAssignment` are purely syntactic, whatever `exports` and
        // `module` resolve to here.
        // Same for `a.f.id = value` and `module.exports.id = value`.
        if (bound.isExpandoDeclaration(assignment) || assignmentDeclarationKind(hir, assignment).kind !== JsDeclarationKindTag.None)
          return null;
        break;
      case ExprKindTag.This: {
        const this_ = self.getTypeOfExpression(file, obj);
        const this2 = apparentType(self, this_);
        const kind = fileInCheckedKind(hir, target);
        let name: SemaAtom | null;
        if (kind.kind === ExprKindTag.Dot) {
          name = kind.name;
        } else if (kind.kind === ExprKindTag.Index) {
          const key = typeOfExpr(self, file, kind.index);
          name = propertyNameOfType(self, key);
        } else {
          name = null;
        }
        if (name !== null) {
          const ref = propRef(self, this2, name);
          if (ref !== null) {
            const prop = ref[0];
            const source = prop.source;
            if (source.kind === PropSourceKind.Symbol) {
              const sym = source.value;
              const valueDeclaration = self.files.valueDeclaration(sym);
              if (valueDeclaration !== null && valueDeclaration[1].kind === DeclKind.Member) {
                const of = valueDeclaration[0];
                const m = getValueOfDecl(valueDeclaration[1]);
                // "No contextual type for 'this.xxx = expr', where xxx is declared as a
                // property with no type annotation or initializer."
                const member = checkerHir(self, of).members[m];
                if (member.kind === MemberKind.Property && typeNodeIdIsNone(member.ty) && exprIdIsNone(member.init)) return null;
              }
            }
          }
        }
        // "We have an assignment declaration 'this.xxx = expr' with no (synthetic) type
        // annotation"
        const symbol = bound.symbolOfDeclaration({ kind: DeclKind.ThisProperty, value: assignment });
        const boundSymbol = bound.computedSymbolInTable(symbol);
        if (symbolIdIsSome(boundSymbol)) {
          const valueDeclaration = self.files.valueDeclaration(self.files.sym(file, boundSymbol));
          if (valueDeclaration !== null) {
            const [of, declaration] = valueDeclaration;
            if (typeNodeIdIsNone(typeNodeOfDeclaration(self, of, declaration))) return null;
          }
        }
        break;
      }
    }
  }
  const ty = self.getTypeOfExpression(file, target);
  self.requestedAssignmentTarget = [file, target];
  return ty;
}

/**
 * `getContextualTypeForElementExpression`. `length` is the number of elements, if known.
 * `firstSpread` and `lastSpread` are the indexes of the first and the last `...` among them.
 */
export function contextualElementAt(
  self: Checker,
  context: TypeId,
  index: usize,
  length: usize | null,
  firstSpread: usize | null,
  lastSpread: usize | null,
): TypeId | null {
  // `mapTypeEx`
  if (typeIdIsNever(context)) return context;
  const variable = ELEM_FLAGS_REST.or(ELEM_FLAGS_VARIADIC);
  const beforeSpreads = firstSpread === null || index < firstSpread;
  const types = pinned(new Vec<u32>(64));
  for (const part of check_Parts(self, context)) {
    const partData = data(self, part);
    if (partData.it.kind === TypeDataKind.Tuple) {
      const flags = partData.it.flags;
      const elems = typeArguments(self, part);
      const fixedLengthAskedLast = self.fixedLengthAskedLast;
      let fixed: usize;
      done2: {
        if (fixedLengthAskedLast !== null) {
          const [asked, fixedLengthAskedLastFixed] = fixedLengthAskedLast;
          if (asked === part) {
            fixed = fixedLengthAskedLastFixed;
            break done2;
          }
        }
        const fixed2 = fixedLength(flags);
        self.fixedLengthAskedLast = [part, fixed2];
        fixed = fixed2;
      }
      if (beforeSpreads && index < fixed) {
        const element = elems[index];
        // An optional element also includes `undefined`, whether or not that is stored
        // with the element.
        const isOptional = flags[index].and(ELEM_FLAGS_OPTIONAL).equals(ELEM_FLAGS_OPTIONAL);
        const element2 = isOptional ? optionalProperty(self, element) : element;
        types.push(removeMissingType(self, element2, isOptional));
        continue;
      }
      // The distance of the element from the end, if known, and the length of the fixed
      // suffix of the tuple.
      const offset = length !== null && (lastSpread === null || index > lastSpread) ? Math.max(length - index, 0) : 0;
      let fixedEnd: usize;
      if (offset > 0 && fixed < flags.length) {
        let count = 0;
        for (let i = flags.length - 1; i >= 0; i--) {
          if (!flags[i].and(variable).equals(new Wide(0n, 0n))) break;
          count++;
        }
        fixedEnd = count;
      } else {
        fixedEnd = 0;
      }
      if (offset > 0 && offset <= fixedEnd) {
        types.push(elems[elems.length - offset]);
        continue;
      }
      const from = firstSpread !== null ? Math.min(fixed, firstSpread) : fixed;
      const endSkip = length !== null && lastSpread !== null ? Math.min(fixedEnd, Math.max(length - lastSpread, 0)) : fixedEnd;
      const t = elementTypeOfSlice(self, elems, flags, from, endSkip, true);
      if (t !== null) types.push(t);
      continue;
    }
    // FOR SPEED: both its index signature and what it yields.
    const element = arrayElement(self, part);
    if (element !== null) {
      types.push(element);
      continue;
    }
    if (beforeSpreads) {
      const name = numberName(self, index);
      const t = contextualProperty(self, part, name);
      if (t !== null) {
        types.push(t);
        continue;
      }
    }
    const element2 = iteratedTypeOrElementType(self, IterationUse.Element, part, TYPE_ID_UNDEFINED, null);
    if (element2 !== null && element2 !== TYPE_ID_BLANK) types.push(element2);
  }
  if (types.length === 0) return null;
  return unionUnreduced(self, types.all());
}

export function takesContext(self: Checker, file: FileId, func: FnId): ExprId | null {
  const trees = treesOfAnyFile(self, file);
  const kind = trees.hir.fns[func].kind;
  const owner = trees.bound.fns[func].owner;
  if ((kind === FnKind.Expr || kind === FnKind.Arrow || kind === FnKind.Method) && owner.kind === FnOwnerKind.Expr) return owner.value;
  return null;
}

export function isGivenToWhatHasNoDeclaration(self: Checker, file: FileId, func: FnId): boolean {
  if (!lacksInstalledBunTypes(self)) return false;
  const given = takesContext(self, file, func);
  if (given === null) return false;
  let given2: ExprId = given;
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  for (;;) {
    const context = contextualType(self, file, given2, 0);
    if (context !== null) {
      if (context !== TYPE_ID_ANY) return false;
      for (;;) {
        const parentOfExpr = bound.parentOfExpr(given2);
        let exprId: ExprId | null;
        if (parentOfExpr.kind === ParentKind.Prop) {
          const p = parentOfExpr.value;
          exprId = bound.propOwner[p];
        } else {
          if (parentOfExpr.kind === ParentKind.Expr && hir.exprs[parentOfExpr.value].kind.kind === ExprKindTag.Array) {
            exprId = parentOfExpr.value;
          } else {
            exprId = null;
          }
        }
        if (exprId === null) break;
        given2 = exprId;
      }
      return !isArgumentOfDeclaredSignature(self, file, given2);
    }
    const parentOfExpr = bound.parentOfExpr(given2);
    let exprId: ExprId | null;
    if (parentOfExpr.kind === ParentKind.Prop) {
      const p = parentOfExpr.value;
      exprId = bound.propOwner[p];
    } else {
      if (parentOfExpr.kind === ParentKind.Expr && hir.exprs[parentOfExpr.value].kind.kind === ExprKindTag.Array) {
        exprId = parentOfExpr.value;
      } else {
        exprId = null;
      }
    }
    if (exprId === null) return false;
    given2 = exprId;
  }
}

function isArgumentOfDeclaredSignature(self: Checker, file: FileId, given: ExprId): boolean {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const parentOfExpr = bound.parentOfExpr(given);
  if (parentOfExpr.kind !== ParentKind.Expr) return false;
  const call = parentOfExpr.value;
  const kind = hir.exprs[call].kind;
  if (!(kind.kind === ExprKindTag.Call || kind.kind === ExprKindTag.New || kind.kind === ExprKindTag.TaggedTemplate)) return false;
  const c = kind.value;
  const call2 = hir.calls[c];
  const { callee, chain } = call2;
  if (callee === given) return false;
  // The type of a parameter is asked for while the call is resolved, so the call is not.
  const callee2 = chainReceiver(self, file, callee, chain)[0];
  const callee3 = self.nonNullType(callee2);
  return listDeref<SigId>(signatures(self, callee3, false)).length !== 0 || listDeref<SigId>(signatures(self, callee3, true)).length !== 0;
}

/** `getContextualSignature`: the signature a function expression is expected to have. */
export function contextualSignature(self: Checker, file: FileId, func: FnId): SigId | null {
  const owner = takesContext(self, file, func);
  if (owner === null) return null;
  const context = apparentTypeOfContextualType(self, file, owner, CONTEXT_FLAGS_SIGNATURE);
  if (context === null) return null;
  return contextualSignatureIn(self, file, func, context);
}

/** Same for a function expression whose contextual type is `context`. */
function contextualSignatureIn(self: Checker, file: FileId, func: FnId, context: TypeId): SigId | null {
  // `getApparentType`: a type parameter is replaced by its constraint, even inside an
  // intersection.
  const context2 = mapTypeUnreduced(self, context, (c, m) => {
    if (check_IsDeferred(c, m) || isIntersection(c, m)) return baseConstraint(c, m);
    return m;
  });
  const found = pinned(new Vec<u32>(64));
  for (const part of check_Parts(self, context2)) {
    // Only the members that can have a signature.
    if (isPrimitive(self, part)) continue;
    const sig = contextualCallSignature(self, file, func, part);
    if (sig === null) continue;
    // The members of a union must agree on everything but `this` and the return type.
    if (found.length > 0) {
      const first = found.room[0];
      if (
        !ternaryHolds(
          compareSignaturesIdentical(self, first, sig, PartialMatch.No, IgnoreThisTypes.Yes, IgnoreReturnTypes.Yes, compareTypesIdentical),
        )
      )
        return null;
    }
    found.push(sig);
  }
  if (found.length === 0) return null;
  if (found.length === 1) {
    const only = found.room[0];
    return only;
  }
  if (found.length >= 1) {
    const first = found.room[0];
    if (found.all().every(x => x === first)) return first;
  }
  if (found.length < 1) unreachable();
  const first = found.room[0];
  // `createUnionSignature`: the first, returning the union of their return types.
  const typeParams = sigTypeParams(self, first);
  const params = sigParams(self, first);
  const this_ = sigThisType(self, first);
  return checkerTypes(self).internSynthSig(
    new SynthSig(
      list<TypeId>(self, listDeref<TypeId>(typeParams)),
      list(self, listDeref<SigParam>(params)),
      /* ret */ TYPE_ID_BLANK,
      this_,
      /* of */ list<SigId>(self, found.all()),
      /* isUnion */ true,
    ),
  );
}

/**
 * `getContextualCallSignature`: the call signature of `ty` that is applicable to `func`, based
 * on the number of parameters it requires.
 */
export function contextualCallSignature(self: Checker, file: FileId, func: FnId, ty: TypeId): SigId | null {
  const required = requiredOwnParams(self, file, func);
  const fitting = pinned(new Vec<u32>(64));
  for (const s of listDeref<SigId>(signatures(self, ty, false))) {
    if (!isAritySmaller(self, s, required)) fitting.push(s);
  }
  removeCompilerSignatures(self, fitting);
  if (fitting.length === 0) return null;
  if (fitting.length === 1) {
    const only = fitting.room[0];
    return only;
  }
  return intersectedSignature(self, file, fitting.all());
}

/**
 * `getIntersectedSignatures`: a single signature for a function that must satisfy all of
 * `sigs`.
 */
function intersectedSignature(self: Checker, file: FileId, sigs: Lasting<SigId[]>): SigId | null {
  if (!moduleOptions(self, file).noImplicitAny) return null;
  let combined: SigId | null = null;
  for (const sig of sigs) {
    const soFar: u32 | null = combined;
    if (soFar === null) {
      combined = sig;
    } else if (soFar !== null && soFar === sig) {
      combined = sig;
    } else {
      if (soFar === null) unreachable();
      const left = sigTypeParams(self, soFar);
      const right = sigTypeParams(self, sig);
      if (!typeParametersIdentical(self, listDeref<TypeId>(left), listDeref<TypeId>(right))) return null;
      combined = combineMemberSignatures(self, soFar, sig, false);
    }
  }
  return combined;
}

/**
 * The `targetParameterCount` of `isAritySmaller`: the number of parameters of `func` before
 * the first optional one.
 */
function requiredOwnParams(checker: Checker, file: FileId, func: FnId): usize {
  const hir = checkerHir(checker, file);
  const self = hir.fns[func].params;
  const from = self.start;
  const end = (self.start + self.len) >>> 0;
  let count = 0;
  for (let i = from; i < end; i++) {
    const p = paramIdFrom(i);
    if (!((hir.params[p].flags & (FLAGS_OPTIONAL | FLAGS_REST)) === 0 && exprIdIsNone(hir.params[p].default_))) break;
    count++;
  }
  return count;
}

/**
 * `isAritySmaller`: `sig`, a contextual signature candidate for `func`, accepts fewer
 * arguments than `func` has parameters (`required`), so it doesn't apply.
 */
function isAritySmaller(self: Checker, sig: SigId, required: usize): boolean {
  // `signatureHasRestParameter`: without one, no parameter type is requested. In a JSDoc type
  // that's never checked, requesting one would report an error that nothing else reports.
  const sig2 = checkerTypes(self).sig(sig);
  if (sig2.kind === SigDataKind.Decl) {
    const { file, func } = sig2;
    const hir = checkerHir(self, file);
    const params = hir.fns[func].params;
    if (hir.fns[func].body.kind === FnBodyKind.None) {
      const from = params.start;
      const end = (params.start + params.len) >>> 0;
      if (!anyFrom(from, end, i => (hir.params[paramIdFrom(i)].flags & FLAGS_REST) !== 0)) return params.len < required;
    }
  }
  const params = sigParamsWithFirst(self, sig, 0);
  return !hasEffectiveRestParameter(self, listDeref(params)) && parameterCount(self, listDeref(params)) < required;
}

/**
 * `getInferenceContext`: the index in `inferenceContexts` of the context `e` is checked
 * under.
 */
export function getInferenceContext(self: Checker, file: FileId, e: ExprId): usize | null {
  "use inline";
  const all = self.inferenceContexts.all();
  return lastPositionFrom(0, all.length, i => {
    const info = all[i];
    return info.file === file && isNodeDescendantOf(self, file, e, info.node);
  });
}

/** `IsNodeDescendantOf` */
function isNodeDescendantOf(self: Checker, file: FileId, e: ExprId, ancestor: ExprId): boolean {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  let parent: Parent = { kind: ParentKind.Expr, value: e };
  outer: for (;;) {
    let parent2: Parent;
    matched: {
      switch (parent.kind) {
        case ParentKind.Expr: {
          const above = parent.value;
          if (above === ancestor) return true;
          const parentAbove = parent.value;
          if (parentAbove > ancestor) return false;
          const above2 = parent.value;
          parent2 = bound.parentOfExpr(above2);
          break matched;
        }
        case ParentKind.Stmt: {
          const above = parent.value;
          if (stmtIdIsSome(above)) {
            parent2 = bound.parentOfStmt(above);
            break matched;
          }
          break;
        }
        case ParentKind.VarInit: {
          const declaration = parent.value;
          parent2 = { kind: ParentKind.Stmt, value: bound.varStmt[declaration] };
          break matched;
        }
        case ParentKind.Case: {
          const case_ = parent.value;
          parent2 = { kind: ParentKind.Stmt, value: bound.caseStmt[case_] };
          break matched;
        }
        case ParentKind.Prop: {
          const property = parent.value;
          parent2 = { kind: ParentKind.Expr, value: bound.propOwner[property] };
          break matched;
        }
        case ParentKind.FnBody: {
          const function_ = parent.value;
          const owner = bound.fns[function_].owner;
          if (owner.kind === FnOwnerKind.Expr) {
            const written = owner.value;
            parent2 = { kind: ParentKind.Expr, value: written };
          } else if (owner.kind === FnOwnerKind.Stmt) {
            const written = owner.value;
            parent2 = { kind: ParentKind.Stmt, value: written };
          } else {
            break outer;
          }
          break matched;
        }
        case ParentKind.File:
          // A node is created after its children.
          return false;
      }
      break;
    }
    parent = parent2 as Parent;
  }
  const ancestor2 = hir.node<ExprId>(ancestor, exprIdToNode);
  return nodeIsSome(hir.findAncestor(hir.node<ExprId>(e, exprIdToNode), n => n === ancestor2));
}

/** True if `sig` is the signature `func` declares, not an instantiation of it. */
function isSignatureOfDeclaration(self: Checker, sig: SigId, file: FileId, func: FnId): boolean {
  const sig2 = checkerTypes(self).sig(sig);
  if (sig2.kind === SigDataKind.Decl) {
    const { file: f, func: g, mapper } = sig2;
    if (
      f === file &&
      g === func &&
      checkerTypes(self)
        .mapping(mapper)
        .every(x => x[0] === x[1])
    )
      return true;
  }
  return false;
}

/** `contextualSignature == c.getSignatureFromDeclaration(fn)` */
export function isOwnContextualSignature(self: Checker, file: FileId, func: FnId): boolean {
  "use inline";
  const sig = contextualSignature(self, file, func);
  return sig !== null && isSignatureOfDeclaration(self, sig, file, func);
}

/**
 * The signature passed to `assignContextualParameterTypes` for `func`. Before `func` is
 * checked, that's `getContextualSignature`.
 */
export function assignedContextualSignature(self: Checker, file: FileId, func: FnId): SigId | null {
  const assigned = contextChecked(self, file, func);
  if (assigned !== undefined) return assigned;
  const pulled = contextualSignature(self, file, func);
  // `getResolvedSignature` of the enclosing call may have reached the function.
  const checked = contextChecked(self, file, func);
  return checked !== undefined ? checked : pulled;
}

/**
 * `getContextuallyTypedParameterType` for parameter `index` of `func`. Once `func` is checked,
 * that's what `assignContextualParameterTypes` read from the signature it was passed.
 */
export function contextualParamType(self: Checker, file: FileId, func: FnId, index: usize): TypeId | null {
  return contextualParamTypeFrom(self, file, func, index, true);
}

/**
 * `getContextuallyTypedParameterType` as `getTypeForVariableLikeDeclaration` calls it while
 * the parameter's `links.resolvedType` is nil. It uses `getContextualSignature` as it is now.
 */
export function getContextuallyTypedParameterType(self: Checker, file: FileId, func: FnId, index: usize): TypeId | null {
  return contextualParamTypeFrom(self, file, func, index, false);
}

function contextualParamTypeFrom(self: Checker, file: FileId, func: FnId, index: usize, isAssigned: boolean): TypeId | null {
  // `isContextSensitiveFunctionOrObjectLiteralMethod`
  const owner = takesContext(self, file, func);
  if (owner === null) return null;
  if (!isContextSensitive(self, file, owner)) return null;
  const actual = iifeParamType(self, file, func, index);
  if (actual !== undefined) return actual;
  let sig: SigId;
  if (isAssigned) {
    const sigId = assignedContextualSignature(self, file, func);
    if (sigId === null) return null;
    sig = sigId;
  } else {
    const signature = contextualSignature(self, file, func);
    if (signature === null) return null;
    sig = signature;
  }
  return contextualParamTypeIn(self, file, func, index, sig);
}

/** `getContextuallyTypedParameterType`, where `contextualSignature` is `sig`. */
export function contextualParamTypeIn(self: Checker, file: FileId, func: FnId, index: usize, sig: SigId): TypeId | null {
  // `tryGetTypeAtPosition` requests the type of one parameter. A type in JavaScript that nothing requests isn't
  // checked either.
  if (checkerHir(self, file).isJs) {
    const sig2 = checkerTypes(self).sig(sig);
    if (sig2.kind === SigDataKind.Decl) {
      const { file: of, func: context } = sig2;
      if (checkerHir(self, of).isJs) {
        const func2 = checkerHir(self, of).fns[context];
        const func3 = checkerHir(self, of).fns[context];
        const fromStart = func3.params.start;
        const end = (func3.params.start + func3.params.len) >>> 0;
        const from2 = fromStart + index;
        if (from2 < end) {
          const p = paramIdFrom(from2);
          if ((checkerHir(self, of).params[p].flags & FLAGS_REST) === 0) {
            const func2 = checkerHir(self, file).fns[func];
            const func3 = checkerHir(self, file).fns[func];
            const fromStart = func3.params.start;
            const end = (func3.params.start + func3.params.len) >>> 0;
            const from2 = fromStart + index;
            if (!(from2 < end && (checkerHir(self, file).params[paramIdFrom(from2)].flags & FLAGS_REST) !== 0)) {
              const ty = typeOfParameterAskedFor(self, sig, index);
              if (ty !== TYPE_ID_BLANK) return ty;
            }
          }
        }
      }
    }
  }
  const params = sigParams(self, sig);
  const own = checkerHir(self, file).fns[func].params;
  if ((checkerHir(self, file).params[own.at(index)].flags & FLAGS_REST) !== 0 && index + 1 === own.len)
    return restTypeAtPosition(self, listDeref(params), index, false);
  // `tryGetTypeAtPosition`: there's nothing past the end of a rest tuple of fixed length.
  // `assignParameterType` then calls `getContextuallyTypedParameterType`, which sees the
  // signature as the callee declares it. For `...args: U`, that's `U[index]`.
  const ty = paramTypeAt(self, listDeref(params), index);
  if (ty !== null) return ty;
  const open2 = contextualSignature(self, file, func);
  if (open2 === null) return null;
  const open = sigParams(self, open2);
  return paramTypeAt(self, listDeref(open), index);
}

/**
 * `getContextualReturnType`: the annotated return type of `func`, or its contextual return
 * type, as a whole.
 */
export function declaredOrContextualReturnType(self: Checker, file: FileId, func: FnId, contextFlags: ContextFlags): TypeId | null {
  const f = checkerHir(self, file).fns[func];
  const returned = returnTypeFromAnnotation(self, file, func);
  if (returned !== null) return returned;
  // The contextual type of a function may be the type of the function itself, where a type
  // argument was inferred from it. On its first check TypeScript then computes the return
  // type again, this time with that resolution in progress, and caches the result.
  const sig = contextualSignature(self, file, func);
  if (sig !== null && !isResolvingReturnType(self, sig) && !(isAtFirstLook(self, sig) && ignoresFirstLook(self, sig, file, func))) {
    const expected = returnTypeNotInResolution(self, sig);
    const isGenerator = (f.flags & FLAGS_GENERATOR) !== 0;
    const isAsync = (f.flags & FLAGS_ASYNC) !== 0;
    if (!isGenerator && !isAsync) return expected;
    // The union members that the result of such a function can be. For a non-union type,
    // that type or nothing.
    const fitting = filter(self, expected, (c, t) => {
      if (isAny(c, t) || t === TYPE_ID_UNKNOWN || t === TYPE_ID_VOID || isInstantiableNonPrimitive(c, t)) return true;
      if (!isGenerator) {
        // `getAwaitedTypeOfPromise(t) != nil`
        const promised = thenableValue(c, t);
        if (promised !== null) return awaitedOrNone(c, promised) !== null;
        return false;
      }
      return checkGeneratorInstantiationAssignabilityToReturnType(c, t, isAsync, null);
    });
    return fitting;
  }
  // For an immediately invoked function, the contextual type of the call.
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const owner = bound.fns[func].owner;
  if (owner.kind !== FnOwnerKind.Expr) return null;
  const e = owner.value;
  const parentOfExpr = bound.parentOfExpr(e);
  if (parentOfExpr.kind !== ParentKind.Expr) return null;
  const call = parentOfExpr.value;
  const kind = hir.exprs[call].kind;
  if (!(kind.kind === ExprKindTag.Call && hir.calls[kind.value].callee === e)) return null;
  return contextualType(self, file, call, contextFlags);
}

/** `TypeFlagsInstantiableNonPrimitive`: a type variable, a conditional type or `NoInfer<T>`, but not `keyof T`. */
export function isInstantiableNonPrimitive(self: Checker, ty: TypeId): boolean {
  if (isTypeVariable(self, ty) || isNoInfer(self, ty)) return true;
  const tyData = data(self, ty);
  return tyData.it.kind === TypeDataKind.Cond || tyData.it.kind === TypeDataKind.Substitution;
}

/**
 * True if `sig` belongs to a function that's being checked for the first time. See
 * `Query.ReturnAtFirstLook`.
 */
function isAtFirstLook(self: Checker, sig: SigId): boolean {
  const sig2 = checkerTypes(self).sig(sig);
  if (sig2.kind === SigDataKind.Decl) {
    const q: Query = { kind: QueryKind.ReturnAtFirstLook, first: sig2.file, second: sig2.func };
    return isInFlight(self, q);
  }
  if (sig2.kind === SigDataKind.Synth) {
    const of = sig2.value.of;
    return of.some(x => isAtFirstLook(self, x));
  }
  return false;
}

/**
 * True if the return type of `sig`'s declaration is being resolved, whatever `sig`'s mapper
 * is. For callers that must not read a return type at a point where tsgo doesn't read it.
 */
function isResolvingReturnTypeOfDeclaration(self: Checker, sig: SigId): boolean {
  const sig2 = checkerTypes(self).sig(sig);
  if (sig2.kind === SigDataKind.Decl) return isResolving(self, { kind: QueryKind.Return, first: sig2.file, second: sig2.func });
  if (sig2.kind === SigDataKind.Synth) {
    const of = sig2.value.of;
    return of.some(x => isResolvingReturnTypeOfDeclaration(self, x));
  }
  return false;
}

/** `isResolvingReturnTypeOfSignature` */
export function isResolvingReturnType(self: Checker, sig: SigId): boolean {
  const sig2 = checkerTypes(self).sig(sig);
  if (sig2.kind === SigDataKind.Decl) {
    if (isInstantiating(self, sig2.mapper)) return isResolving(self, { kind: QueryKind.ReturnOfSignature, value: sig });
  }
  if (sig2.kind === SigDataKind.Synth) {
    const of = sig2.value.of;
    return of.some(x => isResolvingReturnType(self, x)) || isResolving(self, { kind: QueryKind.ReturnOfSignature, value: sig });
  }
  return isResolvingReturnTypeOfDeclaration(self, sig);
}

/**
 * `getContextualTypeForReturnExpression`, `getContextualTypeForYieldOperand`: returns the
 * union members of a generator's return type that have an iteration return type.
 */
function membersWithIterationReturnType(self: Checker, declared: TypeId, isAsync: boolean): TypeId {
  if (isUnion(self, declared)) {
    return filter(self, declared, (c, t) => {
      const types = iterationTypeOfGeneratorFunctionReturnType(c, t, isAsync);
      return types.r !== null;
    });
  }
  return declared;
}

/** The contextual type of `func`'s `return` expressions. */
function contextualReturnType(self: Checker, file: FileId, func: FnId, contextFlags: ContextFlags): TypeId | null {
  const f = checkerHir(self, file).fns[func];
  // `getTypeFromTypeNode` for a type predicate.
  if (typeNodeIdIsSome(f.ret)) {
    const kind = checkerHir(self, file).types[f.ret].kind;
    if (kind.kind === TypeNodeKindTag.Predicate) return kind.asserts ? TYPE_ID_VOID : TYPE_ID_BOOLEAN;
  }
  const typeId = declaredOrContextualReturnType(self, file, func, contextFlags);
  if (typeId === null) return null;
  let declared: TypeId = typeId;
  if ((f.flags & FLAGS_GENERATOR) !== 0) {
    // Its return value is the last result delivered to the consumer of the iterator.
    const isAsync = (f.flags & FLAGS_ASYNC) !== 0;
    declared = membersWithIterationReturnType(self, declared, isAsync);
    const types = iterationTypeOfGeneratorFunctionReturnType(self, declared, isAsync);
    const r = types.r;
    if (r === null) return null;
    declared = r;
  }
  if ((f.flags & FLAGS_ASYNC) !== 0) return awaitedOrPromiseLike(self, declared);
  return declared;
}

/**
 * `A | PromiseLike<A>`, where `A` is `getAwaitedTypeNoAlias(ty)`. A type variable that may be
 * a promise stays itself instead of becoming `Awaited<T>`. Returns `null` if `ty` has no
 * awaited type, or the awaited type is unknown.
 */
function awaitedOrPromiseLike(self: Checker, ty: TypeId): TypeId | null {
  const awaited = awaitedNoAlias(self, ty);
  if (awaited === null) return null;
  if (awaited === TYPE_ID_BLANK) return null;
  const promise = createPromiseLikeType(self, awaited);
  return checkerUnion(self, [awaited, promise]);
}

/**
 * `sig`, the contextual signature of `func`, belongs to a function that's being checked for the first time. True if its
 * return type isn't a contextual type. In TypeScript it is, unless that function is `func` itself: no resolution has
 * been pushed for it, so it's resolved again, which can be circular. The values of a nested pattern with a default are
 * checked in another order here, so it isn't used for those either.
 */
function ignoresFirstLook(self: Checker, sig: SigId, file: FileId, func: FnId): boolean {
  const sig2 = checkerTypes(self).sig(sig);
  if (sig2.kind === SigDataKind.Decl) {
    const { file: ofFile, func: ofFunc } = sig2;
    return (
      (ofFile === file && ofFunc === func) ||
      isInDefaultOfNestedPattern(self, ofFile, ofFunc) ||
      isInDefaultOfNestedPattern(self, file, func)
    );
  }
  return true;
}

/** `createPromiseLikeType`: `unknown` if `getGlobalPromiseLikeType` finds no `PromiseLike`. */
function createPromiseLikeType(self: Checker, promisedType: TypeId): TypeId {
  const target = getGlobalType(self, PromiseLike, 1);
  if (target === null) return TYPE_ID_UNKNOWN;
  const unwrapped = unwrapAwaitedType(self, promisedType);
  const promisedType2 = awaitedNoAlias(self, unwrapped);
  return internKey(self, { kind: TypeKeyKind.Ref, target, args: [promisedType2 ?? TYPE_ID_UNKNOWN] });
}

/**
 * True if `func` is part of the default of a pattern that's an element of another pattern, or of the default of an
 * element of such a pattern.
 */
function isInDefaultOfNestedPattern(self: Checker, file: FileId, func: FnId): boolean {
  const hir = checkerHir(self, file);
  const bound = checkerBound(self, file);
  const owner = bound.fns[func].owner;
  if (owner.kind !== FnOwnerKind.Expr) return false;
  let e: ExprId = owner.value;
  let patId: PatId;
  outer: for (;;) {
    const parentOfExpr = bound.parentOfExpr(e);
    switch (parentOfExpr.kind) {
      case ParentKind.Expr:
        e = parentOfExpr.value;
        break;
      case ParentKind.Prop: {
        const prop = parentOfExpr.value;
        e = bound.propOwner[prop];
        break;
      }
      case ParentKind.PatPropDefault: {
        const prop = parentOfExpr.value;
        patId = hir.patProps[prop].value;
        break outer;
      }
      case ParentKind.PatElemDefault: {
        const elem = parentOfExpr.value;
        patId = hir.patElems[elem].pat;
        break outer;
      }
      default:
        return false;
    }
  }
  let pat: PatId = patId;
  for (;;) {
    const item = bound.patParent[pat];
    let parent: u32;
    let default_: u32;
    if (item.kind === PatParentKind.Prop) {
      const { first: parent2, second: prop } = item;
      parent = parent2;
      default_ = hir.patProps[prop].default_;
    } else if (item.kind === PatParentKind.Elem) {
      const { first: parent2, second: elem } = item;
      parent = parent2;
      default_ = hir.patElems[elem].default_;
    } else {
      return false;
    }
    if (exprIdIsSome(default_) && hir.pats[pat].kind.kind !== PatKindTag.Ident) return true;
    pat = parent;
  }
}
