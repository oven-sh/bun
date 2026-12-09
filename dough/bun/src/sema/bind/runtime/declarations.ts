"use on demand";
"use among threads";
import { nextPowerOfTwo } from "../../../../rust/integers.ts";
import { Vec, filled, pinned, vecOf } from "../../../../rust/vec.ts";
import { u64 } from "dough";
import { OfBindScopeIdAndAtomAtom } from "../../../common/manuals.ts";
import { HashMap, Keys } from "../../../model/std/collections/hash/map.ts";
import { HashSet } from "../../../model/std/collections/hash/set.ts";
import type { SemaAtom } from "../../atom.ts";
import {
  type BoundInGrowable,
  type Decl,
  DeclKind,
  GrowingDeclsKind,
  GrowingSymbol,
  OfSymbolId,
  SYMBOL_ID_NONE,
  SYM_FLAGS_ALIAS,
  SYM_FLAGS_EXPORT_VALUE,
  SYM_FLAGS_MODULE_EXPORTS,
  SYM_FLAGS_VALUE,
  type ScopeId,
  type ScopeKind,
  ScopeKindTag,
  type SymFlags,
  type SymbolId,
  TABLE_ID_NONE,
  bitOfNestedName,
} from "../index.ts";
import { type BindingKind, type CodeUnit, CodeUnitKind, type EarlyRedeclaration, type RuntimeInput } from "../runtime.ts";
import { hasBit } from "./bits.ts";
import {
  DeclarationKind,
  type DeclarationKindsDeclaration,
  declarationKind,
  declarationKindBindsInTableScope,
} from "./declaration-kinds.ts";
import { Declarations } from "./merged-declarations.ts";
import type { PatId } from "../../hir.ts";
import { fileInIsStrictNamespace } from "../../hir/runtime-syntax.ts";
import type { FileInInArena } from "../../node.ts";

export const enum StatementEntryKind {
  OwnScope,
  ExportExpression,
  None,
}
export type StatementEntry =
  | { readonly kind: StatementEntryKind.OwnScope; readonly value: ScopeId }
  | { readonly kind: StatementEntryKind.ExportExpression; readonly value: SemaAtom }
  | { readonly kind: StatementEntryKind.None };

export function computeDeclarations(input: Pinned<RuntimeInput>): RuntimeScopes {
  const declarations = pinned(
    new Declarations(
      input.hir,
      input.bound,
      RuntimeScopes.default(),
      /* bodyVariableSymbols */ HashMap.default2(OfSymbolId),
      /* parametersWithBodyFunction */ HashSet.default2(OfSymbolId),
      /* redeclarations */ new Vec<EarlyRedeclaration>(),
      /* moduleOnlyRedeclarations */ new Vec<EarlyRedeclaration>(),
    ),
  );
  declarations.computeScopeTables();
  declarations.computeSymbolTables();
  declarations.computeStatementTables();
  declarations.computeImportSymbols();
  declarations.computeParameterExpressions();
  declarations.mergeDeclarations();
  declarations.checkHoistedVars();
  declarations.checkCatchParameters();
  declarations.createBodyVariables();
  declarations.hoistBlockFunctions();
  declarations.createClassBindings();
  declarations.createContainerParameters();
  declarations.checkDuplicateNames();
  return declarations.finish();
}

export function appendSymbol(
  bound: BoundInGrowable,
  name: SemaAtom,
  flags: SymFlags,
  kind: BindingKind,
  decl: Decl,
  scope: ScopeId,
): SymbolId {
  const symbol = bound.symbols.length;
  bound.symbols.push(
    new GrowingSymbol(
      name,
      flags,
      { kind: GrowingDeclsKind.One, value: decl },
      /* valueDeclaration */ 0,
      /* parent */ SYMBOL_ID_NONE,
      /* exports */ TABLE_ID_NONE,
      /* members */ TABLE_ID_NONE,
      /* exportSymbol */ SYMBOL_ID_NONE,
    ),
  );
  bound.runtime.tables!.declarations.symbolScopes.push(scope);
  bound.runtime.tables!.declarations.bindingKinds.push(kind);
  return symbol;
}

export function isVarScope(kind: ScopeKind): boolean {
  "use inline";
  if (
    kind.kind === ScopeKindTag.File ||
    kind.kind === ScopeKindTag.Fn ||
    kind.kind === ScopeKindTag.Module ||
    kind.kind === ScopeKindTag.Enum
  )
    return true;
  return false;
}

export function scopeBoundary(hir: Pinned<FileInInArena>, kind: ScopeKind): [CodeUnit | null, boolean | null] {
  switch (kind.kind) {
    case ScopeKindTag.File:
      return [{ kind: CodeUnitKind.File }, hir.isStrict];
    case ScopeKindTag.Fn: {
      const f = kind.value;
      return [{ kind: CodeUnitKind.Function, value: f }, hir.fns[f].isStrict];
    }
    case ScopeKindTag.FieldInitializer:
      return [{ kind: CodeUnitKind.FieldInitializer, value: kind.value }, null];
    case ScopeKindTag.Class:
      return [null, true];
    case ScopeKindTag.Module:
      if (fileInIsStrictNamespace(hir, kind.value)) return [null, true];
      break;
  }
  return [null, null];
}

export function hasLocalValue(hir: Pinned<FileInInArena>, bound: BoundInGrowable, symbol: SymbolId): boolean {
  const decls = bound.symbols.room[symbol].decls;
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
  return decls2.some(x => {
    const kind = declarationKind(hir, bound, x);
    return declarationKindBindsInTableScope(kind) && kind !== DeclarationKind.Import;
  });
}

export function findImportEqualsSymbols(hir: Pinned<FileInInArena>, bound: BoundInGrowable): Vec<SymbolId> {
  const list = hir.importEquals;
  const symbols: Pinned<Vec<SymbolId>> = vecOf(filled((list !== null ? list.all() : []).length, SYMBOL_ID_NONE));
  if (symbols.length === 0) return symbols.moved();
  const all = bound.symbols.all();
  for (let index = 0; index < all.length; index++) {
    const symbol = all[index];
    const decls = symbol.decls;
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
      if (decl.kind === DeclKind.ImportEquals) {
        const import_ = decl.value;
        symbols.room[import_] = index >>> 0;
      }
    }
  }
  return symbols.moved();
}

export class RuntimeScopes implements Value {
  constructor(
    readonly appendedBindings: Inline<
      Pinned<HashMap<[ScopeId, SemaAtom], [SymbolId, DeclarationKindsDeclaration], typeof OfBindScopeIdAndAtomAtom>>
    >,
    readonly appendedNames: Inline<Pinned<Vec<u64>>>,
    readonly hoistedRequires: Inline<Pinned<Vec<[PatId, ScopeId]>>>,
    readonly hiddenSymbols: Inline<Pinned<Vec<u64>>>,
    readonly bodyVariables: Inline<Pinned<Vec<[SymbolId, SymbolId]>>>,
    readonly strictScopes: Inline<Pinned<Vec<u64>>>,
  ) {}

  moved(): RuntimeScopes {
    return new RuntimeScopes(
      this.appendedBindings.moved(),
      this.appendedNames.moved(),
      this.hoistedRequires.moved(),
      this.hiddenSymbols.moved(),
      this.bodyVariables.moved(),
      this.strictScopes.moved(),
    );
  }

  isScopeBinding(this: Pinned<RuntimeScopes>, bound: BoundInGrowable, symbol: SymbolId): boolean {
    const flags = bound.symbols.room[symbol].flags;
    const tables = bound.runtime.tables;
    return (
      !hasBit(tables!.declarations.valuelessSymbols.all(), symbol) &&
      !hasBit(this.hiddenSymbols.all(), symbol) &&
      (flags & SYM_FLAGS_MODULE_EXPORTS) === 0 &&
      (flags & (SYM_FLAGS_VALUE | SYM_FLAGS_EXPORT_VALUE | SYM_FLAGS_ALIAS)) !== 0
    );
  }

  listAppendedNames(this: Pinned<RuntimeScopes>): void {
    if (this.appendedBindings.rows.keys.length === 0) return;
    const words = nextPowerOfTwo(Math.trunc(this.appendedBindings.rows.keys.length / 8) + 1);
    this.appendedNames.resize(words, 0n);
    const iterator: Pinned<Keys<[ScopeId, SemaAtom], [SymbolId, DeclarationKindsDeclaration], [SymbolId, DeclarationKindsDeclaration]>> =
      new Keys<[ScopeId, SemaAtom], [SymbolId, DeclarationKindsDeclaration], [SymbolId, DeclarationKindsDeclaration]>(
        this.appendedBindings.iter<[SymbolId, DeclarationKindsDeclaration], [SymbolId, DeclarationKindsDeclaration]>(),
      );
    for (let next: [ScopeId, SemaAtom] | null = iterator.next(); next !== null; next = iterator.next()) {
      const name = next[1];
      const [word, bit] = bitOfNestedName(words, name);
      this.appendedNames.room[word] |= bit;
    }
  }

  static default(): RuntimeScopes {
    "use inline";
    return new RuntimeScopes(
      /* appendedBindings */ HashMap.default2(OfBindScopeIdAndAtomAtom),
      /* appendedNames */ new Vec<u64>(),
      /* hoistedRequires */ new Vec<[u32, u32]>(),
      /* hiddenSymbols */ new Vec<u64>(),
      /* bodyVariables */ new Vec<[u32, u32]>(),
      /* strictScopes */ new Vec<u64>(),
    );
  }
}
