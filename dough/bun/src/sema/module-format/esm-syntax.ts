"use on demand";
"use among threads";
import { cowDeref_U8s } from "../../model/alloc/borrow.ts";
import { hasWrittenTopLevelAwait } from "../file-analysis/top-level-await.ts";
import { ExprKindTag, type StmtId, StmtKindTag, fileInIsExportDeclaration_InArena, fileInIsInJsdoc, stmtIdFrom } from "../hir.ts";
import { EsmSyntax, ModuleFormat, esmSyntaxCmp } from "../module-format.ts";
import { findMarkedFormat } from "./decide.ts";
import type { FileInInArena } from "../node.ts";

export function statementEsmSyntax(hir: Pinned<FileInInArena>, stmt: StmtId): EsmSyntax {
  if (fileInIsExportDeclaration_InArena(hir, stmt)) return EsmSyntax.ExportOrTopLevelAwait;
  const isImport = hir.stmts[stmt].kind.kind === StmtKindTag.Import;
  if (!isImport || fileInIsInJsdoc(hir, hir.stmts[stmt].start)) return EsmSyntax.None;
  return EsmSyntax.ImportOrImportMeta;
}

export function fileEsmSyntax(hir: Pinned<FileInInArena>): EsmSyntax {
  if (findMarkedFormat(cowDeref_U8s(hir.text)) === ModuleFormat.Esm || hasWrittenTopLevelAwait(hir)) return EsmSyntax.ExportOrTopLevelAwait;
  const range = hir.body.range();
  const all = hir.ids;
  const [from, to] = range;
  let best: EsmSyntax | null = null;
  let top: EsmSyntax | null = null;
  for (let i = from; i < to; i++) {
    const esmSyntax = statementEsmSyntax(hir, stmtIdFrom(all[i]));
    if (top === null || esmSyntaxCmp(esmSyntax, top) >= 0) {
      best = esmSyntax;
      top = esmSyntax;
    }
  }
  const strongest = best ?? EsmSyntax.None;
  let holds = strongest === EsmSyntax.None;
  if (holds) {
    holds = hir.exprs.some(x => {
      return x.kind.kind === ExprKindTag.ImportMeta;
    });
  }
  if (holds) return EsmSyntax.ImportOrImportMeta;
  return strongest;
}
