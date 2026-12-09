"use on demand";
"use among threads";
import { Vec, pinned } from "../../../../rust/vec.ts";
import type { BuiltinPath } from "../resolve.ts";
import { mention, resolverExpose } from "./mentions.ts";
import { isModuleCache, isTableOfLoaders, nameOfModuleCache } from "./module-cache.ts";
import { findCreatedRequireCache } from "./module-objects.ts";
import { findMember, resolveGlobalPath } from "./paths.ts";
import {
  type AliasSource,
  AliasSourceKind,
  type ExprState,
  ExprStateKind,
  HolderKind,
  ResolvedValue,
  addDeclaredAliasesOfPart,
  heldValueOf,
  isExported,
  isNamedOutside,
  valueOf,
} from "./resolver.ts";
import type { Resolver } from "./written-members.ts";
import { isOfTestRunner } from "../table/by-name.ts";
import { BUILTIN_FLAGS_IS_GLOBAL_OBJECT, BuiltinKind, Scope } from "../table/entries.ts";
import { BuiltinId } from "../../../codegen/aot-builtin-ids.ts";
import { canonicalId, hasFlag, lookupEntry } from "../../../codegen/aot-builtin-table.ts";
import { u32Cmp } from "../../../common/answers.ts";
import "../../../model/rustc-hash.ts";
import { DeclKind, ParentKind, type SymbolId, symbolIdIsNone } from "../../../sema/bind/index.ts";
import { type Binding, BindingInitializerKind, BindingStability, BindingTag, InitialState } from "../../../sema/bind/runtime.ts";
import { BinOp, type ExprId, ExprKindTag, FLAGS_EXPORT, ImportEqualsTargetKind, type PatId, PatKindTag } from "../../../sema/hir.ts";
import { fileInSkipTypeAssertions } from "../../../sema/hir/expr-flags.ts";
import { NodeDataKind } from "../../../sema/node.ts";
import { sharedSortUnstableByKey } from "../../../sema/util.ts";

function isPrototypeObject(id: BuiltinId): boolean {
  "use inline";
  return lookupEntry(canonicalId(id)).kind === BuiltinKind.Prototype;
}

export function isStable(self: Resolver, symbol: SymbolId): boolean {
  const input = self.input;
  const isDeadStore = (target: ExprId): boolean => input.decisions.isDeadExpr(target);
  if (input.bound.bindingStabilityIgnoring(symbol, isDeadStore) === BindingStability.Stable) return true;
  return false;
}

export function findAliasSource(self: Resolver, symbol: SymbolId): AliasSource | null {
  const input = self.input;
  if (!isStable(self, symbol)) {
    const initializer = findOnlyValueStoredTo(self, symbol);
    if (initializer === null) return null;
    return { kind: AliasSourceKind.Initializer, initializer, members: new Vec<u32>(64) };
  }
  const bindingInitializer = input.bound.bindingInitializer(input.hir, symbol);
  if (bindingInitializer.kind === BindingInitializerKind.Expression) {
    const initializer = bindingInitializer.value;
    return { kind: AliasSourceKind.Initializer, initializer, members: new Vec<u32>(64) };
  }
  if (bindingInitializer.kind === BindingInitializerKind.PatternProperty) {
    const source = bindingInitializer.source;
    const all = bindingInitializer.path.all();
    const members = pinned(new Vec<u32>(64));
    const found = all.every(item => {
      const builtinName = input.names.get(item);
      if (builtinName !== null) members.push(builtinName);
      return builtinName !== null;
    });
    if (!found) return null;
    return { kind: AliasSourceKind.Initializer, initializer: source, members };
  }
  return null;
}

/**
 * `var a; (a = process) === null || a === void 0 ? void 0 : a.env`: what `process?.env` is compiled down to.
 * A variable that is declared without a value and stored to at one place holds that value or `undefined`.
 */
function findOnlyValueStoredTo(self: Resolver, symbol: SymbolId): ExprId | null {
  const { hir, bound } = self.input;
  if (
    bound.bindingStability(symbol) !== BindingStability.Stored ||
    bound.initializingDeclaration(symbol) !== null ||
    bound.initialState(symbol) === InitialState.Initialized
  )
    return null;
  const storesTo = bound.storesTo(symbol);
  if (storesTo.length !== 1) return null;
  const store = storesTo[0];
  const parentOfExpr = bound.parentOfExpr(store.target);
  if (parentOfExpr.kind !== ParentKind.Expr) return null;
  const assignment = parentOfExpr.value;
  const kind = hir.exprs[assignment].kind;
  if (kind.kind === ExprKindTag.Assign && kind.op === 255) {
    const { target, value } = kind;
    if (target === store.target) return value;
  }
  return null;
}

function resolverIsFilledByAStore(self: Resolver, symbol: SymbolId): boolean {
  return self.input.bound.bindingStability(symbol) === BindingStability.Stored && !isStable(self, symbol);
}

/**
 * Only a namespace of the realm is followed through a store: `process`, `Bun`, `console`, `Math`. Not the global
 * object, nothing of the test runner, neither table of the loader.
 */
export function isFollowedThroughAStore(self: Resolver, value: ResolvedValue): boolean {
  const id = value.path.id;
  const entry = lookupEntry(canonicalId(id));
  return (
    value.kind === HolderKind.Object &&
    entry.scope === Scope.Realm &&
    entry.kind === BuiltinKind.Namespace &&
    !isOfTestRunner(id) &&
    !hasFlag(id, BUILTIN_FLAGS_IS_GLOBAL_OBJECT) &&
    !isModuleCache(id) &&
    !isTableOfLoaders(id)
  );
}

export function isLocalAliasFilledByAStore(self: Resolver, target: ExprId): boolean {
  const bound = self.input.bound;
  const binding = bound.binding(target);
  if (binding.kind !== BindingTag.Symbol) return false;
  const symbol = binding.value;
  let holds: boolean = self.input.hir.exprs[target].kind.kind === ExprKindTag.Ident && resolverIsFilledByAStore(self, symbol);
  if (holds) {
    const aliasSource = self.aliases.get(symbol);
    holds = aliasSource !== null && aliasSource.kind === AliasSourceKind.Initializer;
  }
  return (
    holds &&
    !isExported(self, symbol) &&
    !bound.isVisibleToEval(symbol) &&
    bound.dynamicLookupScope({ kind: NodeDataKind.Expr, value: target }) === null &&
    !isNamedOutside(self, symbol)
  );
}

export function collectDeclaredAliases(self: Resolver): void {
  const { input, facts } = self;
  if (facts !== null) {
    addDeclaredAliasesOfPart(self, facts);
    collectEntityAliases(self);
    return;
  }
  const end = input.hir.pats.length;
  for (let i = 0; i < end; i++) {
    const f = (name: PatId): [PatId, SymbolId] | null => {
      if (input.hir.pats[name].kind.kind !== PatKindTag.Ident) return null;
      const symbol = input.bound.declaredSymbol({ kind: DeclKind.Var, value: name });
      return !symbolIdIsNone(symbol) ? [name, symbol] : null;
    };
    const patId = f(i);
    if (patId === null) continue;
    const [name, symbol] = patId;
    const flags = input.bound.modifierFlags(input.hir, { kind: DeclKind.Var, value: name });
    if ((flags & FLAGS_EXPORT) !== 0) self.exportedSymbols.insert(symbol);
    if (!self.aliases.has(symbol)) {
      const source = findAliasSource(self, symbol);
      if (source !== null) self.aliases.insert(symbol, source);
    }
  }
  collectEntityAliases(self);
}

function exposeEntityRoot(self: Resolver, root: Binding): void {
  let id: BuiltinId;
  switch (root.kind) {
    case BindingTag.Symbol: {
      const symbol = root.value;
      self.exportedSymbols.insert(symbol);
      const aliasSource = self.aliases.get(symbol);
      if (aliasSource !== null && aliasSource.kind === AliasSourceKind.Known) id = aliasSource.value.path.id;
      else return;
      break;
    }
    case BindingTag.CommonJs: {
      const variable = root.value;
      const path = self.commonjs.get(variable);
      if (path !== null) id = path.id;
      else return;
      break;
    }
    case BindingTag.Arguments:
    case BindingTag.Free:
      return;
  }
  mention(self, id);
  resolverExpose(self, id);
}

function collectEntityAliases(self: Resolver): void {
  const input = self.input;
  const list = input.hir.importEquals;
  const end = (list !== null ? list.all() : []).length;
  for (let import_ = 0; import_ < end; import_++) {
    const list = input.hir.importEquals;
    const importEqualsTarget = (list !== null ? list.all() : [])[import_].target;
    if (importEqualsTarget.kind !== ImportEqualsTargetKind.Entity) continue;
    const names = importEqualsTarget.value;
    const symbol = input.bound.declaredSymbol({ kind: DeclKind.ImportEquals, value: import_ });
    if (symbolIdIsNone(symbol) || !input.bound.hasRuntimeValue(symbol)) continue;
    const root = input.bound.entityRootBinding(import_);
    if (root.kind !== BindingTag.Free) {
      exposeEntityRoot(self, root);
      continue;
    }
    const range = names.range();
    const all = input.hir.names;
    const [from, to] = range;
    const path = pinned(new Vec<u32>(64));
    path.reserve(Math.max(to - from, 0));
    for (let i = from; i < to; i++) path.push(all[i].text);
    const globalPath = resolveGlobalPath(self, path.all());
    if (globalPath.kind !== ExprStateKind.Builtin) continue;
    const value = globalPath.value;
    const holds =
      isStable(self, symbol) &&
      ((input.hir.importEquals !== null ? input.hir.importEquals.all() : [])[import_].flags & FLAGS_EXPORT) >>> 0 !== FLAGS_EXPORT;
    const isLocal = holds && !isExported(self, symbol) && !input.bound.isVisibleToEval(symbol);
    if (isLocal) self.aliases.insert(symbol, { kind: AliasSourceKind.Known, value: value.predicted() });
    else resolverExpose(self, value.path.id);
  }
}

function resolveAlias(self: Resolver, symbol: SymbolId): ResolvedValue | null {
  const finish = self.aliases.find(symbol);
  if (finish === null) return null;
  return resolveAliasSource(self, self.aliases.rows.values.room[finish]);
}

function resolveAliasSource(self: Resolver, source: AliasSource): ResolvedValue | null {
  if (source.kind === AliasSourceKind.Known) return source.value;
  const { initializer, members } = source;
  const cache = findExtractedModuleCache(self, source);
  if (cache !== null) return cache.stored();
  const value = valueOf(self, initializer);
  let resolvedValue: ResolvedValue;
  if (value !== null) {
    resolvedValue = value;
  } else {
    const objectOnlyHeldBy = findObjectOnlyHeldBy(self, initializer);
    if (objectOnlyHeldBy === null) return null;
    resolvedValue = objectOnlyHeldBy;
  }
  let holder = resolvedValue;
  for (const name of members.all()) {
    const member = findMember(self, holder, name);
    if (member === null) return null;
    holder = ResolvedValue.object(member);
  }
  return holder.stored();
}

function findExtractedModuleCache(self: Resolver, source: AliasSource): ResolvedValue | null {
  if (source.kind === AliasSourceKind.Initializer) {
    const { initializer, members } = source;
    if (members.length === 1) {
      const name = members.room[0];
      if (name === nameOfModuleCache() && valueOf(self, initializer) === null) return findCreatedRequireCache(self, initializer);
    }
    return null;
  }
  return null;
}

export function mayStillBeUndefined(self: Resolver, symbol: SymbolId, value: ResolvedValue): boolean {
  if (self.input.bound.initialState(symbol) !== InitialState.Undefined) return false;
  const canonicalId2 = canonicalId(value.path.id);
  return (
    canonicalId2 === BuiltinId.ModuleObject || canonicalId2 === BuiltinId.ModuleRequire || canonicalId2 === BuiltinId.ModuleRequireMain
  );
}

function findModuleObjectBehindTests(self: Resolver, initializer: ExprId): ResolvedValue | null {
  const hir = self.input.hir;
  const initializer2 = fileInSkipTypeAssertions(hir, initializer);
  const kind = hir.exprs[initializer2].kind;
  if (kind.kind === ExprKindTag.Binary && kind.op === BinOp.And) return heldValueOf(self, initializer2);
  return null;
}

export function findObjectOnlyHeldBy(self: Resolver, initializer: ExprId): ResolvedValue | null {
  const hir = self.input.hir;
  const kind = hir.exprs[fileInSkipTypeAssertions(hir, initializer)].kind;
  if (kind.kind === ExprKindTag.Call || kind.kind === ExprKindTag.Ident) {
    const held = heldValueOf(self, initializer);
    return held !== null && (isOfTestRunner(held.path.id) || isPrototypeObject(held.path.id)) ? held : null;
  }
  if (kind.kind === ExprKindTag.Index || kind.kind === ExprKindTag.Dot) {
    const held = heldValueOf(self, initializer);
    return held !== null &&
      (canonicalId(held.path.id) === BuiltinId.ModuleObject || isPrototypeObject(held.path.id) || isModuleCache(held.path.id))
      ? held
      : null;
  }
  return findModuleObjectBehindTests(self, initializer);
}

function onlyHoldsItsObject(self: Resolver, symbol: SymbolId): boolean {
  const source = self.aliases.get(symbol);
  return source !== null && isSourceOfObjectOnlyHeld(self, source);
}

function isSourceOfObjectOnlyHeld(self: Resolver, source: AliasSource): boolean {
  "use inline";
  if (source.kind === AliasSourceKind.Initializer) {
    const initializer = source.initializer;
    return findExtractedModuleCache(self, source) !== null || findObjectOnlyHeldBy(self, initializer) !== null;
  }
  return false;
}

export function computeSymbolState(self: Resolver, expr: ExprId, symbol: SymbolId): ExprState {
  const value = resolveAlias(self, symbol);
  if (value === null) return { kind: ExprStateKind.Unresolved };
  const isFilledByAStore = resolverIsFilledByAStore(self, symbol);
  if (isFilledByAStore && !isFollowedThroughAStore(self, value)) return { kind: ExprStateKind.Unresolved };
  if (self.input.bound.dynamicLookupScope({ kind: NodeDataKind.Expr, value: expr }) !== null) {
    resolverExpose(self, value.path.id);
    return { kind: ExprStateKind.Unresolved };
  }
  const isHeld = isFilledByAStore || mayStillBeUndefined(self, symbol, value) || onlyHoldsItsObject(self, symbol);
  if (isHeld) return { kind: ExprStateKind.Held, value };
  return { kind: ExprStateKind.Builtin, value };
}

export function collectSymbolPaths(self: Resolver): Vec<[SymbolId, BuiltinPath]> {
  const paths = pinned(new Vec<[u32, BuiltinPath]>());
  const iterator = pinned(self.aliases.iter<AliasSource, AliasSource>());
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    const [symbol, source] = next;
    if (isSourceOfObjectOnlyHeld(self, source) || resolverIsFilledByAStore(self, symbol)) continue;
    const aliasSource = resolveAliasSource(self, source);
    if (aliasSource !== null && aliasSource.kind === HolderKind.Object) paths.push([symbol, aliasSource.path]);
  }
  sharedSortUnstableByKey<[SymbolId, BuiltinPath], SymbolId>(paths.all(), entry => entry[0], u32Cmp);
  return paths.moved();
}

export function collectPathsReadByPatterns(self: Resolver): Vec<[SymbolId, BuiltinPath]> {
  const paths = pinned(new Vec<[u32, BuiltinPath]>());
  const iterator = pinned(self.aliases.iter<AliasSource, AliasSource>());
  for (let next = iterator.next(); next !== null; next = iterator.next()) {
    const [symbol, source] = next;
    if (source.kind !== AliasSourceKind.Initializer) continue;
    const { initializer, members } = source;
    const holder = valueOf(self, initializer);
    const x = members.length === 0;
    if (!(holder !== null && !x)) continue;
    const all = members.all();
    let sum: ResolvedValue | null = holder;
    for (const item of all) {
      if (sum === null) break;
      const member = findMember(self, sum, item);
      sum = member !== null ? ResolvedValue.object(member) : null;
    }
    if (sum !== null) paths.push([symbol, sum.path]);
  }
  sharedSortUnstableByKey<[SymbolId, BuiltinPath], SymbolId>(paths.all(), entry => entry[0], u32Cmp);
  return paths.moved();
}

export function isLocalAlias(self: Resolver, name: PatId): boolean {
  const bound = self.input.bound;
  const initializedBinding = bound.initializedBinding(name);
  if (initializedBinding.kind !== BindingTag.Symbol) return false;
  const symbol = initializedBinding.value;
  const aliasSource = self.aliases.get(symbol);
  return (
    aliasSource !== null &&
    aliasSource.kind === AliasSourceKind.Initializer &&
    !isExported(self, symbol) &&
    !bound.isVisibleToEval(symbol) &&
    bound.dynamicLookupScope({ kind: NodeDataKind.Pat, value: name }) === null &&
    !isNamedOutside(self, symbol)
  );
}
