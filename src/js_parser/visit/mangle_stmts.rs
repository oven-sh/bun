//! Minifies statements that have been visited.

use super::ListManaged;
use crate::p::P;
use crate::parser::statement_cares_about_scope;
use crate::scan::scan_side_effects::SideEffects;
use bun_ast::b::B;
use bun_ast::expr::{Equality, StrictEql};
use bun_ast::{Case, Expr, ExprData, OpCode, S, Stmt, StmtData};

impl<'a, const TYPESCRIPT: bool> P<'a, '_, TYPESCRIPT> {
    /// Whether `mangle_stmts` can change them.
    #[inline]
    pub(crate) fn may_mangle_stmts(&self, stmts: &[Stmt]) -> bool {
        match stmts {
            [] => false,
            [only] => matches!(only.data, StmtData::SLocal(_) | StmtData::SEmpty(_)),
            _ => true,
        }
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
    pub(crate) fn mangle_stmts(&mut self, stmts: &mut [Stmt]) -> ListManaged<'a, Stmt> {
        self.remove_inlined_constants(stmts);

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
        for &(mut stmt) in stmts.iter() {
            if is_control_flow_dead {
                // Strip unnecessary statements if the control flow is dead here
                match self.mangle_stmt_after_jump(stmt) {
                    Some(kept) => stmt = kept,
                    None => continue,
                }
            }

            let mut steps = 0;
            while can_inline && self.inline_last_declaration(&mut result, stmt, &mut steps) {}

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

                StmtData::SExpr(s) => {
                    // Merge adjacent expression statements
                    if let Some(mut prev) = self.last_expr_stmt(&result) {
                        prev.does_not_affect_tree_shaking &= s.does_not_affect_tree_shaking;
                        prev.value = prev.value.join_with_comma(s.value);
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

                StmtData::SIf(mut s) => _ = self.absorb_last_expr_stmt(&mut result, &mut s.test),

                StmtData::SReturn(mut s) => {
                    let is_merged = (s.value.as_mut())
                        .is_some_and(|value| self.absorb_last_expr_stmt(&mut result, value));
                    // Like esbuild, keep what follows "a(); return b": "a" can read a "let" there.
                    is_control_flow_dead = !is_merged;
                }

                StmtData::SThrow(mut s) => {
                    let is_merged = self.absorb_last_expr_stmt(&mut result, &mut s.value);
                    is_control_flow_dead = !is_merged;
                }

                StmtData::SBreak(_) | StmtData::SContinue(_) => is_control_flow_dead = true,

                _ => {}
            }

            result.push(stmt);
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
        let (B::BIdentifier(binding), Some(value)) = (last.binding.data, last.value) else {
            return false;
        };
        let id = binding.r#ref;
        if self.symbols[id.inner_index() as usize].use_count_estimate != 1 {
            return false;
        }

        // Inlined, the class would lose its name.
        let must_stay = value.data.e_class().is_some_and(|it| it.has_auto_accessor)
            // Only a bundle may take away the name that a function or a class gets from its variable.
            || ((!self.options.bundle || self.options.features.minify_keep_names)
                && value.is_anonymous_named());

        // Try to substitute the identifier with the initializer. This will
        // fail if something with side effects is in between the declaration
        // and the usage.
        if must_stay || !self.substitute_single_use_symbol_in_stmt(stmt, id, value, steps) {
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
        *into = prev.value.join_with_comma(*into);
        result.pop();
        true
    }

    fn append_if_body_preserving_scope(&mut self, stmts: &mut ListManaged<'a, Stmt>, body: Stmt) {
        match body.data {
            StmtData::SBlock(block) if !stmts_care_about_scope(&block.stmts) => {
                stmts.extend_from_slice(&block.stmts)
            }
            _ if statement_cares_about_scope(&body) => stmts
                .push(self.stmts_to_single_stmt(body.loc, self.arena.alloc_slice_copy(&[body]))),
            _ => stmts.push(body),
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
            self.append_if_body_preserving_scope(stmts, live);
        }
        true
    }

    /// Whether a "case" or "catch" that cannot run is dead code, so that a bundle leaves out what it imports.
    pub(crate) fn should_find_dead_clauses(&self) -> bool {
        !self.may_be_commonjs_with_imports
            && self.options.bundle
            && !self.options.features.is_library
            && self.fn_or_arrow_data_visit.is_outside_fn_or_arrow
    }

    /// Whether "switch (test)" jumps to "case value:" when it gets that far.
    fn compare_to_case(&mut self, test: Expr, case: &Case) -> Equality {
        match case.value {
            Some(value) => ExprData::eql::<_, StrictEql>(&test.data, &value.data, self),
            None => Equality::Unknown,
        }
    }

    /// For each case, whether it never runs and declares nothing that the other cases see.
    #[inline(never)]
    pub(crate) fn find_dead_cases(&mut self, s: &S::Switch) -> Vec<bool> {
        let taken = s
            .cases
            .iter()
            .position(|case| matches!(self.compare_to_case(s.test, case), Equality::Equal));
        let mut is_fall_through = false;
        let dead_cases = s.cases.iter().enumerate().map(|(i, case)| {
            let can_match = match taken {
                Some(taken) if i > taken || case.value.is_none() => false,
                _ => !matches!(self.compare_to_case(s.test, case), Equality::NotEqual),
            };
            let is_live = can_match || is_fall_through;
            is_fall_through = is_live && case_body_could_have_fall_through(&case.body);
            !is_live && !stmts_care_about_scope(&case.body)
        });
        dead_cases.collect()
    }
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

fn case_body_could_have_fall_through(mut stmts: &[Stmt]) -> bool {
    while let Some(&last) = stmts.last() {
        match last.data {
            StmtData::SBlock(block) => stmts = block.stmts.slice(),
            _ => return !is_jump_statement(last),
        }
    }
    true
}
