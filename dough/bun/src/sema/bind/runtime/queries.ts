"use on demand";
"use among threads";
import { ThrownUsize } from "../../../../rust/lists.ts";
import { searchBy } from "../../../../rust/vec.ts";
import { int, subarray } from "dough";
import { arenaBoxNewIn } from "../../../bun-alloc/index.ts";
import { u32Cmp } from "../../../common/answers.ts";
import type { SemaAtom } from "../../atom.ts";
import { SYMBOL_ID_NONE, type ScopeKind, ScopeKindTag, type SymbolId } from "../index.ts";
import {
  type AnnexBFunction,
  type Binding,
  BindingTag,
  type CommonJsVariable,
  type EarlyRedeclaration,
  type EvalScope,
  type ImplicitReference,
  ImplicitReferenceKindTag,
  type ParameterVarCopy,
  type PrivateNameId,
  type StoreKind,
  type SymbolStore,
  equalsBinding,
} from "../runtime.ts";
import { hasBit } from "./bits.ts";
import type { RuntimeTablesInGrowable, RuntimeTablesInInArena } from "./storage.ts";
import { type ClassId, type ExprId, FnBodyKind, type FnId, fileInPositionOfEvaluation } from "../../hir.ts";
import { type FileInInArena, NodeDataKind } from "../../node.ts";

export function findEntry<K, V>(list: Lasting<[K, V][]>, key: K, cmp: (bindDecl: K, other: K) => int): V | null {
  "use inline";
  const index = searchBy(list, x => cmp(x[0], key));
  if (!!(index instanceof ThrownUsize)) return null;
  return list[index][1];
}

export const IDENTS_IN_RUN: usize = 16;

export function findSymbol<K>(list: Lasting<[K, SymbolId][]>, key: K, cmp: (bindDecl: K, other: K) => int): SymbolId | null {
  "use inline";
  return findEntry<K, SymbolId>(list, key, cmp);
}

export function symbolAt(column: Lasting<SymbolId[]>, index: usize): SymbolId {
  return index < column.length ? column[index] : SYMBOL_ID_NONE;
}

export function isAmongParameters(hir: Pinned<FileInInArena>, function_: FnId, from: ScopeKind, pos: u32): boolean {
  const body = hir.fns[function_].body;
  if (body.kind === FnBodyKind.Expr) {
    const body2 = body.value;
    const body3 = hir.exprs[body2].pos;
    const isEvaluated = fileInPositionOfEvaluation(hir, body3) !== body3;
    const pos2 = isEvaluated ? pos : fileInPositionOfEvaluation(hir, pos);
    return pos2 < body3;
  }
  if (from.kind === ScopeKindTag.Param) return true;
  return false;
}

export class RuntimeBindingsIn<U> implements Value {
  constructor(public tables: Pinned<U> | null) {}

  moved(): RuntimeBindingsIn<U> {
    return new RuntimeBindingsIn<U>(this.tables);
  }

  become(this: Pinned<RuntimeBindingsIn<U>>, other: RuntimeBindingsIn<U>): void {
    this.tables = other.tables;
  }

  clear(this: Pinned<RuntimeBindingsIn<RuntimeTablesInGrowable>>): void {
    this.tables = null;
  }

  moveToArena(this: Pinned<RuntimeBindingsIn<RuntimeTablesInGrowable>>): RuntimeBindingsIn<RuntimeTablesInInArena> {
    "use inline";
    const tables = this.tables;
    this.tables = null;
    return new RuntimeBindingsIn<RuntimeTablesInInArena>(
      tables !== null ? arenaBoxNewIn<Pinned<RuntimeTablesInInArena>>(tables.intoArena()) : null,
    );
  }

  share(this: Pinned<RuntimeBindingsIn<RuntimeTablesInInArena>>): RuntimeBindingsIn<RuntimeTablesInInArena> {
    return new RuntimeBindingsIn<RuntimeTablesInInArena>(null);
  }

  static default<U>(): RuntimeBindingsIn<U> {
    return new RuntimeBindingsIn<U>(null);
  }

  isComputed(this: Pinned<RuntimeBindingsIn<U>>): boolean {
    return this.tables !== null;
  }

  dependsOnSloppyMode(this: Pinned<RuntimeBindingsIn<RuntimeTablesInInArena>>): boolean {
    return this.tables!.dependsOnSloppyMode;
  }

  setModuleGoal(this: Pinned<RuntimeBindingsIn<RuntimeTablesInInArena>>, isModule: boolean, hasSloppyFunctions: boolean): void {
    "use inline";
    this.tables!.isModule = isModule;
    this.tables!.areAllScopesStrict = isModule && !hasSloppyFunctions;
  }

  stores(this: Pinned<RuntimeBindingsIn<RuntimeTablesInInArena>>): Lasting<SymbolStore[]> {
    return this.tables!.references.stores;
  }

  unboundNameStores(this: Pinned<RuntimeBindingsIn<RuntimeTablesInInArena>>): Lasting<[ExprId, StoreKind][]> {
    "use inline";
    const list = this.tables!.references.unboundNameStores;
    return list !== null ? list.all() : [];
  }

  jsxPaths(this: Pinned<RuntimeBindingsIn<RuntimeTablesInInArena>>): [SemaAtom | null, SemaAtom | null] {
    return this.tables!.jsxPaths;
  }

  isStoredByFunctionOfBlock(this: Pinned<RuntimeBindingsIn<RuntimeTablesInInArena>>, variable: SymbolId): boolean {
    return hasBit(this.tables!.variablesStoredByFunctionsOfBlocks, variable);
  }

  annexBFunctions(this: Pinned<RuntimeBindingsIn<RuntimeTablesInInArena>>): Lasting<AnnexBFunction[]> {
    "use inline";
    const list = this.tables!.declarations.annexBFunctions;
    return list !== null ? list.all() : [];
  }

  parameterVarCopies(this: Pinned<RuntimeBindingsIn<RuntimeTablesInInArena>>): Lasting<ParameterVarCopy[]> {
    "use inline";
    const list = this.tables!.declarations.parameterVarCopies;
    return list !== null ? list.all() : [];
  }

  implicitReferences(this: Pinned<RuntimeBindingsIn<RuntimeTablesInInArena>>): Lasting<ImplicitReference[]> {
    "use inline";
    const list = this.tables!.references.implicitReferences;
    return list !== null ? list.all() : [];
  }

  bindingOfDefinedPath(this: Pinned<RuntimeBindingsIn<RuntimeTablesInInArena>>, path: ExprId): Binding {
    const all = this.implicitReferences();
    const found =
      all.find(
        item => item.kind.kind === ImplicitReferenceKindTag.DefinedPath && item.node.kind === NodeDataKind.Expr && item.node.value === path,
      ) ?? null;
    return found !== null ? found.binding : { kind: BindingTag.Free };
  }

  isNamedImplicitly(this: Pinned<RuntimeBindingsIn<RuntimeTablesInInArena>>, symbol: SymbolId): boolean {
    return this.implicitReferences().some(x => equalsBinding(x.binding, { kind: BindingTag.Symbol, value: symbol }));
  }

  redeclaredCommonjsVariables(this: Pinned<RuntimeBindingsIn<RuntimeTablesInInArena>>): Lasting<[SymbolId, CommonJsVariable][]> {
    "use inline";
    const list = this.tables!.references.redeclaredCommonjsVariables;
    return list !== null ? list.all() : [];
  }

  evalScopes(this: Pinned<RuntimeBindingsIn<RuntimeTablesInInArena>>): Lasting<[ExprId, EvalScope][]> {
    "use inline";
    const list = this.tables!.references.evalScopes;
    return list !== null ? list.all() : [];
  }

  earlyRedeclarations(this: Pinned<RuntimeBindingsIn<RuntimeTablesInInArena>>): Lasting<EarlyRedeclaration[]> {
    const declarations = this.tables!.declarations;
    const list = declarations.earlyRedeclarations;
    const redeclarations: Lasting<EarlyRedeclaration[]> = list !== null ? list.all() : [];
    if (this.tables!.isModule) return redeclarations;
    return subarray(redeclarations, 0, declarations.goalIndependentRedeclarationCount);
  }

  privateClass(this: Pinned<RuntimeBindingsIn<RuntimeTablesInInArena>>, reference: ExprId): ClassId | null {
    const list = this.tables!.privateNames.references;
    const name = findEntry<ExprId, PrivateNameId>(list !== null ? list.all() : [], reference, u32Cmp);
    if (name === null) return null;
    const names = this.tables!.privateNames.names;
    return (names !== null ? names.all() : [])[name].class_;
  }
}
