import { isSame } from "../rust/bytes.ts";
import type { Bytes } from "../rust/bytes.ts";
import { BytesMap } from "../rust/maps.ts";
import { Expr } from "./ast-expr.ts";
import { CLAUSE_ITEM_DEFAULT_ALIAS } from "./ast-nodes.ts";

export const enum ReplaceableExportKind {
  Delete,
  Replace,
  /**
   * Owns the name bytes (constructed from an owned slice in
   * `JSTranspiler`; the parser copies into its bump arena when consuming).
   */
  Inject,
}
export type ReplaceableExport =
  | { readonly kind: ReplaceableExportKind.Delete }
  | { readonly kind: ReplaceableExportKind.Replace; readonly value: Expr }
  | { readonly kind: ReplaceableExportKind.Inject; readonly name: Bytes; readonly value: Expr };

export function replaceableExportIsReplace(replaceableExport: ReplaceableExport): boolean {
  "use inline";
  if (replaceableExport.kind === ReplaceableExportKind.Replace) return true;
  return false;
}

export function replaceableExportMapDefault(): ReplaceableExportMap {
  return new BytesMap<ReplaceableExport>();
}

export function replaceableExportInjectsDefault(replaceableExport: ReplaceableExport): boolean {
  "use inline";
  if (replaceableExport.kind === ReplaceableExportKind.Inject && isSame(replaceableExport.name, CLAUSE_ITEM_DEFAULT_ALIAS)) return true;
  return false;
}

/**
 * Newtype (not a bare alias) so we can hang `get_ptr` (which borrows
 * immutably) and expose a `.entries` accessor that satisfies the
 * `replace_exports.entries.len` shape used by `visitStmt`.
 */
export type ReplaceableExportMap = BytesMap<ReplaceableExport>;

export function replaceableExportMapCount(replaceableExportMap: ReplaceableExportMap): usize {
  "use inline";
  return replaceableExportMap.size;
}

/**
 * Immutable lookup (`&V`); `get_ptr_mut` is the `&mut V` form. Call
 * sites in the visitor only read through it.
 */
export function replaceableExportMapGetPtr(replaceableExportMap: ReplaceableExportMap, key: Uint8Array): ReplaceableExport | null {
  "use inline";
  return replaceableExportMap.get(key);
}

export function replaceableExportMapContains(replaceableExportMap: ReplaceableExportMap, key: Uint8Array): boolean {
  "use inline";
  return replaceableExportMap.has(key);
}
