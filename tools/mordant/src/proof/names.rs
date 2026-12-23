//! Rejects text in attributes and specifications that means something other than it appears to.

use std::collections::HashSet;

use rustc_hir::def::Res;
use rustc_hir::def_id::{DefId, LocalDefId};
use rustc_hir::intravisit::{Visitor, walk_expr, walk_pat, walk_path, walk_stmt};
use rustc_hir::{Expr, ExprKind, HirId, Node, Pat, PatKind, Path, Stmt, StmtKind};
use rustc_middle::hir::nested_filter::OnlyBodies;
use rustc_middle::ty::{self, Ty, TyCtxt};
use rustc_span::{Ident, Span, Symbol};

use super::lower::origin;

pub(super) fn check_names(tcx: TyCtxt<'_>) {
    for owner in tcx.hir_body_owners() {
        let is_clause = is_clause(tcx, owner);
        if !is_clause
            && (tcx.is_closure_like(owner.into()) || origin::in_normal_build(tcx, owner.into()))
        {
            continue;
        }
        let body = tcx.hir_body_owned_by(owner);
        let mut names = Names {
            tcx,
            owner,
            parameters: Vec::new(),
            bound: Vec::new(),
            used: HashSet::new(),
            locals: Vec::new(),
        };
        for it in body.params.iter().filter(|_| is_clause) {
            (it.pat).each_binding(|_, _, _, name| names.parameters.push(name.name));
        }
        names.visit_expr(body.value);
        if is_clause {
            check_saved_at_entry(tcx, owner);
        }
        // Normal builds don't lint proof modules. In attributes, rustc's own lint covers this.
        for (id, name) in names.bound.iter().filter(|_| !is_clause) {
            if !names.used.contains(id) && !name.as_str().starts_with('_') {
                let message = format!("this pattern matches any value, and `{name}` is unused");
                tcx.dcx().span_err(name.span, message);
            }
        }
    }
}

/// `old(e)` in a body moves `e` to the start, where a name can mean something else.
fn check_saved_at_entry(tcx: TyCtxt<'_>, clause: LocalDefId) {
    let around = |id| tcx.hir_parent_iter(id).map(|it| it.1);
    let is_old = |it| matches!(it, Node::LetStmt(it) if it.pat.simple_ident().is_some_and(|it| it.as_str().starts_with("__old_")));
    let own = tcx.local_def_id_to_hir_id(clause);
    if !around(own).any(is_old) {
        return;
    }
    let in_clause = |it| matches!(it, Node::Expr(&Expr { kind: ExprKind::Closure(it), .. }) if is_clause(tcx, it.def_id));
    let all = tcx.upvars_mentioned(clause).into_iter().flatten();
    for (&used, it) in all.clone() {
        let is_again = |(local_id, _)| {
            let other = HirId { local_id, ..used };
            let binder = around(other).find(|it| !matches!(it, Node::Pat(_) | Node::PatField(_)));
            other != used
                && tcx.hir_name(other) == tcx.hir_name(used)
                // After `let mut n = n`, `old(n)` is still clear.
                && (all.clone().count() > 1 || around(other).any(in_clause))
                && !(matches!(binder, Some(Node::Param(_)))
                    && is_clause(tcx, tcx.hir_enclosing_body_owner(other)))
        };
        if tcx.typeck(clause).pat_binding_modes().items().any(is_again) {
            let message = "this is the parameter, but the function binds the name again";
            tcx.dcx().span_err(it.span, message);
        }
    }
}

fn is_clause(tcx: TyCtxt<'_>, owner: LocalDefId) -> bool {
    match tcx.hir_node_by_def_id(owner) {
        // Not `def_span`, which a closure that ends in `old(..)` takes from the attribute.
        Node::Expr(&Expr {
            kind: ExprKind::Closure(it),
            ..
        }) => origin::is_from_attribute(tcx, it.fn_decl_span),
        _ => origin::is_invariant(tcx, owner.into()),
    }
}

struct Names<'tcx> {
    tcx: TyCtxt<'tcx>,
    owner: LocalDefId,
    parameters: Vec<Symbol>,
    bound: Vec<(HirId, Ident)>,
    used: HashSet<HirId>,
    /// Each use of a variable.
    locals: Vec<(HirId, Span)>,
}

impl<'tcx> Names<'tcx> {
    fn type_of(&self, id: HirId) -> Ty<'tcx> {
        (self.tcx.typeck(self.tcx.hir_enclosing_body_owner(id))).node_type(id)
    }

    fn is_ghost(&self, def: DefId, name: &str) -> bool {
        origin::is_ghost(self.tcx, def.krate) && self.tcx.item_name(def).as_str() == name
    }

    /// Only parameters have a value at entry. A number can select a part of one.
    fn visit_old(&mut self, expr: &'tcx Expr<'tcx>) {
        let (bound, first) = (self.bound.len(), self.locals.len());
        walk_expr(self, expr);
        let is_in = |all: &[(HirId, Ident)], id| all.iter().any(|it| it.0 == id);
        let used = &self.locals[first..];
        let has_parameter = used.iter().any(|it| !is_in(&self.bound, it.0));
        for &(id, at) in used.iter().filter(|it| is_in(&self.bound[..bound], it.0)) {
            let of = self.type_of(id);
            let is_int = (of.ty_adt_def()).is_some_and(|it| self.is_ghost(it.did(), "Int"));
            if !has_parameter || !is_int && !of.is_integral() {
                let message = "this is bound outside `old(..)`, which doesn't affect it. Put `old(..)` around a parameter";
                self.tcx.dcx().span_err(at, message);
            }
        }
    }
}

impl<'tcx> Visitor<'tcx> for Names<'tcx> {
    type NestedFilter = OnlyBodies;

    fn maybe_tcx(&mut self) -> TyCtxt<'tcx> {
        self.tcx
    }

    fn visit_expr(&mut self, expr: &'tcx Expr<'tcx>) {
        if let ExprKind::Closure(closure) = expr.kind
            && is_clause(self.tcx, closure.def_id)
        {
            let captured = self.tcx.upvars_mentioned(closure.def_id);
            self.used
                .extend(captured.into_iter().flat_map(|it| it.keys()));
        } else if let ExprKind::Call(callee, _) = expr.kind
            && let &ty::FnDef(def, _) = self.type_of(callee.hir_id).kind()
            && self.is_ghost(def, "__now")
        {
            self.visit_old(expr);
        } else {
            walk_expr(self, expr);
        }
    }

    fn visit_stmt(&mut self, stmt: &'tcx Stmt<'tcx>) {
        if let StmtKind::Semi(expr) = stmt.kind
            && let of = self.type_of(expr.hir_id)
            && !of.is_unit()
            && !of.is_never()
        {
            let message = "this value is unused, so nothing is proved about it. Use `assert!`";
            self.tcx.dcx().span_err(expr.span, message);
        }
        walk_stmt(self, stmt);
    }

    fn visit_pat(&mut self, pat: &'tcx Pat<'tcx>) {
        if let PatKind::Binding(_, id, name, _) = pat.kind {
            self.bound.push((id, name));
            let why = if self.parameters.contains(&name.name) {
                "shadows the parameter"
            } else if name.as_str().starts_with(char::is_uppercase) {
                "isn't a constant or variant in scope"
            } else {
                return walk_pat(self, pat);
            };
            let message = format!("this pattern matches any value, because `{name}` {why}");
            self.tcx.dcx().span_err(name.span, message);
        }
        walk_pat(self, pat);
    }

    fn visit_path(&mut self, path: &Path<'tcx>, _: HirId) {
        let tcx = self.tcx;
        let is_ours = |it: Option<_>| it.is_some_and(|it| origin::is_ghost(tcx, it));
        if let Res::Local(id) = path.res {
            self.used.insert(id);
            self.locals.push((id, path.span));
        } else if let [word] = path.segments
            && is_ours(path.res.opt_def_id().map(|it| it.krate))
        {
            let module = tcx.parent_module_from_def_id(self.owner);
            let mut items = tcx.module_children_local(module.into()).iter();
            if items.any(|it| {
                it.ident.name == word.ident.name
                    && it.res.ns() == path.res.ns()
                    && !is_ours(it.res.opt_def_id().map(|it| it.krate))
            }) {
                let message = "this name is ambiguous, because the module defines it too";
                tcx.dcx().span_err(path.span, message);
            }
        }
        walk_path(self, path);
    }
}
