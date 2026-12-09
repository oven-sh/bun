"use on demand";
"use among threads";
import { type SemaAtom, require } from "../../sema/atom.ts";
import { type BoundInInArena, type Decl, DeclKind, type SymbolId } from "../../sema/bind/index.ts";
import { BindingInitializerKind, BindingStability, BindingTag, CommonJsVariable, equalsBinding } from "../../sema/bind/runtime.ts";
import type { Decisions } from "../../sema/fold.ts";
import { type ExprId, ExprKindTag } from "../../sema/hir.ts";
import { MemberKeyKind, fileInMemberKey, fileInSkipTypeAssertions, getValueOfMemberKey } from "../../sema/hir/expr-flags.ts";
import { findResultExpression, isMadeRequire } from "../../sema/import-sites/made-requires.ts";
import { type FileInInArena, NodeDataKind } from "../../sema/node.ts";

const MAX_ALIAS_STEPS: usize = 8;

export const enum LoaderAliasKind {
  Local,
  Import,
}
export type LoaderAlias = { readonly kind: LoaderAliasKind.Local } | { readonly kind: LoaderAliasKind.Import; readonly value: SymbolId };

function isUnmodifiedRequire(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, decisions: Pinned<Decisions>, e: ExprId): boolean {
  const kind = hir.exprs[e].kind;
  return (
    kind.kind === ExprKindTag.Ident &&
    equalsBinding(bound.binding(e), { kind: BindingTag.CommonJs, value: CommonJsVariable.Require }) &&
    decisions.isTruthyWithoutEffects(e)
  );
}

function isUnmodifiedImportMetaRequire(hir: Pinned<FileInInArena>, bound: Pinned<BoundInInArena>, e: ExprId): boolean {
  const key = fileInMemberKey(hir, e);
  let holds: boolean = false;
  if (key !== null && key[1].kind === MemberKeyKind.Name) {
    const object = key[0];
    const name = getValueOfMemberKey(key[1]);
    if (name === require && hir.exprs[fileInSkipTypeAssertions(hir, object)].kind.kind === ExprKindTag.ImportMeta) holds = true;
  }
  return holds && !bound.importMetaMayBeModified();
}

export function resolveLoaderAlias(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  decisions: Pinned<Decisions>,
  e: ExprId,
): LoaderAlias | null {
  let e2: ExprId = fileInSkipTypeAssertions(hir, e);
  for (let i = 0; i < MAX_ALIAS_STEPS; i++) {
    if (isUnmodifiedRequire(hir, bound, decisions, e2) || isUnmodifiedImportMetaRequire(hir, bound, e2)) {
      return { kind: LoaderAliasKind.Local };
    }
    const kind = hir.exprs[e2].kind;
    let next: ExprId;
    if (kind.kind === ExprKindTag.Ident) {
      const binding = bound.binding(e2);
      if (binding.kind !== BindingTag.Symbol) return null;
      const symbol = binding.value;
      const bindingStability = bound.bindingStability(symbol);
      const isStable = bindingStability === BindingStability.Stable || bindingStability === BindingStability.Linked;
      if (!isStable || bound.dynamicLookupScope({ kind: NodeDataKind.Expr, value: e2 }) !== null) return null;
      const bindingInitializer = bound.bindingInitializer(hir, symbol);
      if (bindingInitializer.kind === BindingInitializerKind.Expression) {
        next = bindingInitializer.value;
      } else {
        if (bindingInitializer.kind === BindingInitializerKind.Import) return { kind: LoaderAliasKind.Import, value: symbol };
        return null;
      }
    } else {
      if (kind.kind === ExprKindTag.Call && isMadeRequire(hir, bound, e2)) return { kind: LoaderAliasKind.Local };
      const resultExpression = findResultExpression(hir, decisions, e2);
      if (resultExpression === null) return null;
      next = resultExpression;
    }
    e2 = fileInSkipTypeAssertions(hir, next);
  }
  return null;
}

export function resolveExportedLoaderAlias(
  hir: Pinned<FileInInArena>,
  bound: Pinned<BoundInInArena>,
  decisions: Pinned<Decisions>,
  exportName: SemaAtom,
): LoaderAlias | null {
  const export_ = bound.lookup(bound.symbol(bound.fileSymbol).exports, exportName);
  if (export_ === null) return null;
  const all = bound.symbol(export_).decls;
  let local: u32 | null = null;
  for (const item of all) {
    const f = (given: Decl): SymbolId | null => {
      if (given.kind === DeclKind.ExportSpec) {
        const specifier = given.value;
        const exportSpec = hir.exportSpecs[specifier];
        const statement = hir.exports[exportSpec.export_];
        if (exportSpec.typeOnly || statement.typeOnly || statement.hasModuleSpecifier) return null;
        const exportedBinding = bound.exportedBinding(specifier);
        if (exportedBinding.kind === BindingTag.Symbol) return exportedBinding.value;
        return null;
      }
      if (given.kind === DeclKind.Var) return bound.declaredSymbol(given);
      return null;
    };
    const symbolId = f(item);
    if (symbolId !== null) {
      local = symbolId;
      break;
    }
  }
  if (local === null) return null;
  const bindingStability = bound.bindingStability(local);
  const bindingInitializer = bound.bindingInitializer(hir, local);
  if (bindingStability === BindingStability.Stable && bindingInitializer.kind === BindingInitializerKind.Expression) {
    const source = bindingInitializer.value;
    return resolveLoaderAlias(hir, bound, decisions, source);
  }
  if (bindingStability === BindingStability.Linked && bindingInitializer.kind === BindingInitializerKind.Import) {
    return { kind: LoaderAliasKind.Import, value: local };
  }
  return null;
}
