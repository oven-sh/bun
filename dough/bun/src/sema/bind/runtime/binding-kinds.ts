"use on demand";
"use among threads";
import { type BoundInGrowable, ClassOwnerKind, type Decl, DeclKind, GrowingDeclsKind, SYMBOL_ID_NONE, type SymbolId } from "../index.ts";
import { BindingKind, bindingKindCmp } from "../runtime.ts";
import { hasBit } from "./bits.ts";
import { DeclarationKind, declarationKind, variableDeclaration } from "./declaration-kinds.ts";
import { FnKind, type PatId, type StmtId, StmtKindTag, VarKind } from "../../hir.ts";
import type { FileInInArena } from "../../node.ts";

const TYPESCRIPT_BINDING_KIND_TABLE: Inline<Lasting<BindingKind[]>, 30> = [
  0, 0, 0, 0, 5, 5, 2, 5, 2, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 0, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5,
];

export function recordBindingKind(bound: BoundInGrowable, symbol: SymbolId, kind: BindingKind): void {
  "use inline";
  const tables = bound.runtime.tables;
  const other = tables!.declarations.bindingKinds.room[symbol];
  tables!.declarations.bindingKinds.room[symbol] = bindingKindCmp(kind, other) < 0 ? other : kind;
}

export function recordDeclaredBindingKinds(hir: Pinned<FileInInArena>, bound: BoundInGrowable): void {
  const end = bound.runtime.tables!.firstAppendedSymbol;
  for (let index = 0; index < end; index++) {
    const kind = declaredBindingKind(hir, bound, index);
    recordBindingKind(bound, index, kind);
    const exported = bound.exportedValue(index);
    if (exported !== index) {
      const kind = declaredBindingKindOf(hir, bound, index, exported);
      recordBindingKind(bound, exported, kind);
    }
  }
}

export function variableBindingKind(hir: Pinned<FileInInArena>, bound: BoundInGrowable, pat: PatId): BindingKind {
  const declaration = variableDeclaration(bound, pat);
  const varKind = declaration !== null ? bound.variableKind(hir, declaration) : null;
  if (varKind === null) return BindingKind.NoBinding;
  if (varKind !== null && varKind === VarKind.Var) return BindingKind.Var;
  if (varKind !== null && varKind === VarKind.Let) return BindingKind.Let;
  return BindingKind.Const;
}

function declaredBindingKind(hir: Pinned<FileInInArena>, bound: BoundInGrowable, symbol: SymbolId): BindingKind {
  return declaredBindingKindOf(hir, bound, symbol, symbol);
}

function declaredBindingKindOf(hir: Pinned<FileInInArena>, bound: BoundInGrowable, listing: SymbolId, binding: SymbolId): BindingKind {
  if (hasBit(bound.runtime.tables!.declarations.valuelessSymbols.all(), binding)) return BindingKind.NoBinding;
  let highest = BindingKind.NoBinding;
  const decls = bound.symbols.room[listing].decls;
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
    const kind = declarationBindingKind(hir, bound, decl);
    if (bindingKindCmp(kind, highest) > 0 && runtimeSymbol(bound, decl) === binding) highest = kind;
  }
  return highest;
}

export function declarationBindingKind(hir: Pinned<FileInInArena>, bound: BoundInGrowable, decl: Decl): BindingKind {
  switch (declarationKind(hir, bound, decl)) {
    case DeclarationKind.Var:
      return BindingKind.Var;
    case DeclarationKind.Parameter:
      return BindingKind.Parameter;
    case DeclarationKind.TopLevelFunction:
    case DeclarationKind.BlockFunction:
      return BindingKind.Function;
    case DeclarationKind.Lexical:
      return lexicalBindingKind(hir, bound, decl);
    case DeclarationKind.Import:
      return BindingKind.Import;
    case DeclarationKind.SimpleCatchParameter:
      return BindingKind.SimpleCatchParameter;
    case DeclarationKind.Enum:
    case DeclarationKind.Namespace:
    case DeclarationKind.ImportEquals:
      return typescriptBindingKind(decl);
    case DeclarationKind.ImplicitBlockFunction:
    case DeclarationKind.BlockScopedRequire:
      return BindingKind.NoBinding;
    default:
      return exportedBindingKind(hir, decl);
  }
}

function lexicalBindingKind(hir: Pinned<FileInInArena>, bound: BoundInGrowable, decl: Decl): BindingKind {
  let pat: PatId;
  switch (decl.kind) {
    case DeclKind.Var:
      pat = decl.value;
      break;
    case DeclKind.Param:
      pat = decl.value;
      break;
    case DeclKind.Require:
      pat = decl.value;
      break;
    case DeclKind.Fn: {
      const f = decl.value;
      const kind = hir.fns[f].kind;
      if (kind === FnKind.Expr) return BindingKind.FunctionName;
      if (kind === FnKind.Decl) return BindingKind.Function;
      return BindingKind.NoBinding;
    }
    case DeclKind.Class: {
      const c = decl.value;
      if (bound.classOwner.room[c].kind === ClassOwnerKind.Stmt) return BindingKind.Class;
      return BindingKind.NoBinding;
    }
    default:
      return BindingKind.NoBinding;
  }
  return variableBindingKind(hir, bound, pat);
}

function typescriptBindingKind(decl: Decl): BindingKind {
  return TYPESCRIPT_BINDING_KIND_TABLE[decl.kind];
}

function isDefaultExport(hir: Pinned<FileInInArena>, statement: StmtId): boolean {
  "use inline";
  if (hir.stmts[statement].kind.kind === StmtKindTag.ExportDefault) return true;
  return false;
}

function exportedBindingKind(hir: Pinned<FileInInArena>, decl: Decl): BindingKind {
  if (decl.kind === DeclKind.EnumMember) return BindingKind.Const;
  if (decl.kind === DeclKind.ExportExpr) {
    const statement = decl.value;
    if (isDefaultExport(hir, statement)) return BindingKind.Let;
  }
  return BindingKind.NoBinding;
}

function runtimeSymbol(bound: BoundInGrowable, decl: Decl): SymbolId {
  "use inline";
  if (decl.kind === DeclKind.EnumMember) {
    const member = decl.value;
    return bound.enumMemberSymbol.room[member];
  }
  const symbol = bound.declaredBindingSymbol(decl);
  return symbol ?? SYMBOL_ID_NONE;
}
