//! Minifies statements that have been visited.

use super::ListManaged;
use crate::p::P;
use crate::parser::{StmtsKind, statement_cares_about_scope};
use crate::scan::scan_side_effects::SideEffects;
use bun_alloc::ArenaVecExt as _;
use bun_ast::b::B;
use bun_ast::expr::{Equality, StrictEql};
use bun_ast::simplify::{
    MAX_NESTING, binary, is_nested_too_deep, join_with_and, join_with_or, mangle_if_expr,
    operand_of, operands_of, values_look_the_same,
};
use bun_ast::{Case, E, Expr, ExprData, Loc, LocRef, OpCode, S, Stmt, StmtData, StoreSlice};

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum CaseLiveness {
    CanMatch,
    /// Only runs after the case before it.
    FallThrough,
    /// Never runs, but declares something that the other cases see.
    Declares,
    Dead,
}

impl<'a, const TYPESCRIPT: bool> P<'a, '_, TYPESCRIPT> {
    /// Whether `mangle_stmts` can change them.
    #[inline]
    pub(crate) fn may_mangle_stmts(&self, stmts: &[Stmt]) -> bool {
        match stmts {
            [] => false,
            [only] if !self.should_mangle() => {
                matches!(only.data, StmtData::SLocal(_) | StmtData::SEmpty(_))
            }
            _ => true,
        }
    }

    pub(crate) fn mangle_stmts(
        &mut self,
        stmts: &mut [Stmt],
        kind: StmtsKind,
    ) -> ListManaged<'a, Stmt> {
        self.remove_inlined_constants(stmts);
        self.merge_adjacent_stmts(stmts, kind, 0)
    }

    /// What has to stay of a statement that follows a "throw" or another jump in its list.
    fn mangle_stmt_after_jump(&mut self, stmt: Stmt) -> Option<Stmt> {
        // An "export {id}" anywhere in the file can name a declaration of the module scope
        let is_exportable = self.is_in_module_scope()
            && match stmt.data {
                StmtData::SClass(_) => true,
                StmtData::SLocal(local) => local.kind != S::Kind::KVar,
                _ => false,
            };
        if is_exportable {
            return Some(stmt);
        }
        self.mangle_unreachable_stmt(stmt)
    }

    #[inline(never)]
    fn merge_adjacent_stmts(
        &mut self,
        stmts: &[Stmt],
        kind: StmtsKind,
        nesting: usize,
    ) -> ListManaged<'a, Stmt> {
        // The declaration must not be exported. We can't just check for the
        // "export" keyword because something might do "export {id};" later on.
        // Instead we just ignore all top-level declarations for now. That means
        // this optimization currently only applies in nested scopes.
        //
        // Ignore declarations if the scope is shadowed by a direct "eval" call.
        // The eval'd code may indirectly reference this symbol and the actual
        // use count may be greater than 1.
        let can_inline = !self.is_in_module_scope()
            && !self.current_scope.contains_direct_eval
            && !self.options.features.is_library;

        let mut result = ListManaged::with_capacity_in(stmts.len(), self.arena);
        let mut is_control_flow_dead = false;
        let mut nestable_tail_len = (nesting > 0).then_some(stmts.len());
        let mut merged_tests = 0;
        let mut rest = stmts.iter();
        while let Some(&(mut stmt)) = rest.next() {
            if is_control_flow_dead {
                // Strip unnecessary statements if the control flow is dead here
                match self.mangle_stmt_after_jump(stmt) {
                    Some(kept) => stmt = kept,
                    None => continue,
                }
            }

            let mut did_inline = false;
            let mut steps = 0;
            while can_inline && self.inline_last_declaration(&mut result, stmt, &mut steps) {
                did_inline = true;
            }

            let prev = result.last().map(|prev| prev.data);
            match stmt.data {
                StmtData::SEmpty(_) => continue,

                StmtData::SLocal(s) => {
                    // Merge adjacent local statements
                    if let Some(StmtData::SLocal(mut prev)) = prev
                        && s.can_merge_with(&prev)
                    {
                        prev.decls.extend_from_slice(&s.decls);
                        continue;
                    }
                }

                StmtData::SExpr(mut s) => {
                    if did_inline && self.should_mangle() {
                        let Some(value) = SideEffects::simplify_unused_expr(self, s.value) else {
                            continue;
                        };
                        s.value = value;
                    }

                    // Merge adjacent expression statements
                    if let Some(mut prev) = self.last_expr_stmt(&result) {
                        prev.does_not_affect_tree_shaking &= s.does_not_affect_tree_shaking;
                        prev.value = prev.value.join_with_comma(self.arena, s.value);
                        continue;
                    }

                    // "var a; a = b;" => "var a = b;"
                    // Only "var" is hoisted, and "b" can read "a": https://github.com/oven-sh/bun/issues/2948
                    if let Some(StmtData::SLocal(mut prev)) = prev
                        && prev.kind == S::Kind::KVar
                        && let [decl] = prev.decls.as_mut_slice()
                        && decl.value.is_none()
                        && let B::BIdentifier(binding) = decl.binding.data
                        && let ExprData::EBinary(assign) = s.value.data
                        && assign.op == OpCode::BinAssign
                        && let ExprData::EIdentifier(id) = assign.left.data
                        && binding.r#ref.eql(id.ref_)
                    {
                        decl.value = Some(assign.right);
                        self.ignore_usage(id.ref_);
                        continue;
                    }
                }

                StmtData::SSwitch(mut s) => {
                    _ = self.absorb_last_expr_stmt(&mut result, &mut s.test)
                }

                StmtData::SIf(mut s) => {
                    self.absorb_last_expr_stmt(&mut result, &mut s.test);

                    if self.should_mangle() && is_jump_statement(s.yes) {
                        // "if (a) return c; if (b) return c;" => "if (a || b) return c;"
                        if let Some(StmtData::SIf(prev)) = result.last().map(|prev| prev.data)
                            && prev.no.is_none()
                            && self.jump_stmts_look_the_same(prev.yes, s.yes)
                            // Measuring it each time would take longer than everything else
                            && (merged_tests % 32 != 0 || !is_nested_too_deep(prev.test))
                        {
                            // A chain adds a level for each of its operands
                            let is_chain = operands_of(s.test, OpCode::BinLogicalOr).is_some();
                            merged_tests = if is_chain { 0 } else { merged_tests + 1 };
                            s.test = join_with_or(self.arena, prev.test, s.test);
                            result.pop();
                        } else {
                            merged_tests = 0;
                        }

                        // "while (x) { if (y) continue; z(); }" => "while (x) { if (!y) z(); }"
                        // "() => { if (y) return; else z(); w(); }" => "() => { if (!y) { z(); w(); } }"
                        // Declarations have to stay in sight of the test: "if (a()) return; function a() {}"
                        if is_implicit_jump(s.yes, kind)
                            && rest.len()
                                <= *nestable_tail_len.get_or_insert_with(|| {
                                    stmts
                                        .iter()
                                        .rev()
                                        .take_while(|s| !statement_cares_about_scope(s))
                                        .count()
                                })
                            && nesting < MAX_NESTING
                            && self.stack_check.is_safe_to_recurse()
                        {
                            let with_else = s.no.map(|no| [&[no], rest.as_slice()].concat());
                            let body = with_else.as_deref().unwrap_or(rest.as_slice());
                            let body = self.merge_adjacent_stmts(body, kind, nesting + 1);
                            let body_loc = body.first().map_or(s.yes.loc, |first| first.loc);
                            let test = SideEffects::simplify_boolean(self, s.test.not(self.arena));
                            let yes =
                                self.stmts_to_single_stmt(body_loc, body.into_bump_slice_mut());
                            self.mangle_if(&mut result, stmt.loc, test, yes, None);
                            return result;
                        }

                        // "if (a) return b; else if (c) return d; else return e;" => "if (a) return b; if (c) return d; return e;"
                        if !is_if_nested_too_deep(stmt) {
                            let mut last = stmt;
                            while let StmtData::SIf(mut s) = last.data
                                && is_jump_statement(s.yes)
                                && let Some(no) = s.no.take()
                            {
                                result.push(last);
                                last = no;
                            }
                            self.append_if_or_label_body_preserving_scope(&mut result, last);
                            is_control_flow_dead |=
                                result.last().is_some_and(|&last| is_jump_statement(last));
                            continue;
                        }
                    }
                }

                StmtData::SReturn(mut s) => {
                    let is_merged = (s.value.as_mut())
                        .is_some_and(|value| self.absorb_last_expr_stmt(&mut result, value));
                    // Like esbuild, keep what follows "a(); return b": "a" can read a "let" there. Only restructuring removes it.
                    is_control_flow_dead = !is_merged || self.should_mangle();
                }

                StmtData::SThrow(mut s) => {
                    let is_merged = self.absorb_last_expr_stmt(&mut result, &mut s.value);
                    is_control_flow_dead = !is_merged || self.should_mangle();
                }

                StmtData::SBreak(_) | StmtData::SContinue(_) => is_control_flow_dead = true,

                StmtData::SFor(mut s) if self.should_mangle() => {
                    self.absorb_into_for_init(&mut result, &mut s)
                }

                _ => {}
            }

            result.push(stmt);
        }

        if self.should_mangle() {
            self.drop_trailing_jump(&mut result, kind);
            self.merge_into_trailing_jump(&mut result);
        }
        result
    }

    /// "let x = fn(); return x.y();" => "return fn().y();"
    #[inline]
    fn inline_last_declaration(
        &mut self,
        result: &mut ListManaged<'a, Stmt>,
        stmt: Stmt,
        steps: &mut usize,
    ) -> bool {
        // Ignore "var" declarations since those have function-level scope and
        // we may not have visited all of their uses yet by this point. We
        // should have visited all the uses of "let" and "const" declarations
        // by now since they are scoped to this block which we just finished
        // visiting.
        let Some(StmtData::SLocal(mut local)) = result.last().map(|prev| prev.data) else {
            return false;
        };
        if !matches!(local.kind, S::Kind::KLet | S::Kind::KConst) || local.is_export {
            return false;
        }

        // The binding must be an identifier that is only used once.
        // Ignore destructuring bindings since that's not the simple case.
        // Destructuring bindings could potentially execute side-effecting
        // code which would invalidate reordering.
        let Some(last) = local.decls.last() else {
            return false;
        };
        let B::BIdentifier(binding) = last.binding.data else {
            return false;
        };
        let id = binding.r#ref;
        if self.symbols[id.inner_index() as usize].use_count_estimate != 1 {
            return false;
        }

        let must_stay = match last.value {
            // Inlined, the class would lose its name.
            Some(value) if value.data.e_class().is_some_and(|it| it.has_auto_accessor) => true,
            // Only a bundle may take away the name that a function or a class gets from its variable.
            Some(value) => {
                (!self.options.bundle || self.options.features.minify_keep_names)
                    && value.is_anonymous_named()
            }
            None => !self.should_mangle(),
        };

        // Try to substitute the identifier with the initializer. This will
        // fail if something with side effects is in between the declaration
        // and the usage.
        if must_stay || !self.substitute_single_use_symbol_in_stmt(stmt, id, last, steps) {
            return false;
        }

        // `const ns = await import(x); return ns` — the single use just
        // moved into `replacement`; unless it was an accounted-for read
        // (`f(ns.a)`), the namespace escapes there.
        if self.dynamic_import_namespace_locals.contains_key(&id)
            && self.namespace_tracked_uses.get(&id).copied().unwrap_or(0) == 0
        {
            // Read as "more uses than accounted for" when finalizing.
            self.namespace_tracked_uses.insert(id, u32::MAX);
        }

        local.decls.pop();
        if local.decls.is_empty() {
            result.pop();
        }
        true
    }

    /// The last statement, if it can be joined to the next one with a comma.
    #[inline]
    fn last_expr_stmt(&self, result: &[Stmt]) -> Option<bun_ast::StoreRef<S::SExpr>> {
        match result.last()?.data {
            StmtData::SExpr(s) if self.minifies_for_size() => Some(s),
            _ => None,
        }
    }

    /// "a(); return b;" => "return a(), b;"
    #[inline]
    fn absorb_last_expr_stmt(&self, result: &mut ListManaged<'a, Stmt>, into: &mut Expr) -> bool {
        let Some(prev) = self.last_expr_stmt(result) else {
            return false;
        };
        *into = prev.value.join_with_comma(self.arena, *into);
        result.pop();
        true
    }

    fn absorb_into_for_init(&self, result: &mut ListManaged<'a, Stmt>, s: &mut S::For) {
        match (
            result.last().map(|prev| prev.data),
            s.init.map(|init| init.data),
        ) {
            (Some(prev), _) if has_bare_arrow_or_pattern(prev) => {}

            // "a(); for (b();;) ;" => "for (a(), b();;) ;"
            (_, Some(StmtData::SExpr(mut init))) => {
                _ = self.absorb_last_expr_stmt(result, &mut init.value)
            }
            (_, None) if self.last_expr_stmt(result).is_some() => s.init = result.pop(),

            // "var a; for (var b;;) ;" => "for (var a, b;;) ;"
            (Some(StmtData::SLocal(mut prev)), init)
                if prev.kind == S::Kind::KVar
                    && !prev.is_export
                    && prev.origin == S::LocalOrigin::Normal
                    // The linker moves top-level declarations out of a module's wrapper
                    && !(self.options.bundle && self.is_in_module_scope()) =>
            {
                match init {
                    Some(StmtData::SLocal(init)) if init.kind == S::Kind::KVar => {
                        prev.decls.extend_from_slice(&init.decls)
                    }
                    Some(_) => return,
                    None => {}
                }
                s.init = result.pop();
            }

            _ => {}
        }
    }

    fn jump_stmts_look_the_same(&self, left: Stmt, right: Stmt) -> bool {
        let label = |label: Option<LocRef>| label.map(|label| label.ref_);
        match (left.data, right.data) {
            (StmtData::SBreak(a), StmtData::SBreak(b)) => label(a.label) == label(b.label),
            (StmtData::SContinue(a), StmtData::SContinue(b)) => label(a.label) == label(b.label),
            (StmtData::SReturn(a), StmtData::SReturn(b)) => match (a.value, b.value) {
                (Some(a), Some(b)) => values_look_the_same(self, a, b),
                (a, b) => a.is_none() && b.is_none(),
            },
            (StmtData::SThrow(a), StmtData::SThrow(b)) => {
                values_look_the_same(self, a.value, b.value)
            }
            _ => false,
        }
    }

    fn drop_trailing_jump(&mut self, result: &mut ListManaged<'a, Stmt>, kind: StmtsKind) {
        let Some(&last) = result.last() else { return };
        if is_implicit_jump(last, kind) {
            // "while (x) { y(); continue; }" => "while (x) { y(); }"
            // "function f() { x(); return; }" => "function f() { x(); }"
            result.pop();
        } else if kind == StmtsKind::FnBody
            && !self.fn_or_arrow_data_visit.is_async_generator
            && let StmtData::SReturn(s) = last.data
            && let Some(value) = s.value
            && (matches!(value.data, ExprData::EUndefined(_))
                || operand_of(value, OpCode::UnVoid).is_some())
        {
            // "function f() { return void x(); }" => "function f() { x(); }"
            result.pop();
            self.append_side_effects(result, last.loc, value);
        }
    }

    /// "if (a) return b; if (c) return d; return e;" => "return a ? b : c ? d : e;"
    /// "if (a) throw b; if (c) throw d; throw e;" => "throw a ? b : c ? d : e;"
    fn merge_into_trailing_jump(&mut self, result: &mut ListManaged<'a, Stmt>) {
        let Some(&last) = result.last() else {
            return;
        };
        let (mut value, is_throw) = match last.data {
            StmtData::SReturn(s) => (s.value, false),
            StmtData::SThrow(s) => (Some(s.value), true),
            _ => return,
        };
        result.pop();

        let mut nesting = 0;
        while let Some(&prev) = result.last() {
            if let Some(value) = &mut value
                && self.absorb_last_expr_stmt(result, value)
            {
                continue;
            }

            let StmtData::SIf(s) = prev.data else { break };
            let yes = match s.yes.data {
                StmtData::SReturn(jump) if !is_throw => jump.value,
                StmtData::SThrow(jump) if is_throw => Some(jump.value),
                _ => break,
            };
            if s.no.is_some()
                || nesting == MAX_NESTING
                || (self.fn_or_arrow_data_visit.is_async_generator
                    && (yes.is_none() || value.is_none()))
            {
                break;
            }

            // "if (a) return; return b;" => "return a ? void 0 : b;"
            let yes = yes.unwrap_or_else(|| Expr::init(E::Undefined {}, s.yes.loc));
            let no = value.unwrap_or_else(|| Expr::init(E::Undefined {}, last.loc));
            value = Some(mangle_if_expr(self, s.test.loc, s.test, yes, no));
            nesting += 1;
            result.pop();
        }

        match (last.data, value) {
            (StmtData::SReturn(mut s), _) => s.value = value,
            (StmtData::SThrow(mut s), Some(value)) => s.value = value,
            _ => {}
        }
        result.push(last);
    }

    fn append_side_effects(&mut self, stmts: &mut ListManaged<'a, Stmt>, loc: Loc, unused: Expr) {
        if let Some(value) = SideEffects::simplify_unused_expr(self, unused) {
            stmts.push(self.s(
                S::SExpr {
                    value,
                    ..Default::default()
                },
                loc,
            ));
        }
    }

    pub(crate) fn append_if_or_label_body_preserving_scope(
        &mut self,
        stmts: &mut ListManaged<'a, Stmt>,
        body: Stmt,
    ) {
        match body.data {
            StmtData::SBlock(block) if !stmts_care_about_scope(&block.stmts) => {
                stmts.extend_from_slice(&block.stmts)
            }
            _ => self.append_block_preserving_scope(stmts, body.loc, &[body]),
        }
    }

    fn append_block_preserving_scope(
        &mut self,
        stmts: &mut ListManaged<'a, Stmt>,
        loc: Loc,
        body: &[Stmt],
    ) {
        if stmts_care_about_scope(body) {
            stmts.push(self.stmts_to_single_stmt(loc, self.arena.alloc_slice_copy(body)));
        } else {
            stmts.extend_from_slice(body);
        }
    }

    /// Appends the branch that is taken, if that is known and the other one can be dropped.
    pub(crate) fn append_taken_branch(
        &mut self,
        stmts: &mut ListManaged<'a, Stmt>,
        test: Expr,
        yes: Stmt,
        no: Option<Stmt>,
    ) -> bool {
        let Some(known) = SideEffects::to_boolean(self, &test.data) else {
            return false;
        };
        let (live, dead) = if known.value {
            (Some(yes), no)
        } else {
            (no, Some(yes))
        };
        if dead.is_some_and(|dead| {
            SideEffects::should_keep_stmt_in_dead_control_flow(dead, self.arena)
        }) {
            return false;
        }

        if known.could_have_side_effects
            && let Some(value) = SideEffects::simplify_unused_expr(self, test)
        {
            stmts.push(self.s(
                S::SExpr {
                    value,
                    ..Default::default()
                },
                value.loc,
            ));
        }
        if let Some(live) = live {
            self.append_if_or_label_body_preserving_scope(stmts, live);
        }
        true
    }

    /// Appends the shortest way to write "if (test) yes; else no;".
    #[inline(never)]
    pub(crate) fn mangle_if(
        &mut self,
        stmts: &mut ListManaged<'a, Stmt>,
        loc: Loc,
        mut test: Expr,
        mut yes: Stmt,
        mut no: Option<Stmt>,
    ) {
        if self.append_taken_branch(stmts, test, yes, no) {
            return;
        }

        // Use "1" and "0" instead of "true" and "false" to be shorter
        if let Some(value) =
            SideEffects::to_boolean(self, &test.data).and_then(|known| known.without_side_effects())
        {
            test = Expr::init(E::Number::new(f64::from(u8::from(value))), test.loc);
        }

        let negated = operand_of(test, OpCode::UnNot);
        let expr = match (yes.data, no.map(|no| no.data), negated) {
            (StmtData::SExpr(yes), ..) if is_nested_too_deep(yes.value) => None,
            (_, Some(StmtData::SExpr(no)), _) if is_nested_too_deep(no.value) => None,
            // "if (!a) b();" => "a || b();"
            (StmtData::SExpr(yes), None, Some(a)) => Some(join_with_or(self.arena, a, yes.value)),
            // "if (a) b();" => "a && b();"
            (StmtData::SExpr(yes), None, None) => Some(join_with_and(self.arena, test, yes.value)),
            // "if (a) b(); else c();" => "a ? b() : c();"
            (StmtData::SExpr(yes), Some(StmtData::SExpr(no)), _) => {
                Some(mangle_if_expr(self, loc, test, yes.value, no.value))
            }
            // "if (1) {}" => ""
            (StmtData::SEmpty(_), None, _) if self.can_skip_evaluating(&test) => return,
            // "if (a) {}" => "a;"
            (StmtData::SEmpty(_), None, _) => Some(test),
            // "if (!a) {} else b();" => "a && b();"
            (StmtData::SEmpty(_), Some(StmtData::SExpr(no)), Some(a)) => {
                Some(join_with_and(self.arena, a, no.value))
            }
            // "if (a) {} else b();" => "a || b();"
            (StmtData::SEmpty(_), Some(StmtData::SExpr(no)), None) => {
                Some(join_with_or(self.arena, test, no.value))
            }
            _ => None,
        };
        if let Some(expr) = expr {
            return self.append_side_effects(stmts, loc, expr);
        }

        match (yes.data, no, negated) {
            (StmtData::SExpr(_), ..) => {}
            // Each link of an "else if" chain would add a level
            (_, Some(no), _) if is_if_nested_too_deep(no) || is_jump_value_too_deep(no) => {}
            // "if (a) {} else throw b;" => "if (!a) throw b;"
            (StmtData::SEmpty(_), Some(other), _) => {
                (test, yes, no) = (negated.unwrap_or_else(|| test.not(self.arena)), other, None)
            }
            // "if (!a) return b; else return c;" => "if (a) return c; else return b;"
            (_, Some(other), Some(a)) => (test, yes, no) = (a, other, Some(yes)),
            // "if (a) if (b) return c;" => "if (a && b) return c;"
            (StmtData::SIf(inner), None, _) if inner.no.is_none() && !is_long_chain(inner.test) => {
                (test, yes) = (join_with_and(self.arena, test, inner.test), inner.yes)
            }
            _ => {}
        }
        let else_loc = Loc::EMPTY;
        stmts.push(self.s(
            S::If {
                test,
                yes,
                no,
                else_loc,
            },
            loc,
        ));
    }

    #[inline(never)]
    pub(crate) fn mangle_for(&mut self, s: &mut S::For) {
        let body = s.body;
        let stmts = match &body.data {
            StmtData::SBlock(block) => block.stmts.slice(),
            _ => core::slice::from_ref(&body),
        };
        let [first, rest @ ..] = stmts else { return };
        let StmtData::SIf(branch) = first.data else {
            return;
        };

        // The test would no longer see what the body declares
        if stmts_care_about_scope(rest) {
            return;
        }

        let is_break = |stmt: Stmt| matches!(stmt.data, StmtData::SBreak(s) if s.label.is_none());
        let (test, first) = if is_break(branch.yes) {
            // "for (; a;) if (x) break; else y();" => "for (; a && !x;) y();"
            (
                operand_of(branch.test, OpCode::UnNot)
                    .unwrap_or_else(|| branch.test.not(self.arena)),
                branch.no,
            )
        } else if branch.no.is_some_and(is_break) {
            // "for (; a;) if (x) y(); else break;" => "for (; a && x;) y();"
            (branch.test, Some(branch.yes))
        } else {
            return;
        };

        s.test = Some(
            s.test
                .map_or(test, |outer| join_with_and(self.arena, outer, test)),
        );
        let stmts =
            bun_alloc::vec_from_iter_in(first.into_iter().chain(rest.iter().copied()), self.arena);
        s.body = self.stmts_to_single_stmt(body.loc, stmts.into_bump_slice_mut());
    }

    /// Whether a "case" or "catch" that cannot run is dead code, so that a bundle leaves out what it imports.
    pub(crate) fn should_find_dead_clauses(&self) -> bool {
        if self.may_be_commonjs_with_imports {
            return false;
        }
        self.should_mangle()
            || (self.options.bundle
                && !self.options.features.is_library
                && self.fn_or_arrow_data_visit.is_outside_fn_or_arrow)
    }

    /// Returns false if the statement has to stay.
    #[inline(never)]
    pub(crate) fn mangle_try(
        &mut self,
        stmts: &mut ListManaged<'a, Stmt>,
        s: &mut S::Try,
        has_return: bool,
    ) -> bool {
        if s.body.is_empty() {
            // "try {} catch { var a }" still declares "a"
            if s.catch.as_ref().is_some_and(|catch| {
                SideEffects::should_keep_stmts_in_dead_control_flow(catch.body, self.arena)
            }) {
                return false;
            }
            if let Some(finally) = &s.finally {
                self.append_block_preserving_scope(stmts, finally.loc, &finally.stmts);
            }
            return true;
        }

        // Without the "finally", "return f()" is a tail call, which drops the frame of the function.
        if !has_return
            && s.finally
                .take_if(|finally| finally.stmts.is_empty())
                .is_some()
            && s.catch.is_none()
        {
            self.append_block_preserving_scope(stmts, s.body_loc, &s.body);
            return true;
        }
        false
    }

    /// Whether "switch (test)" jumps to "case value:" when it gets that far.
    fn case_matches(&mut self, test: Expr, case: &Case) -> Option<bool> {
        match ExprData::eql::<_, StrictEql>(&test.data, &case.value?.data, self) {
            Equality::Equal => Some(true),
            Equality::NotEqual => Some(false),
            Equality::Unknown | Equality::RequireMainAndModule => None,
        }
    }

    #[inline(never)]
    pub(crate) fn analyze_switch_cases_for_liveness(&mut self, s: &S::Switch) -> Vec<CaseLiveness> {
        let taken = s
            .cases
            .iter()
            .position(|case| self.case_matches(s.test, case) == Some(true));
        let mut is_fall_through = false;
        let liveness = s.cases.iter().enumerate().map(|(i, case)| {
            let can_match = match taken {
                Some(taken) if i > taken || case.value.is_none() => false,
                _ => self.case_matches(s.test, case) != Some(false),
            };
            let is_live = can_match || is_fall_through;
            is_fall_through = is_live && case_body_could_have_fall_through(&case.body);
            if can_match {
                CaseLiveness::CanMatch
            } else if is_live {
                CaseLiveness::FallThrough
            } else if stmts_care_about_scope(&case.body) {
                CaseLiveness::Declares
            } else {
                CaseLiveness::Dead
            }
        });
        liveness.collect()
    }

    /// Leaves out the labels that a switch on a constant never jumps to.
    fn remove_dead_cases(&mut self, s: &mut S::Switch) {
        let mut kept: Vec<(&Case, ListManaged<'a, Stmt>)> = Vec::new();
        for (case, liveness) in s
            .cases
            .slice()
            .iter()
            .zip(self.analyze_switch_cases_for_liveness(s))
        {
            match (liveness, kept.last_mut()) {
                (CaseLiveness::FallThrough, Some((_, live))) => live.extend_from_slice(&case.body),
                (CaseLiveness::Dead, _)
                    if !SideEffects::should_keep_stmts_in_dead_control_flow(
                        case.body, self.arena,
                    ) => {}
                _ => kept.push((
                    case,
                    bun_alloc::vec_from_iter_in(case.body.iter().copied(), self.arena),
                )),
            }
        }

        let cases = kept.into_iter().map(|(case, body)| Case {
            body: StoreSlice::from_bump(body),
            ..*case
        });
        s.cases = StoreSlice::from_bump(bun_alloc::vec_from_iter_in(cases, self.arena));
    }

    /// Returns false if the statement has to stay.
    #[inline(never)]
    pub(crate) fn minify_switch_stmt(
        &mut self,
        stmts: &mut ListManaged<'a, Stmt>,
        loc: Loc,
        s: &mut S::Switch,
    ) -> bool {
        // Only hoisted declarations are left in dead code
        if self.is_control_flow_dead {
            let body: Vec<Stmt> = s
                .cases
                .iter()
                .flat_map(|case| case.body.slice())
                .copied()
                .collect();
            self.append_block_preserving_scope(stmts, s.body_loc, &body);
            return true;
        }

        let is_constant = |value: Expr| value.unwrap_inlined().is_primitive_literal();
        if is_constant(s.test) {
            if !self.should_find_dead_clauses() {
                return false;
            }
            self.remove_dead_cases(s);
        }

        // "switch (x) { case 0: default: y() }" => "switch (x) { default: y() }"
        while let [.., prev, last] = s.cases.slice_mut()
            && last.value.is_none()
            && prev.body.is_empty()
            && prev.value.is_some_and(is_constant)
        {
            core::mem::swap(prev, last);
            s.cases.truncate(s.cases.len() - 1);
        }

        let (yes, no) = match s.cases.slice() {
            [] => {
                self.append_side_effects(stmts, s.test.loc, s.test);
                return true;
            }
            // Each branch of an "if" is a scope of its own, and the test is in neither
            [only] if only.value.is_none_or(is_constant) || !stmts_care_about_scope(&only.body) => {
                (only, None)
            }
            [a, b]
                if case_body_could_have_fall_through(&a.body)
                    || stmts_care_about_scope(&a.body)
                    || stmts_care_about_scope(&b.body) =>
            {
                return false;
            }
            [case, default] | [default, case] if default.value.is_none() => (case, Some(default)),
            _ => return false,
        };
        let Some(yes_body) = self.try_to_inline_case_body(yes) else {
            return false;
        };

        // "switch (x) { default: y() }" => "x, y()"
        let Some(value) = yes.value else {
            self.append_side_effects(stmts, s.test.loc, s.test);
            self.append_if_or_label_body_preserving_scope(stmts, yes_body);
            return true;
        };

        // "switch (x) { case y: a(); break; default: b() }" => "if (x === y) a(); else b();"
        let no_body = match no.map(|no| self.try_to_inline_case_body(no)) {
            Some(None) => return false,
            body => body
                .flatten()
                .filter(|body| !matches!(body.data, StmtData::SEmpty(_))),
        };
        let test = match self.case_matches(s.test, yes) {
            Some(value) => Expr::init(E::Boolean { value }, s.test.loc),
            None => binary(self.arena, OpCode::BinStrictEq, s.test, value),
        };
        self.mangle_if(stmts, loc, test, yes_body, no_body);
        true
    }

    /// The body as a statement that means the same outside of the switch.
    fn try_to_inline_case_body(&mut self, case: &Case) -> Option<Stmt> {
        let stmts = self.arena.alloc_slice_copy(case_body_without_break(case)?);
        Some(self.stmts_to_single_stmt(case.loc, stmts))
    }
}

fn case_body_without_break(case: &Case) -> Option<&[Stmt]> {
    let mut stmts = case.body.slice();
    while let [only] = stmts
        && let StmtData::SBlock(block) = only.data
    {
        stmts = block.stmts.slice();
    }
    if let [before @ .., last] = stmts
        && matches!(last.data, StmtData::SBreak(s) if s.label.is_none())
    {
        stmts = before;
    }

    // Anything else could have a "break" in it
    let can_be_inlined = stmts.iter().all(|stmt| {
        matches!(
            stmt.data,
            StmtData::SComment(_)
                | StmtData::SExpr(_)
                | StmtData::SDebugger(_)
                | StmtData::SContinue(_)
                | StmtData::SReturn(_)
                | StmtData::SThrow(_)
                | StmtData::SLocal(_)
        )
    });
    can_be_inlined.then_some(stmts)
}

/// This counts the links of an "else if" chain too, or else the links before a long one would nest again.
fn is_if_nested_too_deep(stmt: Stmt) -> bool {
    fn is_too_deep(stmt: Stmt, depth: usize) -> bool {
        match stmt.data {
            StmtData::SIf(s) => {
                depth == MAX_NESTING
                    || s.no.is_some_and(|no| is_too_deep(no, depth + 1))
                    || is_too_deep(s.yes, depth + 1)
            }
            // "if (a) return; else if (b) c();" is now "{ if (a) return; if (b) c(); }"
            StmtData::SBlock(block) => {
                (block.stmts.last()).is_some_and(|&last| is_too_deep(last, depth))
            }
            _ => false,
        }
    }
    is_too_deep(stmt, 0)
}

fn is_jump_value_too_deep(stmt: Stmt) -> bool {
    match stmt.data {
        StmtData::SReturn(s) => s.value.is_some_and(is_nested_too_deep),
        StmtData::SThrow(s) => is_nested_too_deep(s.value),
        _ => false,
    }
}

/// In the initializer of a "for", JavaScriptCore rejects an "in" anywhere inside of these. esbuild moves them there anyway.
fn has_bare_arrow_or_pattern(stmt: StmtData) -> bool {
    let mut pending: Vec<Expr> = match stmt {
        StmtData::SExpr(s) => vec![s.value],
        StmtData::SLocal(s) => s.decls.iter().filter_map(|decl| decl.value).collect(),
        _ => return false,
    };
    while let Some(expr) = pending.pop() {
        match expr.data {
            ExprData::EArrow(_) => return true,
            ExprData::EBinary(e)
                if matches!(e.left.data, ExprData::EArray(_) | ExprData::EObject(_)) =>
            {
                return true;
            }
            ExprData::EBinary(e) => pending.extend([e.left, e.right]),
            ExprData::EIf(e) => pending.extend([e.yes, e.no]),
            ExprData::EYield(e) => pending.extend(e.value),
            // The linker can turn "identity(a)" into "a", and "empty(a, b)" into "a, b"
            ExprData::ECall(e) if !e.target.has_value_for_this_in_call() => {
                pending.extend_from_slice(&e.args)
            }
            _ => {}
        }
    }
    false
}

/// Putting an operand in front of "a && b && c" copies all of it.
fn is_long_chain(expr: Expr) -> bool {
    let left = |&it: &Expr| Some(operands_of(it, OpCode::BinLogicalAnd)?.0);
    core::iter::successors(Some(expr), left).nth(32).is_some()
}

fn stmts_care_about_scope(stmts: &[Stmt]) -> bool {
    stmts.iter().any(statement_cares_about_scope)
}

fn is_jump_statement(stmt: Stmt) -> bool {
    matches!(
        stmt.data,
        StmtData::SBreak(_) | StmtData::SContinue(_) | StmtData::SReturn(_) | StmtData::SThrow(_)
    )
}

/// Whether `stmt` goes where the end of the list does.
fn is_implicit_jump(stmt: Stmt, kind: StmtsKind) -> bool {
    match stmt.data {
        StmtData::SContinue(s) => kind == StmtsKind::LoopBody && s.label.is_none(),
        StmtData::SReturn(s) => kind == StmtsKind::FnBody && s.value.is_none(),
        _ => false,
    }
}

fn case_body_could_have_fall_through(mut stmts: &[Stmt]) -> bool {
    while let Some(&last) = stmts.last() {
        match last.data {
            StmtData::SBlock(block) => stmts = block.stmts.slice(),
            _ => return !is_jump_statement(last),
        }
    }
    true
}
