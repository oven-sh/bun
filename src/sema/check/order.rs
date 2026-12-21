//! The order in which queries are made.
//!
//! Types are computed on demand, and some results depend on earlier queries. For example, a call determines its
//! arguments' contextual types. TypeScript checks a file top-down and defers the bodies of function expressions
//! (`checkNodeDeferred`), so the call that a function is an argument of is always resolved before anything in
//! the function is checked. Here any caller may make any query first. So a top-level query starts by resolving
//! the calls that enclose its subject, outermost first, which makes the result independent of the caller.

use super::root_declaration;
use super::task::slot_of;
use super::{CheckMode, Checker, Query};
use crate::atom::known;
use crate::bind::{Decl, JsDeclarationKind, Parent, PatParent, assignment_declaration_kind};
use crate::hir::{ExprId, ExprKind, ExprTag, FnId, FnKind, PatId, PropId, StmtKind};
use crate::local::Log;
use crate::program::FileId;
use crate::types::TypeId;

impl Checker<'_, '_> {
    /// True if no query is in progress, so the current query is a top-level query.
    #[inline]
    pub(super) fn is_top_level_query(&self) -> bool {
        self.stack.is_empty() && self.contextual.is_empty() && !self.is_asked_before_check()
    }

    /// See `Visits::AfterQuestions`. They're asked in the visit of the first file.
    pub(super) fn ask_before_check(&mut self) {
        #[cfg(feature = "baselines")]
        if let crate::resolve::Visits::AfterQuestions(ask) = self.files().options.visits {
            ask(self);
        }
    }

    /// True while TypeScript's test harness asks about a program that isn't checked yet. Then tsgo starts anywhere too.
    #[inline]
    pub(super) fn is_asked_before_check(&self) -> bool {
        #[cfg(feature = "baselines")]
        return self.questions.are_in_progress();
        #[cfg(not(feature = "baselines"))]
        false
    }

    #[inline]
    /// Returns true if anything may have been computed.
    pub(super) fn prepare_query_for_expr(&mut self, file: FileId, e: ExprId) -> bool {
        // If the expression is rejected, so are the calls around it.
        if !self.is_top_level_query()
            || e.is_none()
            || self.is_passed_over(file, e)
            || self.is_rejected(Query::Expr(file, e))
        {
            return false;
        }
        // Every computation starts with a query, and every query increments `work`.
        let requested = self.work;
        self.prepare_enclosing(file, e);
        self.work != requested
    }

    #[inline]
    pub(super) fn prepare_query_for_fn(&mut self, file: FileId, func: FnId) -> bool {
        let is_from_outside = self.is_top_level_query();
        if is_from_outside {
            self.prepare_fn_unless_prepared_last(file, func);
        }
        is_from_outside
    }

    #[inline]
    fn prepare_fn_unless_prepared_last(&mut self, file: FileId, func: FnId) {
        if self.last_prepared != (file, func) {
            self.prepare_fn(file, func);
        }
    }

    #[inline]
    pub(super) fn prepare_query_for_pat(&mut self, file: FileId, pat: PatId) -> bool {
        if !self.is_top_level_query() {
            return false;
        }
        let bound = self.bound(file);
        let root = root_declaration(bound, pat);
        match root {
            PatParent::Param(p) => {
                self.prepare_fn_unless_prepared_last(file, bound.param_fn[p.idx()]);
            }
            PatParent::Var(d) => {
                let stmt = bound.var_stmt[d.idx()];
                if stmt.is_some() {
                    self.prepare_parent(file, Parent::Stmt(stmt));
                }
            }
            _ => {}
        }
        true
    }
}

/// A task can find the type of a function expression or of an object literal without what the check of that expression has
/// stored. See "An expression is checked before its parts are asked for" in `super::commit`.
impl Checker<'_, '_> {
    /// Call where the task stores in `Program::context_checked`. Unless it writes immediately, `note_checked_in_log` is in time.
    pub(super) fn note_function_checked(&self, file: FileId, func: FnId) {
        if !self.task.has_stopped_writing_immediately() {
            self.p
                .functions_checked_by_any_task
                .insert((file, func), ());
        }
    }

    /// The same for `Program::literal_prop_types`. In a cycle no task writes immediately.
    pub(super) fn note_member_checked(&self, file: FileId, p: PropId) {
        if !self.task.has_stopped_writing_immediately() {
            self.p.members_checked_by_any_task.insert((file, p), ());
        }
    }

    /// Call before `log` is committed, with the entries that are withheld.
    pub(super) fn note_checked_in_log(&self, log: &Log) {
        for &[slot, file, index] in &log.node_keys {
            if slot == const { slot_of("context_checked") } {
                self.p
                    .functions_checked_by_any_task
                    .insert((FileId(file), FnId(index)), ());
            } else if slot == const { slot_of("literal_prop_types") } {
                self.p
                    .members_checked_by_any_task
                    .insert((FileId(file), PropId(index)), ());
            }
        }
    }

    /// `type_of_literal_prop` for a caller that has the type of the literal, and isn't its check.
    #[inline(never)]
    pub(super) fn type_of_checked_literal_prop(&mut self, file: FileId, p: PropId) -> TypeId {
        if let Some(known) = self.p.literal_prop_types.get(&self.task, &(file, p)) {
            return known;
        }
        if self.p.members_checked_by_any_task.get(&(file, p)).is_some() {
            self.repeat_unseen_check(file, Parent::Prop(p));
        }
        self.type_of_literal_prop(file, p)
    }

    /// Call before anything is asked for that the first check of `func` assigns. Returns true if anything may have been computed.
    #[inline(never)]
    pub(super) fn repeat_unseen_check_of_fn(&mut self, file: FileId, func: FnId) -> bool {
        self.p
            .functions_checked_by_any_task
            .get(&(file, func))
            .is_some()
            && self.lacks_context_check(file, func)
            && (self.takes_context(file, func))
                .is_some_and(|e| self.repeat_unseen_check(file, Parent::Expr(e)))
    }

    /// The same for the type of `pat`.
    #[inline(never)]
    pub(super) fn repeat_unseen_check_of_pat(&mut self, file: FileId, pat: PatId) -> bool {
        let bound = self.bound(file);
        let PatParent::Param(p) = root_declaration(bound, pat) else {
            return false;
        };
        (bound.param_fn[p.idx()].some())
            .is_some_and(|func| self.repeat_unseen_check_of_fn(file, func))
    }

    /// Resolves the declaration whose type is inferred from the expression that contains `part`, unless the task has begun to or
    /// sees the result. Returns true if it did.
    #[inline(never)]
    fn repeat_unseen_check(&mut self, file: FileId, part: Parent) -> bool {
        // These ask about the inside of an expression that nothing has checked, on one thread too.
        let starts_anywhere =
            self.is_asked_in_any_order() || self.is_asked_before_check() || self.emits_first();
        if starts_anywhere || !self.task.shares_what_it_stores() {
            return false;
        }
        let Some(query) = self.unresolved_query_around(file, part) else {
            return false;
        };
        if self.is_reached_from_inside(file, part) {
            return false;
        }
        // Whoever made the type has finished `query`. What's in progress here only depends on it.
        let resolution_start = std::mem::replace(&mut self.resolution_start, self.stack.len());
        // `adopted_type_params_of` may be the caller. The types in the body of its function need the real answer.
        let adopting = std::mem::take(&mut self.adopting_type_params);
        let mut enclosing = self.enclosing_fn(file, part);
        while let Some(func) = enclosing {
            if self.takes_context(file, func).is_some() {
                self.repeat_unseen_check_of_fn(file, func);
                break;
            }
            enclosing = self.bound(file).fns[func.idx()].enclosing.some();
        }
        match query {
            Query::Pat(_, pat) => self.type_of_pat(file, pat),
            Query::Symbol(sym) => self.type_of_symbol(sym),
            Query::Return(_, func) => self.return_type_of_fn(file, func),
            Query::BaseConstructor(class) => self.base_constructor_type_of_class(class),
            Query::Expr(_, e) => self.check_expression_cached_ex(file, e, CheckMode::empty()),
            _ => TypeId::UNRESOLVED,
        };
        self.adopting_type_params = adopting;
        self.resolution_start = resolution_start;
        true
    }

    /// True if a function in the expression around `part` declares something for the outside, like `f(x => { exports.a = x })`.
    /// The type of that leads into the function before the expression is checked, on one thread too.
    fn is_reached_from_inside(&mut self, file: FileId, part: Parent) -> bool {
        let hir = self.hir(file);
        if !hir.is_js() {
            return false;
        }
        let (mut around, mut outermost) = (part, ExprId::NONE);
        while let Parent::Expr(_) | Parent::Prop(_) = around {
            if let Parent::Expr(e) = around {
                outermost = e;
            }
            around = self.parent_of_node(file, around);
        }
        let range = self.start_of(file, outermost)..self.end_of_expr(file, outermost);
        let by_kind = self.exprs_by_kind(file);
        let mut all = (by_kind.of(ExprTag::Assign).iter()).chain(by_kind.of(ExprTag::Call));
        all.any(|&e| {
            range.contains(&hir[e].pos)
                && match assignment_declaration_kind(hir, e) {
                    JsDeclarationKind::None => false,
                    JsDeclarationKind::ThisProperty => {
                        self.this_container(file, e) == self.this_container(file, outermost)
                    }
                    _ => true,
                }
                && self.enclosing_fn_of_expr(file, e) != self.enclosing_fn_of_expr(file, outermost)
        })
    }

    /// Returns the query that checks the expression around `part`. `None` if it has a result, or something around `part` is in
    /// progress, or the type of the expression isn't part of any other.
    fn unresolved_query_around(&self, file: FileId, part: Parent) -> Option<Query> {
        let (p, task, files) = (self.p, &self.task, self.files());
        let (hir, bound) = (self.hir(file), self.bound(file));
        let (mut around, mut outermost, mut is_yielded) = (part, ExprId::NONE, false);
        while let Parent::Expr(_) | Parent::Prop(_) = around {
            if self.is_being_checked(file, around) {
                return None;
            }
            if let Parent::Expr(e) = around {
                outermost = e.some()?;
                is_yielded |= matches!(hir[e].kind, ExprKind::Yield { .. });
            }
            around = self.parent_of_node(file, around);
        }
        let of_pat = |pat: PatId| {
            let is_missing = p.pat_types.get(task, &(file, pat)).is_none();
            is_missing.then_some(Query::Pat(file, pat))
        };
        let of_symbol =
            |sym| (p.symbol_types.get(task, &sym).is_none()).then_some(Query::Symbol(sym));
        let of_return = || {
            let func = self.enclosing_fn(file, around)?;
            let is_missing = hir[func].ret.is_none()
                && !matches!(hir[func].kind, FnKind::Constructor | FnKind::Setter)
                && p.fn_return_types.get(task, &(file, func)).is_none();
            is_missing.then_some(Query::Return(file, func))
        };
        let of_expr = |e: ExprId| {
            let is_missing = p.expr_types.get(task, &(file, e)).is_none();
            is_missing.then_some(Query::Expr(file, e))
        };
        let query = match around {
            _ if is_yielded => of_return(),
            Parent::VarInit(d) if hir[d].ty.is_none() => of_pat(hir[d].pat),
            Parent::ParamDefault(it) if hir[it].ty.is_none() => of_pat(hir[it].pat),
            Parent::PatPropDefault(it) => of_pat(hir[it].value),
            Parent::PatElemDefault(it) => of_pat(hir[it].pat),
            Parent::MemberInit(m) if hir[m].ty.is_none() => {
                of_symbol(files.sym(file, bound.symbol_of_declaration(Decl::Member(m)).some()?))
            }
            Parent::ClassExtends(class) => {
                let class = self.class_sym(file, class);
                let is_missing = p.base_constructor_types.get(task, &class).is_none();
                is_missing.then_some(Query::BaseConstructor(class))
            }
            Parent::FnBody(_) => of_return(),
            Parent::Stmt(s) => match (hir[s.some()?].kind, hir[outermost.some()?].kind) {
                (StmtKind::Return(_), _) => of_return(),
                (StmtKind::ExportDefault(_), _) => {
                    of_symbol(files.export(files.file_symbol(file), known::default)?)
                }
                (StmtKind::ExportAssign(_), _) => {
                    of_symbol(files.export(files.file_symbol(file), known::export_equals)?)
                }
                (_, ExprKind::Assign { value, .. }) => of_expr(value),
                // Its type can be that of the variable of a loop, or narrow one.
                _ => of_expr(outermost),
            },
            _ => None,
        }?;
        while around != Parent::None {
            if self.is_being_checked(file, around) {
                return None;
            }
            around = self.parent_of_node(file, around);
        }
        (!self.is_in_flight(query)).then_some(query)
    }

    fn is_being_checked(&self, file: FileId, node: Parent) -> bool {
        match node {
            Parent::Expr(e) => {
                self.is_in_flight(Query::Expr(file, e)) || self.is_in_flight(Query::Call(file, e))
            }
            Parent::Prop(p) => self.is_in_flight(Query::LiteralProp(file, p)),
            Parent::FnBody(func) => self.is_in_flight(Query::ReturnAtFirstLook(file, func)),
            _ => false,
        }
    }
}
