use super::{EsmSyntax, ModuleFormat, find_marked_format};
use crate::file_analysis::has_written_top_level_await;
use crate::hir::{Expr, ExprFlags, ExprId, ExprKind, File, StmtId, StmtKind};

pub(crate) fn statement_esm_syntax(hir: &File<'_>, stmt: StmtId) -> EsmSyntax {
    if hir.is_export_declaration(stmt) {
        return EsmSyntax::ExportOrTopLevelAwait;
    }
    let is_import = matches!(hir[stmt].kind, StmtKind::Import(_));
    if !is_import || hir.is_in_jsdoc(hir[stmt].start) {
        return EsmSyntax::None;
    }
    EsmSyntax::ImportOrImportMeta
}

pub(crate) fn file_esm_syntax(hir: &File<'_>) -> EsmSyntax {
    if find_marked_format(&hir.text) == Some(ModuleFormat::Esm) || has_written_top_level_await(hir)
    {
        return EsmSyntax::ExportOrTopLevelAwait;
    }
    let statements = hir
        .ids(hir.body)
        .map(|stmt| statement_esm_syntax(hir, stmt));
    let strongest = statements.max().unwrap_or(EsmSyntax::None);
    let is_import_meta = |(id, expr): (u32, &Expr)| {
        matches!(expr.kind, ExprKind::ImportMeta)
            && !(hir.expr_flags(ExprId(id))).contains(ExprFlags::WRITTEN_FOR_DEFINE)
            && !hir.is_in_jsdoc(expr.pos)
    };
    if strongest == EsmSyntax::None && (0..).zip(hir.exprs.iter()).any(is_import_meta) {
        return EsmSyntax::ImportOrImportMeta;
    }
    strongest
}
