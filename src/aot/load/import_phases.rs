use bun_sema::hir::{ExprId, ExprKind, File, ImportPhase, NodeData};

use crate::diagnostic_codes::Code;
use crate::diagnostics::{FileDiagnostic, range_of_node};

const SOURCE_STATEMENT: &[u8] = b"an \"import source\" statement";
const SOURCE_CALL: &[u8] = b"import.source()";
const DEFERRED_CALL: &[u8] = b"import.defer()";

/// The IR has no request of the source phase, and its dynamic import has no phase.
pub(crate) fn refuse_import_phases(hir: &File<'_>) -> Vec<FileDiagnostic> {
    let statements = hir.imports.iter();
    let statements = statements.filter(|import| import.phase == ImportPhase::Source);
    let statements = statements.map(|import| (NodeData::Stmt(import.stmt), SOURCE_STATEMENT));
    let expressions = (0..).map(ExprId).zip(hir.exprs.iter());
    let calls = expressions.filter_map(|(call, expression)| {
        let form = match expression.kind {
            ExprKind::ImportCall { phase, .. } => match phase {
                ImportPhase::Evaluation => return None,
                ImportPhase::Defer => DEFERRED_CALL,
                ImportPhase::Source => SOURCE_CALL,
            },
            _ => return None,
        };
        Some((NodeData::Expr(call), form))
    });
    let refuse = |(node, form): (NodeData, &[u8])| {
        let range = range_of_node(hir, node);
        FileDiagnostic::new(Code::ImportPhaseNotSupported, range, &[form])
    };
    statements.chain(calls).map(refuse).collect()
}
