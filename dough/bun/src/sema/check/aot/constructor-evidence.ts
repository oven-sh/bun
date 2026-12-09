"use on demand";
"use among threads";
import { isAsciiLower } from "../../../../rust/bytes.ts";
import { orderOf, unreachable } from "../../../../rust/core.ts";
import { ThrownUsize, anyFrom, positionFrom } from "../../../../rust/lists.ts";
import { makeOnce } from "../../../../rust/threads.ts";
import {
  Vec,
  filled,
  isSameList,
  mappedList,
  orderOfAll,
  partitionPoint,
  pinned,
  reversePart,
  searchBy,
  sortPart,
  vecCopied,
  vecOf,
} from "../../../../rust/vec.ts";
import { catchUp, ch, int, subarray, u64 } from "dough";
import { thisContainer } from "../../../ahead.ts";
import { u32Hash } from "../../../common/answers.ts";
import { OfFnIdAndAtomAtom, OfFnIdAndU32, OfU32AndBooleanAndU32 } from "../../../common/manuals.ts";
import { type FxHasher, fxBuildHasherBuildHasher } from "../../../model/rustc-hash.ts";
import { EntryKind, HashMap, Values } from "../../../model/std/collections/hash/map.ts";
import { HashSet, IntoIter } from "../../../model/std/collections/hash/set.ts";
import {
  KNOWN_default,
  KNOWN_get,
  KNOWN_set,
  OfU32,
  type SemaAtom,
  __proto__,
  apply,
  bind,
  call as atomCall,
  exports,
  prototype as atomPrototype,
} from "../../atom.ts";
import {
  type BoundInInArena,
  DeclKind,
  FnOwnerKind,
  OfSymbolId,
  ParentKind,
  PatParentKind,
  type SymbolId,
  symbolIdCmp,
} from "../../bind/index.ts";
import { BindingInitializerKind, BindingKind, BindingTag, bindingInitializerFunction } from "../../bind/runtime.ts";
import { FunctionRef } from "./answers.ts";
import { isPrototypeObject } from "./class-shape.ts";
import {
  ThisOwnerKind,
  type WrittenStores,
  boundSymbol,
  findPrototypeObjectHeldBy,
  findStableInitializer,
  findStoredFunction,
  storeIndex,
  writtenStores,
} from "./class-stores.ts";
import { isDeadExpression } from "./compiled-file.ts";
import type { Queries } from "./inferred-from-use.ts";
import { LinkEndKind, NamedValueKind, PrototypeOperationKind, endFinder, listIn, prototypeLinks } from "./prototype-links.ts";
import { atomBytes, files } from "./queries.ts";
import { checkerBound, checkerHir, exprsByKind } from "../index.ts";
import { ThrownClassIdAndBool } from "../records.ts";
import { sharedExprsByKind } from "../shared-indexes.ts";
import {
  BinOp,
  type CallId,
  EMPTY_ID_LIST,
  type ExprId,
  ExprKindTag,
  ExprTag,
  FLAGS_DEFAULT,
  FLAGS_EXPORT,
  FLAGS_REST,
  FN_ID_NONE,
  type FnId,
  FnKind,
  OfFnId,
  PatKindTag,
  PropKeyKind,
  PropKind,
  StmtKindTag,
  TypeNodeKindTag,
  VarKind,
  exprIdFrom,
  exprIdIsSome,
  exprIdSome,
  fileInCopiedFactoryOf,
  fnIdCmp,
  propIdFrom,
  typeNodeIdIsSome,
} from "../../hir.ts";
import {
  MemberKeyKind,
  fileInMemberKey,
  fileInSkipTypeAssertions,
  fileInTypeAssertionOperand,
  getValueOfMemberKey,
} from "../../hir/expr-flags.ts";
import { fileInRuntimePropertyKey } from "../../hir/runtime-syntax.ts";
import type { FileInInArena } from "../../node.ts";
import type { FileId } from "../../program.ts";

function isMemberOfReceiverOrPrototypeObject(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, place: ExprId): boolean {
  const key = fileInMemberKey(hir, place);
  if (key === null) return false;
  const object = key[0];
  const object2 = fileInSkipTypeAssertions(hir, object);
  return hir.exprs[object2].kind.kind === ExprKindTag.This || isPrototypeObject(hir, bound, object2);
}

const enum StandingKind {
  AsConstructor,
  AsSomethingElse,
  AsArgument,
}
type Standing =
  | { readonly kind: StandingKind.AsConstructor }
  | { readonly kind: StandingKind.AsSomethingElse }
  | { readonly kind: StandingKind.AsArgument; readonly call: ExprId; readonly argument: ExprId };

function standingFrom(standsAsConstructor: boolean): Standing {
  "use inline";
  if (standsAsConstructor) return { kind: StandingKind.AsConstructor };
  return { kind: StandingKind.AsSomethingElse };
}

function isLaidAsPrototypeObject(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  written: WrittenStores,
  literal: ExprId,
): boolean {
  if (written.isNamedPrototypeLiteral(literal)) return true;
  const parentOfExpr = bound.parentOfExpr(literal);
  if (parentOfExpr.kind !== ParentKind.Expr) return false;
  const parent = parentOfExpr.value;
  const parent2 = exprIdSome(parent);
  if (parent2 === null) return false;
  const kind = hir.exprs[parent2].kind;
  if (kind.kind === ExprKindTag.Assign && kind.op === 255) {
    const target = kind.target;
    if (kind.value === literal && isPrototypeObject(hir, bound, target)) return true;
  }
  return false;
}

function findStanding(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  written: WrittenStores,
  value: ExprId,
  declaresThis: boolean,
): Standing {
  for (;;) {
    const parentOfExpr = bound.parentOfExpr(value);
    let parent: ExprId;
    switch (parentOfExpr.kind) {
      case ParentKind.Expr:
        parent = parentOfExpr.value;
        break;
      case ParentKind.None:
        return { kind: StandingKind.AsSomethingElse };
      case ParentKind.Prop: {
        const property = parentOfExpr.value;
        let holds = !declaresThis;
        if (holds) {
          const propertyKey = fileInRuntimePropertyKey(hir, property);
          holds = !(propertyKey.kind === PropKeyKind.Name && (propertyKey.value === KNOWN_get || propertyKey.value === KNOWN_set));
        }
        return standingFrom(holds && !isLaidAsPrototypeObject(hir, bound, written, bound.propOwner[property]));
      }
      default:
        return { kind: StandingKind.AsConstructor };
    }
    const parent2 = exprIdSome(parent);
    if (parent2 === null) return { kind: StandingKind.AsSomethingElse };
    if (fileInTypeAssertionOperand(hir, parent2) === value) {
      value = parent2;
      continue;
    }
    const kind = hir.exprs[parent2].kind;
    let standsAsConstructor: boolean;
    switch (kind.kind) {
      case ExprKindTag.New: {
        const site = kind.value;
        standsAsConstructor = hir.calls[site].callee === value;
        break;
      }
      case ExprKindTag.Call: {
        const site = kind.value;
        if (hir.calls[site].callee !== value) return { kind: StandingKind.AsArgument, call: parent2, argument: value };
        standsAsConstructor = false;
        break;
      }
      case ExprKindTag.TaggedTemplate:
        standsAsConstructor = false;
        break;
      case ExprKindTag.Binary:
        if (kind.op === BinOp.EqEq || kind.op === BinOp.NotEq || kind.op === BinOp.EqEqEq || kind.op === BinOp.NotEqEq) {
          standsAsConstructor = false;
          break;
        }
        standsAsConstructor = true;
        break;
      case ExprKindTag.Dot:
      case ExprKindTag.Index: {
        const key = fileInMemberKey(hir, parent2);
        done: {
          if (key !== null && key[1].kind === MemberKeyKind.Name) {
            const object = key[0];
            const name = getValueOfMemberKey(key[1]);
            if (object === value && name === atomPrototype) {
              standsAsConstructor = true;
              break done;
            }
          }
          standsAsConstructor = false;
        }
        break;
      }
      case ExprKindTag.Assign:
        if (kind.op === 255) {
          const target = kind.target;
          const stored = kind.value;
          if (stored === value) {
            const becomesMember = declaresThis && fileInMemberKey(hir, target) !== null;
            standsAsConstructor = !becomesMember && !isMemberOfReceiverOrPrototypeObject(hir, bound, target);
            break;
          }
        }
        standsAsConstructor = true;
        break;
      default:
        standsAsConstructor = true;
    }
    return standingFrom(standsAsConstructor);
  }
}

function isSeenToBeConstructor(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, value: ExprId): boolean {
  for (;;) {
    const parentOfExpr = bound.parentOfExpr(value);
    if (parentOfExpr.kind !== ParentKind.Expr) return false;
    const parent = parentOfExpr.value;
    const parent2 = exprIdSome(parent);
    if (parent2 === null) return false;
    if (fileInTypeAssertionOperand(hir, parent2) === value) {
      value = parent2;
      continue;
    }
    const kind = hir.exprs[parent2].kind;
    switch (kind.kind) {
      case ExprKindTag.New: {
        const site = kind.value;
        return hir.calls[site].callee === value;
      }
      case ExprKindTag.Binary:
        if (kind.op === BinOp.Instanceof) return kind.right === value;
        break;
      case ExprKindTag.Dot:
      case ExprKindTag.Index: {
        const key = fileInMemberKey(hir, parent2);
        if (key !== null && key[1].kind === MemberKeyKind.Name) {
          const object = key[0];
          const name = getValueOfMemberKey(key[1]);
          if (object === value && name === atomPrototype) return true;
        }
        return false;
      }
    }
    return false;
  }
}

function isHandedOn(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  value: ExprId,
  callsFunctionWithReceiver: (a: ExprId) => boolean,
): boolean {
  let isOneOfSeveral: boolean = false;
  for (;;) {
    const parentOfExpr = bound.parentOfExpr(value);
    if (parentOfExpr.kind !== ParentKind.Expr) {
      if (parentOfExpr.kind === ParentKind.VarInit) return isOneOfSeveral;
      return false;
    }
    const parent = parentOfExpr.value;
    const parent2 = exprIdSome(parent);
    if (parent2 === null) return false;
    if (fileInTypeAssertionOperand(hir, parent2) === value) {
      value = parent2;
      continue;
    }
    const kind = hir.exprs[parent2].kind;
    if (kind.kind === ExprKindTag.Call || kind.kind === ExprKindTag.New) {
      const site = kind.value;
      const callee = hir.calls[site].callee;
      const key = fileInMemberKey(hir, callee);
      let passesReceiver: boolean = false;
      if (key !== null && key[1].kind === MemberKeyKind.Name) {
        const name = getValueOfMemberKey(key[1]);
        if (name === atomCall || name === apply || name === bind) passesReceiver = true;
      }
      const exprId = fileInMemberKey(hir, callee);
      const belongsToHost =
        exprId !== null
          ? hir.exprs[exprId[0]].kind.kind === ExprKindTag.Ident && bound.binding(exprId[0]).kind === BindingTag.Free
          : hir.exprs[callee].kind.kind === ExprKindTag.Ident && bound.binding(callee).kind === BindingTag.Free;
      return callee !== value && !passesReceiver && !belongsToHost && !callsFunctionWithReceiver(callee);
    }
    if (kind.kind === ExprKindTag.Cond && kind.test !== value) {
      isOneOfSeveral = true;
      value = parent2;
    } else {
      return false;
    }
  }
}

function isStoredIntoMember(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, value: ExprId): boolean {
  const parentOfExpr = bound.parentOfExpr(value);
  if (parentOfExpr.kind !== ParentKind.Expr) return false;
  const parent = parentOfExpr.value;
  const parent2 = exprIdSome(parent);
  if (parent2 === null) return false;
  const kind = hir.exprs[parent2].kind;
  if (kind.kind === ExprKindTag.Assign && kind.op === 255) {
    const { target, value: stored } = kind;
    if (stored === value && fileInMemberKey(hir, target) !== null) return true;
  }
  return false;
}

function declaresThis(hir: Pinned<FileInInArena>, function_: FnId): boolean {
  const written = hir.fns[function_].thisTy_2(hir);
  return typeNodeIdIsSome(written) && hir.types[written].kind.kind !== TypeNodeKindTag.Keyword;
}

function findConstantHolding(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, function_: FnId): [SymbolId, boolean] | null {
  const owner = bound.fns[function_].owner;
  if (owner.kind !== FnOwnerKind.Expr) return null;
  const expression = owner.value;
  const parentOfExpr = bound.parentOfExpr(expression);
  if (parentOfExpr.kind !== ParentKind.VarInit) return null;
  const variable = parentOfExpr.value;
  const variable2 = hir.varDecls[variable];
  if (variable2.kind !== VarKind.Const || hir.pats[variable2.pat].kind.kind !== PatKindTag.Ident) return null;
  return [bound.declaredSymbol({ kind: DeclKind.Var, value: variable2.pat }), (variable2.flags & FLAGS_EXPORT) !== 0];
}

const enum InitializerHolderKind {
  Object,
  Constructor,
  Above,
}
type InitializerHolder =
  | { readonly kind: InitializerHolderKind.Object }
  | { readonly kind: InitializerHolderKind.Constructor; readonly value: FnId }
  | { readonly kind: InitializerHolderKind.Above; readonly value: SemaAtom };

/** The names that lead from a variable to a property: `ns.math.Vector`, outermost last. */
class PropertyPath implements Value {
  constructor(
    readonly root: SymbolId,
    readonly names: Pinned<Vec<SemaAtom>>,
  ) {}

  equals(propertyPath: PropertyPath): boolean {
    return this.root === propertyPath.root && isSameList(this.names.all(), propertyPath.names.all(), (x, y) => x === y);
  }

  eq(other: PropertyPath): boolean {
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
    u32Hash(this.root, state);
    state.writeUsize(this.names.length);
    for (const name of this.names.all()) u32Hash(name, state);
  }
}

/** A variable that is only a name for such a path (`const math = ns.math`) is followed to the variable behind it. */
function findPropertyPath(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, expression: ExprId): PropertyPath | null {
  const names = pinned(new Vec<u32>(64));
  const followed = pinned(new Vec<u32>(64));
  for (;;) {
    expression = fileInSkipTypeAssertions(hir, expression);
    const key = fileInMemberKey(hir, expression);
    if (key !== null && key[1].kind === MemberKeyKind.Name) {
      const object = key[0];
      const name = getValueOfMemberKey(key[1]);
      if (name === atomPrototype || name === __proto__) return null;
      names.push(name);
      expression = object;
      continue;
    }
    const root = boundSymbol(hir, bound, expression);
    if (root === null) return null;
    if (!followed.all().includes(root)) {
      const initializer = findStableInitializer(hir, bound, expression);
      if (initializer !== null && fileInMemberKey(hir, fileInSkipTypeAssertions(hir, initializer)) !== null) {
        followed.push(root);
        expression = initializer;
        continue;
      }
    }
    if (!followed.all().includes(root)) {
      const argument = findArgumentInPlace(hir, bound, root);
      if (argument !== null) {
        followed.push(root);
        expression = argument;
        continue;
      }
    }
    return new PropertyPath(root, names);
  }
}

/** What a parameter of a function that is called where it is written holds, if that is a name. */
function findArgumentInPlace(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, root: SymbolId): ExprId | null {
  const argument = findArgumentOfOnlyCall(hir, bound, root);
  if (argument === null) return null;
  const exprId = hir.exprs[argument].kind.kind === ExprKindTag.Ident ? argument : fileInMemberKey(hir, argument) !== null ? argument : null;
  return exprId;
}

/** `extend(new Parent(), { .. })`: the construction and the literal. */
export function findOperandsOfCopyingCall(hir: Pinned<FileInInArena>, value: ExprId): [CallId, ExprId] | null {
  const kind = hir.exprs[fileInSkipTypeAssertions(hir, value)].kind;
  if (kind.kind !== ExprKindTag.Call) return null;
  const call = kind.value;
  const range = hir.calls[call].args.range();
  const all = hir.ids;
  const [from, to] = range;
  let arguments_ = subarray(all, from, to);
  const left = arguments_;
  if (left.length > 0) arguments_ = subarray(left, 1);
  if (left.length === 0) return null;
  const leftTarget = left[0];
  const left2 = arguments_;
  if (left2.length > 0) arguments_ = subarray(left2, 1);
  if (left2.length === 0) return null;
  const source = left2[0];
  const target = fileInSkipTypeAssertions(hir, leftTarget);
  const source2 = fileInSkipTypeAssertions(hir, source);
  const kind2 = hir.exprs[target].kind;
  const kind3 = hir.exprs[source2].kind;
  const left3 = arguments_;
  if (left3.length > 0) arguments_ = subarray(left3, 1);
  if (kind2.kind === ExprKindTag.New && kind3.kind === ExprKindTag.Object && left3.length === 0) {
    const construction = kind2.value;
    return [construction, source2];
  }
  return null;
}

/** The object literal that a name holds, or whose properties a call copies into a new object. */
export function findNamedLiteral(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, name: ExprId): ExprId | null {
  const operandsOfCopyingCall = findOperandsOfCopyingCall(hir, name);
  if (operandsOfCopyingCall !== null) {
    const literal = operandsOfCopyingCall[1];
    return literal;
  }
  let value: ExprId = fileInSkipTypeAssertions(hir, name);
  const followed = pinned(new Vec<u32>(64));
  while (hir.exprs[value].kind.kind === ExprKindTag.Ident) {
    const symbolId = boundSymbol(hir, bound, value);
    if (symbolId === null) return null;
    if (followed.all().includes(symbolId)) return null;
    followed.push(symbolId);
    const held: ExprId | null = findStableInitializer(hir, bound, value) ?? findArgumentOfOnlyCall(hir, bound, symbolId);
    if (held === null) return null;
    value = fileInSkipTypeAssertions(hir, held);
  }
  const isLiteral = hir.exprs[value].kind.kind === ExprKindTag.Object;
  return isLiteral && followed.length !== 0 ? value : null;
}

/** The one call of a function that is called where it is written, or of the copy of a factory. */
export function findOnlyCall(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, function_: FnId): CallId | null {
  const owner = bound.fns[function_].owner;
  if (owner.kind === FnOwnerKind.Expr) {
    const copy_ = owner.value;
    const parentOfExpr = bound.parentOfExpr(copy_);
    if (parentOfExpr.kind === ParentKind.Expr) {
      const sequence = parentOfExpr.value;
      const sequence2 = exprIdSome(sequence);
      if (sequence2 !== null) {
        const copied = fileInCopiedFactoryOf(hir, sequence2);
        if (copied !== null && copied.function_ === copy_) return copied.call;
      }
    }
  }
  if (!bound.isCalledOnlyWhereWritten(hir, function_)) return null;
  return bound.getImmediatelyInvokedFunctionExpression(hir, function_);
}

function findArgumentOfOnlyCall(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, root: SymbolId): ExprId | null {
  if (bound.bindingKind(root) !== BindingKind.Parameter || !bound.isStableBinding(root)) return null;
  const decls = bound.symbol(root).decls;
  const item = decls.length === 1 ? decls[0] : null;
  if (!(decls.length === 1 && item !== null && item.kind === DeclKind.Param)) return null;
  const pattern = item.value;
  const boundItem = bound.patParent[pattern];
  if (boundItem.kind !== PatParentKind.Param) return null;
  const parameter = boundItem.value;
  const function_ = bound.paramFn[parameter];
  const holds = function_ === FN_ID_NONE || hir.pats[pattern].kind.kind !== PatKindTag.Ident;
  if (holds || exprIdIsSome(hir.params[parameter].default_) || (hir.params[parameter].flags & FLAGS_REST) !== 0) return null;
  const call = findOnlyCall(hir, bound, function_);
  if (call === null) return null;
  const index = hir.fns[function_].params.positionOf(parameter);
  if (index === null) return null;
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
  const from2 = from + index;
  if (from2 >= to) return null;
  return fileInSkipTypeAssertions(hir, exprIdFrom(all[from2]));
}

/** A function that a file stores under a path of names. */
export class FunctionAtPath implements Value {
  constructor(
    readonly root: SymbolId,
    readonly names: Lasting<SemaAtom[]>,
    readonly function_: FnId,
  ) {}

  /** For lookups alone: the numbers of names differ from run to run. */
  cmpPath(root: SymbolId, names: Lasting<SemaAtom[]>): int {
    const all = this.names;
    const orderOfRoots = orderOf(this.root, root);
    if (orderOfRoots !== 0) return orderOfRoots;
    const list = mappedList<u32, u32>(all, item => item);
    const namesMappedList = mappedList<SemaAtom, u32>(names, item => item);
    return orderOfAll<u32>(list.all(), namesMappedList.all(), (x, y) => orderOf(x, y));
  }
}

/** The one function that is stored under the path that the expression names. */
export function findFunctionAtPath(
  functions: Lasting<FunctionAtPath[]>,
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  named: ExprId,
): FnId | null {
  if (functions.length === 0) return null;
  const path = findPropertyPath(hir, bound, fileInSkipTypeAssertions(hir, named));
  if (path === null) return null;
  const first = partitionPoint(functions, 0, functions.length, it => it.cmpPath(path.root, path.names.all()) < 0);
  const all = pinned(new Vec<FunctionAtPath>());
  for (let i = first; i < functions.length; i++) {
    const functionsFunction = functions[i];
    if (functionsFunction.cmpPath(path.root, path.names.all()) !== 0) break;
    all.push(functionsFunction);
  }
  let underPath = all.all();
  const left = underPath;
  if (left.length > 0) underPath = subarray(left, 1);
  const only = left.length > 0 ? left[0] : null;
  const left2 = underPath;
  if (left2.length > 0) underPath = subarray(left2, 1);
  if (only !== null && left2.length === 0 && path.names.length !== 0) return only.function_;
  return null;
}

/** `F` of `F.prototype = ..` and `F.prototype.name = ..`. */
function findStoredPrototypeOwner(hir: Pinned<FileInInArena>, target: ExprId): ExprId | null {
  const key = fileInMemberKey(hir, target);
  if (key === null) return null;
  if (key[1].kind !== MemberKeyKind.Name) return null;
  const object = key[0];
  const name = getValueOfMemberKey(key[1]);
  const object2 = fileInSkipTypeAssertions(hir, object);
  if (name === atomPrototype) return object2;
  const exprId = fileInMemberKey(hir, object2);
  if (exprId === null) return null;
  if (exprId[1].kind !== MemberKeyKind.Name) return null;
  const constructor_ = exprId[0];
  const name2 = getValueOfMemberKey(exprId[1]);
  return name2 === atomPrototype ? fileInSkipTypeAssertions(hir, constructor_) : null;
}

function findFunctionInLiteral(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, path: PropertyPath): FnId | null {
  const bindingInitializer = bound.bindingInitializer(hir, path.root);
  if (bindingInitializer.kind !== BindingInitializerKind.Expression) return null;
  let value: ExprId = bindingInitializer.value;
  const all = path.names.all();
  for (let i = all.length - 1; i >= 0; i--) {
    const name = all[i];
    const kind = hir.exprs[fileInSkipTypeAssertions(hir, value)].kind;
    if (kind.kind !== ExprKindTag.Object) return null;
    const properties = kind.value;
    const from = properties.start;
    const end = (properties.start + properties.len) >>> 0;
    let found: u32 | null = null;
    for (let i2 = from; i2 < end; i2++) {
      const property = propIdFrom(i2);
      const kind = hir.props[property].kind;
      if (kind === PropKind.Init || kind === PropKind.Shorthand) {
        const propertyKey = fileInRuntimePropertyKey(hir, property);
        if (propertyKey.kind === PropKeyKind.Name && propertyKey.value === name) {
          found = property;
          break;
        }
      }
    }
    if (found === null) return null;
    value = hir.props[found].value;
  }
  return findStoredFunction(hir, bound, value);
}

function findAssignedFunction(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, value: ExprId): FnId | null {
  for (;;) {
    value = fileInSkipTypeAssertions(hir, value);
    const kind = hir.exprs[value].kind;
    if (kind.kind === ExprKindTag.Assign && kind.op === 255) value = kind.value;
    else return findStoredFunction(hir, bound, value);
  }
}

export function functionsAtPaths(self: Pinned<Queries>, file: FileId): Lasting<FunctionAtPath[]> {
  const linksoffile = self.c.p.aotLinksOf(file);
  makeOnce(linksoffile.functionsAtPathsAt, 0, () => computeFunctionsAtPaths(self, file));
  catchUp();
  return linksoffile.functionsAtPathsAt[0]!;
}

/** The paths that `new ns.math.Vector(..)` names. */
function findPathsNamedByNew(self: Pinned<Queries>, file: FileId): HashSet<PropertyPath, typeof OfPropertyPath> {
  const hir = checkerHir(self.c, file);
  const bound = checkerBound(self.c, file);
  const expressions = sharedExprsByKind(self.c, file);
  const paths = pinned(HashSet.default2<PropertyPath, typeof OfPropertyPath>(OfPropertyPath));
  for (const construction of expressions.of(ExprTag.New)) {
    const kind = hir.exprs[construction].kind;
    if (kind.kind === ExprKindTag.New) {
      const site = kind.value;
      const callee = fileInSkipTypeAssertions(hir, hir.calls[site].callee);
      if (fileInMemberKey(hir, callee) !== null) paths.extend2(findPropertyPath(hir, bound, callee));
    }
  }
  return paths.moved();
}

function computeFunctionsAtPaths(self: Pinned<Queries>, file: FileId): Lasting<FunctionAtPath[]> {
  const hir = checkerHir(self.c, file);
  const bound = checkerBound(self.c, file);
  const namedValues = self.inputs.namedValues;
  let pathsNamedByNew: Pinned<HashSet<PropertyPath, typeof OfPropertyPath>> | null = null as Pinned<
    HashSet<PropertyPath, typeof OfPropertyPath>
  > | null;
  const functions = pinned(new Vec<FunctionAtPath>());
  for (const assign of sharedExprsByKind(self.c, file).of(ExprTag.Assign)) {
    const kind = hir.exprs[assign].kind;
    if (kind.kind === ExprKindTag.Assign && kind.op === 255) {
      const { target, value } = kind;
      if (fileInMemberKey(hir, target) !== null) {
        const assignedFunction = findAssignedFunction(hir, bound, value);
        let fnId: FnId | null;
        if (assignedFunction !== null) {
          fnId = assignedFunction;
        } else {
          const f = (target: ExprId, value: ExprId): FnId | null => {
            // `ns.math.Vector = (function () { return function Vector() { .. }; })()`
            const value2 = fileInSkipTypeAssertions(hir, value);
            if (hir.exprs[value2].kind.kind !== ExprKindTag.Call) return null;
            if (pathsNamedByNew === null) pathsNamedByNew = findPathsNamedByNew(self, file);
            const named = pathsNamedByNew!;
            if (named.all.length === 0) return null;
            const propertyPath = findPropertyPath(hir, bound, target);
            if (propertyPath === null) return null;
            if (!named.has(propertyPath)) return null;
            const namedValue = namedValues.findNamedValue(file, value2);
            if (namedValue !== null && namedValue.kind === NamedValueKind.Function) {
              const function_ = namedValue.value;
              if (function_.file === file) return function_.function_;
            }
            return null;
          };
          fnId = f(target, value);
        }
        if (fnId !== null) {
          if (!isDeadExpression(self.c, file, assign)) {
            const path = findPropertyPath(hir, bound, target);
            if (path !== null) functions.push(new FunctionAtPath(path.root, listIn(path.names.all()), fnId));
          }
        }
      }
    }
  }
  sortPart(functions.room, 0, functions.length, (x, y) => {
    const order = x.cmpPath(y.root, y.names);
    return order !== 0 ? order : fnIdCmp(x.function_, y.function_);
  });
  functions.dedupAt(
    (i, k) =>
      functions.room[i].cmpPath(functions.room[k].root, functions.room[k].names) === 0 &&
      functions.room[i].function_ === functions.room[k].function_,
  );
  return listIn(functions.all());
}

function computeParametersSeenToBeConstructors(self: Pinned<Queries>, file: FileId): Lasting<[FnId, u32][]> {
  const hir = checkerHir(self.c, file);
  const bound = checkerBound(self.c, file);
  const expressions = exprsByKind(self.c, file);
  const ends = endFinder(self, file);
  const seen = pinned(new Vec<[u32, u32]>());
  for (const reference of expressions.of(ExprTag.Ident)) {
    if (isSeenToBeConstructor(hir, bound, reference) && !bound.isInTypeQuery(reference)) {
      const parameter = ends.findParameter(reference);
      if (parameter !== null && parameter.kind === LinkEndKind.Parameter) seen.push([parameter.function_, parameter.index]);
    }
  }
  sortPart(seen.room, 0, seen.length, (x, y) => {
    const x2 = x[1];
    const x3 = y[1];
    return fnIdCmp(x[0], y[0]) || orderOf(x2, x3);
  });
  seen.dedup((x, y) => x[0] === y[0] && x[1] === y[1]);
  return listIn<[FnId, u32]>(seen.all());
}

function parametersSeenToBeConstructors(self: Pinned<Queries>, file: FileId): Lasting<[FnId, u32][]> {
  const ofFile = prototypeLinks(self, file);
  makeOnce(ofFile.parametersSeenToBeConstructorsAt, 0, () => computeParametersSeenToBeConstructors(self, file));
  catchUp();
  return ofFile.parametersSeenToBeConstructorsAt[0]!;
}

function computeParametersUsedLikeConstructors(self: Pinned<Queries>, file: FileId): Lasting<[FnId, u32][]> {
  const used = pinned(vecCopied(parametersSeenToBeConstructors(self, file)));
  const ends = endFinder(self, file);
  const handedOn = pinned(new Vec<[[u32, u32], FunctionRef, u32]>());
  const all = prototypeLinks(self, file).callsPassingParameters;
  for (const [, passing] of all) {
    const kind = ends.hir.exprs[passing.call].kind;
    const arguments_ = kind.kind === ExprKindTag.Call ? ends.hir.calls[kind.value].args : EMPTY_ID_LIST;
    const range = arguments_.range();
    const ids = ends.hir.ids;
    const [from, to] = range;
    let count = 0;
    for (let i = from; i < to; i++) {
      const argument = exprIdFrom(ids[i]);
      if (ends.isSpread(argument)) break;
      const i2 = count++;
      const referencedParameter = ends.findReferencedParameter(argument);
      if (referencedParameter !== null && referencedParameter.kind === LinkEndKind.Parameter) {
        handedOn.push([[referencedParameter.function_, referencedParameter.index], passing.callee, i2 >>> 0]);
      }
    }
  }
  sortPart(handedOn.room, 0, handedOn.length, (x, y) => {
    const pair = x[0];
    const pair2 = y[0];
    const pairX = pair[1];
    const x2 = pair2[1];
    const x3 = x[2];
    const x4 = y[2];
    return fnIdCmp(pair[0], pair2[0]) || orderOf(pairX, x2) || orderOf(x3, x4);
  });
  handedOn.dedup((x, y) => {
    const pair = x[0];
    const pair2 = y[0];
    return pair[0] === pair2[0] && pair[1] === pair2[1] && x[1].equals(y[1]) && x[2] === y[2];
  });
  const usedAll = used.all();
  const set = pinned(HashSet.default2<[FnId, u32], typeof OfFnIdAndU32>(OfFnIdAndU32));
  for (const value of usedAll) set.insert(value);
  const handedTo = pinned(HashMap.default2<[FnId, u32], Pinned<Vec<[FnId, u32]>>, typeof OfFnIdAndU32>(OfFnIdAndU32));
  const functionRefs = handedOn.all();
  for (const [parameter, callee, position] of functionRefs) {
    const receiving = callee.function_;
    if (callee.file === file) {
      const fnIds = handedTo.getOrInsertWith([receiving, position], () => new Vec<[u32, u32]>());
      fnIds.push(parameter);
      continue;
    }
    const seenThere = parametersSeenToBeConstructors(self, callee.file);
    if (
      !(
        searchBy(seenThere, x => {
          const x2 = x[1];
          return fnIdCmp(x[0], receiving) || orderOf(x2, position);
        }) instanceof ThrownUsize
      ) &&
      set.insert(parameter)
    ) {
      used.push(parameter);
    }
  }
  let followed: usize = 0;
  for (;;) {
    if (followed >= used.length) break;
    const receiving = used.room[followed];
    followed++;
    const x = handedTo.lookUp(receiving);
    const fnIds: Lasting<[FnId, u32][]> = x !== undefined ? x.all() : [];
    for (const parameter of fnIds) if (set.insert(parameter)) used.push(parameter);
  }
  sortPart(used.room, 0, used.length, (x, y) => {
    const x2 = x[1];
    const x3 = y[1];
    return fnIdCmp(x[0], y[0]) || orderOf(x2, x3);
  });
  return listIn<[FnId, u32]>(used.all());
}

function standsWhereAConstructorStands(self: Pinned<Queries>, file: FileId, value: ExprId, declaresThis: boolean): boolean {
  const hir = checkerHir(self.c, file);
  const bound = checkerBound(self.c, file);
  const written = writtenStores(self.c, file);
  const standing = findStanding(hir, bound, written, value, declaresThis);
  switch (standing.kind) {
    case StandingKind.AsConstructor:
      return true;
    case StandingKind.AsSomethingElse:
      return false;
    case StandingKind.AsArgument: {
      const { call, argument } = standing;
      const ends = endFinder(self, file);
      const endsCallee = ends.findCallee(call);
      if (!(endsCallee !== null && endsCallee.kind === NamedValueKind.Function)) return false;
      const callee = endsCallee.value;
      const position = ends.findPositionOfArgument(call, argument);
      if (position === null) return false;
      const ofFile = prototypeLinks(self, callee.file);
      makeOnce(ofFile.parametersUsedLikeConstructorsAt, 0, () => computeParametersUsedLikeConstructors(self, callee.file));
      catchUp();
      const used = ofFile.parametersUsedLikeConstructorsAt[0]!;
      const key = callee.function_;
      return !(
        searchBy(used, x => {
          const x2 = x[1];
          return fnIdCmp(x[0], key) || orderOf(x2, position);
        }) instanceof ThrownUsize
      );
    }
  }
}

function computeDeclarationsUsedLikeConstructors(self: Pinned<Queries>, file: FileId): Lasting<SymbolId[]> {
  const hir = checkerHir(self.c, file);
  const bound = checkerBound(self.c, file);
  const end = hir.fns.length;
  const unused = pinned(HashSet.default2<SymbolId, typeof OfSymbolId>(OfSymbolId));
  const wasUnused = pinned(vecOf(filled(bound.symbols.len(), false)));
  const declaringThis = pinned(HashSet.default2<SymbolId, typeof OfSymbolId>(OfSymbolId));
  const used = pinned(new Vec<u32>());
  for (let function_ = 0; function_ < end; function_++) {
    const kind = hir.fns[function_].kind;
    let symbol: u32;
    let isExported: boolean;
    if (kind === FnKind.Decl) {
      const isExported2 = (hir.fns[function_].flags & (FLAGS_EXPORT | FLAGS_DEFAULT)) !== 0;
      symbol = bound.declaredSymbol({ kind: DeclKind.Fn, value: function_ });
      isExported = isExported2;
    } else if (kind === FnKind.Expr) {
      const constant = findConstantHolding(hir, bound, function_);
      if (constant !== null) {
        symbol = constant[0];
        isExported = constant[1];
      } else {
        continue;
      }
    } else {
      continue;
    }
    if (declaresThis(hir, function_)) declaringThis.insert(symbol);
    if (isExported) {
      used.push(symbol);
    } else {
      unused.insert(symbol);
      if (symbol < wasUnused.length) wasUnused.room[symbol] = true;
    }
  }
  const end2 = hir.exportSpecs.length;
  for (let spec = 0; spec < end2; spec++) {
    const exportedBinding = bound.exportedBinding(spec);
    if (exportedBinding.kind === BindingTag.Symbol) {
      const symbol = exportedBinding.value;
      if (unused.remove(symbol)) used.push(symbol);
    }
  }
  if (unused.all.length !== 0) {
    const expressions = exprsByKind(self.c, file);
    for (const reference of expressions.of(ExprTag.Ident)) {
      const binding = bound.binding(reference);
      if (binding.kind === BindingTag.Symbol) {
        const symbol = binding.value;
        if (symbol >= wasUnused.length || wasUnused.room[symbol]) {
          if (unused.has(symbol) && !bound.isInTypeQuery(reference) && !isStoredAsMethod(self, hir, bound, reference, symbol)) {
            if (standsWhereAConstructorStands(self, file, reference, declaringThis.has(symbol))) {
              unused.remove(symbol);
              used.push(symbol);
            }
          }
        }
      }
    }
  }
  sortPart(used.room, 0, used.length, (x, y) => symbolIdCmp(x, y));
  used.dedup((x, y) => x === y);
  return listIn<SymbolId>(used.all());
}

/** `setScope`, `_call`. A name of one or two letters may come from a minifier. */
function isNameOfMethod(self: Pinned<Queries>, name: SemaAtom): boolean {
  "use inline";
  const bytes = atomBytes(self, name);
  const start = positionFrom(0, bytes.length, i => bytes[i] !== ch("_")) ?? 0;
  return bytes.length > 2 && bytes.length - start > 0 && isAsciiLower(bytes[start]);
}

/** `exports.setScope = setScope`, `{ setScope: setScope }`, `{ get setScope() { return setScope; } }` */
function isStoredAsMethod(
  self: Pinned<Queries>,
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  reference: ExprId,
  function_: SymbolId,
): boolean {
  let parent = bound.parentOfExpr(reference);
  const parent2 = parent;
  if (parent2.kind === ParentKind.Stmt) {
    const statement = parent2.value;
    if (hir.stmts[statement].kind.kind === StmtKindTag.Return) parent = bound.parentOfStmt(statement);
  }
  const parent3 = parent;
  if (parent3.kind === ParentKind.FnBody) {
    const getter = parent3.value;
    const owner = bound.fns[getter].owner;
    if (owner.kind !== FnOwnerKind.Expr) return false;
    const ownerGetter = owner.value;
    parent = bound.parentOfExpr(ownerGetter);
    if (parent.kind !== ParentKind.Prop) return false;
  }
  const parent4 = parent;
  let name: SemaAtom;
  if (parent4.kind === ParentKind.Prop) {
    const property = parent4.value;
    const propertyKey = fileInRuntimePropertyKey(hir, property);
    if (propertyKey.kind === PropKeyKind.Name) name = propertyKey.value;
    else return false;
  } else if (parent4.kind === ParentKind.Expr) {
    const parent = parent4.value;
    const parent2 = exprIdSome(parent);
    if (parent2 === null) return false;
    const kind = hir.exprs[parent2].kind;
    if (!(kind.kind === ExprKindTag.Assign && kind.op === 255)) return false;
    const { target, value } = kind;
    const key = fileInMemberKey(hir, target);
    if (key === null || key[1].kind !== MemberKeyKind.Name) return false;
    const name2 = getValueOfMemberKey(key[1]);
    if (value !== reference) return false;
    name = name2;
  } else {
    return false;
  }
  // `module.exports = lru`
  const isWholeModule = name === exports || name === KNOWN_default;
  return !isWholeModule && isNameOfMethod(self, name) && isNameOfMethod(self, bound.symbol(function_).name);
}

function computeFunctionsHandingThisOn(self: Pinned<Queries>, file: FileId): Lasting<FnId[]> {
  const hir = checkerHir(self.c, file);
  const bound = checkerBound(self.c, file);
  const expressions = exprsByKind(self.c, file);
  const namedValues = self.inputs.namedValues;
  const callsFunctionWithReceiver = (callee: ExprId): boolean => {
    const namedValue = namedValues.findNamedValue(file, callee);
    if (
      namedValue !== null &&
      namedValue.kind === NamedValueKind.PrototypeOperation &&
      namedValue.value.kind === PrototypeOperationKind.CallFunction
    )
      return true;
    return false;
  };
  const functions = pinned(new Vec<u32>());
  for (const this_ of expressions.of(ExprTag.This)) {
    if (!isHandedOn(hir, bound, this_, callsFunctionWithReceiver) || isDeadExpression(self.c, file, this_)) continue;
    const function_ = thisContainer(self.c, file, this_);
    if (function_ !== null && !(function_ instanceof ThrownClassIdAndBool)) {
      const kind = hir.fns[function_].kind;
      if ((kind === FnKind.Decl || kind === FnKind.Expr) && !declaresThis(hir, function_)) functions.push(function_);
    }
  }
  sortPart(functions.room, 0, functions.length, (x, y) => fnIdCmp(x, y));
  functions.dedup((x, y) => x === y);
  return listIn<FnId>(functions.all());
}

export function handsThisOn(self: Pinned<Queries>, function_: FunctionRef): boolean {
  const ofFile = prototypeLinks(self, function_.file);
  makeOnce(ofFile.functionsHandingThisOnAt, 0, () => computeFunctionsHandingThisOn(self, function_.file));
  catchUp();
  const functions = ofFile.functionsHandingThisOnAt[0]!;
  return !(searchBy(functions, x => fnIdCmp(x, function_.function_)) instanceof ThrownUsize);
}

function computeDeclarationsNamedByNew(self: Pinned<Queries>, file: FileId): Lasting<SymbolId[]> {
  const hir = checkerHir(self.c, file);
  const bound = checkerBound(self.c, file);
  const expressions = exprsByKind(self.c, file);
  const named = pinned(new Vec<u32>());
  for (const construction of expressions.of(ExprTag.New)) {
    const kind = hir.exprs[construction].kind;
    if (kind.kind !== ExprKindTag.New) continue;
    const site = kind.value;
    const callee = fileInSkipTypeAssertions(hir, hir.calls[site].callee);
    if (hir.exprs[callee].kind.kind === ExprKindTag.Ident) {
      const binding = bound.binding(callee);
      if (binding.kind === BindingTag.Symbol) {
        const symbol = binding.value;
        named.push(symbol);
      }
    }
  }
  sortPart(named.room, 0, named.length, (x, y) => symbolIdCmp(x, y));
  named.dedup((x, y) => x === y);
  return listIn<SymbolId>(named.all());
}

/** `new State().init(..)`, `this.state = new State(); this.state.init(..)` */
function computeMethodsCalledOffNewObjects(self: Pinned<Queries>, file: FileId): Lasting<SemaAtom[]> {
  const hir = checkerHir(self.c, file);
  const bound = checkerBound(self.c, file);
  const expressions = exprsByKind(self.c, file);
  const holders = pinned(HashSet.default2<SemaAtom, typeof OfU32>(OfU32));
  for (const assign of expressions.of(ExprTag.Assign)) {
    const kind = hir.exprs[assign].kind;
    if (kind.kind === ExprKindTag.Assign && kind.op === 255) {
      const { target, value } = kind;
      const key = fileInMemberKey(hir, target);
      if (key !== null && key[1].kind === MemberKeyKind.Name) {
        const name = getValueOfMemberKey(key[1]);
        if (hir.exprs[fileInSkipTypeAssertions(hir, value)].kind.kind === ExprKindTag.New) holders.insert(name);
      }
    }
  }
  const names = pinned(HashSet.default2<SemaAtom, typeof OfU32>(OfU32));
  for (const site of expressions.of(ExprTag.Call)) {
    const kind = hir.exprs[site].kind;
    if (kind.kind !== ExprKindTag.Call) continue;
    const call = kind.value;
    const callee = fileInSkipTypeAssertions(hir, hir.calls[call].callee);
    const key = fileInMemberKey(hir, callee);
    if (!(key !== null && key[1].kind === MemberKeyKind.Name)) continue;
    const object = key[0];
    const name = getValueOfMemberKey(key[1]);
    const object2 = fileInSkipTypeAssertions(hir, object);
    const kind2 = hir.exprs[object2].kind;
    let isConstructed: boolean;
    if (kind2.kind === ExprKindTag.New) {
      isConstructed = true;
    } else if (kind2.kind === ExprKindTag.Ident) {
      const binding = bound.binding(object2);
      if (binding.kind === BindingTag.Symbol) {
        const symbol = binding.value;
        const bindingInitializer = bound.bindingInitializer(hir, symbol);
        if (bindingInitializer.kind === BindingInitializerKind.Expression) {
          const initializer = bindingInitializer.value;
          isConstructed = hir.exprs[fileInSkipTypeAssertions(hir, initializer)].kind.kind === ExprKindTag.New;
        } else {
          isConstructed = false;
        }
      } else {
        isConstructed = false;
      }
    } else {
      const key = fileInMemberKey(hir, object2);
      if (key !== null && key[1].kind === MemberKeyKind.Name) {
        const holder = getValueOfMemberKey(key[1]);
        isConstructed = holders.has(holder);
      } else {
        isConstructed = false;
      }
    }
    if (isConstructed) names.insert(name);
  }
  reversePart(names.all.room, 0, names.all.length);
  const iterator: Pinned<IntoIter<SemaAtom>> = new IntoIter<SemaAtom>(names.all.moved());
  const names2 = pinned(new Vec<u32>());
  while (iterator.reversed.length > 0) {
    const next = iterator.reversed.pop();
    names2.push(next);
  }
  return listIn<SemaAtom>(names2.all());
}

export function methodsCalledOffNewObjects(self: Pinned<Queries>, file: FileId): Lasting<SemaAtom[]> {
  const ofFile = prototypeLinks(self, file);
  makeOnce(ofFile.methodsCalledOffNewObjectsAt, 0, () => computeMethodsCalledOffNewObjects(self, file));
  catchUp();
  return ofFile.methodsCalledOffNewObjectsAt[0]!;
}

/** Functions that `new Vector(..)` names through variables and through calls that create them. */
function computeFunctionsNamedThroughVariables(self: Pinned<Queries>, file: FileId): Lasting<FnId[]> {
  const hir = checkerHir(self.c, file);
  const expressions = exprsByKind(self.c, file);
  const namedValues = self.inputs.namedValues;
  const named = pinned(new Vec<u32>());
  for (const construction of expressions.of(ExprTag.New)) {
    const kind = hir.exprs[construction].kind;
    if (kind.kind !== ExprKindTag.New) continue;
    const site = kind.value;
    const callee = fileInSkipTypeAssertions(hir, hir.calls[site].callee);
    if (hir.exprs[callee].kind.kind === ExprKindTag.Ident) {
      const namedValue = namedValues.findNamedValue(file, callee);
      if (namedValue !== null && namedValue.kind === NamedValueKind.Function) {
        const function_ = namedValue.value;
        if (function_.file === file) named.push(function_.function_);
      }
    }
  }
  sortPart(named.room, 0, named.length, (x, y) => fnIdCmp(x, y));
  named.dedup((x, y) => x === y);
  return listIn<FnId>(named.all());
}

function functionsNamedThroughVariables(self: Pinned<Queries>, file: FileId): Lasting<FnId[]> {
  const ofFile = prototypeLinks(self, file);
  makeOnce(ofFile.functionsNamedThroughVariablesAt, 0, () => computeFunctionsNamedThroughVariables(self, file));
  catchUp();
  return ofFile.functionsNamedThroughVariablesAt[0]!;
}

function isNamedThroughVariables(self: Pinned<Queries>, function_: FunctionRef): boolean {
  "use inline";
  const named = functionsNamedThroughVariables(self, function_.file);
  return !(searchBy(named, x => fnIdCmp(x, function_.function_)) instanceof ThrownUsize);
}

/** Functions that `new ns.math.Vector(..)` names: one function of the file is stored under that path, by a literal or an assignment. */
function computeConstructedAtPaths(self: Pinned<Queries>, file: FileId): Lasting<FnId[]> {
  const hir = checkerHir(self.c, file);
  const bound = checkerBound(self.c, file);
  const expressions = exprsByKind(self.c, file);
  const held = pinned(HashMap.default2<PropertyPath, Pinned<Vec<FnId>>, typeof OfPropertyPath>(OfPropertyPath));
  for (const construction of expressions.of(ExprTag.New)) {
    const kind = hir.exprs[construction].kind;
    if (kind.kind !== ExprKindTag.New) continue;
    const site = kind.value;
    const callee = fileInSkipTypeAssertions(hir, hir.calls[site].callee);
    const path = findPropertyPath(hir, bound, callee);
    if (path !== null && path.names.length !== 0) {
      const function_ = findFunctionInLiteral(hir, bound, path);
      const entry = held.entry(path);
      let fnIds: Pinned<Vec<FnId>>;
      if (entry.kind === EntryKind.Occupied) {
        const it = entry.value;
        fnIds = it.rows.values.room[it.at];
      } else {
        const it = entry.value;
        const all: Lasting<u32[]> = function_ !== null ? [function_] : [];
        fnIds = it.insert(vecOf(all));
      }
    }
  }
  for (const assign of expressions.of(ExprTag.Assign)) {
    const kind = hir.exprs[assign].kind;
    if (kind.kind === ExprKindTag.Assign && kind.op === 255) {
      const constructor_ = findStoredPrototypeOwner(hir, kind.target);
      if (constructor_ !== null) {
        const path = findPropertyPath(hir, bound, constructor_);
        if (path !== null && path.names.length !== 0) {
          const function_ = findFunctionInLiteral(hir, bound, path);
          const entry = held.entry(path);
          let fnIds: Pinned<Vec<FnId>>;
          if (entry.kind === EntryKind.Occupied) {
            const it = entry.value;
            fnIds = it.rows.values.room[it.at];
          } else {
            const it = entry.value;
            const all: Lasting<u32[]> = function_ !== null ? [function_] : [];
            fnIds = it.insert(vecOf(all));
          }
        }
      }
    }
  }
  if (held.rows.keys.length === 0) return [];
  for (const assign of expressions.of(ExprTag.Assign)) {
    const kind = hir.exprs[assign].kind;
    if (!(kind.kind === ExprKindTag.Assign && kind.op === 255)) continue;
    const { target, value } = kind;
    if (fileInMemberKey(hir, target) !== null) {
      const path = findPropertyPath(hir, bound, target);
      if (path !== null) {
        const functions = held.lookUp(path);
        if (functions !== undefined) {
          const function_ = findAssignedFunction(hir, bound, value);
          if (function_ !== null && !isDeadExpression(self.c, file, assign) && !functions.all().includes(function_))
            functions.push(function_);
        }
      }
    }
  }
  const iterator: Pinned<Values<PropertyPath, Pinned<Vec<FnId>>, Pinned<Vec<FnId>>>> = new Values<
    PropertyPath,
    Pinned<Vec<FnId>>,
    Pinned<Vec<FnId>>
  >(held.iter<Pinned<Vec<FnId>>, Pinned<Vec<FnId>>>());
  const constructed = pinned(new Vec<u32>());
  for (;;) {
    const next = iterator.next<Pinned<Vec<FnId>>, Pinned<Vec<FnId>>>();
    if (next === null) break;
    if (next.length !== 1) continue;
    constructed.push(next.room[0]);
  }
  sortPart(constructed.room, 0, constructed.length, (x, y) => fnIdCmp(x, y));
  constructed.dedup((x, y) => x === y);
  return listIn<FnId>(constructed.all());
}

function isConstructedAtPath(self: Pinned<Queries>, function_: FunctionRef): boolean {
  const ofFile = prototypeLinks(self, function_.file);
  makeOnce(ofFile.functionsConstructedAtPathsAt, 0, () => computeConstructedAtPaths(self, function_.file));
  catchUp();
  const constructed = ofFile.functionsConstructedAtPathsAt[0]!;
  return !(searchBy(constructed, x => fnIdCmp(x, function_.function_)) instanceof ThrownUsize);
}

/** Functions of the file that `new V(..)` names by a binding of their own. */
function functionsNamedByNew(self: Pinned<Queries>, file: FileId): Vec<FnId> {
  const hir = checkerHir(self.c, file);
  const bound = checkerBound(self.c, file);
  if (!bound.runtime.isComputed()) return new Vec<u32>();
  const ofFile = prototypeLinks(self, file);
  makeOnce(ofFile.declarationsNamedByNewAt, 0, () => computeDeclarationsNamedByNew(self, file));
  catchUp();
  const named = ofFile.declarationsNamedByNewAt[0]!;
  const all = pinned(new Vec<u32>());
  for (const item of named) {
    const f = (given: SymbolId): FnId | null => {
      if (!bound.isStableBesideEvals(given)) return null;
      const function_ = bindingInitializerFunction(bound.bindingInitializer(hir, given), hir);
      if (function_ === null) return null;
      return hir.fns[function_].kind !== FnKind.Arrow ? function_ : null;
    };
    const fnId = f(item);
    if (fnId === null) continue;
    all.push(fnId);
  }
  return all.moved();
}

/**
 * Functions of the file that fill the object of a constructor that `new` names: `this.init(..)`, `this.init.apply(this, ..)`, `Constructor.init.apply(this, ..)`,
 * `this.above.init.call(this)`, and what those call in the same ways.
 */
function computeInitializersAtPaths(self: Pinned<Queries>, file: FileId): Lasting<[FnId, FnId][]> {
  const ofFile = prototypeLinks(self, file);
  makeOnce(ofFile.functionsConstructedAtPathsAt, 0, () => computeConstructedAtPaths(self, file));
  catchUp();
  const atPaths = ofFile.functionsConstructedAtPathsAt[0]!;
  const constructed = pinned(functionsNamedByNew(self, file));
  constructed.add(atPaths);
  constructed.add(functionsNamedThroughVariables(self, file));
  sortPart(constructed.room, 0, constructed.length, (x, y) => fnIdCmp(x, y));
  constructed.dedup((x, y) => x === y);
  if (constructed.length === 0) return [];
  const hir = checkerHir(self.c, file);
  const bound = checkerBound(self.c, file);
  const expressions = exprsByKind(self.c, file);
  const paths = functionsAtPaths(self, file);
  const calls = pinned(HashMap.default2<FnId, Pinned<Vec<[InitializerHolder, SemaAtom]>>, typeof OfFnId>(OfFnId));
  for (const site of expressions.of(ExprTag.Call)) {
    const kind = hir.exprs[site].kind;
    if (kind.kind !== ExprKindTag.Call) continue;
    const call = kind.value;
    const callee = fileInSkipTypeAssertions(hir, hir.calls[call].callee);
    const key = fileInMemberKey(hir, callee);
    if (!(key !== null && key[1].kind === MemberKeyKind.Name)) continue;
    const object = key[0];
    const name = getValueOfMemberKey(key[1]);
    const object2 = fileInSkipTypeAssertions(hir, object);
    let this_: u32;
    let method: [InitializerHolder, u32] | null;
    if (hir.exprs[object2].kind.kind === ExprKindTag.This) {
      this_ = object2;
      method = [{ kind: InitializerHolderKind.Object }, name];
    } else if (name === apply || name === atomCall) {
      const from = hir.calls[call].args.range()[0];
      const range = hir.calls[call].args.range();
      const ids = hir.ids;
      const [rangeFrom, to] = range;
      if (rangeFrom >= to) continue;
      const this2 = exprIdFrom(ids[rangeFrom]);
      const this3 = fileInSkipTypeAssertions(hir, this2);
      if (hir.exprs[this3].kind.kind !== ExprKindTag.This) continue;
      const key = fileInMemberKey(hir, object2);
      if (!(key !== null && key[1].kind === MemberKeyKind.Name)) continue;
      const holder = key[0];
      const method2 = getValueOfMemberKey(key[1]);
      const holder2 = fileInSkipTypeAssertions(hir, holder);
      const kind = hir.exprs[holder2].kind;
      let holder3: InitializerHolder | null;
      if (kind.kind === ExprKindTag.This) {
        holder3 = { kind: InitializerHolderKind.Object };
      } else {
        const key = fileInMemberKey(hir, holder2);
        done4: {
          if (key !== null && key[1].kind === MemberKeyKind.Name) {
            const keyThis = key[0];
            const above = getValueOfMemberKey(key[1]);
            if (hir.exprs[fileInSkipTypeAssertions(hir, keyThis)].kind.kind === ExprKindTag.This) {
              holder3 = { kind: InitializerHolderKind.Above, value: above };
              break done4;
            }
          }
          const named = fileInSkipTypeAssertions(hir, holder2);
          const functionAtPath = findStoredFunction(hir, bound, named) ?? findFunctionAtPath(paths, hir, bound, named);
          let fnId: FnId | null;
          if (functionAtPath !== null) {
            fnId = functionAtPath;
          } else {
            const f = (): FnId | null => {
              const path = findPropertyPath(hir, bound, named);
              if (path === null) return null;
              return findFunctionInLiteral(hir, bound, path);
            };
            fnId = f();
          }
          holder3 = fnId !== null ? { kind: InitializerHolderKind.Constructor, value: fnId } : null;
        }
      }
      this_ = this3;
      method = holder3 !== null ? [holder3, method2] : null;
    } else {
      continue;
    }
    if (method !== null) {
      const function_ = thisContainer(self.c, file, this_);
      if (function_ !== null && !(function_ instanceof ThrownClassIdAndBool)) {
        const initializerHolders = calls.getOrInsertWith(function_, () => new Vec<[InitializerHolder, u32]>(64));
        initializerHolders.push(method);
      }
    }
  }
  const found = constructed.all().some(item => calls.has(item));
  if (!found) return [];
  const methods = pinned(
    HashMap.default2<[FnId, boolean, SemaAtom], Pinned<Vec<FnId>>, typeof OfU32AndBooleanAndU32>(OfU32AndBooleanAndU32),
  );
  const above = pinned(HashMap.default2<[FnId, SemaAtom], Pinned<Vec<FnId>>, typeof OfFnIdAndAtomAtom>(OfFnIdAndAtomAtom));
  for (const assign of expressions.of(ExprTag.Assign)) {
    const kind = hir.exprs[assign].kind;
    if (!(kind.kind === ExprKindTag.Assign && kind.op === 255)) continue;
    const { target, value } = kind;
    const key = fileInMemberKey(hir, target);
    if (!(key !== null && key[1].kind === MemberKeyKind.Name)) continue;
    const object = key[0];
    const name = getValueOfMemberKey(key[1]);
    const f = (named: ExprId): FnId | null => {
      const named2 = fileInSkipTypeAssertions(hir, named);
      const object2 = findPrototypeObjectHeldBy(hir, bound, named2) ?? named2;
      const key = fileInMemberKey(hir, object2);
      if (key === null) return null;
      if (key[1].kind !== MemberKeyKind.Name) return null;
      const constructor_ = key[0];
      const prototype = getValueOfMemberKey(key[1]);
      let fnId: FnId | null | undefined;
      if (prototype === atomPrototype) {
        const named = fileInSkipTypeAssertions(hir, constructor_);
        const functionAtPath = findStoredFunction(hir, bound, named) ?? findFunctionAtPath(paths, hir, bound, named);
        if (functionAtPath !== null) {
          fnId = functionAtPath;
        } else {
          const f = (): FnId | null => {
            const path = findPropertyPath(hir, bound, named);
            if (path === null) return null;
            return findFunctionInLiteral(hir, bound, path);
          };
          fnId = f();
        }
      } else {
        fnId = undefined;
      }
      if (fnId === undefined) return null;
      return fnId;
    };
    const onPrototype = f(object);
    let fnId: FnId | null;
    if (onPrototype !== null) {
      fnId = onPrototype;
    } else {
      const named = fileInSkipTypeAssertions(hir, object);
      const functionAtPath = findStoredFunction(hir, bound, named) ?? findFunctionAtPath(paths, hir, bound, named);
      if (functionAtPath !== null) {
        fnId = functionAtPath;
      } else {
        const f2 = (): FnId | null => {
          const path = findPropertyPath(hir, bound, named);
          if (path === null) return null;
          return findFunctionInLiteral(hir, bound, path);
        };
        fnId = f2();
      }
    }
    if (fnId === null) continue;
    const constructor_ = fnId;
    if (isDeadExpression(self.c, file, assign)) continue;
    const literal: ExprId | null = name === atomPrototype ? findNamedLiteral(hir, bound, value) : null;
    const literal2 = literal ?? fileInSkipTypeAssertions(hir, value);
    if (onPrototype === null && name === atomPrototype) {
      const kind = hir.exprs[literal2].kind;
      if (kind.kind === ExprKindTag.Object) {
        const properties = kind.value;
        const from = properties.start;
        const end = (properties.start + properties.len) >>> 0;
        for (let i = from; i < end; i++) {
          const property = propIdFrom(i);
          const kind = hir.props[property].kind;
          if (kind === PropKind.Init || kind === PropKind.Shorthand || kind === PropKind.Method) {
            const propertyKey = fileInRuntimePropertyKey(hir, property);
            if (propertyKey.kind === PropKeyKind.Name) {
              const member = propertyKey.value;
              const method = findStoredFunction(hir, bound, hir.props[property].value);
              if (method !== null) {
                const fnIds = methods.getOrInsertWith([constructor_, false, member], () => new Vec<u32>(64));
                fnIds.push(method);
              }
            }
          }
        }
        continue;
      }
    }
    const method = findAssignedFunction(hir, bound, value);
    if (method !== null) {
      const key = onPrototype === null;
      const fnIds = methods.getOrInsertWith([constructor_, key, name], () => new Vec<u32>(64));
      fnIds.push(method);
    } else if (onPrototype !== null) {
      const f2 = (named: ExprId): FnId | null => {
        const named2 = fileInSkipTypeAssertions(hir, named);
        const object2 = findPrototypeObjectHeldBy(hir, bound, named2) ?? named2;
        const key = fileInMemberKey(hir, object2);
        if (key === null) return null;
        if (key[1].kind !== MemberKeyKind.Name) return null;
        const constructor = key[0];
        const prototype = getValueOfMemberKey(key[1]);
        let fnId: FnId | null | undefined;
        if (prototype === atomPrototype) {
          const named = fileInSkipTypeAssertions(hir, constructor);
          const functionAtPath = findStoredFunction(hir, bound, named) ?? findFunctionAtPath(paths, hir, bound, named);
          if (functionAtPath !== null) {
            fnId = functionAtPath;
          } else {
            const f2 = (): FnId | null => {
              const path = findPropertyPath(hir, bound, named);
              if (path === null) return null;
              return findFunctionInLiteral(hir, bound, path);
            };
            fnId = f2();
          }
        } else {
          fnId = undefined;
        }
        if (fnId === undefined) return null;
        return fnId;
      };
      const owner = f2(value);
      if (owner !== null) {
        const fnIds = above.getOrInsertWith([constructor_, name], () => new Vec<u32>(64));
        fnIds.push(owner);
      }
    }
  }
  const initializers = pinned(new Vec<[u32, u32]>());
  for (const constructor_ of constructed.all()) {
    const vec = pinned(new Vec<u32>(64));
    let next: usize = 0;
    let container: FnId = constructor_;
    for (;;) {
      const finish = calls.lookUp(container);
      const initializerHolders: Lasting<Pinned<Vec<[InitializerHolder, u32]>>[]> = finish !== undefined ? [finish] : [];
      for (const part of initializerHolders) {
        const partInitializerHolders = part.all();
        for (const [holder, name] of partInitializerHolders) {
          let key: [FnId, boolean, SemaAtom] | null;
          switch (holder.kind) {
            case InitializerHolderKind.Object:
              key = [constructor_, false, name];
              break;
            case InitializerHolderKind.Constructor: {
              const named = holder.value;
              key = [named, true, name];
              break;
            }
            case InitializerHolderKind.Above: {
              const link = holder.value;
              const x = above.find([constructor_, link]);
              if (x !== null && above.rows.values.room[x].length === 1) {
                const owner = above.rows.values.room[x].room[0];
                key = [owner, false, name];
              } else {
                key = null;
              }
              break;
            }
          }
          if (key !== null) {
            const key2 = key;
            const x = methods.find(key2);
            if (x !== null && methods.rows.values.room[x].length === 1) {
              const method = methods.rows.values.room[x].room[0];
              if (!vec.all().includes(method)) vec.push(method);
            }
          }
        }
      }
      if (next >= vec.length) break;
      const method = vec.room[next];
      container = method;
      next++;
    }
    for (const item of vec.all()) initializers.push([constructor_, item]);
  }
  sortPart(initializers.room, 0, initializers.length, (x, y) => fnIdCmp(x[0], y[0]) || fnIdCmp(x[1], y[1]));
  initializers.dedup((x, y) => x[0] === y[0] && x[1] === y[1]);
  return listIn<[FnId, FnId]>(initializers.all());
}

/** It fills the objects of another function. */
function isInitializerAtPath(self: Pinned<Queries>, function_: FunctionRef): boolean {
  const ofFile = prototypeLinks(self, function_.file);
  makeOnce(ofFile.initializersAtPathsAt, 0, () => computeInitializersAtPaths(self, function_.file));
  catchUp();
  const initializers = ofFile.initializersAtPathsAt[0]!;
  return initializers.some(x => x[1] === function_.function_);
}

export function initializersAtPath(self: Pinned<Queries>, function_: FunctionRef): Vec<FnId> {
  const ofFile = prototypeLinks(self, function_.file);
  makeOnce(ofFile.initializersAtPathsAt, 0, () => computeInitializersAtPaths(self, function_.file));
  catchUp();
  const initializers = ofFile.initializersAtPathsAt[0]!;
  const all = pinned(new Vec<u32>());
  for (const initializer of initializers) {
    if (initializer[0] !== function_.function_) continue;
    all.push(initializer[1]);
  }
  return all.moved();
}

export function isNamedByNew(self: Pinned<Queries>, function_: FunctionRef): boolean {
  if (isConstructedAtPath(self, function_)) return true;
  const { file, function_: function2 } = function_;
  const hir = checkerHir(self.c, file);
  const bound = checkerBound(self.c, file);
  const owner = bound.fns[function2].owner;
  let symbol: SymbolId | null;
  switch (owner.kind) {
    case FnOwnerKind.Expr: {
      const constantHolding = findConstantHolding(hir, bound, function2);
      symbol = constantHolding !== null ? constantHolding[0] : null;
      break;
    }
    case FnOwnerKind.Stmt:
      symbol = bound.declaredSymbol({ kind: DeclKind.Fn, value: function2 });
      break;
    case FnOwnerKind.None:
    case FnOwnerKind.Member:
    case FnOwnerKind.Type:
      symbol = null;
      break;
  }
  if (symbol !== null) {
    const symbol2 = symbol;
    const ofFile = prototypeLinks(self, file);
    makeOnce(ofFile.declarationsNamedByNewAt, 0, () => computeDeclarationsNamedByNew(self, file));
    catchUp();
    const named = ofFile.declarationsNamedByNewAt[0]!;
    if (!(searchBy(named, x => symbolIdCmp(x, symbol2)) instanceof ThrownUsize)) return true;
  }
  return isNamedThroughVariables(self, new FunctionRef(file, function2));
}

export function isHeldByNameOrReturned(self: Pinned<Queries>, function_: FunctionRef): boolean {
  if (isConstructedAtPath(self, function_)) return true;
  const { file, function_: function2 } = function_;
  const hir = checkerHir(self.c, file);
  const bound = checkerBound(self.c, file);
  const owner = bound.fns[function2].owner;
  switch (owner.kind) {
    case FnOwnerKind.Stmt:
      return true;
    case FnOwnerKind.Expr: {
      const expression = owner.value;
      let constantHolding = findConstantHolding(hir, bound, function2) !== null;
      if (!constantHolding) {
        const parentOfExpr = bound.parentOfExpr(expression);
        constantHolding = parentOfExpr.kind === ParentKind.Stmt || parentOfExpr.kind === ParentKind.FnBody;
      }
      return constantHolding || isNamedThroughVariables(self, new FunctionRef(file, function2));
    }
    case FnOwnerKind.None:
    case FnOwnerKind.Member:
    case FnOwnerKind.Type:
      return false;
  }
}

function computeConstructorSymbols(self: Pinned<Queries>, file: FileId): Lasting<SymbolId[]> {
  const hir = checkerHir(self.c, file);
  const bound = checkerBound(self.c, file);
  const expressions = exprsByKind(self.c, file);
  const symbols = pinned(new Vec<u32>());
  for (const reference of expressions.of(ExprTag.Ident)) {
    if (isSeenToBeConstructor(hir, bound, reference)) {
      const binding = bound.binding(reference);
      if (binding.kind === BindingTag.Symbol) {
        const symbol = binding.value;
        if (!bound.isInTypeQuery(reference)) symbols.push(symbol);
      }
    }
  }
  sortPart(symbols.room, 0, symbols.length, (x, y) => symbolIdCmp(x, y));
  symbols.dedup((x, y) => x === y);
  return listIn<SymbolId>(symbols.all());
}

function computeConstructorMemberNames(self: Pinned<Queries>, file: FileId): Lasting<SemaAtom[]> {
  const hir = checkerHir(self.c, file);
  const bound = checkerBound(self.c, file);
  const expressions = exprsByKind(self.c, file);
  const names = pinned(new Vec<u32>());
  const all: Lasting<ExprTag[]> = [ExprTag.Dot, ExprTag.Index];
  for (const tag of all) {
    for (const member of expressions.of(tag)) {
      if (isSeenToBeConstructor(hir, bound, member)) {
        const key = fileInMemberKey(hir, member);
        if (key !== null && key[1].kind === MemberKeyKind.Name) {
          const name = getValueOfMemberKey(key[1]);
          if (!names.all().includes(name)) names.push(name);
        }
      }
    }
  }
  return listIn<SemaAtom>(names.all());
}

/** `Vector.fill = function () { this.x = 0 }` beside `Vector.prototype`, where the file constructs nothing by the name `fill`. */
function isStaticMethod(self: Pinned<Queries>, file: FileId, function_: ExprId): boolean {
  const hir = checkerHir(self.c, file);
  const bound = checkerBound(self.c, file);
  const parentOfExpr = bound.parentOfExpr(function_);
  if (parentOfExpr.kind !== ParentKind.Expr) return false;
  const parent = parentOfExpr.value;
  const parent2 = exprIdSome(parent);
  if (parent2 === null) return false;
  const kind = hir.exprs[parent2].kind;
  if (!(kind.kind === ExprKindTag.Assign && kind.op === 255)) return false;
  const { target, value } = kind;
  const key = fileInMemberKey(hir, target);
  if (!(key !== null && key[1].kind === MemberKeyKind.Name)) return false;
  const object = key[0];
  const name = getValueOfMemberKey(key[1]);
  const object2 = fileInSkipTypeAssertions(hir, object);
  if (value !== function_ || hir.exprs[object2].kind.kind !== ExprKindTag.Ident) return false;
  const binding = bound.binding(object2);
  if (binding.kind !== BindingTag.Symbol) return false;
  const symbol = binding.value;
  const all = atomBytes(self, name);
  const isNamedLikeMethod = all.length > 0 && isAsciiLower(all[0]);
  if (!isNamedLikeMethod) return false;
  const ofFile = prototypeLinks(self, file);
  makeOnce(ofFile.constructorSymbolsAt, 0, () => computeConstructorSymbols(self, file));
  catchUp();
  const constructors = ofFile.constructorSymbolsAt[0]!;
  if (searchBy(constructors, x => symbolIdCmp(x, symbol)) instanceof ThrownUsize) return false;
  makeOnce(ofFile.constructorMemberNamesAt, 0, () => computeConstructorMemberNames(self, file));
  catchUp();
  const names = ofFile.constructorMemberNamesAt[0]!;
  return !names.includes(name);
}

function isNamedLikeMethod(self: Pinned<Queries>, name: SemaAtom): boolean {
  const all = files(self).atoms.bytes(name);
  let letter: u8 | null = null;
  for (const item of all) {
    if (!(item === ch("_") || item === ch("$"))) {
      letter = item;
      break;
    }
  }
  return letter !== null && isAsciiLower(letter);
}

/** `{ sum: 0, add: function (n) { this.sum += n } }`, `extend(F.prototype, { add: function (n) { this.sum += n } })`: the file constructs nothing by the name `add`. */
function isMethodOfLiteral(self: Pinned<Queries>, function_: FunctionRef, expression: ExprId): boolean {
  const { file, function_: function2 } = function_;
  const hir = checkerHir(self.c, file);
  const bound = checkerBound(self.c, file);
  const parentOfExpr = bound.parentOfExpr(expression);
  if (parentOfExpr.kind !== ParentKind.Prop) return false;
  const property = parentOfExpr.value;
  const propertyKey = fileInRuntimePropertyKey(hir, property);
  if (propertyKey.kind !== PropKeyKind.Name) return false;
  const name = propertyKey.value;
  const kind = hir.exprs[bound.propOwner[property]].kind;
  if (kind.kind !== ExprKindTag.Object) return false;
  const properties = kind.value;
  const index = storeIndex(self, file);
  const stores = index.thisStoresOf({ kind: ThisOwnerKind.Function, value: function2 });
  const from = properties.start;
  const end = (properties.start + properties.len) >>> 0;
  let found: boolean = false;
  for (let i = from; i < end; i++) {
    const listed = propIdFrom(i);
    const propertyKey = fileInRuntimePropertyKey(hir, listed);
    let holds: boolean = false;
    if (propertyKey.kind === PropKeyKind.Name) {
      const it = propertyKey.value;
      if (it !== name && stores.some(x => x.name === it)) holds = true;
    }
    if (holds) {
      found = true;
      break;
    }
  }
  if (!found && !isNamedLikeMethod(self, name)) return false;
  const ofFile = prototypeLinks(self, file);
  makeOnce(ofFile.constructorMemberNamesAt, 0, () => computeConstructorMemberNames(self, file));
  catchUp();
  const names = ofFile.constructorMemberNamesAt[0]!;
  return !names.includes(name);
}

function readsMemberNobodyHasStored(self: Pinned<Queries>, function_: FunctionRef): boolean {
  if (handsThisOn(self, function_)) return false;
  const { file, function_: function2 } = function_;
  const index = storeIndex(self, file);
  const stores = index.thisStoresOf({ kind: ThisOwnerKind.Function, value: function2 });
  const hir = checkerHir(self.c, file);
  const bound = checkerBound(self.c, file);
  const expressions = exprsByKind(self.c, file);
  const all = expressions.of(ExprTag.This);
  let found: boolean = false;
  for (const item of all) {
    const container = thisContainer(self.c, file, item);
    let holds: boolean = false;
    if (container !== null) {
      const fnId = function2 as FnId | ThrownClassIdAndBool;
      holds =
        container instanceof ThrownClassIdAndBool
          ? fnId instanceof ThrownClassIdAndBool && container.error[0] === fnId.error[0] && container.error[1] === fnId.error[1]
          : !(fnId instanceof ThrownClassIdAndBool) && container === fnId;
    }
    let holds2: boolean;
    if (!holds) {
      holds2 = false;
    } else {
      const parentOfExpr = bound.parentOfExpr(item);
      if (parentOfExpr.kind !== ParentKind.Expr) {
        holds2 = false;
      } else {
        const member = parentOfExpr.value;
        const member2 = exprIdSome(member);
        if (member2 === null) {
          holds2 = false;
        } else {
          const key = fileInMemberKey(hir, member2);
          if (!(key !== null && key[1].kind === MemberKeyKind.Name)) {
            holds2 = false;
          } else {
            const object = key[0];
            const name = getValueOfMemberKey(key[1]);
            if (object !== item || stores.some(x => x.name === name)) holds2 = false;
            else holds2 = !isDeadExpression(self.c, file, item);
          }
        }
      }
    }
    if (holds2) {
      found = true;
      break;
    }
  }
  return found;
}

export function isUsedLikeConstructor(self: Pinned<Queries>, function_: FunctionRef): boolean {
  if (isConstructedAtPath(self, function_)) return true;
  const { file, function_: function2 } = function_;
  const hir = checkerHir(self.c, file);
  const bound = checkerBound(self.c, file);
  const owner = bound.fns[function2].owner;
  let named: SymbolId | null;
  switch (owner.kind) {
    case FnOwnerKind.Expr: {
      const constantHolding = findConstantHolding(hir, bound, function2);
      named = constantHolding !== null ? constantHolding[0] : null;
      break;
    }
    case FnOwnerKind.Stmt:
      named = bound.declaredSymbol({ kind: DeclKind.Fn, value: function2 });
      break;
    case FnOwnerKind.None:
    case FnOwnerKind.Member:
    case FnOwnerKind.Type:
      named = null;
      break;
  }
  if (named !== null) {
    const symbol = named;
    const ofFile = prototypeLinks(self, file);
    makeOnce(ofFile.declarationsUsedLikeConstructorsAt, 0, () => computeDeclarationsUsedLikeConstructors(self, file));
    catchUp();
    const used = ofFile.declarationsUsedLikeConstructorsAt[0]!;
    return !(searchBy(used, x => symbolIdCmp(x, symbol)) instanceof ThrownUsize);
  }
  const boundOwner = bound.fns[function2].owner;
  switch (boundOwner.kind) {
    case FnOwnerKind.Expr: {
      const expression = boundOwner.value;
      return (
        standsWhereAConstructorStands(self, file, expression, declaresThis(hir, function2)) &&
        !isMethodOfLiteral(self, new FunctionRef(file, function2), expression) &&
        !(
          isStoredIntoMember(hir, bound, expression) &&
          (isInitializerAtPath(self, new FunctionRef(file, function2)) ||
            isStaticMethod(self, file, expression) ||
            readsMemberNobodyHasStored(self, new FunctionRef(file, function2)))
        )
      );
    }
    case FnOwnerKind.Stmt:
      unreachable();
    case FnOwnerKind.None:
    case FnOwnerKind.Member:
    case FnOwnerKind.Type:
      return true;
  }
}

class OfPropertyPath {
  static hashOne(self: PropertyPath): u64 {
    "use inline";
    return self.hashOne();
  }

  static eq(self: PropertyPath, other: PropertyPath): boolean {
    "use inline";
    return self.eq(other);
  }
}
