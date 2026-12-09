"use on demand";
"use among threads";
import { orderOf } from "../../../rust/core.ts";
import { anyFrom, positionFrom } from "../../../rust/lists.ts";
import { Vec, pinned, reversePart, sortPart } from "../../../rust/vec.ts";
import "../../model/rustc-hash.ts";
import { HashMap } from "../../model/std/collections/hash/map.ts";
import { ATOM_NONE, type SemaAtom } from "../atom.ts";
import {
  type BoundInInArena,
  type Decl,
  DeclKind,
  FnOwnerKind,
  OfSymbolId,
  ParentKind,
  PatParentKind,
  type SymbolId,
  symbolIdIsSome,
} from "../bind/index.ts";
import {
  type Binding,
  BindingStability,
  BindingTag,
  FUNCTION_FLAGS_HAS_DIRECT_EVAL,
  FUNCTION_FLAGS_USES_ARGUMENTS,
  equalsBinding,
} from "../bind/runtime.ts";
import type { Decisions } from "../fold.ts";
import {
  type ExprId,
  ExprKindTag,
  FLAGS_EXPORT,
  FLAGS_REST,
  type FnId,
  FnKind,
  type IdList,
  OfFnId,
  OfPatId,
  type ParamId,
  type PatId,
  PatKindTag,
  PropKeyKind,
  StmtKindTag,
  exprIdFrom,
  exprIdIsNone,
  exprIdIsSome,
  exprIdSome,
  paramIdFrom,
} from "../hir.ts";
import { fileInSkipTypeAssertions } from "../hir/expr-flags.ts";
import { fileInRuntimeBindingKey } from "../hir/runtime-syntax.ts";
import { type FileInInArena, NodeDataKind } from "../node.ts";

export function isExported(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, symbol: SymbolId): boolean {
  return bound.symbol(symbol).decls.some(x => (bound.modifierFlags(hir, x) & FLAGS_EXPORT) !== 0) || bound.isNamedByExport(symbol);
}

export class ExportedNames implements Value {
  constructor(
    readonly ofFunctions: Inline<Pinned<HashMap<FnId, Pinned<Vec<u32>>, typeof OfFnId>>>,
    readonly ofPatterns: Inline<Pinned<HashMap<PatId, Pinned<Vec<u32>>, typeof OfPatId>>>,
    readonly ofLocalNames: Inline<Pinned<HashMap<SymbolId, Pinned<Vec<u32>>, typeof OfSymbolId>>>,
  ) {}

  moved(): ExportedNames {
    return new ExportedNames(this.ofFunctions.moved(), this.ofPatterns.moved(), this.ofLocalNames.moved());
  }

  static default(): ExportedNames {
    "use inline";
    return new ExportedNames(HashMap.default2(OfFnId), HashMap.default2(OfPatId), HashMap.default2(OfSymbolId));
  }

  static new(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>): ExportedNames {
    const names = pinned(ExportedNames.default());
    const exports = bound.table(bound.symbol(bound.fileSymbol).exports);
    const count = exports.length;
    for (let i = 0; i < count; i++) {
      const symbol = exports[i][1];
      for (const declaration of bound.symbol(symbol).decls) names.note(hir, bound, declaration, i);
    }
    return names.moved();
  }

  note(this: Pinned<ExportedNames>, hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, declaration: Decl, place: u32): void {
    let value: ExprId;
    switch (declaration.kind) {
      case DeclKind.Fn: {
        const declared = declaration.value;
        const x = this.ofFunctions.getOrInsertWith(declared, () => new Vec<u32>(64));
        x.push(place);
        return;
      }
      case DeclKind.Var: {
        const pattern = declaration.value;
        const x = this.ofPatterns.getOrInsertWith(pattern, () => new Vec<u32>(64));
        x.push(place);
        return;
      }
      case DeclKind.ExportSpec: {
        const specifier = declaration.value;
        if (!hir.exports[hir.exportSpecs[specifier].export_].hasModuleSpecifier) {
          const exportedBinding = bound.exportedBinding(specifier);
          if (exportedBinding.kind === BindingTag.Symbol) {
            const local = exportedBinding.value;
            const x = this.ofLocalNames.getOrInsertWith(local, () => new Vec<u32>(64));
            x.push(place);
          }
        }
        return;
      }
      case DeclKind.ExportExpr: {
        const statement = declaration.value;
        const kind = hir.stmts[statement].kind;
        if (kind.kind === StmtKindTag.ExportDefault) value = kind.value;
        else return;
        break;
      }
      case DeclKind.ExportsProperty: {
        const assignment = declaration.value;
        const kind = hir.exprs[assignment].kind;
        if (kind.kind === ExprKindTag.Assign && kind.op === 255) value = kind.value;
        else return;
        break;
      }
      default:
        return;
    }
    const value2 = fileInSkipTypeAssertions(hir, value);
    const kind = hir.exprs[value2].kind;
    const binding = bound.binding(value2);
    if (kind.kind === ExprKindTag.Fn) {
      const written = kind.value;
      const x = this.ofFunctions.getOrInsertWith(written, () => new Vec<u32>(64));
      x.push(place);
      return;
    }
    if (kind.kind === ExprKindTag.Ident && binding.kind === BindingTag.Symbol) {
      const local = binding.value;
      const x = this.ofLocalNames.getOrInsertWith(local, () => new Vec<u32>(64));
      x.push(place);
    }
  }
}

export function findNamesExportedFor(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  exported: Pinned<ExportedNames>,
  function_: FnId,
  findWritten: (a: SemaAtom) => Pinned<Vec<ExprId>>,
): Vec<SemaAtom> {
  const name = findNameOf(hir, bound, function_, findWritten);
  const local = name !== null && symbolIdIsSome(name) && bound.isStableBinding(name) && !bound.isVisibleToEval(name) ? name : null;
  const owner = bound.fns[function_].owner;
  let initialized: PatId | null;
  if (owner.kind === FnOwnerKind.Expr) {
    const expression = owner.value;
    const parentOfExpr = bound.parentOfExpr(expression);
    if (parentOfExpr.kind === ParentKind.VarInit) {
      const declaration = parentOfExpr.value;
      initialized = hir.varDecls[declaration].pat;
    } else {
      initialized = null;
    }
  } else {
    initialized = null;
  }
  const initialized2 = initialized;
  const finish = exported.ofFunctions.lookUp(function_);
  const x = finish !== undefined ? finish : null;
  const x2: Pinned<Vec<u32>> | null = initialized2 !== null ? exported.ofPatterns.get(initialized2) : null;
  const x3: Pinned<Vec<u32>> | null = local !== null ? exported.ofLocalNames.get(local) : null;
  const places = pinned(new Vec<u32>(64));
  for (const part of [x, x2, x3] as const) {
    if (part === null) continue;
    for (const item of part.all()) places.push(item);
  }
  sortPart(places.room, 0, places.length, (x, y) => orderOf(x, y));
  places.dedup((x, y) => x === y);
  const exports = bound.table(bound.symbol(bound.fileSymbol).exports);
  const all = places.all();
  const vec = pinned(new Vec<u32>(64));
  vec.reserve(all.length);
  for (const item of all) vec.push(exports[item][0]);
  return vec.moved();
}

export function findParameterNamed(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, mention: ExprId): [FnId, usize] | null {
  const parameterKeyPath = findParameterKeyPath(hir, bound, mention);
  if (parameterKeyPath === null) return null;
  const [function_, place, path] = parameterKeyPath;
  return path.length === 0 ? [function_, place] : null;
}

/** Resolves `mention` to a parameter, or to a variable that object patterns in the parameter list bind. Returns the function, the parameter's index and the key path. */
export function findParameterKeyPath(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  mention: ExprId,
): [FnId, usize, Pinned<Vec<SemaAtom>>] | null {
  const binding = bound.binding(mention);
  if (binding.kind !== BindingTag.Symbol) return null;
  const parameter = binding.value;
  const found = findParameterPlace(hir, bound, mention);
  if (found === null) return null;
  const bindingStability = bound.bindingStability(parameter);
  const isSettled =
    (bindingStability === BindingStability.Stable || bindingStability === BindingStability.NotInitializedOnce) &&
    bound.storesTo(parameter).length === 0;
  return isSettled ? found : null;
}

/** As `findParameterKeyPath()`, also for a parameter that is assigned. */
export function findParameterPlace(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  mention: ExprId,
): [FnId, usize, Pinned<Vec<SemaAtom>>] | null {
  const binding = bound.binding(mention);
  if (binding.kind !== BindingTag.Symbol) return null;
  const parameter = binding.value;
  const decls = bound.symbol(parameter).decls;
  const item = decls.length === 1 ? decls[0] : null;
  if (!(decls.length === 1 && item !== null && item.kind === DeclKind.Param)) return null;
  let pattern: PatId = item.value;
  const path = pinned(new Vec<u32>(64));
  let id: ParamId;
  outer: for (;;) {
    const item = bound.patParent[pattern];
    switch (item.kind) {
      case PatParentKind.Param:
        id = item.value;
        break outer;
      case PatParentKind.Prop: {
        const { first: parent, second: property } = item;
        const bindingKey = fileInRuntimeBindingKey(hir, property);
        if (bindingKey.kind !== PropKeyKind.Name) return null;
        const key = bindingKey.value;
        if (hir.patProps[property].isRest || exprIdIsSome(hir.patProps[property].default_)) return null;
        path.push(key);
        pattern = parent;
        break;
      }
      case PatParentKind.Elem:
      case PatParentKind.Var:
      case PatParentKind.None:
        return null;
    }
  }
  reversePart(path.room, 0, path.length);
  const function_ = bound.paramFn[id];
  const self = hir.fns[function_].params;
  const from = self.start;
  const end = (self.start + self.len) >>> 0;
  const place = positionFrom(from, end, i => paramIdFrom(i) === id);
  if (place === null) return null;
  const isPlain2 =
    !bound.isVisibleToEval(parameter) &&
    bound.dynamicLookupScope({ kind: NodeDataKind.Expr, value: mention }) === null &&
    (hir.params[id].flags & FLAGS_REST) === 0;
  return isPlain2 ? [function_, place, path] : null;
}

function findsItself(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  function_: FnId,
  findWritten: (a: SemaAtom) => Pinned<Vec<ExprId>>,
): boolean {
  if (hir.fns[function_].kind === FnKind.Arrow) return false;
  const ways = FUNCTION_FLAGS_USES_ARGUMENTS | FUNCTION_FLAGS_HAS_DIRECT_EVAL;
  if ((bound.functionFlags(function_) & ways) !== 0) return true;
  if (hir.fns[function_].name === ATOM_NONE) return false;
  const ownName: Binding = { kind: BindingTag.Symbol, value: bound.declaredSymbol({ kind: DeclKind.Fn, value: function_ }) };
  return findWritten(hir.fns[function_].name)
    .all()
    .some(x => bound.isEvaluatedIdent(x) && equalsBinding(bound.binding(x), ownName));
}

export function findNameOf(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  function_: FnId,
  findWritten: (a: SemaAtom) => Pinned<Vec<ExprId>>,
): SymbolId | null {
  const kind = hir.fns[function_].kind;
  const owner = bound.fns[function_].owner;
  if (kind === FnKind.Decl) return bound.declaredSymbol({ kind: DeclKind.Fn, value: function_ });
  if ((kind === FnKind.Expr || kind === FnKind.Arrow) && owner.kind === FnOwnerKind.Expr) {
    const expression = owner.value;
    if (!findsItself(hir, bound, function_, findWritten)) {
      const parentOfExpr = bound.parentOfExpr(expression);
      if (parentOfExpr.kind !== ParentKind.VarInit) return null;
      const declaration = parentOfExpr.value;
      const pattern = hir.varDecls[declaration].pat;
      const kind = hir.pats[pattern].kind;
      const initializedBinding = bound.initializedBinding(pattern);
      if (kind.kind === PatKindTag.Ident && initializedBinding.kind === BindingTag.Symbol) {
        const name = initializedBinding.value;
        if (bound.dynamicLookupScope({ kind: NodeDataKind.Pat, value: pattern }) === null) return name;
      }
      return null;
    }
  }
  return null;
}

export function findOnlyNameOf(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  function_: FnId,
  findWritten: (a: SemaAtom) => Pinned<Vec<ExprId>>,
  mayBeExported: boolean,
): SymbolId | null {
  const name = findNameOf(hir, bound, function_, findWritten);
  if (name === null) return null;
  const all = bound.runtime.annexBFunctions();
  const otherWays = FUNCTION_FLAGS_USES_ARGUMENTS | FUNCTION_FLAGS_HAS_DIRECT_EVAL;
  const isOnlyName =
    symbolIdIsSome(name) &&
    (bound.functionFlags(function_) & otherWays) === 0 &&
    bound.isStableBinding(name) &&
    !bound.isVisibleToEval(name) &&
    !all.some(x => x.function_ === function_) &&
    (mayBeExported || !isExported(hir, bound, name));
  return isOnlyName ? name : null;
}

export function findArgumentsWhereWritten(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  function_: FnId,
  findWritten: (a: SemaAtom) => Pinned<Vec<ExprId>>,
): IdList<ExprId> | null {
  const kind = hir.fns[function_].kind;
  const owner = bound.fns[function_].owner;
  if (!((kind === FnKind.Expr || kind === FnKind.Arrow) && owner.kind === FnOwnerKind.Expr)) return null;
  const expression = owner.value;
  const parentOfExpr = bound.parentOfExpr(expression);
  if (parentOfExpr.kind !== ParentKind.Expr) return null;
  const above = parentOfExpr.value;
  const kind2 = hir.exprs[above].kind;
  if (kind2.kind !== ExprKindTag.Call) return null;
  const call = kind2.value;
  const isOnlyCall = hir.calls[call].callee === expression && !findsItself(hir, bound, function_, findWritten);
  return isOnlyCall ? hir.calls[call].args : null;
}

export function findValuesOfParameter(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  decisions: Pinned<Decisions>,
  mention: ExprId,
): Pinned<Vec<ExprId>> | null {
  return findValuesPassedFor(hir, bound, decisions, mention, name => {
    const end = hir.exprs.length;
    const all = pinned(new Vec<u32>());
    for (let item = 0; item < end; item++) {
      const kind = hir.exprs[item].kind;
      if (!(kind.kind === ExprKindTag.Ident && kind.value === name)) continue;
      all.push(item);
    }
    return all;
  });
}

export function findValuesPassedFor(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  decisions: Pinned<Decisions>,
  mention: ExprId,
  findWritten: (a: SemaAtom) => Pinned<Vec<ExprId>>,
): Pinned<Vec<ExprId>> | null {
  const place = findParameterKeyPath(hir, bound, mention);
  if (place === null) return null;
  const valuesPassedForPattern = findValuesPassedForPattern(hir, bound, decisions, place, findWritten, false);
  if (valuesPassedForPattern === null) return null;
  const [values, path] = valuesPassedForPattern;
  return path.length === 0 ? values : null;
}

/** What the call with `arguments` passes for a parameter, with the parameter's default. */
export function findValuesPassedByCall(
  hir: Pinned<FileInInArena>,
  given: [FnId, usize, Pinned<Vec<SemaAtom>>],
  arguments_: IdList<ExprId>,
): [Pinned<Vec<ExprId>>, Pinned<Vec<SemaAtom>>, boolean] | null {
  const [function_, index, path] = given;
  const self2 = hir.fns[function_].params;
  const fromStart = self2.start;
  const end = (self2.start + self2.len) >>> 0;
  const from2 = fromStart + index;
  if (from2 >= end) return null;
  const default_ = hir.params[paramIdFrom(from2)].default_;
  const range = arguments_.range();
  const all = hir.ids;
  const [rangeFrom, to] = range;
  const count = Math.min(to - rangeFrom, index + 1);
  if (
    anyFrom(0, count, i => {
      const it = exprIdFrom(all[rangeFrom + i]);
      return hir.exprs[it].kind.kind === ExprKindTag.Spread;
    })
  ) {
    return null;
  }
  const value = index < count ? exprIdFrom(all[rangeFrom + index]) : null;
  const isLeftOut = value === null && exprIdIsNone(default_);
  const exprId = exprIdSome(default_);
  const all2: Lasting<u32[]> = exprId !== null ? [exprId] : [];
  const all3: Lasting<u32[]> = value !== null ? [value] : [];
  const values = pinned(new Vec<u32>(64));
  values.add(all2);
  values.add(all3);
  return [values, path, isLeftOut];
}

export function findValuesPassedForPattern(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  decisions: Pinned<Decisions>,
  given: [FnId, usize, Pinned<Vec<SemaAtom>>],
  findWritten: (a: SemaAtom) => Pinned<Vec<ExprId>>,
  mayBeExported: boolean,
): [Pinned<Vec<ExprId>>, Pinned<Vec<SemaAtom>>, boolean] | null {
  const [function_, index, path] = given;
  const name = findOnlyNameOf(hir, bound, function_, findWritten, mayBeExported);
  if (name === null) {
    const arguments_ = findArgumentsWhereWritten(hir, bound, function_, findWritten);
    if (arguments_ === null) return null;
    return findValuesPassedByCall(hir, [function_, index, path], arguments_);
  }
  const valuesPassedUnderName = findValuesPassedUnderName(hir, bound, decisions, [function_, index], name, findWritten);
  if (valuesPassedUnderName === null) return null;
  const [values, isLeftOut] = valuesPassedUnderName;
  return [values, path, isLeftOut];
}

/** What the calls of `name` pass for one parameter of its function, with the parameter's default, and whether a call leaves it out. */
export function findValuesPassedUnderName(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  decisions: Pinned<Decisions>,
  given: [FnId, usize],
  name: SymbolId,
  findWritten: (a: SemaAtom) => Pinned<Vec<ExprId>>,
): [Pinned<Vec<ExprId>>, boolean] | null {
  const [function_, index] = given;
  const self2 = hir.fns[function_].params;
  const fromStart = self2.start;
  const end = (self2.start + self2.len) >>> 0;
  const from2 = fromStart + index;
  if (from2 >= end) return null;
  const id = paramIdFrom(from2);
  const hasDefault = exprIdIsSome(hir.params[id].default_);
  let isLeftOut: boolean = false;
  const values = pinned(new Vec<u32>(64));
  if (exprIdIsSome(hir.params[id].default_)) values.push(hir.params[id].default_);
  const text = bound.symbol(name).name;
  for (const callee of findWritten(text).all()) {
    const isMention =
      bound.isEvaluatedIdent(callee) &&
      !decisions.isDeadExpr(callee) &&
      equalsBinding(bound.binding(callee), { kind: BindingTag.Symbol, value: name });
    if (!isMention) continue;
    const parentOfExpr = bound.parentOfExpr(callee);
    if (parentOfExpr.kind !== ParentKind.Expr) return null;
    const above = parentOfExpr.value;
    const kind = hir.exprs[above].kind;
    if (kind.kind !== ExprKindTag.Call) return null;
    const call = kind.value;
    const range = hir.calls[call].args.range();
    const ids = hir.ids;
    const [rangeFrom, to] = range;
    const count = Math.min(to - rangeFrom, index + 1);
    if (
      hir.calls[call].callee !== callee ||
      anyFrom(0, count, i => {
        const it = exprIdFrom(ids[rangeFrom + i]);
        return hir.exprs[it].kind.kind === ExprKindTag.Spread;
      })
    ) {
      return null;
    }
    const value = index < count ? exprIdFrom(ids[rangeFrom + index]) : null;
    isLeftOut ||= value === null && !hasDefault;
    if (value !== null) values.push(value);
  }
  return [values, isLeftOut];
}
