"use on demand";
"use among threads";
import { Ref } from "../../../../rust/core.ts";
import { positionFrom } from "../../../../rust/lists.ts";
import { boxed } from "../../../../rust/pointers.ts";
import { Vec, isSameList, pinned, vecOf } from "../../../../rust/vec.ts";
import { subarray } from "dough";
import { Rc } from "../../../model/alloc/rcs/rc.ts";
import type { SemaAtom } from "../../atom.ts";
import { type BoundInInArena, FnOwnerKind, ParentKind, type SymbolId } from "../index.ts";
import { BindingInitializerKind, BindingKind, BindingTag } from "../runtime.ts";
import { findArgumentAt, findOnlyReturnedValue, findPlaceOfPlainParameter, readsExportsObject } from "./walk.ts";
import { type CallId, type ExprId, ExprKindTag, type FnId, exprIdFrom, fileInBranches, paramIdFrom } from "../../hir.ts";
import { MemberKeyKind, fileInMemberKey, fileInSkipTypeAssertions, getValueOfMemberKey } from "../../hir/expr-flags.ts";
import type { FileInInArena } from "../../node.ts";

class EnteredCall implements Value {
  constructor(
    readonly function_: FnId,
    readonly call: CallId,
    readonly aroundCall: Pinned<Rc<EnteredCall, Gc<Ref<EnteredCall>>>> | null,
    readonly aroundFunction: Pinned<Rc<EnteredCall, Gc<Ref<EnteredCall>>>> | null,
  ) {}
}

class Closure implements Value {
  constructor(
    readonly function_: FnId,
    readonly around: Pinned<Rc<EnteredCall, Gc<Ref<EnteredCall>>>> | null,
  ) {}
}

class Search implements Value {
  constructor(
    readonly hir: Pinned<FileInInArena>,
    readonly bound: Pinned<BoundInInArena>,
    readonly open: Inline<Pinned<Vec<[ExprId, CallId | null]>>>,
  ) {}

  symbolNamedBy(this: Pinned<Search>, expr: ExprId): SymbolId | null {
    const expr2 = fileInSkipTypeAssertions(this.hir, expr);
    const kind = this.hir.exprs[expr2].kind;
    const binding = this.bound.binding(expr2);
    if (kind.kind === ExprKindTag.Ident && binding.kind === BindingTag.Symbol) return binding.value;
    return null;
  }

  symbolOfParameter(this: Pinned<Search>, function_: FnId, index: usize): SymbolId | null {
    const self2 = this.hir.fns[function_].params;
    const fromStart = self2.start;
    const end = (self2.start + self2.len) >>> 0;
    const from2 = fromStart + index;
    if (from2 >= end) return null;
    const parameter = paramIdFrom(from2);
    const symbol = this.bound.patSymbol[this.hir.params[parameter].pat];
    const place = findPlaceOfPlainParameter(this.hir, this.bound, symbol);
    if (place === null) return null;
    return place[0] === function_ && place[1] === index && this.bound.isStableBinding(symbol) ? symbol : null;
  }

  findArgumentsOfFunctionHandedToCalledFunction(
    this: Pinned<Search>,
    function_: FnId,
    index: usize,
  ): Vec<[ExprId, Pinned<Rc<EnteredCall, Gc<Ref<EnteredCall>>>> | null]> {
    const { hir, bound } = this;
    const found = pinned(new Vec<[u32, Pinned<Rc<EnteredCall, Gc<Ref<EnteredCall>>>> | null]>(64));
    const owner = bound.fns[function_].owner;
    if (owner.kind !== FnOwnerKind.Expr) return found.moved();
    const written = owner.value;
    const parentOfExpr = bound.parentOfExpr(written);
    if (parentOfExpr.kind !== ParentKind.Expr) return found.moved();
    const around = parentOfExpr.value;
    const exprKind = around < hir.exprs.length ? hir.exprs[around].kind : null;
    if (!(exprKind !== null && exprKind.kind === ExprKindTag.Call)) return found.moved();
    const outer = exprKind.value;
    const kind = hir.exprs[fileInSkipTypeAssertions(hir, hir.calls[outer].callee)].kind;
    if (kind.kind !== ExprKindTag.Fn) return found.moved();
    const called = kind.value;
    const range = hir.calls[outer].args.range();
    const all = hir.ids;
    const [from, to] = range;
    const position = positionFrom(from, to, i => exprIdFrom(all[i]) === written);
    if (position === null) return found.moved();
    if (findArgumentAt(hir, outer, position) !== written) return found.moved();
    const holder = this.symbolOfParameter(called, position);
    if (holder === null) return found.moved();
    const end = hir.exprs.length;
    for (let node = 0; node < end; node++) {
      const kind = hir.exprs[node].kind;
      if (kind.kind === ExprKindTag.Call) {
        const call = kind.value;
        if (this.symbolNamedBy(hir.calls[call].callee) === holder) {
          const argument = findArgumentAt(hir, call, index);
          if (argument !== null) found.push([argument, null]);
        }
      }
    }
    return found.moved();
  }

  findValuesOfParameter(
    this: Pinned<Search>,
    symbol: SymbolId,
    around: Pinned<Rc<EnteredCall, Gc<Ref<EnteredCall>>>> | null,
  ): Vec<[ExprId, Pinned<Rc<EnteredCall, Gc<Ref<EnteredCall>>>> | null]> {
    const { hir, bound } = this;
    const placeOfPlainParameter = findPlaceOfPlainParameter(hir, bound, symbol);
    if (placeOfPlainParameter === null) return new Vec<[u32, Pinned<Rc<EnteredCall, Gc<Ref<EnteredCall>>>> | null]>(64);
    const [function_, index] = placeOfPlainParameter;
    if (!bound.isStableBinding(symbol)) return new Vec<[u32, Pinned<Rc<EnteredCall, Gc<Ref<EnteredCall>>>> | null]>(64);
    let entered: EnteredCall | null = around !== null ? around.it.value.value : null;
    for (;;) {
      if (entered === null) break;
      if (entered.function_ === function_) {
        const argument = findArgumentAt(hir, entered.call, index);
        const all: Lasting<u32[]> = argument !== null ? [argument] : [];
        const vec = pinned(new Vec<[u32, Pinned<Rc<EnteredCall, Gc<Ref<EnteredCall>>>> | null]>(64));
        vec.reserve(all.length);
        for (const item of all) {
          const aroundCall = entered.aroundCall;
          vec.push([item, aroundCall !== null ? Rc.another(aroundCall.it) : null]);
        }
        return vec.moved();
      }
      const aroundFunction = entered.aroundFunction;
      entered = aroundFunction !== null ? aroundFunction.it.value.value : null;
    }
    const call = bound.getImmediatelyInvokedFunctionExpression(hir, function_);
    if (call !== null) {
      const argument = findArgumentAt(hir, call, index);
      const all: Lasting<u32[]> = argument !== null ? [argument] : [];
      const vec = pinned(new Vec<[u32, Pinned<Rc<EnteredCall, Gc<Ref<EnteredCall>>>> | null]>(64));
      vec.reserve(all.length);
      for (const item of all) vec.push([item, around !== null ? Rc.another(around.it) : null]);
      return vec.moved();
    }
    return this.findArgumentsOfFunctionHandedToCalledFunction(function_, index);
  }

  enter(this: Pinned<Search>, expr: ExprId, around: Pinned<Rc<EnteredCall, Gc<Ref<EnteredCall>>>> | null): boolean {
    const entry = around !== null ? around.it.value.value.call : null;
    const isNew = !this.open.all().some(other => other[0] === expr && other[1] === entry);
    if (isNew) this.open.push([expr, entry]);
    return isNew;
  }

  findClosures(this: Pinned<Search>, expr: ExprId, around: Pinned<Rc<EnteredCall, Gc<Ref<EnteredCall>>>> | null): Vec<Closure> {
    const expr2 = fileInSkipTypeAssertions(this.hir, expr);
    if (!this.enter(expr2, around)) return new Vec<Closure>(64);
    const found = pinned(this.lookForClosures(expr2, around));
    if (this.open.length > 0) this.open.pop();
    return found.moved();
  }

  lookForClosures(this: Pinned<Search>, expr: ExprId, around: Pinned<Rc<EnteredCall, Gc<Ref<EnteredCall>>>> | null): Vec<Closure> {
    const { hir, bound } = this;
    let found: Pinned<Vec<Closure>> = new Vec<Closure>(64);
    const kind = hir.exprs[expr].kind;
    switch (kind.kind) {
      case ExprKindTag.Fn: {
        const function_ = kind.value;
        found.push(new Closure(function_, around !== null ? Rc.another(around.it) : null));
        break;
      }
      case ExprKindTag.Ident: {
        const symbol = this.symbolNamedBy(expr);
        if (symbol === null) return found.moved();
        if (bound.bindingKind(symbol) === BindingKind.Parameter) {
          const all = this.findValuesOfParameter(symbol, around).all();
          for (const [value, around] of all) {
            const list = pinned(this.findClosures(value, around));
            found.add(list.all());
          }
          return found.moved();
        }
        if (!bound.isStableBinding(symbol)) return found.moved();
        const bindingInitializer = bound.bindingInitializer(hir, symbol);
        if (bindingInitializer.kind === BindingInitializerKind.Function) {
          const function_ = bindingInitializer.value;
          found.push(new Closure(function_, around !== null ? Rc.another(around.it) : null));
        } else if (bindingInitializer.kind === BindingInitializerKind.Expression) {
          found = this.findClosures(bindingInitializer.value, around);
        }
        break;
      }
      case ExprKindTag.Call: {
        const call = kind.value;
        for (const callee of this.findClosures(hir.calls[call].callee, around).all()) {
          const value = findOnlyReturnedValue(hir, bound, callee.function_);
          if (value === null) continue;
          const inside: Pinned<Rc<EnteredCall, Gc<Ref<EnteredCall>>>> | null = Rc.of<EnteredCall, Gc<Ref<EnteredCall>>>(
            boxed(new EnteredCall(callee.function_, call, around !== null ? Rc.another(around.it) : null, callee.around)),
          );
          const list = pinned(this.findClosures(value, inside));
          found.add(list.all());
        }
        break;
      }
    }
    return found.moved();
  }

  isExportsObject(this: Pinned<Search>, expr: ExprId, around: Pinned<Rc<EnteredCall, Gc<Ref<EnteredCall>>>> | null): boolean {
    const expr2 = fileInSkipTypeAssertions(this.hir, expr);
    if (readsExportsObject(this.hir, this.bound, expr2)) return true;
    const symbol = this.symbolNamedBy(expr2);
    if (symbol === null) return false;
    if (this.bound.bindingKind(symbol) !== BindingKind.Parameter || !this.enter(expr2, around)) return false;
    const values = pinned(this.findValuesOfParameter(symbol, around));
    const isExports = values.all().some(([value, around]) => {
      return this.isExportsObject(value, around);
    });
    if (this.open.length > 0) this.open.pop();
    return isExports;
  }

  storesSecondUnderFirstInExports(this: Pinned<Search>, closure: Closure): boolean {
    const { hir, bound } = this;
    const function_ = closure.function_;
    const key = this.symbolOfParameter(function_, 0);
    const value = this.symbolOfParameter(function_, 1);
    if (!(key !== null && value !== null)) return false;
    const returned = findOnlyReturnedValue(hir, bound, function_);
    if (returned === null) return false;
    if (!this.enter(returned, closure.around)) return false;
    const stores = this.returnedStoreReachesExports(closure, returned, key, value);
    if (this.open.length > 0) this.open.pop();
    return stores;
  }

  returnedStoreReachesExports(this: Pinned<Search>, closure: Closure, returned: ExprId, key: SymbolId, value: SymbolId): boolean {
    const hir = this.hir;
    const kind = hir.exprs[fileInSkipTypeAssertions(hir, returned)].kind;
    if (!(kind.kind === ExprKindTag.Assign && kind.op === 255)) return false;
    const { target, value: stored } = kind;
    const exprId = fileInMemberKey(hir, target);
    if (!(exprId !== null && exprId[1].kind === MemberKeyKind.Computed)) return false;
    const holder = exprId[0];
    const under = getValueOfMemberKey(exprId[1]);
    if (this.symbolNamedBy(under) !== key) return false;
    const stored2 = fileInSkipTypeAssertions(hir, stored);
    const kind2 = hir.exprs[stored2].kind;
    let arms: Pinned<Vec<ExprId>>;
    if (kind2.kind === ExprKindTag.Cond) {
      const branches2 = fileInBranches(hir, kind2.branches);
      arms = vecOf([branches2.yes, branches2.no]);
    } else {
      arms = vecOf([stored2]);
    }
    const handedOn = pinned(new Vec<u32>(64));
    for (const arm of arms.all()) {
      const arm2 = fileInSkipTypeAssertions(hir, arm);
      if (this.symbolNamedBy(arm2) === value) continue;
      const kind = hir.exprs[arm2].kind;
      if (kind.kind !== ExprKindTag.Call) return false;
      const next = kind.value;
      const range = hir.calls[next].args.range();
      const ids = hir.ids;
      const [from, to] = range;
      const passed = pinned(new Vec<u32 | null>(64));
      passed.reserve(Math.max(to - from, 0));
      for (let i = from; i < to; i++) passed.push(this.symbolNamedBy(exprIdFrom(ids[i])));
      if (!isSameList(passed.all(), [key, value], (x, y) => x === y)) return false;
      handedOn.push(hir.calls[next].callee);
    }
    if (this.isExportsObject(holder, closure.around)) return true;
    return handedOn.all().some(x => {
      return this.findClosures(x, closure.around)
        .all()
        .some(x => this.storesSecondUnderFirstInExports(x));
    });
  }
}

export function findValueStoredInExportsByCall(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, name: SemaAtom): ExprId | null {
  const search = pinned(new Search(hir, bound, new Vec<[u32, u32 | null]>()));
  let stored: ExprId | null = null;
  const end = hir.exprs.length;
  for (let node = 0; node < end; node++) {
    const kind = hir.exprs[node].kind;
    if (kind.kind !== ExprKindTag.Call) continue;
    const call = kind.value;
    const range = hir.calls[call].args.range();
    const all = hir.ids;
    const [from, to] = range;
    let arguments_ = subarray(all, from, to);
    const left = arguments_;
    if (left.length > 0) arguments_ = subarray(left, 1);
    const key = left.length > 0 ? left[0] : null;
    const left2 = arguments_;
    if (left2.length > 0) arguments_ = subarray(left2, 1);
    if (!(key !== null && left2.length > 0)) continue;
    const value = left2[0];
    const kind2 = hir.exprs[fileInSkipTypeAssertions(hir, key)].kind;
    if (!(kind2.kind === ExprKindTag.String && kind2.value === name) || hir.exprs[value].kind.kind === ExprKindTag.Spread) continue;
    const callees = pinned(search.findClosures(hir.calls[call].callee, null));
    if (!callees.all().some(x => search.storesSecondUnderFirstInExports(x))) continue;
    const old = stored;
    stored = value;
    if (old !== null) return null;
  }
  return stored;
}
