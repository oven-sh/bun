//! Rejects text in attributes and specifications that means something other than it appears to.

use std::collections::HashSet;

use rustc_ast::LitKind;
use rustc_hir::def::Res;
use rustc_hir::def_id::LocalDefId;
use rustc_hir::intravisit::{Visitor, walk_expr, walk_pat, walk_path, walk_stmt};
use rustc_hir::{
    Expr, ExprKind, HirId, LetExpr, LetStmt, Lit, Node, Param, Pat, PatKind, Path, Stmt, StmtKind,
    UnOp,
};
use rustc_middle::hir::nested_filter::OnlyBodies;
use rustc_middle::ty::{self, Ty, TyCtxt, TypeVisitableExt};
use rustc_span::Ident;

use super::lower::{may_contain_cell_or_mut_ref, origin};
use super::rejection::{Rejection, refuse};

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
            is_clause,
            bound: Vec::new(),
            used: HashSet::new(),
            locals: Vec::new(),
            timeless: HashSet::new(),
        };
        if is_clause {
            names.add_timeless_parameters(body.params);
            check_saved_at_entry(tcx, owner);
            check_hoisted(tcx, owner);
        }
        names.visit_expr(body.value);
        for (id, name) in &names.bound {
            if !names.used.contains(id) && !name.as_str().starts_with('_') {
                refuse(tcx, name.span, Rejection::UnusedBinding(*name));
            }
        }
    }
}

fn is_saved_at_entry(tcx: TyCtxt<'_>, id: HirId) -> bool {
    let is_old = |it: &LetStmt<'_>| {
        (it.pat.simple_ident()).is_some_and(|it| it.as_str().starts_with("__old_"))
    };
    (tcx.hir_parent_iter(id)).any(|it| matches!(it.1, Node::LetStmt(it) if is_old(it)))
}

/// `old(e)` in a body moves `e` to the start, where a name can mean something else.
fn check_saved_at_entry(tcx: TyCtxt<'_>, clause: LocalDefId) {
    let around = |id| tcx.hir_parent_iter(id).map(|it| it.1);
    if !is_saved_at_entry(tcx, tcx.local_def_id_to_hir_id(clause)) {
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
            refuse(tcx, it.span, Rejection::ReboundParameter);
        }
    }
}

/// `old(e)` and `iterations()` in a body become variables that are declared further out.
fn check_hoisted(tcx: TyCtxt<'_>, clause: LocalDefId) {
    let is_item = |it: &Stmt<'_>| matches!(it.kind, StmtKind::Item(_));
    for (&used, it) in tcx.upvars_mentioned(clause).into_iter().flatten() {
        let declared = tcx.hir_get_enclosing_scope(used);
        let around = tcx.hir_parent_iter(tcx.local_def_id_to_hir_id(clause));
        let name = tcx.hir_name(used);
        let why = around
            .take_while(|it| Some(it.0) != declared)
            .find_map(|it| match it.1 {
                Node::Block(block) if name.as_str().starts_with("__old_") => {
                    (block.stmts.iter().any(is_item)).then_some(Rejection::OldBesideItems)
                }
                Node::Expr(expr) if name.as_str() == "__mordant_iterations" => {
                    matches!(expr.kind, ExprKind::Loop(..) | ExprKind::Closure(_))
                        .then_some(Rejection::IterationsOfOuterLoop)
                }
                _ => None,
            });
        if let Some(why) = why {
            refuse(tcx, it.span, why);
        }
    }
}

fn is_inside(tcx: TyCtxt<'_>, id: HirId, outer: HirId) -> bool {
    id == outer || tcx.hir_parent_id_iter(id).any(|it| it == outer)
}

/// What the pattern belongs to, and what is around that.
fn around_pattern(tcx: TyCtxt<'_>, id: HirId) -> impl Iterator<Item = (HirId, Node<'_>)> {
    (tcx.hir_parent_iter(id)).skip_while(|it| matches!(it.1, Node::Pat(_) | Node::PatField(_)))
}

/// Whether another variable with this name is in scope, or may be where the pattern was written.
fn shadows(tcx: TyCtxt<'_>, pat: HirId, variable: HirId, name: Ident) -> bool {
    let body = tcx.hir_enclosing_body_owner(pat);
    let scopes = tcx.region_scope_tree(body);
    let is_moved = is_saved_at_entry(tcx, pat);
    let is_hidden = |(local_id, _)| {
        let other = HirId { local_id, ..pat };
        let Node::Pat(it) = tcx.hir_node(other) else {
            return false;
        };
        let both = Option::zip(scopes.var_scope(pat.local_id), scopes.var_scope(local_id));
        // The scope of a `let` includes its value, which can't name the variable.
        let is_in_value = |(outer, it)| !matches!(it, Node::Arm(_)) && is_inside(tcx, pat, outer);
        matches!(it.kind, PatKind::Binding(_, id, it, _) if id != variable && it.name == name.name)
            && it.span.desugaring_kind().is_none()
            && (both.is_none_or(|(inner, outer)| scopes.is_subscope_of(inner, outer))
                || is_moved && !is_saved_at_entry(tcx, other))
            && !around_pattern(tcx, other).next().is_some_and(is_in_value)
    };
    tcx.typeck(body).pat_binding_modes().items().any(is_hidden)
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
    is_clause: bool,
    bound: Vec<(HirId, Ident)>,
    used: HashSet<HirId>,
    /// Each variable that is used outside `old(..)`, and the use.
    locals: Vec<(HirId, HirId)>,
    /// The variables that mean the same inside `old(..)` and outside.
    timeless: HashSet<HirId>,
}

impl<'tcx> Names<'tcx> {
    fn type_of(&self, id: HirId) -> Ty<'tcx> {
        (self.tcx.typeck(self.tcx.hir_enclosing_body_owner(id))).node_type(id)
    }

    fn calls_ghost(&self, expr: &Expr<'_>, names: &[&str]) -> bool {
        matches!(expr.kind, ExprKind::Call(callee, _)
            if matches!(*self.type_of(callee.hir_id).kind(), ty::FnDef(def, _)
                if origin::is_ghost(self.tcx, def.krate)
                    && names.contains(&self.tcx.item_name(def).as_str())))
    }

    fn add_timeless(&mut self, variable: HirId) {
        if !may_contain_cell_or_mut_ref(self.tcx, self.type_of(variable)) {
            self.timeless.insert(variable);
        }
    }

    /// All but the `&mut` parameters at exit, which are between the parameters and the result.
    fn add_timeless_parameters(&mut self, all: &[Param<'_>]) {
        let function = self.tcx.typeck_root_def_id_local(self.owner);
        let count = self.tcx.hir_body_owned_by(function).params.len();
        let (at_entry, at_exit) = all.split_at(count.min(all.len()));
        // It may lead into one of them.
        let is_owned = |it: &&Param<'_>| !self.type_of(it.pat.hir_id).has_erased_regions();
        for it in at_entry.iter().chain(at_exit.last().filter(is_owned)) {
            it.pat.each_binding(|_, id, _, _| self.add_timeless(id));
        }
    }

    fn has_timeless_value(&self, pat: HirId) -> bool {
        let mut around = around_pattern(self.tcx, pat).map(|it| it.1);
        let value = match (around.next(), around.next(), around.next()) {
            (Some(Node::Param(_)), _, Some(Node::Expr(call))) => {
                return self.calls_ghost(call, &["forall", "exists", "from_fn"]);
            }
            (Some(Node::LetStmt(it)), ..) => it.init,
            (Some(Node::Expr(it)), ..) | (Some(Node::Arm(_)), Some(Node::Expr(it)), _) => {
                match it.kind {
                    ExprKind::Let(&LetExpr { init, .. }) | ExprKind::Match(init, ..) => Some(init),
                    _ => None,
                }
            }
            _ => None,
        };
        value.is_some_and(|value| {
            let is_in = |id| is_inside(self.tcx, id, value.hir_id);
            (self.locals.iter())
                .all(|it| self.timeless.contains(&it.0) || is_in(it.0) || !is_in(it.1))
        })
    }

    fn visit_old(&mut self, expr: &'tcx Expr<'tcx>) {
        let (bound, first) = (self.bound.len(), self.locals.len());
        walk_expr(self, expr);
        for (id, at) in self.locals.drain(first..) {
            if self.bound[..bound].iter().any(|it| it.0 == id) && !self.timeless.contains(&id) {
                refuse(self.tcx, self.tcx.hir_span(at), Rejection::BoundOutsideOld);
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
        } else if self.calls_ghost(expr, &["__now"]) {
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
            refuse(self.tcx, expr.span, Rejection::UnusedValue);
        }
        walk_stmt(self, stmt);
    }

    fn visit_pat(&mut self, pat: &'tcx Pat<'tcx>) {
        if let PatKind::Binding(mode, id, given, _) = pat.kind {
            let name = given.as_str().trim_start_matches("__kept_");
            let name = Ident::from_str_and_span(name, given.span);
            self.bound.push((id, name));
            if self.is_clause && mode.1.is_not() && self.has_timeless_value(pat.hir_id) {
                self.add_timeless(id);
            }
            let why = if self.is_clause && shadows(self.tcx, pat.hir_id, id, given) {
                Rejection::ShadowsVariable(name)
            } else if name.as_str().starts_with(char::is_uppercase) {
                Rejection::UnknownConstant(name)
            } else {
                return walk_pat(self, pat);
            };
            refuse(self.tcx, name.span, why);
        }
        walk_pat(self, pat);
    }

    fn visit_lit(&mut self, id: HirId, literal: Lit, is_negated: bool) {
        let is_negated = is_negated
            || matches!(self.tcx.parent_hir_node(id), Node::Expr(it) if matches!(it.kind, ExprKind::Unary(UnOp::Neg, _)));
        let of = self.type_of(id);
        let fits = match (literal.node, of.kind()) {
            (LitKind::Int(it, _), ty::Uint(_)) => {
                it.get() <= of.primitive_size(self.tcx).unsigned_int_max()
            }
            (LitKind::Int(it, _), ty::Int(_)) => {
                it.get()
                    <= of.primitive_size(self.tcx).signed_int_max() as u128 + u128::from(is_negated)
            }
            (LitKind::Float(it, _), &ty::Float(kind)) => match kind {
                ty::FloatTy::F32 => it.as_str().parse().is_ok_and(f32::is_finite),
                _ => it.as_str().parse().is_ok_and(f64::is_finite),
            },
            _ => true,
        };
        if !fits {
            refuse(self.tcx, literal.span, Rejection::LiteralOutOfRange(of));
        }
    }

    fn visit_path(&mut self, path: &Path<'tcx>, at: HirId) {
        let tcx = self.tcx;
        let is_ours = |it: Option<_>| it.is_some_and(|it| origin::is_ghost(tcx, it));
        if let Res::Local(id) = path.res {
            self.used.insert(id);
            self.locals.push((id, at));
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
                refuse(tcx, path.span, Rejection::AmbiguousName);
            }
        }
        walk_path(self, path);
    }
}
