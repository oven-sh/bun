//! Structural identity of HIR: a hash to bucket candidates and an equality
//! to confirm them, both blind to spans, `HirId`s and binding names, both
//! reading paths by what they resolve to. Thin over
//! `clippy_utils::hir_utils`; what lives here is the pairing of local
//! bindings across two expressions, which `SpanlessEq` leaves to its caller
//! (a `Res::Local` on the left equals one on the right when the two are
//! pre-mapped or identical), and never `deny_side_effects`, since that makes
//! every method call unequal to itself.
//!
//! Hash where typeck results exist (`check_expr`); the equality works from
//! `check_crate_post`, where the context has no enclosing body, by fetching
//! each side's typeck results itself.

use clippy_utils::{SpanlessEq, SpanlessHash};
use rustc_hir::def::Res;
use rustc_hir::def_id::LocalDefId;
use rustc_hir::intravisit::{Visitor, walk_expr, walk_pat};
use rustc_hir::{Expr, ExprKind, HirId, HirIdSet, Pat, PatKind, QPath};
use rustc_lint::LateContext;
use rustc_span::SyntaxContext;

/// Structural hash of one expression, for bucketing across bodies. Every
/// local hashes alike, so which binding an arm reads never separates two
/// buckets; `exprs_equal` decides that.
pub(crate) fn expr_hash(cx: &LateContext<'_>, e: &Expr<'_>) -> u64 {
    let mut h = SpanlessHash::new(cx).paths_by_resolution();
    h.hash_expr(e);
    h.finish()
}

/// The locals `e` reads but does not bind, in order of first use.
fn free_locals(e: &Expr<'_>) -> Vec<HirId> {
    struct V {
        bound: HirIdSet,
        free: Vec<HirId>,
    }
    impl<'tcx> Visitor<'tcx> for V {
        fn visit_pat(&mut self, p: &'tcx Pat<'tcx>) {
            if let PatKind::Binding(_, id, ..) = p.kind {
                self.bound.insert(id);
            }
            walk_pat(self, p);
        }
        fn visit_expr(&mut self, e: &'tcx Expr<'tcx>) {
            if let ExprKind::Path(QPath::Resolved(None, path)) = e.kind
                && let Res::Local(id) = path.res
                && !self.bound.contains(&id)
                && !self.free.contains(&id)
            {
                self.free.push(id);
            }
            walk_expr(self, e);
        }
    }
    let mut v = V {
        bound: HirIdSet::default(),
        free: Vec::new(),
    };
    v.visit_expr(e);
    v.free
}

/// Two expressions (each given with its body owner, which may be the same)
/// are the same computation up to renaming: the locals each reads from
/// outside itself are paired in order of first use and must have the same
/// type in their own body, and under that pairing the two are structurally
/// equal. When both come from one body a local read by both sides can only
/// pair with itself: `SpanlessEq` accepts an identical local regardless of
/// the pairing, so any other pairing of it would not be a renaming.
pub(crate) fn exprs_equal(
    cx: &LateContext<'_>,
    (l_owner, l): (LocalDefId, &Expr<'_>),
    (r_owner, r): (LocalDefId, &Expr<'_>),
) -> bool {
    let (lf, rf) = (free_locals(l), free_locals(r));
    if lf.len() != rf.len()
        || lf
            .iter()
            .zip(&rf)
            .any(|(a, b)| a != b && (rf.contains(a) || lf.contains(b)))
    {
        return false;
    }
    let (lt, rt) = (cx.tcx.typeck(l_owner), cx.tcx.typeck(r_owner));
    let erased = |ty| cx.tcx.erase_and_anonymize_regions(ty);
    for (&a, &b) in lf.iter().zip(&rf) {
        match (lt.node_type_opt(a), rt.node_type_opt(b)) {
            (Some(ta), Some(tb)) if erased(ta) == erased(tb) => {}
            _ => return false,
        }
    }
    let mut eq = SpanlessEq::new(cx).paths_by_resolution();
    let mut ie = eq.inter_expr(SyntaxContext::root());
    ie.locals.extend(lf.into_iter().zip(rf));
    ie.eq_expr(l, r)
}
