"use on demand";
"use among threads";
import { orderOf, unreachable } from "../../../../rust/core.ts";
import { anyFrom, lastPositionFrom, positionFrom } from "../../../../rust/lists.ts";
import { Vec, isSameList, partitionPoint, pinned, vecCopied } from "../../../../rust/vec.ts";
import { bitOf, subarray, u64 } from "dough";
import type { ModuleRef } from "../../../aot/modules/plan.ts";
import type { LinkedProject } from "../../../aot/modules/referents.ts";
import type { UnlinkedFiles } from "../../../aot/modules/unlinked-files.ts";
import type { BuiltinId } from "../../../codegen/aot-builtin-ids.ts";
import { atomEq, parts2Eq, u32Hash } from "../../../common/answers.ts";
import { OfFileIdAndCallId, OfFileIdAndExprId } from "../../../common/manuals.ts";
import { init, isSafeToRecurse } from "../../../model/core/util.ts";
import { type FxHasher, fxBuildHasherBuildHasher } from "../../../model/rustc-hash.ts";
import { sortByU32, sortByU64 } from "../../../model/sort-by-number.ts";
import { HashMap } from "../../../model/std/collections/hash/map.ts";
import { KNOWN_default, KNOWN_get, KNOWN_value, type SemaAtom, __proto__, export_equals, exports } from "../../atom.ts";
import { hasDecorators } from "../decorator-metadata.ts";
import {
  type BoundInInArena,
  type Decl,
  DeclKind,
  FnOwnerKind,
  type Parent,
  ParentKind,
  PatParentKind,
  type SymbolId,
  equalsParent,
  scopeIdFrom,
} from "../index.ts";
import {
  type Binding,
  BindingInitializerKind,
  BindingKind,
  BindingStability,
  BindingTag,
  CommonJsVariable,
  InitialState,
  type SymbolStore,
  equalsBinding,
} from "../runtime.ts";
import {
  type LinkedBinding,
  LinkedBindingKind,
  type LoadedValue,
  LoadedValueKind,
  MemberAssignment,
  MemberStores,
  type NamespaceReferent,
  NamespaceReferentKind,
  ReferentCertainty,
  type ReferentContextInnerExport,
  type ReferentContextMemberStores,
  ResolvedReferent,
  type StaticReferent,
  StaticReferentKind,
  ThrownUnknownReferent,
  type UnknownReferent,
  UnknownReferentKind,
  forwardedExport,
  interopArgument,
  mayReplaceEvaluators,
  referentCertaintyHash,
  referentContextInnerExport,
  referentContextMemberStores,
  starSources,
} from "../static-referent.ts";
import { findValueStoredInExportsByCall } from "./stored-by-calls.ts";
import { ClassRef, FunctionRef, OfFunctionRef } from "../../check/aot/answers.ts";
import {
  BinOp,
  type CallId,
  Chain,
  type ClassId,
  type ExprId,
  ExprKindTag,
  FLAGS_AMBIENT,
  FLAGS_ASYNC,
  FLAGS_GENERATOR,
  FLAGS_REST,
  FN_ID_NONE,
  FnBodyKind,
  type FnId,
  type ImportEqualsId,
  ImportEqualsTargetKind,
  PatKindTag,
  type PropId,
  PropKeyKind,
  PropKind,
  type Span,
  type StmtId,
  StmtKindTag,
  equalsPropKey,
  exprIdFrom,
  exprIdIsNone,
  exprIdIsSome,
  fileInBranches,
  fileInCopiedFactoryOf,
  fileInIsEvaluatedFunction,
  hasBody,
  paramIdFrom,
  propIdFrom,
  stmtIdSome,
} from "../../hir.ts";
import { MemberKeyKind, fileInMemberKey, fileInSkipTypeAssertions, getValueOfMemberKey } from "../../hir/expr-flags.ts";
import { fileInRuntimePropertyKey } from "../../hir/runtime-syntax.ts";
import { isFreeCommonJs } from "../../import-sites/call-sites.ts";
import { type FileInInArena, NodeDataKind } from "../../node.ts";
import { type FileId, OfSym, Sym } from "../../program.ts";
import { numberOfPair } from "../../../sort-by-number/index.ts";

const enum DeclaredValueKind {
  Function,
  Class,
}
type DeclaredValue =
  { readonly kind: DeclaredValueKind.Function; readonly value: FnId } | { readonly kind: DeclaredValueKind.Class; readonly value: ClassId };

class ExportStore implements Value {
  constructor(
    readonly node: ExprId,
    readonly target: ExprId,
    readonly value: ExprId | null,
  ) {}
}

const enum Stars {
  Followed,
  Ignored,
}

const enum StepKind {
  Expression,
  Symbol,
  Linked,
  Found,
}
type Step<M> =
  | { readonly kind: StepKind.Expression; readonly first: FileId; readonly second: ExprId }
  | { readonly kind: StepKind.Symbol; readonly value: Sym }
  | { readonly kind: StepKind.Linked; readonly value: LinkedBinding<M> }
  | { readonly kind: StepKind.Found; readonly value: StaticReferent<M> };

function walkUnknown<M>(reason: UnknownReferent): Step<M> {
  "use inline";
  return { kind: StepKind.Found, value: { kind: StaticReferentKind.Unknown, value: reason } };
}

export function findOnlyReturnedValue(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, function_: FnId): ExprId | null {
  if ((hir.fns[function_].flags & (FLAGS_ASYNC | FLAGS_GENERATOR)) !== 0) return null;
  const range = bound.fns[function_].returns.range();
  const all = bound.ids;
  const [from, to] = range;
  let returns = subarray(all, from, to);
  const left = returns;
  if (left.length > 0) returns = subarray(left, 1);
  const statement = left.length > 0 ? left[0] : null;
  const left2 = returns;
  if (left2.length > 0) returns = subarray(left2, 1);
  if (!(statement !== null && left2.length === 0)) return null;
  const kind = hir.stmts[statement].kind;
  if (kind.kind === StmtKindTag.Return) {
    const exprId = kind.value;
    if (exprIdIsSome(exprId) && equalsParent(bound.parentOfStmt(statement), { kind: ParentKind.FnBody, value: function_ })) return exprId;
  }
  return null;
}

function findValueOfCall(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, function_: FnId): ExprId | null {
  "use inline";
  const body = hir.fns[function_].body;
  if (body.kind === FnBodyKind.Expr) {
    const value = body.value;
    if ((hir.fns[function_].flags & FLAGS_ASYNC) === 0) return value;
  }
  return findOnlyReturnedValue(hir, bound, function_);
}

function findIndexOfReturnedParameter(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, function_: FnId): usize | null {
  const onlyReturnedValue = findOnlyReturnedValue(hir, bound, function_);
  if (onlyReturnedValue === null) return null;
  let returned: ExprId = fileInSkipTypeAssertions(hir, onlyReturnedValue);
  for (;;) {
    const kind = hir.exprs[returned].kind;
    if (!(kind.kind === ExprKindTag.Binary && kind.op === BinOp.Comma)) break;
    returned = fileInSkipTypeAssertions(hir, kind.right);
  }
  const kind = hir.exprs[returned].kind;
  const binding = bound.binding(returned);
  if (!(kind.kind === ExprKindTag.Ident && binding.kind === BindingTag.Symbol)) return null;
  const symbol = binding.value;
  const decls = bound.symbol(symbol).decls;
  const item = decls.length === 1 ? decls[0] : null;
  if (!(decls.length === 1 && item !== null && item.kind === DeclKind.Param)) return null;
  const pattern = item.value;
  const boundItem = bound.patParent[pattern];
  if (boundItem.kind !== PatParentKind.Param) return null;
  const parameter = boundItem.value;
  const written = hir.params[parameter];
  const isPlainName =
    hir.pats[pattern].kind.kind === PatKindTag.Ident && exprIdIsNone(written.default_) && (written.flags & FLAGS_REST) === 0;
  if (!isPlainName || bound.paramFn[parameter] !== function_ || !bound.isStableBinding(symbol)) return null;
  const self = hir.fns[function_].params;
  const from = self.start;
  const end = (self.start + self.len) >>> 0;
  return positionFrom(from, end, i => paramIdFrom(i) === parameter);
}

export function findPlaceOfPlainParameter(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, id: SymbolId): [FnId, usize] | null {
  const decls = bound.symbol(id).decls;
  const item = decls.length === 1 ? decls[0] : null;
  if (!(decls.length === 1 && item !== null && item.kind === DeclKind.Param)) return null;
  const pattern = item.value;
  const boundItem = bound.patParent[pattern];
  if (boundItem.kind !== PatParentKind.Param) return null;
  const parameter = boundItem.value;
  const written = hir.params[parameter];
  const isPlainName =
    hir.pats[pattern].kind.kind === PatKindTag.Ident && exprIdIsNone(written.default_) && (written.flags & FLAGS_REST) === 0;
  const function_ = bound.paramFn[parameter];
  if (!isPlainName || function_ === FN_ID_NONE) return null;
  const index = hir.fns[function_].params.positionOf(parameter);
  if (index === null) return null;
  return [function_, index];
}

function findValueOfOnlyStore(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  id: SymbolId,
  isDeadStore: (a: ExprId) => boolean,
): ExprId | null {
  const decls = bound.symbol(id).decls;
  const item = decls.length === 1 ? decls[0] : null;
  if (!(decls.length === 1 && item !== null && item.kind === DeclKind.Var)) return null;
  const pattern = item.value;
  const boundItem = bound.patParent[pattern];
  if (boundItem.kind !== PatParentKind.Var) return null;
  const declaration = boundItem.value;
  if (exprIdIsSome(hir.varDecls[declaration].init)) return null;
  const all = bound.storesTo(id);
  const vec = pinned(new Vec<SymbolStore>());
  for (const item of all) {
    if (isDeadStore(item.target)) continue;
    vec.push(item);
  }
  let stores = vec.all();
  const left = stores;
  if (left.length > 0) stores = subarray(left, 1);
  const store = left.length > 0 ? left[0] : null;
  const left2 = stores;
  if (left2.length > 0) stores = subarray(left2, 1);
  if (!(store !== null && left2.length === 0)) return null;
  const parentOfExpr = bound.parentOfExpr(store.target);
  if (parentOfExpr.kind !== ParentKind.Expr) return null;
  const around = parentOfExpr.value;
  const exprKind = around < hir.exprs.length ? hir.exprs[around].kind : null;
  if (exprKind !== null && exprKind.kind === ExprKindTag.Assign && exprKind.op === 255) {
    const { target, value } = exprKind;
    if (target === store.target) return value;
  }
  return null;
}

function findArgumentOfOnlyCall(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, id: SymbolId): ExprId | null {
  const placeOfPlainParameter = findPlaceOfPlainParameter(hir, bound, id);
  if (placeOfPlainParameter === null) return null;
  const [function_, index] = placeOfPlainParameter;
  const call = bound.getImmediatelyInvokedFunctionExpression(hir, function_);
  if (call === null) return null;
  if (bound.findsItself(hir, function_)) return null;
  return findArgumentAt(hir, call, index);
}

export function findArgumentAt(hir: Pinned<FileInInArena>, call: CallId, index: usize): ExprId | null {
  const range = hir.calls[call].args.range();
  const all = hir.ids;
  const [from, to] = range;
  const count = Math.min(to - from, index + 1);
  if (
    anyFrom(0, count, i => {
      const argument = exprIdFrom(all[from + i]);
      return hir.exprs[argument].kind.kind === ExprKindTag.Spread;
    })
  ) {
    return null;
  }
  return index < count ? exprIdFrom(all[from + index]) : null;
}

function readsModuleExports(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, expr: ExprId): boolean {
  const key = fileInMemberKey(hir, expr);
  if (key !== null && key[1].kind === MemberKeyKind.Name) {
    const object = key[0];
    const name = getValueOfMemberKey(key[1]);
    return name === exports && isFreeCommonJs(hir, bound, object, CommonJsVariable.Module);
  }
  return false;
}

export function readsExportsObject(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, expr: ExprId): boolean {
  "use inline";
  return isFreeCommonJs(hir, bound, expr, CommonJsVariable.Exports) || readsModuleExports(hir, bound, expr);
}

function findAssignment(hir: Pinned<FileInInArena>, node: ExprId): ExportStore | null {
  "use inline";
  const kind = hir.exprs[node].kind;
  if (!(kind.kind === ExprKindTag.Assign && kind.op === 255)) return null;
  return new ExportStore(node, kind.target, kind.value);
}

function findStoreOfWhole(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, declaration: Decl): ExportStore | null {
  if (declaration.kind !== DeclKind.ModuleExports) return null;
  const node = declaration.value;
  const assignment = findAssignment(hir, node);
  return assignment !== null && readsModuleExports(hir, bound, assignment.target) ? assignment : null;
}

function findStoreOfProperty(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, declaration: Decl): ExportStore | null {
  if (declaration.kind !== DeclKind.ExportsProperty) return null;
  const node = declaration.value;
  const kind = hir.exprs[node].kind;
  if (kind.kind === ExprKindTag.Call) {
    const call = kind.value;
    const range = hir.calls[call].args.range();
    const ids = hir.ids;
    const [rangeFrom, to] = range;
    if (rangeFrom >= to) return null;
    const object = exprIdFrom(ids[rangeFrom]);
    const definition = new ExportStore(node, node, null);
    return readsExportsObject(hir, bound, object) ? definition : null;
  }
  const store = findAssignment(hir, node);
  if (store === null) return null;
  const key = fileInMemberKey(hir, store.target);
  if (key === null) return null;
  const object = key[0];
  return readsExportsObject(hir, bound, object) ? store : null;
}

/** `Object.defineProperty(exports, "Name", { enumerable: true, get: function () { return value; } })`, `{ value: value }` */
function findValueOfDefinition(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, node: ExprId): ExprId | null {
  const kind = hir.exprs[node].kind;
  if (kind.kind !== ExprKindTag.Call) return null;
  const call = kind.value;
  const range = hir.calls[call].args.range();
  const ids = hir.ids;
  const [rangeFrom, to] = range;
  const from2 = rangeFrom + 2;
  if (from2 >= to) return null;
  const descriptor = fileInSkipTypeAssertions(hir, exprIdFrom(ids[from2]));
  const kind2 = hir.exprs[descriptor].kind;
  if (kind2.kind !== ExprKindTag.Object) return null;
  const properties = kind2.value;
  const fromStart = properties.start;
  const end = (properties.start + properties.len) >>> 0;
  let found: u32 | null = null;
  for (let i = fromStart; i < end; i++) {
    const property = propIdFrom(i);
    const value2 = fileInSkipTypeAssertions(hir, hir.props[property].value);
    const propertyKey = fileInRuntimePropertyKey(hir, property);
    const kind = hir.props[property].kind;
    let exprId: ExprId | null;
    if (
      propertyKey.kind === PropKeyKind.Name &&
      propertyKey.value === KNOWN_value &&
      (kind === PropKind.Init || kind === PropKind.Shorthand)
    ) {
      exprId = value2;
    } else if (
      propertyKey.kind === PropKeyKind.Name &&
      propertyKey.value === KNOWN_get &&
      (kind === PropKind.Init || kind === PropKind.Method)
    ) {
      const kind2 = hir.exprs[value2].kind;
      if (kind2.kind === ExprKindTag.Fn) {
        const getter = kind2.value;
        exprId = findValueOfCall(hir, bound, getter);
      } else {
        exprId = null;
      }
    } else {
      exprId = null;
    }
    if (exprId !== null) {
      found = exprId;
      break;
    }
  }
  return found;
}

function findStatementAround(bound: Pinned<BoundInInArena>, parent: Parent): StmtId | null {
  switch (parent.kind) {
    case ParentKind.Stmt: {
      const statement = parent.value;
      return stmtIdSome(statement);
    }
    case ParentKind.VarInit: {
      const declaration = parent.value;
      return stmtIdSome(bound.varStmt[declaration]);
    }
    case ParentKind.Case: {
      const case_ = parent.value;
      return stmtIdSome(bound.caseStmt[case_]);
    }
    default:
      return null;
  }
}

function isEvaluatedByFileBody(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, expr: ExprId): boolean {
  let parent = bound.parentOfExpr(expr);
  for (;;) {
    const parent2 = parent;
    if (parent2.kind !== ParentKind.Expr) break;
    const outer = parent2.value;
    const exprKind = outer < hir.exprs.length ? hir.exprs[outer].kind : null;
    const isAssignedValue = exprKind !== null && exprKind.kind === ExprKindTag.Assign && exprKind.op === 255 && exprKind.value === expr;
    if (!isAssignedValue) return false;
    expr = outer;
    parent = bound.parentOfExpr(expr);
  }
  const statement = findStatementAround(bound, parent);
  if (statement === null) return false;
  const kind = hir.stmts[statement].kind;
  return (kind.kind === StmtKindTag.Expr || kind.kind === StmtKindTag.Var) && bound.parentOfStmt(statement).kind === ParentKind.File;
}

function findValueUnlessThisHasOne(hir: Pinned<FileInInArena>, expr: ExprId): ExprId | null {
  const kind = hir.exprs[expr].kind;
  if (!(kind.kind === ExprKindTag.Binary && kind.op === BinOp.Or)) return null;
  const { left, right: value } = kind;
  const kind2 = hir.exprs[fileInSkipTypeAssertions(hir, left)].kind;
  const read =
    kind2.kind === ExprKindTag.Binary &&
    kind2.op === BinOp.And &&
    hir.exprs[fileInSkipTypeAssertions(hir, kind2.left)].kind.kind === ExprKindTag.This
      ? kind2.right
      : left;
  const key = fileInMemberKey(hir, fileInSkipTypeAssertions(hir, read));
  const readsThis =
    key !== null && key[1].kind === MemberKeyKind.Name && hir.exprs[fileInSkipTypeAssertions(hir, key[0])].kind.kind === ExprKindTag.This;
  return readsThis ? value : null;
}

function findSymbolNamedBy(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, expr: ExprId): SymbolId | null {
  const expr2 = fileInSkipTypeAssertions(hir, expr);
  const kind = hir.exprs[expr2].kind;
  const binding = bound.binding(expr2);
  if (kind.kind === ExprKindTag.Ident && binding.kind === BindingTag.Symbol) return binding.value;
  return null;
}

export function indexMemberStores(context: Pinned<LinkedProject>, file: FileId): MemberStores {
  const hir = context.hir(file);
  const bound = context.bound(file);
  const stores = pinned(MemberStores.default());
  if (!bound.runtime.isComputed()) return stores.moved();
  stores.holdsLongLiterals = true;
  const end = hir.exprs.length;
  for (let node = 0; node < end; node++) {
    const kind = hir.exprs[node].kind;
    switch (kind.kind) {
      case ExprKindTag.Object: {
        const properties = kind.value;
        if (properties.len > LONG_LITERAL) {
          const first = stores.valuesInLongLiterals.length;
          const from = properties.start;
          const end = (properties.start + properties.len) >>> 0;
          for (let i = from; i < end; i++) {
            const property = scopeIdFrom(i);
            const propertyKey = fileInRuntimePropertyKey(hir, property);
            switch (propertyKey.kind) {
              case PropKeyKind.Private:
                break;
              case PropKeyKind.Name: {
                const name = propertyKey.value;
                stores.valuesInLongLiterals.push([
                  numberOfPair(properties.start, name),
                  holdsValue(hir, property) ? hir.props[property].value : null,
                ]);
                break;
              }
              case PropKeyKind.None:
              case PropKeyKind.Computed:
                stores.valuesInLongLiterals.truncate(first);
                break;
            }
          }
          continue;
        }
        break;
      }
      case ExprKindTag.Assign:
        if (kind.op === 255) {
          const { target, value } = kind;
          const key = fileInMemberKey(hir, target);
          if (key !== null && key[1].kind === MemberKeyKind.Name) {
            const object = key[0];
            const name = getValueOfMemberKey(key[1]);
            const holder = findSymbolNamedBy(hir, bound, object);
            if (holder !== null && isEvaluatedByFileBody(hir, bound, node))
              stores.assignments.push(new MemberAssignment(holder, name, target, value));
          }
          continue;
        }
        break;
      case ExprKindTag.Call: {
        const call = kind.value;
        const callee = fileInSkipTypeAssertions(hir, hir.calls[call].callee);
        const builtin = context.builtinOfExpression(file, callee);
        const target = builtin !== null ? context.findTargetOfCopiedProperties(builtin) : null;
        if (target !== null) {
          const from = hir.calls[call].args.range()[0];
          const range = hir.calls[call].args.range();
          const ids = hir.ids;
          const [rangeFrom, to] = range;
          const from2 = rangeFrom + target;
          if (from2 < to) {
            const argument = scopeIdFrom(ids[from2]);
            const holder = findSymbolNamedBy(hir, bound, argument);
            if (holder !== null && isEvaluatedByFileBody(hir, bound, node)) stores.copies.push([holder, call]);
          }
        }
        continue;
      }
    }
  }
  sortByU64(stores.assignments.all(), it => numberOfPair(it.holder, it.name));
  sortByU32<[SymbolId, CallId]>(stores.copies.all(), it => it[0]);
  sortByU64<[u64, ExprId | null]>(stores.valuesInLongLiterals.all(), it => it[0]);
  return stores.moved();
}

const LONG_LITERAL: usize = 16;

function holdsValue(hir: Pinned<FileInInArena>, property: PropId): boolean {
  "use inline";
  switch (hir.props[property].kind) {
    case PropKind.Init:
    case PropKind.Shorthand:
    case PropKind.Method:
      return true;
    default:
      return false;
  }
}

function findValueInLongLiteral(stores: Pinned<MemberStores>, properties: Span<PropId>, name: SemaAtom): ExprId | null {
  const key = numberOfPair(properties.start, name);
  const end = partitionPoint(stores.valuesInLongLiterals.room, 0, stores.valuesInLongLiterals.length, it => it[0] <= key);
  if (end > 0) {
    const found = stores.valuesInLongLiterals.room[end - 1][0];
    const value = stores.valuesInLongLiterals.room[end - 1][1];
    if (found === key) return value;
  }
  return null;
}

function isInCatchClause(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, expr: ExprId): boolean {
  let parent = bound.parentOfExpr(expr);
  for (;;) {
    const parent2 = parent;
    if (parent2.kind !== ParentKind.Expr) break;
    const outer = parent2.value;
    parent = bound.parentOfExpr(outer);
  }
  let statement: StmtId | null = findStatementAround(bound, parent);
  for (;;) {
    const inner = statement;
    if (inner === null) break;
    statement = findStatementAround(bound, bound.parentOfStmt(inner));
    if (statement !== null) {
      const kind = hir.stmts[statement].kind;
      if (kind.kind === StmtKindTag.Try && kind.handler === inner) return true;
    }
  }
  return false;
}

function findDecidingStore(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  stores: Lasting<ExportStore[]>,
): ExportStore | ThrownUnknownReferent {
  let best: ExportStore | null = null;
  let top: u32 | null = null;
  for (const store of stores) {
    const key = hir.exprs[store.node].pos;
    if (top === null || orderOf(key, top) >= 0) {
      best = store;
      top = key;
    }
  }
  if (best === null) return new ThrownUnknownReferent({ kind: UnknownReferentKind.MissingMember });
  if (isEvaluatedByFileBody(hir, bound, best.node)) return best;
  let left = stores;
  let exportStore: ExportStore | null = null;
  for (;;) {
    const left2 = left;
    if (left2.length === 0) break;
    left = subarray(left2, 1);
    const item = left2[0];
    if (isInCatchClause(hir, bound, item.node)) continue;
    exportStore = item;
    break;
  }
  let exportStore2: ExportStore | null = null;
  for (;;) {
    const left2 = left;
    if (left2.length === 0) break;
    left = subarray(left2, 1);
    const item = left2[0];
    if (isInCatchClause(hir, bound, item.node)) continue;
    exportStore2 = item;
    break;
  }
  if (exportStore !== null && exportStore2 === null) return exportStore;
  if (exportStore === null && stores.length === 1) return best;
  return new ThrownUnknownReferent({ kind: UnknownReferentKind.UnstableBinding });
}

class Trail<T, U extends { hashOne(self: T): u64; eq(self: T, other: T): boolean }> implements Value {
  constructor(
    readonly items: Inline<Pinned<Vec<T>>>,
    public firstSeen: usize,
    public places: Pinned<HashMap<T, Pinned<Vec<u32>>, U>> | null,
  ) {}

  static new<T, U extends { hashOne(self: T): u64; eq(self: T, other: T): boolean }>(): Trail<T, U> {
    "use inline";
    return new Trail<T, U>(new Vec<T>(64), 0, null);
  }

  seen(this: Pinned<Trail<T, U>>): Lasting<T[]> {
    return subarray(this.items.all(), this.firstSeen);
  }

  lastPlaceOf<U extends { hashOne(self: [FileId, u32]): u64; eq(self: [FileId, u32], other: [FileId, u32]): boolean }>(
    this: Pinned<Trail<[FileId, u32], U>>,
    fileId: [FileId, u32],
  ): usize | null {
    if (this.places !== null) return this.lastIndexedPlaceOf(fileId);
    const all = this.seen();
    const place = lastPositionFrom(0, all.length, i => parts2Eq<u32, u32>(all[i], fileId, atomEq, atomEq));
    if (place === null) return null;
    return this.firstSeen + place;
  }

  lastPlaceOf_2<
    T extends { eq(other: T): boolean; hash2(state: Pinned<FxHasher>): void; equals(y: T): boolean },
    U extends { hashOne(self: T): u64; eq(self: T, other: T): boolean },
  >(this: Pinned<Trail<T, U>>, item: T): usize | null {
    "use inline";
    if (this.places !== null) return this.lastIndexedPlaceOf_2(item);
    const all = this.seen();
    const place = lastPositionFrom(0, all.length, i => all[i].eq(item));
    if (place === null) return null;
    return this.firstSeen + place;
  }

  lastIndexedPlaceOf<V extends { hashOne(self: [FileId, u32]): u64; eq(self: [FileId, u32], other: [FileId, u32]): boolean }>(
    this: Pinned<Trail<[FileId, u32], V>>,
    fileId: [FileId, u32],
  ): usize | null {
    "use cold";
    const places = this.places;
    if (places === null) return null;
    const all = places.lookUp(fileId);
    if (all === undefined) return null;
    if (all.length === 0) return null;
    const place = all.room[all.length - 1];
    return place >= this.firstSeen ? place : null;
  }

  lastIndexedPlaceOf_2<
    T extends { hash2(state: Pinned<FxHasher>): void; equals(y: T): boolean },
    V extends { hashOne(self: T): u64; eq(self: T, other: T): boolean },
  >(this: Pinned<Trail<T, V>>, item: T): usize | null {
    "use cold";
    const places = this.places;
    if (places === null) return null;
    const all = places.lookUp(item);
    if (all === undefined) return null;
    if (all.length === 0) return null;
    const place = all.room[all.length - 1];
    return place >= this.firstSeen ? place : null;
  }

  contains<U extends { hashOne(self: [FileId, u32]): u64; eq(self: [FileId, u32], other: [FileId, u32]): boolean }>(
    this: Pinned<Trail<[FileId, u32], U>>,
    fileId: [FileId, u32],
  ): boolean {
    return this.lastPlaceOf(fileId) !== null;
  }

  contains_2<
    T extends { eq(other: T): boolean; hash2(state: Pinned<FxHasher>): void; equals(y: T): boolean },
    U extends { hashOne(self: T): u64; eq(self: T, other: T): boolean },
  >(this: Pinned<Trail<T, U>>, item: T): boolean {
    "use inline";
    return this.lastPlaceOf_2(item) !== null;
  }

  push<OfK extends { hashOne(self: T): u64; eq(self: T, other: T): boolean }>(this: Pinned<Trail<T, OfK>>, ofK: T, ofK2: OfK): void {
    "use inline";
    this.items.push(ofK);
    if (this.places !== null || this.items.length > 32) this.indexLastItem(ofK, ofK2);
  }

  indexLastItem<OfK extends { hashOne(self: T): u64; eq(self: T, other: T): boolean }>(
    this: Pinned<Trail<T, OfK>>,
    ofK: T,
    ofK2: OfK,
  ): void {
    "use cold";
    const places = this.places;
    if (places !== null) {
      const place = (this.items.length - 1) >>> 0;
      const x = places.getOrInsertWith(ofK, () => new Vec<u32>(64));
      x.push(place);
      return;
    }
    const places2 = pinned(HashMap.default2<T, Pinned<Vec<u32>>, OfK>(ofK2));
    const all = this.items.all();
    for (let place = 0; place < all.length; place++) {
      const item = all[place];
      const x = places2.getOrInsertWith(item, () => new Vec<u32>(64));
      x.push(place >>> 0);
    }
    this.places = places2;
  }

  forget(this: Pinned<Trail<T, U>>): void {
    this.firstSeen = this.items.length;
  }

  place(this: Pinned<Trail<T, U>>): PlaceInTrail {
    return new PlaceInTrail(this.items.length, this.firstSeen);
  }

  goBackTo<U extends { hashOne(self: [FileId, u32]): u64; eq(self: [FileId, u32], other: [FileId, u32]): boolean }>(
    this: Pinned<Trail<[FileId, u32], U>>,
    place: PlaceInTrail,
  ): void {
    "use inline";
    while (this.items.length > place.len) {
      if (this.items.length === 0) break;
      const item = this.items.pop();
      if (this.places !== null) this.forgetLastPlaceOf(item);
    }
    this.firstSeen = place.firstSeen;
  }

  goBackTo_2<
    T extends { hash2(state: Pinned<FxHasher>): void; equals(y: T): boolean },
    U extends { hashOne(self: T): u64; eq(self: T, other: T): boolean },
  >(this: Pinned<Trail<T, U>>, place: PlaceInTrail): void {
    "use inline";
    while (this.items.length > place.len) {
      if (this.items.length === 0) break;
      const item = this.items.pop();
      if (this.places !== null) this.forgetLastPlaceOf_2(item);
    }
    this.firstSeen = place.firstSeen;
  }

  forgetLastPlaceOf<U extends { hashOne(self: [FileId, u32]): u64; eq(self: [FileId, u32], other: [FileId, u32]): boolean }>(
    this: Pinned<Trail<[FileId, u32], U>>,
    fileId: [FileId, u32],
  ): void {
    "use cold";
    const places = this.places;
    if (places === null) return;
    const x = places.find(fileId);
    if (x !== null) {
      const placesOfItem = places.rows.values.room[x];
      if (placesOfItem.length > 0) placesOfItem.pop();
      if (placesOfItem.length === 0) {
        const x = places.find(fileId);
        if (x !== null) places.rows.remove_2(x);
      }
    }
  }

  forgetLastPlaceOf_2<
    T extends { hash2(state: Pinned<FxHasher>): void; equals(y: T): boolean },
    U extends { hashOne(self: T): u64; eq(self: T, other: T): boolean },
  >(this: Pinned<Trail<T, U>>, item: T): void {
    "use cold";
    const places = this.places;
    if (places === null) return;
    const i = places.find(item);
    if (i !== null) {
      const placesOfItem = places.rows.values.room[i];
      if (placesOfItem.length > 0) placesOfItem.pop();
      if (placesOfItem.length === 0) {
        const i = places.find(item);
        if (i !== null) places.rows.remove_2(i);
      }
    }
  }
}

class PlaceInTrail implements Value {
  constructor(
    readonly len: usize,
    readonly firstSeen: usize,
  ) {}
}

class PlaceOfWalk implements Value {
  constructor(
    readonly name: Sym,
    readonly pendingMembers: Pinned<Vec<SemaAtom>>,
    readonly enteredCalls: Pinned<Vec<[FileId, CallId]>>,
    readonly certainty: ReferentCertainty,
    readonly followsStoredMembers: boolean,
  ) {}

  equals(placeOfWalk: PlaceOfWalk): boolean {
    return (
      this.name.equals(placeOfWalk.name) &&
      isSameList(this.pendingMembers.all(), placeOfWalk.pendingMembers.all(), (x, y) => x === y) &&
      isSameList(this.enteredCalls.all(), placeOfWalk.enteredCalls.all(), (x, y) => x[0] === y[0] && x[1] === y[1]) &&
      this.certainty === placeOfWalk.certainty &&
      this.followsStoredMembers === placeOfWalk.followsStoredMembers
    );
  }

  eq(other: PlaceOfWalk): boolean {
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

  hash2(state: Pinned<FxHasher>): void {
    this.name.hash2(state);
    state.writeUsize(this.pendingMembers.length);
    for (const pendingMember of this.pendingMembers.all()) u32Hash(pendingMember, state);
    state.writeUsize(this.enteredCalls.length);
    for (const enteredCall of this.enteredCalls.all()) {
      u32Hash(enteredCall[0], state);
      u32Hash(enteredCall[1], state);
    }
    referentCertaintyHash(this.certainty, state);
    state.writeU8(bitOf(this.followsStoredMembers));
  }
}

export class ReferentWalk<
  C extends {
    hir(file: FileId): Pinned<FileInInArena>;
    bound(file: FileId): Pinned<BoundInInArena>;
    isDeadStore(file: FileId, target: ExprId): boolean;
    linkedBinding(file: FileId, import_: SymbolId): LinkedBinding<U>;
    moduleExport(module: U, name: SemaAtom): LinkedBinding<U>;
    builtinMember(holder: BuiltinId, name: SemaAtom): BuiltinId | null;
    builtinOfExpression(file: FileId, expr: ExprId): BuiltinId | null;
    findTargetOfCopiedProperties(builtin: BuiltinId): u32 | null;
  } & ReferentContextMemberStores &
    ReferentContextInnerExport,
  U,
> implements Value {
  constructor(
    readonly context: C,
    readonly visited: Inline<Pinned<Trail<Sym, typeof OfSym>>>,
    readonly pendingMembers: Inline<Pinned<Vec<SemaAtom>>>,
    readonly enteredCallees: Inline<Pinned<Trail<FunctionRef, typeof OfFunctionRef>>>,
    readonly enteredCalls: Inline<Pinned<Vec<[FileId, CallId]>>>,
    readonly openCalls: Inline<Pinned<Trail<[FileId, CallId], typeof OfFileIdAndCallId>>>,
    readonly followedStores: Inline<Pinned<Trail<[FileId, ExprId], typeof OfFileIdAndExprId>>>,
    public certainty: ReferentCertainty,
    public followsStoredMembers: boolean,
    public openBranches: u32,
    readonly foundFrom: Inline<Pinned<HashMap<PlaceOfWalk, ResolvedReferent<U>, typeof OfPlaceOfWalk>>>,
    public answersOfTrails: u32,
  ) {}

  static new<
    C extends {
      hir(file: FileId): Pinned<FileInInArena>;
      bound(file: FileId): Pinned<BoundInInArena>;
      isDeadStore(file: FileId, target: ExprId): boolean;
      linkedBinding(file: FileId, import_: SymbolId): LinkedBinding<U>;
      moduleExport(module: U, name: SemaAtom): LinkedBinding<U>;
      builtinMember(holder: BuiltinId, name: SemaAtom): BuiltinId | null;
      builtinOfExpression(file: FileId, expr: ExprId): BuiltinId | null;
      findTargetOfCopiedProperties(builtin: BuiltinId): u32 | null;
    } & ReferentContextMemberStores &
      ReferentContextInnerExport,
    U,
  >(context: C): ReferentWalk<C, U> {
    "use inline";
    return new ReferentWalk<C, U>(
      context,
      /* visited */ Trail.new(),
      /* pendingMembers */ new Vec<u32>(64),
      /* enteredCallees */ Trail.new(),
      /* enteredCalls */ new Vec<[u32, u32]>(64),
      /* openCalls */ Trail.new(),
      /* followedStores */ Trail.new(),
      ReferentCertainty.Proven,
      /* followsStoredMembers */ false,
      /* openBranches */ 0,
      /* foundFrom */ HashMap.default2(OfPlaceOfWalk),
      /* answersOfTrails */ 0,
    );
  }

  resolveExpression(this: Pinned<ReferentWalk<Pinned<LinkedProject>, ModuleRef>>, file: FileId, expr: ExprId): ResolvedReferent<ModuleRef> {
    "use inline";
    return this.run({ kind: StepKind.Expression, first: file, second: expr });
  }

  resolveExpressionUnlinkedFiles(this: Pinned<ReferentWalk<UnlinkedFiles, true>>, file: FileId, expr: ExprId): ResolvedReferent<true> {
    "use inline";
    return this.runUnlinkedFiles({ kind: StepKind.Expression, first: file, second: expr });
  }

  run(this: Pinned<ReferentWalk<Pinned<LinkedProject>, ModuleRef>>, step: Step<ModuleRef>): ResolvedReferent<ModuleRef> {
    const answersOfTrails = this.answersOfTrails;
    const places = pinned(new Vec<PlaceOfWalk>(64));
    const found = this.runFrom(step, places);
    if (places.length !== 0 && this.answersOfTrails === answersOfTrails) {
      for (const place of places.all()) this.foundFrom.insert(place, found);
    }
    return found;
  }

  runUnlinkedFiles(this: Pinned<ReferentWalk<UnlinkedFiles, true>>, step: Step<true>): ResolvedReferent<true> {
    const answersOfTrails = this.answersOfTrails;
    const places = pinned(new Vec<PlaceOfWalk>(64));
    const found = this.runFromUnlinkedFiles(step, places);
    if (places.length !== 0 && this.answersOfTrails === answersOfTrails) {
      for (const place of places.all()) this.foundFrom.insert(place, found);
    }
    return found;
  }

  runFrom(
    this: Pinned<ReferentWalk<Pinned<LinkedProject>, ModuleRef>>,
    step: Step<ModuleRef>,
    places: Pinned<Vec<PlaceOfWalk>>,
  ): ResolvedReferent<ModuleRef> {
    for (;;) {
      let step3: Step<ModuleRef>;
      matched: {
        switch (step.kind) {
          case StepKind.Expression: {
            const { first: file, second: expr } = step;
            step3 = this.stepExpression(file, expr);
            break;
          }
          case StepKind.Symbol: {
            const name = step.value;
            if (this.openBranches !== 0) {
              const place: PlaceOfWalk = new PlaceOfWalk(
                name,
                vecCopied(this.pendingMembers.all(), 64),
                vecCopied(this.enteredCalls.all(), 64),
                this.certainty,
                this.followsStoredMembers,
              );
              const equals = this.foundFrom.lookUp(place);
              if (equals !== undefined) return equals;
              places.push(place);
              step3 = this.stepSymbol(name);
              break;
            }
            const symbol = step.value;
            step3 = this.stepSymbol(symbol);
            break;
          }
          case StepKind.Linked: {
            const x = step.value;
            switch (x.kind) {
              case LinkedBindingKind.Binding: {
                const symbol = x.value;
                step3 = { kind: StepKind.Symbol, value: symbol };
                break matched;
              }
              case LinkedBindingKind.Namespace: {
                const module = x.value;
                step3 = {
                  kind: StepKind.Found,
                  value: { kind: StaticReferentKind.Namespace, value: { kind: NamespaceReferentKind.Module, value: module } },
                };
                break matched;
              }
              case LinkedBindingKind.Builtin: {
                const builtin = x.value;
                step3 = { kind: StepKind.Found, value: { kind: StaticReferentKind.Builtin, value: builtin } };
                break matched;
              }
              case LinkedBindingKind.ExportOfCommonJs:
                step3 = this.stepExportOfCommonJs(x.file, x.name);
                break matched;
              case LinkedBindingKind.Unknown:
                step3 = walkUnknown<ModuleRef>({ kind: UnknownReferentKind.UnlinkedImport });
                break matched;
            }
            unreachable();
          }
          case StepKind.Found: {
            const referent = step.value;
            const name = this.pendingMembers.length > 0 ? this.pendingMembers.pop() : null;
            if (name !== null) step3 = this.stepMember(referent, name);
            else return new ResolvedReferent<ModuleRef>(referent, this.certainty);
            break;
          }
        }
      }
      step = step3;
    }
  }

  runFromUnlinkedFiles(
    this: Pinned<ReferentWalk<UnlinkedFiles, true>>,
    step: Step<true>,
    places: Pinned<Vec<PlaceOfWalk>>,
  ): ResolvedReferent<true> {
    for (;;) {
      let step3: Step<true>;
      matched: {
        switch (step.kind) {
          case StepKind.Expression: {
            const { first: file, second: expr } = step;
            step3 = this.stepExpressionUnlinkedFiles(file, expr);
            break;
          }
          case StepKind.Symbol: {
            const name = step.value;
            if (this.openBranches !== 0) {
              const place: PlaceOfWalk = new PlaceOfWalk(
                name,
                vecCopied(this.pendingMembers.all(), 64),
                vecCopied(this.enteredCalls.all(), 64),
                this.certainty,
                this.followsStoredMembers,
              );
              const equals = this.foundFrom.lookUp(place);
              if (equals !== undefined) return equals;
              places.push(place);
              step3 = this.stepSymbol(name);
              break;
            }
            const symbol = step.value;
            step3 = this.stepSymbol(symbol);
            break;
          }
          case StepKind.Linked: {
            const x = step.value;
            switch (x.kind) {
              case LinkedBindingKind.Binding: {
                const symbol = x.value;
                step3 = { kind: StepKind.Symbol, value: symbol };
                break matched;
              }
              case LinkedBindingKind.Namespace:
                step3 = {
                  kind: StepKind.Found,
                  value: { kind: StaticReferentKind.Namespace, value: { kind: NamespaceReferentKind.Module, value: true } },
                };
                break matched;
              case LinkedBindingKind.Builtin: {
                const builtin = x.value;
                step3 = { kind: StepKind.Found, value: { kind: StaticReferentKind.Builtin, value: builtin } };
                break matched;
              }
              case LinkedBindingKind.ExportOfCommonJs:
                step3 = this.stepExportOfCommonJsUnlinkedFiles(x.file, x.name);
                break matched;
              case LinkedBindingKind.Unknown:
                step3 = walkUnknown<true>({ kind: UnknownReferentKind.UnlinkedImport });
                break matched;
            }
            unreachable();
          }
          case StepKind.Found: {
            const referent = step.value;
            const name = this.pendingMembers.length > 0 ? this.pendingMembers.pop() : null;
            if (name !== null) step3 = this.stepMemberUnlinkedFiles(referent, name);
            else return new ResolvedReferent<true>(referent, this.certainty);
            break;
          }
        }
      }
      step = step3;
    }
  }

  branchOff<R>(this: Pinned<ReferentWalk<C, U>>, walkOn: (a: Pinned<ReferentWalk<C, U>>) => R): R | null {
    if (!isSafeToRecurse(init())) {
      this.answersOfTrails = (this.answersOfTrails + 1) >>> 0;
      return null;
    }
    const visited = this.visited.place();
    const enteredCallees = this.enteredCallees.place();
    const openCalls = this.openCalls.place();
    const followedStores = this.followedStores.place();
    const pendingMembers = pinned(vecCopied(this.pendingMembers.all(), 64));
    const { certainty, followsStoredMembers } = this;
    this.openBranches = (this.openBranches + 1) >>> 0;
    const result = walkOn(this);
    this.openBranches = (this.openBranches - 1) >>> 0;
    this.visited.goBackTo_2(visited);
    this.enteredCallees.goBackTo_2(enteredCallees);
    this.enteredCalls.truncate(enteredCallees.len);
    this.openCalls.goBackTo(openCalls);
    this.followedStores.goBackTo(followedStores);
    this.pendingMembers.become(pendingMembers);
    this.certainty = certainty;
    this.followsStoredMembers = followsStoredMembers;
    return result;
  }

  stepExportOfCommonJs(this: Pinned<ReferentWalk<Pinned<LinkedProject>, ModuleRef>>, file: FileId, name: SemaAtom | null): Step<ModuleRef> {
    this.certainty = ReferentCertainty.Expected;
    if (name !== null && name === KNOWN_default) {
      const marked = this.branchOff(marked2 => {
        marked2.pendingMembers.push(KNOWN_default);
        const step = marked2.stepModuleExports(file);
        return marked2.run(step).referent;
      });
      if (marked === null || (marked !== null && marked.kind === StaticReferentKind.Unknown)) return this.stepModuleExports(file);
      this.pendingMembers.length = 0;
      return { kind: StepKind.Found, value: marked };
    }
    if (name !== null) {
      this.pendingMembers.push(name);
      return this.stepModuleExports(file);
    }
    return this.stepModuleExports(file);
  }

  stepExportOfCommonJsUnlinkedFiles(this: Pinned<ReferentWalk<UnlinkedFiles, true>>, file: FileId, name: SemaAtom | null): Step<true> {
    this.certainty = ReferentCertainty.Expected;
    if (name !== null && name === KNOWN_default) {
      const marked = this.branchOff(marked2 => {
        marked2.pendingMembers.push(KNOWN_default);
        const step = marked2.stepModuleExportsUnlinkedFiles(file);
        return marked2.runUnlinkedFiles(step).referent;
      });
      if (marked === null || (marked !== null && marked.kind === StaticReferentKind.Unknown))
        return this.stepModuleExportsUnlinkedFiles(file);
      this.pendingMembers.length = 0;
      return { kind: StepKind.Found, value: marked };
    }
    if (name !== null) {
      this.pendingMembers.push(name);
      return this.stepModuleExportsUnlinkedFiles(file);
    }
    return this.stepModuleExportsUnlinkedFiles(file);
  }

  stepIntoCall(this: Pinned<ReferentWalk<C, U>>, callee: FunctionRef, file: FileId, call: CallId): Step<U> {
    const context = this.context;
    if (this.enteredCallees.contains_2(callee)) return this.endWalkThatCameRound();
    const hir = context.hir(callee.file);
    const bound = context.bound(callee.file);
    let isCopy = file === callee.file;
    if (isCopy) {
      const owner = bound.fns[callee.function_].owner;
      done: {
        if (owner.kind === FnOwnerKind.Expr) {
          const copy_ = owner.value;
          const parentOfExpr = bound.parentOfExpr(copy_);
          if (parentOfExpr.kind === ParentKind.Expr && fileInCopiedFactoryOf(hir, parentOfExpr.value) !== null) {
            isCopy = true;
            break done;
          }
        }
        isCopy = false;
      }
    }
    const value = isCopy ? findValueOfCall(hir, bound, callee.function_) : findOnlyReturnedValue(hir, bound, callee.function_);
    if (value !== null) {
      this.certainty = ReferentCertainty.Expected;
      this.enteredCallees.push(callee, OfFunctionRef);
      this.enteredCalls.push([file, call]);
      return { kind: StepKind.Expression, first: callee.file, second: value };
    }
    return walkUnknown<U>({ kind: UnknownReferentKind.NotAReference });
  }

  findArgumentOfEnteredCall(this: Pinned<ReferentWalk<C, U>>, parameter: Sym): [FileId, ExprId] | null {
    const hir = this.context.hir(parameter.file);
    const bound = this.context.bound(parameter.file);
    const placeOfPlainParameter = findPlaceOfPlainParameter(hir, bound, parameter.id);
    if (placeOfPlainParameter === null) return null;
    const [function_, index] = placeOfPlainParameter;
    const callee = new FunctionRef(parameter.file, function_);
    const lastPlaceOf = this.enteredCallees.lastPlaceOf_2(callee);
    if (lastPlaceOf === null) return null;
    const [file, call] = this.enteredCalls.room[lastPlaceOf];
    const argument = findArgumentAt(this.context.hir(file), call, index);
    if (argument === null) return null;
    return [file, argument];
  }

  endWalkThatCameRound(this: Pinned<ReferentWalk<C, U>>): Step<U> {
    "use inline";
    this.answersOfTrails = (this.answersOfTrails + 1) >>> 0;
    return walkUnknown<U>({ kind: UnknownReferentKind.Cycle });
  }

  visit(this: Pinned<ReferentWalk<C, U>>, symbol: Sym): boolean {
    const isFirstVisit = !this.visited.contains_2(symbol);
    if (isFirstVisit) this.visited.push(symbol, OfSym);
    return isFirstVisit;
  }

  stepExpression(this: Pinned<ReferentWalk<Pinned<LinkedProject>, ModuleRef>>, file: FileId, expr: ExprId): Step<ModuleRef> {
    const context = this.context;
    const hir = context.hir(file);
    const bound = context.bound(file);
    const expr2 = fileInSkipTypeAssertions(hir, expr);
    const kind = hir.exprs[expr2].kind;
    const member = kind.kind === ExprKindTag.Dot || kind.kind === ExprKindTag.Index ? fileInMemberKey(hir, expr2) : null;
    if (member !== null && member[1].kind === MemberKeyKind.Name && getValueOfMemberKey(member[1]) === exports) {
      const object = member[0];
      if (isFreeCommonJs(hir, bound, object, CommonJsVariable.Module)) return this.stepModuleExports(file);
    }
    const builtin = context.builtinOfExpression(file, expr2);
    if (builtin !== null) return { kind: StepKind.Found, value: { kind: StaticReferentKind.Builtin, value: builtin } };
    const kind2 = hir.exprs[expr2].kind;
    arm: {
      switch (kind2.kind) {
        case ExprKindTag.Ident:
          return this.stepIdentifier(file, bound, expr2);
        case ExprKindTag.Binary:
          if (kind2.op === BinOp.Comma) {
            const { left, right } = kind2;
            const copied = fileInCopiedFactoryOf(hir, expr2);
            const kind = hir.exprs[left].kind;
            if (copied !== null && kind.kind === ExprKindTag.Fn) {
              const function_ = kind.value;
              return this.stepIntoCall(new FunctionRef(file, function_), file, copied.call);
            }
            return { kind: StepKind.Expression, first: file, second: right };
          }
          if (kind2.op === BinOp.Or) {
            const value = findValueUnlessThisHasOne(hir, expr2);
            if (value !== null) {
              this.certainty = ReferentCertainty.Expected;
              return { kind: StepKind.Expression, first: file, second: value };
            }
            return walkUnknown<ModuleRef>({ kind: UnknownReferentKind.NotAReference });
          }
          break;
        case ExprKindTag.Cond: {
          const branches2 = fileInBranches(hir, kind2.branches);
          const yes = referentWalkResolveFromHere(this, file, branches2.yes).referent;
          if (!(yes.kind === StaticReferentKind.Function || yes.kind === StaticReferentKind.Class)) {
            return walkUnknown<ModuleRef>({ kind: UnknownReferentKind.NotAReference });
          }
          const arm2 = branches2.yes;
          const arm3 = fileInSkipTypeAssertions(hir, arm2);
          const kind = hir.exprs[arm3].kind;
          const binding = bound.binding(arm3);
          const symbolId = kind.kind === ExprKindTag.Ident && binding.kind === BindingTag.Symbol ? binding.value : null;
          let no: StaticReferent<ModuleRef>;
          done: {
            if (symbolId !== null) {
              const arm2 = branches2.no;
              const arm3 = fileInSkipTypeAssertions(hir, arm2);
              const kind = hir.exprs[arm3].kind;
              const binding = bound.binding(arm3);
              const symbolId2 = kind.kind === ExprKindTag.Ident && binding.kind === BindingTag.Symbol ? binding.value : null;
              if (symbolId2 === symbolId) {
                no = yes;
                break done;
              }
            }
            no = referentWalkResolveFromHere(this, file, branches2.no).referent;
          }
          let nameOneThing: boolean;
          if (yes.kind === StaticReferentKind.Function && no.kind === StaticReferentKind.Function) {
            nameOneThing = yes.value.equals(no.value);
          } else if (yes.kind === StaticReferentKind.Class && no.kind === StaticReferentKind.Class) {
            nameOneThing = yes.value.equals(no.value);
          } else {
            nameOneThing = false;
          }
          if (nameOneThing) {
            this.certainty = ReferentCertainty.Expected;
            this.pendingMembers.length = 0;
            return { kind: StepKind.Found, value: yes };
          }
          return walkUnknown<ModuleRef>({ kind: UnknownReferentKind.NotAReference });
        }
        case ExprKindTag.Class: {
          const class_ = kind2.value;
          return this.classStep(file, class_);
        }
        case ExprKindTag.Fn: {
          const function_ = kind2.value;
          if (this.context.referentContextMayReplaceEvaluators() && fileInIsEvaluatedFunction(hir, function_)) {
            return walkUnknown<ModuleRef>({ kind: UnknownReferentKind.NotAReference });
          }
          const function2 = kind2.value;
          return { kind: StepKind.Found, value: { kind: StaticReferentKind.Function, value: new FunctionRef(file, function2) } };
        }
        case ExprKindTag.Dot:
          if (kind2.chain === Chain.No) break arm;
          break;
        case ExprKindTag.Index:
          if (kind2.chain === Chain.No) break arm;
          break;
        case ExprKindTag.Assign:
          if (kind2.op === 255) return { kind: StepKind.Expression, first: file, second: kind2.value };
          break;
        case ExprKindTag.Object: {
          const properties = kind2.value;
          return this.stepObjectLiteral(file, properties);
        }
        case ExprKindTag.Call: {
          const site = kind2.value;
          const loaded = context.loadedValue(file, expr2);
          if (loaded !== null && loaded.kind === LoadedValueKind.InnerExports) {
            const { file: loaded2, body } = loaded;
            if (this.openCalls.contains([file, site])) return this.endWalkThatCameRound();
            this.openCalls.push([file, site], OfFileIdAndCallId);
            return this.stepInnerExports(loaded2, body);
          }
          if (loaded !== null) return this.stepLoadedValue(loaded);
          const kind = hir.exprs[fileInSkipTypeAssertions(hir, hir.calls[site].callee)].kind;
          if (kind.kind === ExprKindTag.Fn) {
            const function_ = kind.value;
            const value = findValueOfCall(hir, bound, function_);
            if (value !== null) return { kind: StepKind.Expression, first: file, second: value };
            return walkUnknown<ModuleRef>({ kind: UnknownReferentKind.NotAReference });
          }
          const module = this.pendingMembers.length === 0 ? null : context.interopArgument(file, expr2);
          if (module !== null) return this.stepMemberOfInterop(file, module);
          return this.stepCallThatReturnsItsArgument(file, site);
        }
      }
      return walkUnknown<ModuleRef>({ kind: UnknownReferentKind.NotAReference });
    }
    if (member !== null && member[1].kind === MemberKeyKind.Name) {
      const object = member[0];
      const name = getValueOfMemberKey(member[1]);
      this.pendingMembers.push(name);
      return { kind: StepKind.Expression, first: file, second: object };
    }
    return walkUnknown<ModuleRef>({ kind: UnknownReferentKind.NotAReference });
  }

  stepExpressionUnlinkedFiles(this: Pinned<ReferentWalk<UnlinkedFiles, true>>, file: FileId, expr: ExprId): Step<true> {
    const context = this.context;
    const hir = context.hir(file);
    const bound = context.bound(file);
    const expr2 = fileInSkipTypeAssertions(hir, expr);
    const kind = hir.exprs[expr2].kind;
    const member = kind.kind === ExprKindTag.Dot || kind.kind === ExprKindTag.Index ? fileInMemberKey(hir, expr2) : null;
    if (member !== null && member[1].kind === MemberKeyKind.Name && getValueOfMemberKey(member[1]) === exports) {
      const object = member[0];
      if (isFreeCommonJs(hir, bound, object, CommonJsVariable.Module)) return this.stepModuleExportsUnlinkedFiles(file);
    }
    const builtin = context.builtinOfExpression(file, expr2);
    if (builtin !== null) return { kind: StepKind.Found, value: { kind: StaticReferentKind.Builtin, value: builtin } };
    const kind2 = hir.exprs[expr2].kind;
    arm: {
      switch (kind2.kind) {
        case ExprKindTag.Ident:
          return this.stepIdentifier(file, bound, expr2);
        case ExprKindTag.Binary:
          if (kind2.op === BinOp.Comma) {
            const { left, right } = kind2;
            const copied = fileInCopiedFactoryOf(hir, expr2);
            const kind = hir.exprs[left].kind;
            if (copied !== null && kind.kind === ExprKindTag.Fn) {
              const function_ = kind.value;
              return this.stepIntoCall(new FunctionRef(file, function_), file, copied.call);
            }
            return { kind: StepKind.Expression, first: file, second: right };
          }
          if (kind2.op === BinOp.Or) {
            const value = findValueUnlessThisHasOne(hir, expr2);
            if (value !== null) {
              this.certainty = ReferentCertainty.Expected;
              return { kind: StepKind.Expression, first: file, second: value };
            }
            return walkUnknown<true>({ kind: UnknownReferentKind.NotAReference });
          }
          break;
        case ExprKindTag.Cond: {
          const branches2 = fileInBranches(hir, kind2.branches);
          const yes = referentWalkResolveFromHere_UnlinkedFiles(this, file, branches2.yes).referent;
          if (!(yes.kind === StaticReferentKind.Function || yes.kind === StaticReferentKind.Class)) {
            return walkUnknown<true>({ kind: UnknownReferentKind.NotAReference });
          }
          const arm2 = branches2.yes;
          const arm3 = fileInSkipTypeAssertions(hir, arm2);
          const kind = hir.exprs[arm3].kind;
          const binding = bound.binding(arm3);
          const symbolId = kind.kind === ExprKindTag.Ident && binding.kind === BindingTag.Symbol ? binding.value : null;
          let no: StaticReferent<true>;
          done: {
            if (symbolId !== null) {
              const arm2 = branches2.no;
              const arm3 = fileInSkipTypeAssertions(hir, arm2);
              const kind = hir.exprs[arm3].kind;
              const binding = bound.binding(arm3);
              const symbolId2 = kind.kind === ExprKindTag.Ident && binding.kind === BindingTag.Symbol ? binding.value : null;
              if (symbolId2 === symbolId) {
                no = yes;
                break done;
              }
            }
            no = referentWalkResolveFromHere_UnlinkedFiles(this, file, branches2.no).referent;
          }
          let nameOneThing: boolean;
          if (yes.kind === StaticReferentKind.Function && no.kind === StaticReferentKind.Function) {
            nameOneThing = yes.value.equals(no.value);
          } else if (yes.kind === StaticReferentKind.Class && no.kind === StaticReferentKind.Class) {
            nameOneThing = yes.value.equals(no.value);
          } else {
            nameOneThing = false;
          }
          if (nameOneThing) {
            this.certainty = ReferentCertainty.Expected;
            this.pendingMembers.length = 0;
            return { kind: StepKind.Found, value: yes };
          }
          return walkUnknown<true>({ kind: UnknownReferentKind.NotAReference });
        }
        case ExprKindTag.Class: {
          const class_ = kind2.value;
          return this.classStep(file, class_);
        }
        case ExprKindTag.Fn: {
          const function_ = kind2.value;
          if (mayReplaceEvaluators(this.context) && fileInIsEvaluatedFunction(hir, function_)) {
            return walkUnknown<true>({ kind: UnknownReferentKind.NotAReference });
          }
          const function2 = kind2.value;
          return { kind: StepKind.Found, value: { kind: StaticReferentKind.Function, value: new FunctionRef(file, function2) } };
        }
        case ExprKindTag.Dot:
          if (kind2.chain === Chain.No) break arm;
          break;
        case ExprKindTag.Index:
          if (kind2.chain === Chain.No) break arm;
          break;
        case ExprKindTag.Assign:
          if (kind2.op === 255) return { kind: StepKind.Expression, first: file, second: kind2.value };
          break;
        case ExprKindTag.Object: {
          const properties = kind2.value;
          return this.stepObjectLiteral(file, properties);
        }
        case ExprKindTag.Call: {
          const site = kind2.value;
          const loaded = context.loadedValue(file, expr2);
          if (loaded !== null && loaded.kind === LoadedValueKind.InnerExports) {
            const { file: loaded2, body } = loaded;
            if (this.openCalls.contains([file, site])) return this.endWalkThatCameRound();
            this.openCalls.push([file, site], OfFileIdAndCallId);
            return this.stepInnerExports(loaded2, body);
          }
          if (loaded !== null) return this.stepLoadedValueUnlinkedFiles(loaded);
          const kind = hir.exprs[fileInSkipTypeAssertions(hir, hir.calls[site].callee)].kind;
          if (kind.kind === ExprKindTag.Fn) {
            const function_ = kind.value;
            const value = findValueOfCall(hir, bound, function_);
            if (value !== null) return { kind: StepKind.Expression, first: file, second: value };
            return walkUnknown<true>({ kind: UnknownReferentKind.NotAReference });
          }
          const module = this.pendingMembers.length === 0 ? null : interopArgument(context, file, expr2);
          if (module !== null) return this.stepMemberOfInteropUnlinkedFiles(file, module);
          return this.stepCallThatReturnsItsArgumentTrue(file, site);
        }
      }
      return walkUnknown<true>({ kind: UnknownReferentKind.NotAReference });
    }
    if (member !== null && member[1].kind === MemberKeyKind.Name) {
      const object = member[0];
      const name = getValueOfMemberKey(member[1]);
      this.pendingMembers.push(name);
      return { kind: StepKind.Expression, first: file, second: object };
    }
    return walkUnknown<true>({ kind: UnknownReferentKind.NotAReference });
  }

  stepCallThatReturnsItsArgument(
    this: Pinned<ReferentWalk<Pinned<LinkedProject>, ModuleRef>>,
    file: FileId,
    site: CallId,
  ): Step<ModuleRef> {
    const context = this.context;
    const hir = context.hir(file);
    if (this.openCalls.contains([file, site])) return this.endWalkThatCameRound();
    this.openCalls.push([file, site], OfFileIdAndCallId);
    const callee = this.branchOff(walkToCallee => {
      walkToCallee.pendingMembers.length = 0;
      walkToCallee.certainty = ReferentCertainty.Proven;
      return walkToCallee.run({ kind: StepKind.Expression, first: file, second: hir.calls[site].callee });
    });
    const staticReferent = callee !== null ? callee.referent : null;
    if (!(staticReferent !== null && staticReferent.kind === StaticReferentKind.Function)) {
      return walkUnknown<ModuleRef>({ kind: UnknownReferentKind.NotAReference });
    }
    const staticReferentCallee = staticReferent.value;
    const hirOfCallee = context.hir(staticReferentCallee.file);
    const boundOfCallee = context.bound(staticReferentCallee.file);
    const index = findIndexOfReturnedParameter(hirOfCallee, boundOfCallee, staticReferentCallee.function_);
    if (index === null) return this.stepIntoCall(staticReferentCallee, file, site);
    const range = hir.calls[site].args.range();
    const all = hir.ids;
    const [from, to] = range;
    const count = Math.min(to - from, index + 1);
    if (
      anyFrom(0, count, i => {
        const argument = scopeIdFrom(all[from + i]);
        return hir.exprs[argument].kind.kind === ExprKindTag.Spread;
      })
    ) {
      return walkUnknown<ModuleRef>({ kind: UnknownReferentKind.NotAReference });
    }
    if (index < count) {
      const argument = scopeIdFrom(all[from + index]);
      this.certainty = ReferentCertainty.Expected;
      return { kind: StepKind.Expression, first: file, second: argument };
    }
    return walkUnknown<ModuleRef>({ kind: UnknownReferentKind.NotAReference });
  }

  stepCallThatReturnsItsArgumentTrue(this: Pinned<ReferentWalk<UnlinkedFiles, true>>, file: FileId, site: CallId): Step<true> {
    const context = this.context;
    const hir = context.hir(file);
    if (this.openCalls.contains([file, site])) return this.endWalkThatCameRound();
    this.openCalls.push([file, site], OfFileIdAndCallId);
    const callee = this.branchOff(walkToCallee => {
      walkToCallee.pendingMembers.length = 0;
      walkToCallee.certainty = ReferentCertainty.Proven;
      return walkToCallee.runUnlinkedFiles({ kind: StepKind.Expression, first: file, second: hir.calls[site].callee });
    });
    const staticReferent = callee !== null ? callee.referent : null;
    if (!(staticReferent !== null && staticReferent.kind === StaticReferentKind.Function)) {
      return walkUnknown<true>({ kind: UnknownReferentKind.NotAReference });
    }
    const staticReferentCallee = staticReferent.value;
    const hirOfCallee = context.hir(staticReferentCallee.file);
    const boundOfCallee = context.bound(staticReferentCallee.file);
    const index = findIndexOfReturnedParameter(hirOfCallee, boundOfCallee, staticReferentCallee.function_);
    if (index === null) return this.stepIntoCall(staticReferentCallee, file, site);
    const range = hir.calls[site].args.range();
    const all = hir.ids;
    const [from, to] = range;
    const count = Math.min(to - from, index + 1);
    if (
      anyFrom(0, count, i => {
        const argument = scopeIdFrom(all[from + i]);
        return hir.exprs[argument].kind.kind === ExprKindTag.Spread;
      })
    ) {
      return walkUnknown<true>({ kind: UnknownReferentKind.NotAReference });
    }
    if (index < count) {
      const argument = scopeIdFrom(all[from + index]);
      this.certainty = ReferentCertainty.Expected;
      return { kind: StepKind.Expression, first: file, second: argument };
    }
    return walkUnknown<true>({ kind: UnknownReferentKind.NotAReference });
  }

  stepIdentifier(this: Pinned<ReferentWalk<C, U>>, file: FileId, bound: Pinned<BoundInInArena>, ident: ExprId): Step<U> {
    if (!bound.runtime.isComputed()) return walkUnknown<U>({ kind: UnknownReferentKind.NotCompiled });
    if (bound.dynamicLookupScope({ kind: NodeDataKind.Expr, value: ident }) !== null) {
      return walkUnknown<U>({ kind: UnknownReferentKind.DynamicScope });
    }
    return this.bindingStep(file, bound.binding(ident));
  }

  bindingStep(this: Pinned<ReferentWalk<C, U>>, file: FileId, binding: Binding): Step<U> {
    switch (binding.kind) {
      case BindingTag.Symbol:
        return { kind: StepKind.Symbol, value: new Sym(file, binding.value) };
      case BindingTag.Arguments:
      case BindingTag.CommonJs:
        return walkUnknown<U>({ kind: UnknownReferentKind.NotAReference });
      case BindingTag.Free:
        return walkUnknown<U>({ kind: UnknownReferentKind.FreeName });
    }
  }

  classStep(this: Pinned<ReferentWalk<C, U>>, file: FileId, class_: ClassId): Step<U> {
    const hir = this.context.hir(file);
    if (hasDecorators(hir, hir.classes[class_].modifiers)) return walkUnknown<U>({ kind: UnknownReferentKind.DecoratedClass });
    return { kind: StepKind.Found, value: { kind: StaticReferentKind.Class, value: new ClassRef(file, class_) } };
  }

  stepObjectLiteral(this: Pinned<ReferentWalk<C, U>>, file: FileId, properties: Span<PropId>): Step<U> {
    const name = this.pendingMembers.length > 0 ? this.pendingMembers.pop() : null;
    if (name === null) return walkUnknown<U>({ kind: UnknownReferentKind.NotAReference });
    if (name === __proto__) return walkUnknown<U>({ kind: UnknownReferentKind.MemberOfValue });
    const context = this.context;
    const hir = context.hir(file);
    let value: ExprId | null = null;
    done: {
      if (properties.len > LONG_LITERAL) {
        const stores = referentContextMemberStores(context, file);
        if (stores !== null && stores.holdsLongLiterals) {
          value = findValueInLongLiteral(stores, properties, name);
          break done;
        }
      }
      const from = properties.start;
      const end = (properties.start + properties.len) >>> 0;
      for (let i = from; i < end; i++) {
        const property = scopeIdFrom(i);
        const propertyKey = fileInRuntimePropertyKey(hir, property);
        switch (propertyKey.kind) {
          case PropKeyKind.Name: {
            const key = propertyKey.value;
            if (key !== name) break;
            if (holdsValue(hir, property)) {
              value = hir.props[property].value;
              break;
            }
            value = null;
            break;
          }
          case PropKeyKind.Private:
            break;
          case PropKeyKind.None:
          case PropKeyKind.Computed:
            value = null;
            break;
        }
      }
    }
    this.certainty = ReferentCertainty.Expected;
    if (value !== null) return { kind: StepKind.Expression, first: file, second: value };
    if (value === null && (this.followsStoredMembers || referentContextMemberStores(context, file) !== null))
      return this.stepStoredMember(name);
    return walkUnknown<U>({ kind: UnknownReferentKind.MissingMember });
  }

  stepLoadedValue(this: Pinned<ReferentWalk<Pinned<LinkedProject>, ModuleRef>>, loaded: LoadedValue<ModuleRef>): Step<ModuleRef> {
    this.certainty = ReferentCertainty.Expected;
    switch (loaded.kind) {
      case LoadedValueKind.Namespace: {
        const module = loaded.value;
        return { kind: StepKind.Linked, value: { kind: LinkedBindingKind.Namespace, value: module } };
      }
      case LoadedValueKind.DefaultExport: {
        const file = loaded.value;
        this.followsStoredMembers = true;
        return this.stepDefaultExport(file);
      }
      case LoadedValueKind.ModuleExports: {
        const file = loaded.value;
        return this.stepModuleExports(file);
      }
      case LoadedValueKind.InnerExports:
        return this.stepInnerExports(loaded.file, loaded.body);
    }
  }

  stepLoadedValueUnlinkedFiles(this: Pinned<ReferentWalk<UnlinkedFiles, true>>, loaded: LoadedValue<true>): Step<true> {
    this.certainty = ReferentCertainty.Expected;
    switch (loaded.kind) {
      case LoadedValueKind.Namespace:
        return { kind: StepKind.Linked, value: { kind: LinkedBindingKind.Namespace, value: true } };
      case LoadedValueKind.DefaultExport: {
        const file = loaded.value;
        this.followsStoredMembers = true;
        return this.stepDefaultExport(file);
      }
      case LoadedValueKind.ModuleExports: {
        const file = loaded.value;
        return this.stepModuleExportsUnlinkedFiles(file);
      }
      case LoadedValueKind.InnerExports:
        return this.stepInnerExports(loaded.file, loaded.body);
    }
  }

  /** `interopRequireDefault(require("./x")).default`: the module's default export, or all that an unmarked module exports. */
  stepMemberOfInterop(this: Pinned<ReferentWalk<Pinned<LinkedProject>, ModuleRef>>, file: FileId, module: ExprId): Step<ModuleRef> {
    this.certainty = ReferentCertainty.Expected;
    if (this.pendingMembers.length > 0 && this.pendingMembers.room[this.pendingMembers.length - 1] === KNOWN_default) {
      const own = this.branchOff(own => own.run({ kind: StepKind.Expression, first: file, second: module }).referent);
      if (own === null || (own !== null && own.kind === StaticReferentKind.Unknown)) {
        if (this.pendingMembers.length > 0) this.pendingMembers.pop();
      } else {
        this.pendingMembers.length = 0;
        return { kind: StepKind.Found, value: own };
      }
    }
    return { kind: StepKind.Expression, first: file, second: module };
  }

  /** `interopRequireDefault(require("./x")).default`: the module's default export, or all that an unmarked module exports. */
  stepMemberOfInteropUnlinkedFiles(this: Pinned<ReferentWalk<UnlinkedFiles, true>>, file: FileId, module: ExprId): Step<true> {
    this.certainty = ReferentCertainty.Expected;
    if (this.pendingMembers.length > 0 && this.pendingMembers.room[this.pendingMembers.length - 1] === KNOWN_default) {
      const own = this.branchOff(own => own.runUnlinkedFiles({ kind: StepKind.Expression, first: file, second: module }).referent);
      if (own === null || (own !== null && own.kind === StaticReferentKind.Unknown)) {
        if (this.pendingMembers.length > 0) this.pendingMembers.pop();
      } else {
        this.pendingMembers.length = 0;
        return { kind: StepKind.Found, value: own };
      }
    }
    return { kind: StepKind.Expression, first: file, second: module };
  }

  stepInnerExports(this: Pinned<ReferentWalk<C, U>>, file: FileId, body: FnId): Step<U> {
    const context = this.context;
    this.certainty = ReferentCertainty.Expected;
    const member = this.pendingMembers.length > 0 ? this.pendingMembers.room[this.pendingMembers.length - 1] : null;
    const value = member !== null ? referentContextInnerExport(context, file, body, member) : null;
    if (value !== null) {
      if (this.pendingMembers.length > 0) this.pendingMembers.pop();
      return { kind: StepKind.Expression, first: file, second: value };
    }
    const whole = referentContextInnerExport(context, file, body, null);
    if (whole !== null) return { kind: StepKind.Expression, first: file, second: whole };
    return walkUnknown<U>({ kind: UnknownReferentKind.MissingMember });
  }

  stepDefaultExport(this: Pinned<ReferentWalk<C, U>>, file: FileId): Step<U> {
    const bound = this.context.bound(file);
    const exports = bound.symbol(bound.fileSymbol).exports;
    if (!bound.runtime.isComputed() || bound.lookup(exports, KNOWN_default) !== null) return this.stepExport(file, KNOWN_default);
    const listed = this.pendingMembers.length > 0 ? bound.lookup(exports, this.pendingMembers.room[this.pendingMembers.length - 1]) : null;
    const decls = listed !== null ? bound.symbol(listed).decls : null;
    const item = decls !== null && decls.length === 1 ? decls[0] : null;
    if (decls !== null && decls.length === 1 && item !== null && item.kind === DeclKind.ExportSpec) {
      const specifier = item.value;
      if (this.pendingMembers.length > 0) this.pendingMembers.pop();
      return this.bindingStep(file, bound.exportedBinding(specifier));
    }
    return walkUnknown<U>({ kind: UnknownReferentKind.MissingMember });
  }

  stepExport(this: Pinned<ReferentWalk<C, U>>, file: FileId, name: SemaAtom): Step<U> {
    const bound = this.context.bound(file);
    if (!bound.runtime.isComputed()) return walkUnknown<U>({ kind: UnknownReferentKind.NotCompiled });
    const id = bound.lookup(bound.symbol(bound.fileSymbol).exports, name);
    if (id !== null) return { kind: StepKind.Symbol, value: new Sym(file, id) };
    return walkUnknown<U>({ kind: UnknownReferentKind.MissingMember });
  }

  liveExportStores(
    this: Pinned<ReferentWalk<C, U>>,
    exported: Sym,
    findStore: (a: Pinned<FileInInArena>, b: Pinned<BoundInInArena>, c: Decl) => ExportStore | null,
  ): Vec<ExportStore> {
    const { file, id } = exported;
    const context = this.context;
    const hir = context.hir(file);
    const bound = context.bound(file);
    const all = bound.symbol(id).decls;
    const vec = pinned(new Vec<ExportStore>(64));
    for (const item of all) {
      const store = findStore(hir, bound, item);
      if (store === null) continue;
      if (context.isDeadStore(file, store.target)) continue;
      vec.push(store);
    }
    return vec.moved();
  }

  stepModuleExports(this: Pinned<ReferentWalk<Pinned<LinkedProject>, ModuleRef>>, file: FileId): Step<ModuleRef> {
    return this.stepExports(file, Stars.Followed);
  }

  stepModuleExportsUnlinkedFiles(this: Pinned<ReferentWalk<UnlinkedFiles, true>>, file: FileId): Step<true> {
    return this.stepExportsUnlinkedFiles(file, Stars.Followed);
  }

  stepExports(this: Pinned<ReferentWalk<Pinned<LinkedProject>, ModuleRef>>, file: FileId, stars: Stars): Step<ModuleRef> {
    const context = this.context;
    const bound = context.bound(file);
    if (!bound.runtime.isComputed()) return walkUnknown<ModuleRef>({ kind: UnknownReferentKind.NotCompiled });
    const exports = bound.symbol(bound.fileSymbol).exports;
    const nextMember = this.pendingMembers.length > 0 ? this.pendingMembers.room[this.pendingMembers.length - 1] : null;
    const id = nextMember !== null ? bound.lookup(exports, nextMember) : null;
    if (id !== null) {
      const property = new Sym(file, id);
      const stores = pinned(this.liveExportStores(property, findStoreOfProperty));
      if (stores.length !== 0) {
        if (this.pendingMembers.length > 0) this.pendingMembers.pop();
        return this.stepExportStores(property, stores.all());
      }
    }
    if (nextMember !== null) {
      const step = this.stepForwardedExport(file, nextMember, stars);
      if (step !== null) return step;
    }
    const whole = bound.lookup(exports, export_equals);
    const whole2 = whole !== null ? new Sym(file, whole) : null;
    const stores: Pinned<Vec<ExportStore>> | null = whole2 !== null ? this.liveExportStores(whole2, findStoreOfWhole) : null;
    if (whole2 !== null && stores !== null && stores.length !== 0) return this.stepExportStores(whole2, stores.all());
    const storedByCall: ExprId | null = nextMember !== null ? findValueStoredInExportsByCall(context.hir(file), bound, nextMember) : null;
    if (storedByCall !== null) {
      if (this.pendingMembers.length > 0) this.pendingMembers.pop();
      return { kind: StepKind.Expression, first: file, second: storedByCall };
    }
    if (storedByCall === null && whole2 !== null) return this.stepExportStores(whole2, []);
    if (storedByCall === null && whole2 === null && nextMember === null) {
      return walkUnknown<ModuleRef>({ kind: UnknownReferentKind.NotAReference });
    }
    return walkUnknown<ModuleRef>({ kind: UnknownReferentKind.MissingMember });
  }

  stepExportsUnlinkedFiles(this: Pinned<ReferentWalk<UnlinkedFiles, true>>, file: FileId, stars: Stars): Step<true> {
    const context = this.context;
    const bound = context.bound(file);
    if (!bound.runtime.isComputed()) return walkUnknown<true>({ kind: UnknownReferentKind.NotCompiled });
    const exports = bound.symbol(bound.fileSymbol).exports;
    const nextMember = this.pendingMembers.length > 0 ? this.pendingMembers.room[this.pendingMembers.length - 1] : null;
    const id = nextMember !== null ? bound.lookup(exports, nextMember) : null;
    if (id !== null) {
      const property = new Sym(file, id);
      const stores = pinned(this.liveExportStores(property, findStoreOfProperty));
      if (stores.length !== 0) {
        if (this.pendingMembers.length > 0) this.pendingMembers.pop();
        return this.stepExportStores(property, stores.all());
      }
    }
    if (nextMember !== null) {
      const step = this.stepForwardedExportUnlinkedFiles(file, nextMember, stars);
      if (step !== null) return step;
    }
    const whole = bound.lookup(exports, export_equals);
    const whole2 = whole !== null ? new Sym(file, whole) : null;
    const stores: Pinned<Vec<ExportStore>> | null = whole2 !== null ? this.liveExportStores(whole2, findStoreOfWhole) : null;
    if (whole2 !== null && stores !== null && stores.length !== 0) return this.stepExportStores(whole2, stores.all());
    const storedByCall: ExprId | null = nextMember !== null ? findValueStoredInExportsByCall(context.hir(file), bound, nextMember) : null;
    if (storedByCall !== null) {
      if (this.pendingMembers.length > 0) this.pendingMembers.pop();
      return { kind: StepKind.Expression, first: file, second: storedByCall };
    }
    if (storedByCall === null && whole2 !== null) return this.stepExportStores(whole2, []);
    if (storedByCall === null && whole2 === null && nextMember === null) {
      return walkUnknown<true>({ kind: UnknownReferentKind.NotAReference });
    }
    return walkUnknown<true>({ kind: UnknownReferentKind.MissingMember });
  }

  /** The last pending member is `name`. */
  stepForwardedExport(
    this: Pinned<ReferentWalk<Pinned<LinkedProject>, ModuleRef>>,
    file: FileId,
    name: SemaAtom,
    stars: Stars,
  ): Step<ModuleRef> | null {
    const context = this.context;
    const linked = context.forwardedExport(file, name);
    if (linked !== null) {
      if (this.pendingMembers.length > 0) this.pendingMembers.pop();
      this.certainty = ReferentCertainty.Expected;
      return { kind: StepKind.Linked, value: linked };
    }
    if (stars === Stars.Ignored) return null;
    const sources = pinned(context.starSources(file));
    let next: usize = 0;
    for (;;) {
      if (next >= sources.length) break;
      const source = sources.room[next];
      next++;
      for (const further of context.starSources(source).all()) {
        if (further !== file && !sources.all().includes(further)) sources.push(further);
      }
    }
    for (const source of sources.all()) {
      const found = this.branchOff(walk => {
        const step = walk.stepExports(source, Stars.Ignored);
        return walk.run(step).referent;
      });
      if (found !== null && found.kind !== StaticReferentKind.Unknown) {
        this.pendingMembers.length = 0;
        this.certainty = ReferentCertainty.Expected;
        return { kind: StepKind.Found, value: found };
      }
    }
    return null;
  }

  /** The last pending member is `name`. */
  stepForwardedExportUnlinkedFiles(
    this: Pinned<ReferentWalk<UnlinkedFiles, true>>,
    file: FileId,
    name: SemaAtom,
    stars: Stars,
  ): Step<true> | null {
    const context = this.context;
    const linked = forwardedExport(context, file, name);
    if (linked !== null) {
      if (this.pendingMembers.length > 0) this.pendingMembers.pop();
      this.certainty = ReferentCertainty.Expected;
      return { kind: StepKind.Linked, value: linked };
    }
    if (stars === Stars.Ignored) return null;
    const sources = pinned(starSources(context, file));
    let next: usize = 0;
    for (;;) {
      if (next >= sources.length) break;
      const source = sources.room[next];
      next++;
      for (const further of starSources(context, source).all()) {
        if (further !== file && !sources.all().includes(further)) sources.push(further);
      }
    }
    for (const source of sources.all()) {
      const found = this.branchOff(walk => {
        const step = walk.stepExportsUnlinkedFiles(source, Stars.Ignored);
        return walk.runUnlinkedFiles(step).referent;
      });
      if (found !== null && found.kind !== StaticReferentKind.Unknown) {
        this.pendingMembers.length = 0;
        this.certainty = ReferentCertainty.Expected;
        return { kind: StepKind.Found, value: found };
      }
    }
    return null;
  }

  stepExportStores(this: Pinned<ReferentWalk<C, U>>, exported: Sym, stores: Lasting<ExportStore[]>): Step<U> {
    if (!this.visit(exported)) return this.endWalkThatCameRound();
    const file = exported.file;
    const context = this.context;
    const hir = context.hir(file);
    const bound = context.bound(file);
    const exportStore = findDecidingStore(hir, bound, stores);
    if (exportStore instanceof ThrownUnknownReferent) {
      const reason = exportStore.error;
      return walkUnknown<U>(reason);
    }
    const parentOfExpr = bound.parentOfExpr(exportStore.node);
    if (parentOfExpr.kind === ParentKind.VarInit) {
      const declaration = parentOfExpr.value;
      if (hir.pats[hir.varDecls[declaration].pat].kind.kind === PatKindTag.Ident) {
        const id = bound.patSymbol[hir.varDecls[declaration].pat];
        if (bound.isStableBinding(id)) this.visit(new Sym(file, id));
      }
    }
    const value = exportStore.value;
    if (value !== null) return { kind: StepKind.Expression, first: file, second: value };
    const valueOfDefinition = findValueOfDefinition(hir, bound, exportStore.node);
    if (valueOfDefinition !== null) {
      this.certainty = ReferentCertainty.Expected;
      return { kind: StepKind.Expression, first: file, second: valueOfDefinition };
    }
    return walkUnknown<U>({ kind: UnknownReferentKind.OpaqueInitializer });
  }

  stepSymbol(this: Pinned<ReferentWalk<C, U>>, symbol: Sym): Step<U> {
    if (!this.visit(symbol)) return this.endWalkThatCameRound();
    const { file, id } = symbol;
    const context = this.context;
    const hir = context.hir(file);
    const bound = context.bound(file);
    if (!bound.runtime.isComputed()) return walkUnknown<U>({ kind: UnknownReferentKind.NotCompiled });
    const isDeadStore = (target: ExprId): boolean => context.isDeadStore(file, target);
    const unstable = bound.bindingStabilityIgnoring(id, isDeadStore);
    matched: {
      let unstable2: BindingStability;
      switch (unstable) {
        case BindingStability.Stable:
          break matched;
        case BindingStability.VisibleToEval:
          if (bound.initializingDeclaration(id) !== null && bound.storesTo(id).every(x => isDeadStore(x.target))) {
            // An eval that stores into the binding may never run.
            this.certainty = ReferentCertainty.Expected;
            break matched;
          }
          unstable2 = unstable;
          break;
        case BindingStability.Linked:
          return { kind: StepKind.Linked, value: context.linkedBinding(file, id) };
        default:
          unstable2 = unstable;
          break;
      }
      const value = findValueOfOnlyStore(hir, bound, id, isDeadStore);
      if (value !== null) {
        this.certainty = ReferentCertainty.Expected;
        return { kind: StepKind.Expression, first: file, second: value };
      }
      return walkUnknown<U>({ kind: UnknownReferentKind.UnstableBinding });
    }
    if (bound.initialState(id) === InitialState.Undefined) this.certainty = ReferentCertainty.Expected as ReferentCertainty;
    const bindingInitializer = bound.bindingInitializer(hir, id);
    switch (bindingInitializer.kind) {
      case BindingInitializerKind.Class: {
        const class_ = bindingInitializer.value;
        return this.classStep(file, class_);
      }
      case BindingInitializerKind.Function: {
        const function_ = bindingInitializer.value;
        return { kind: StepKind.Found, value: { kind: StaticReferentKind.Function, value: new FunctionRef(file, function_) } };
      }
      case BindingInitializerKind.Namespace:
      case BindingInitializerKind.Enum: {
        const boundId = bound.exportedValue(id);
        const container: NamespaceReferent<U> = {
          kind: NamespaceReferentKind.Declared,
          value: new Sym(file, boundId),
        };
        return { kind: StepKind.Found, value: { kind: StaticReferentKind.Namespace, value: container } };
      }
      case BindingInitializerKind.Expression:
        return { kind: StepKind.Expression, first: file, second: bindingInitializer.value };
      case BindingInitializerKind.PatternProperty: {
        const source = bindingInitializer.source;
        const all = bindingInitializer.path.all();
        for (let i = all.length - 1; i >= 0; i--) this.pendingMembers.push(all[i]);
        return { kind: StepKind.Expression, first: file, second: source };
      }
      case BindingInitializerKind.EntityName: {
        const import_ = bindingInitializer.value;
        return this.stepEntityName(file, import_);
      }
      case BindingInitializerKind.Import:
        return { kind: StepKind.Linked, value: context.linkedBinding(file, id) };
      case BindingInitializerKind.Opaque:
        if (bound.bindingKind(id) === BindingKind.Parameter) {
          const passed = this.findArgumentOfEnteredCall(symbol);
          let fileId: [FileId, ExprId] | null;
          if (passed !== null) {
            fileId = passed;
          } else {
            const f = (): [FileId, ExprId] | null => {
              const argumentOfOnlyCall = findArgumentOfOnlyCall(hir, bound, id);
              if (argumentOfOnlyCall === null) return null;
              return [file, argumentOfOnlyCall];
            };
            fileId = f();
          }
          if (fileId !== null) {
            const [file, argument] = fileId;
            return { kind: StepKind.Expression, first: file, second: argument };
          }
          return walkUnknown<U>({ kind: UnknownReferentKind.OpaqueInitializer });
        }
        return walkUnknown<U>({ kind: UnknownReferentKind.OpaqueInitializer });
    }
  }

  stepEntityName(this: Pinned<ReferentWalk<C, U>>, file: FileId, import_: ImportEqualsId): Step<U> {
    const context = this.context;
    const hir = context.hir(file);
    const bound = context.bound(file);
    const list = hir.importEquals;
    const importEqualsTarget = (list !== null ? list.all() : [])[import_].target;
    if (importEqualsTarget.kind !== ImportEqualsTargetKind.Entity) return walkUnknown<U>({ kind: UnknownReferentKind.OpaqueInitializer });
    const names = importEqualsTarget.value;
    const range = names.range();
    const all = hir.names;
    const [from, to] = range;
    const from2 = from + 1;
    for (let i = to - 1; i >= from2; i--) this.pendingMembers.push(all[i].text);
    return this.bindingStep(file, bound.entityRootBinding(import_));
  }

  stepMember(this: Pinned<ReferentWalk<C, U>>, referent: StaticReferent<U>, name: SemaAtom): Step<U> {
    switch (referent.kind) {
      case StaticReferentKind.Namespace:
        if (referent.value.kind === NamespaceReferentKind.Module) {
          const module = referent.value.value;
          return { kind: StepKind.Linked, value: this.context.moduleExport(module, name) };
        }
        if (referent.value.kind === NamespaceReferentKind.Declared) {
          const container = referent.value.value;
          return this.stepDeclaredMember(container, name);
        }
        unreachable();
      case StaticReferentKind.Builtin: {
        const holder = referent.value;
        const member = this.context.builtinMember(holder, name);
        if (member !== null) {
          this.certainty = ReferentCertainty.Expected;
          return { kind: StepKind.Found, value: { kind: StaticReferentKind.Builtin, value: member } };
        }
        return walkUnknown<U>({ kind: UnknownReferentKind.MemberOfValue });
      }
      case StaticReferentKind.Class:
      case StaticReferentKind.Function:
        if (this.followsStoredMembers) return this.stepStoredMember(name);
        return walkUnknown<U>({ kind: UnknownReferentKind.MemberOfValue });
      case StaticReferentKind.Unknown: {
        const reason = referent.value;
        return walkUnknown<U>(reason);
      }
    }
  }

  stepMemberUnlinkedFiles(this: Pinned<ReferentWalk<UnlinkedFiles, true>>, referent: StaticReferent<true>, name: SemaAtom): Step<true> {
    switch (referent.kind) {
      case StaticReferentKind.Namespace:
        if (referent.value.kind === NamespaceReferentKind.Module) {
          return { kind: StepKind.Linked, value: this.context.moduleExport(true, name) };
        }
        if (referent.value.kind === NamespaceReferentKind.Declared) {
          const container = referent.value.value;
          return this.stepDeclaredMember(container, name);
        }
        unreachable();
      case StaticReferentKind.Builtin: {
        const holder = referent.value;
        const member = this.context.builtinMember(holder, name);
        if (member !== null) {
          this.certainty = ReferentCertainty.Expected;
          return { kind: StepKind.Found, value: { kind: StaticReferentKind.Builtin, value: member } };
        }
        return walkUnknown<true>({ kind: UnknownReferentKind.MemberOfValue });
      }
      case StaticReferentKind.Class:
      case StaticReferentKind.Function:
        if (this.followsStoredMembers) return this.stepStoredMember(name);
        return walkUnknown<true>({ kind: UnknownReferentKind.MemberOfValue });
      case StaticReferentKind.Unknown: {
        const reason = referent.value;
        return walkUnknown<true>(reason);
      }
    }
  }

  stepStoredMember(this: Pinned<ReferentWalk<C, U>>, name: SemaAtom): Step<U> {
    this.answersOfTrails = (this.answersOfTrails + 1) >>> 0;
    let stored: [FileId, ExprId] | null = null;
    for (const holder of this.visited.seen()) {
      for (const value of this.valuesStoredInMember(holder, name).all()) {
        const old = stored;
        stored = [holder.file, value];
        if (old !== null) return walkUnknown<U>({ kind: UnknownReferentKind.UnstableBinding });
      }
    }
    this.certainty = ReferentCertainty.Expected;
    this.visited.forget();
    if (stored !== null && this.followedStores.contains(stored)) return walkUnknown<U>({ kind: UnknownReferentKind.Cycle });
    if (stored !== null) {
      const [file, value] = stored;
      this.followedStores.push([file, value], OfFileIdAndExprId);
      return { kind: StepKind.Expression, first: file, second: value };
    }
    return walkUnknown<U>({ kind: UnknownReferentKind.MissingMember });
  }

  valuesStoredInMember(this: Pinned<ReferentWalk<C, U>>, holder: Sym, name: SemaAtom): Vec<ExprId> {
    const context = this.context;
    const file = holder.file;
    const hir = context.hir(file);
    const bound = context.bound(file);
    const namesHolder = (expr: ExprId): boolean => {
      const expr2 = fileInSkipTypeAssertions(hir, expr);
      return (
        hir.exprs[expr2].kind.kind === ExprKindTag.Ident &&
        equalsBinding(bound.binding(expr2), { kind: BindingTag.Symbol, value: holder.id })
      );
    };
    const values = pinned(new Vec<u32>(64));
    const stores = referentContextMemberStores(context, file);
    if (stores !== null) {
      const key = holder.id;
      const assignments = stores.assignments;
      const start = partitionPoint(assignments.room, 0, assignments.length, it => (orderOf(it.holder, key) || orderOf(it.name, name)) < 0);
      for (let i = start; i < assignments.length; i++) {
        const it = assignments.room[i];
        if (!(it.holder === key && it.name === name)) break;
        if (context.isDeadStore(file, it.target)) continue;
        values.push(it.value);
      }
      const start2 = partitionPoint(stores.copies.room, 0, stores.copies.length, it => it[0] < holder.id);
      for (let i = start2; i < stores.copies.length; i++) {
        const copy = stores.copies.room[i];
        if (copy[0] !== holder.id) break;
        const copiedProperty = this.findCopiedProperty(file, copy[1], name, namesHolder);
        if (copiedProperty === null) continue;
        values.push(copiedProperty);
      }
      return values.moved();
    }
    const end = hir.exprs.length;
    for (let node = 0; node < end; node++) {
      const kind = hir.exprs[node].kind;
      let value: ExprId | null;
      if (kind.kind === ExprKindTag.Assign && kind.op === 255) {
        const { target, value: value2 } = kind;
        const key = fileInMemberKey(hir, target);
        done2: {
          if (key !== null && key[1].kind === MemberKeyKind.Name) {
            const object = key[0];
            const key2 = getValueOfMemberKey(key[1]);
            if (key2 === name && namesHolder(object)) {
              value = !context.isDeadStore(file, target) ? value2 : null;
              break done2;
            }
          }
          value = null;
        }
      } else if (kind.kind === ExprKindTag.Call) {
        const call = kind.value;
        value = this.findCopiedProperty(file, call, name, namesHolder);
      } else {
        value = null;
      }
      if (value !== null && isEvaluatedByFileBody(hir, bound, node)) values.push(value);
    }
    return values.moved();
  }

  findCopiedProperty(
    this: Pinned<ReferentWalk<C, U>>,
    file: FileId,
    call: CallId,
    name: SemaAtom,
    namesHolder: (a: ExprId) => boolean,
  ): ExprId | null {
    const context = this.context;
    const hir = context.hir(file);
    const callee = fileInSkipTypeAssertions(hir, hir.calls[call].callee);
    const builtin = context.builtinOfExpression(file, callee);
    if (builtin === null) return null;
    const target = context.findTargetOfCopiedProperties(builtin);
    if (target === null) return null;
    const range = hir.calls[call].args.range();
    const all = hir.ids;
    const [from, to] = range;
    const from2 = from + target;
    let arguments_ = subarray(all, from2, to);
    const left = arguments_;
    if (left.length > 0) arguments_ = subarray(left, 1);
    if (left.length === 0) return null;
    if (!namesHolder(left[0])) return null;
    let value: ExprId | null = null;
    for (const source of arguments_) {
      const kind = hir.exprs[fileInSkipTypeAssertions(hir, source)].kind;
      if (kind.kind !== ExprKindTag.Object) continue;
      const properties = kind.value;
      const fromStart = properties.start;
      const end = (properties.start + properties.len) >>> 0;
      for (let i = fromStart; i < end; i++) {
        const property = scopeIdFrom(i);
        const kind = hir.props[property].kind;
        const holdsValue = kind === PropKind.Init || kind === PropKind.Shorthand || kind === PropKind.Method;
        if (holdsValue && equalsPropKey(fileInRuntimePropertyKey(hir, property), { kind: PropKeyKind.Name, value: name }))
          value = hir.props[property].value;
      }
    }
    return value;
  }

  stepDeclaredMember(this: Pinned<ReferentWalk<C, U>>, container: Sym, name: SemaAtom): Step<U> {
    const file = container.file;
    const context = this.context;
    const hir = context.hir(file);
    const bound = context.bound(file);
    const member = bound.lookup(bound.symbol(container.id).exports, name);
    if (member === null) return walkUnknown<U>({ kind: UnknownReferentKind.MissingMember });
    this.certainty = ReferentCertainty.Expected;
    let declaredValue: DeclaredValue | null = null;
    let hasContainer: boolean = false;
    for (const decl of bound.symbol(member).decls) {
      if ((bound.modifierFlags(hir, decl) & FLAGS_AMBIENT) !== 0) continue;
      switch (decl.kind) {
        case DeclKind.Fn: {
          const function_ = decl.value;
          if (hasBody(hir.fns[function_])) {
            declaredValue = declaredValue ?? { kind: DeclaredValueKind.Function, value: function_ };
            break;
          }
          break;
        }
        case DeclKind.Class: {
          const class_ = decl.value;
          declaredValue = declaredValue ?? { kind: DeclaredValueKind.Class, value: class_ };
          break;
        }
        case DeclKind.Module:
        case DeclKind.Enum:
          hasContainer = true;
          break;
        case DeclKind.Interface:
        case DeclKind.Alias:
          break;
        default:
          return walkUnknown<U>({ kind: UnknownReferentKind.UnstableBinding });
      }
    }
    if (declaredValue !== null && declaredValue.kind === DeclaredValueKind.Function) {
      const function_ = declaredValue.value;
      return { kind: StepKind.Found, value: { kind: StaticReferentKind.Function, value: new FunctionRef(file, function_) } };
    }
    if (declaredValue !== null && declaredValue.kind === DeclaredValueKind.Class) {
      const class_ = declaredValue.value;
      return this.classStep(file, class_);
    }
    if (declaredValue === null && hasContainer) {
      const container: NamespaceReferent<U> = {
        kind: NamespaceReferentKind.Declared,
        value: new Sym(file, member),
      };
      return { kind: StepKind.Found, value: { kind: StaticReferentKind.Namespace, value: container } };
    }
    return walkUnknown<U>({ kind: UnknownReferentKind.MissingMember });
  }
}

function referentWalkResolveFromHere(
  self: Pinned<ReferentWalk<Pinned<LinkedProject>, ModuleRef>>,
  file: FileId,
  expr: ExprId,
): ResolvedReferent<ModuleRef> {
  "use alone";
  "use among threads";
  const found = self.branchOff(walk => walk.run({ kind: StepKind.Expression, first: file, second: expr }));
  return (
    found ??
    new ResolvedReferent<ModuleRef>({ kind: StaticReferentKind.Unknown, value: { kind: UnknownReferentKind.Cycle } }, self.certainty)
  );
}

function referentWalkResolveFromHere_UnlinkedFiles(
  self: Pinned<ReferentWalk<UnlinkedFiles, true>>,
  file: FileId,
  expr: ExprId,
): ResolvedReferent<true> {
  "use alone";
  "use among threads";
  const found = self.branchOff(walk => walk.runUnlinkedFiles({ kind: StepKind.Expression, first: file, second: expr }));
  return (
    found ?? new ResolvedReferent<true>({ kind: StaticReferentKind.Unknown, value: { kind: UnknownReferentKind.Cycle } }, self.certainty)
  );
}

class OfPlaceOfWalk {
  static hashOne(self: PlaceOfWalk): u64 {
    "use inline";
    return self.hashOne();
  }

  static eq(self: PlaceOfWalk, other: PlaceOfWalk): boolean {
    "use inline";
    return self.eq(other);
  }
}
