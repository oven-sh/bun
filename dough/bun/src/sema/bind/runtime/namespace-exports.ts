"use on demand";
"use among threads";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { type BoundInGrowable, type Decl, DeclKind, GrowingDeclsKind, type ScopeKind, ScopeKindTag, type SymbolId } from "../index.ts";
import { BindingKind, bindingKindCmp } from "../runtime.ts";
import { DeclarationKind, declarationKind } from "./declaration-kinds.ts";
import type { RuntimeScopes } from "./declarations.ts";
import type { RuntimeDeclarationsInGrowable } from "./storage.ts";
import type { FileInInArena } from "../../node.ts";

export function isBlockBinding(bound: BoundInGrowable, kind: ScopeKind, local: SymbolId): boolean {
  "use inline";
  return kind.kind === ScopeKindTag.Module && hasNoVariableDeclaration(bound, local);
}

function hasNoVariableDeclaration(bound: BoundInGrowable, local: SymbolId): boolean {
  const decls = bound.symbols.room[local].decls;
  let decls2: Lasting<Decl[]>;
  switch (decls.kind) {
    case GrowingDeclsKind.None:
      decls2 = [];
      break;
    case GrowingDeclsKind.One: {
      const decl = decls.value;
      decls2 = [decl];
      break;
    }
    case GrowingDeclsKind.Many:
      decls2 = decls.value.all();
      break;
  }
  return decls2.every(x => !(x.kind === DeclKind.Var || x.kind === DeclKind.Require));
}

export class ExportedBlockBindings implements Value {
  constructor(
    readonly symbols: Inline<Pinned<Vec<[Decl, SymbolId]>>>,
    readonly kinds: Inline<Pinned<Vec<[SymbolId, BindingKind]>>>,
  ) {}

  moved(): ExportedBlockBindings {
    return new ExportedBlockBindings(this.symbols.moved(), this.kinds.moved());
  }

  static default(): ExportedBlockBindings {
    "use inline";
    return new ExportedBlockBindings(new Vec<[Decl, u32]>(), new Vec<[u32, BindingKind]>());
  }

  static collect(hir: Pinned<FileInInArena>, bound: BoundInGrowable, scopes: Pinned<RuntimeScopes>): ExportedBlockBindings {
    const bindings = pinned(ExportedBlockBindings.default());
    const list = hir.modules;
    if ((list !== null ? list.all() : []).length === 0) return bindings.moved();
    for (const scope of bound.scopes.all()) {
      if (scope.kind.kind !== ScopeKindTag.Module) continue;
      const table = bound.table(scope.locals);
      for (const [, local] of table) {
        if (bound.exportedValue(local) !== local && scopes.isScopeBinding(bound, local) && isBlockBinding(bound, scope.kind, local))
          bindings.add(hir, bound, local);
      }
    }
    return bindings.moved();
  }

  add(this: Pinned<ExportedBlockBindings>, hir: Pinned<FileInInArena>, bound: BoundInGrowable, local: SymbolId): void {
    let kind = BindingKind.NoBinding;
    const decls = bound.symbols.room[local].decls;
    let decls2: Lasting<Decl[]>;
    switch (decls.kind) {
      case GrowingDeclsKind.None:
        decls2 = [];
        break;
      case GrowingDeclsKind.One: {
        const decl = decls.value;
        decls2 = [decl];
        break;
      }
      case GrowingDeclsKind.Many:
        decls2 = decls.value.all();
        break;
    }
    for (const decl of decls2) {
      let declared: BindingKind;
      switch (decl.kind) {
        case DeclKind.Fn:
          declared = BindingKind.Function;
          break;
        case DeclKind.Class:
          declared = BindingKind.Class;
          break;
        case DeclKind.Enum:
        case DeclKind.Module:
          declared = BindingKind.TypeScriptContainer;
          break;
        default:
          continue;
      }
      this.symbols.push([decl, local]);
      if (declarationKind(hir, bound, decl) !== DeclarationKind.NoBinding) kind = bindingKindCmp(declared, kind) < 0 ? kind : declared;
    }
    this.kinds.push([local, kind]);
  }

  record(this: Pinned<ExportedBlockBindings>, declarations: Pinned<RuntimeDeclarationsInGrowable>): void {
    if (this.symbols.length !== 0) {
      declarations.declaredSymbols.add(this.symbols.all());
      declarations.sort();
    }
    const all = this.kinds.all();
    for (const [local, kind] of all) {
      const other = declarations.bindingKinds.room[local];
      declarations.bindingKinds.room[local] = bindingKindCmp(kind, other) < 0 ? other : kind;
    }
  }
}
