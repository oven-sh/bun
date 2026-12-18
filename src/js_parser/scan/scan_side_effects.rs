#![warn(unused_must_use)]
use crate::p::P;
use bun_alloc::AstArena;
use bun_ast::known_value::{self, Known};
use bun_ast::simplify::{self, HelperContext};
use bun_ast::symbol;
use bun_ast::{self, Binding, Expr, ExprData, G, Ref, Stmt, StmtData};
use bun_collections::VecExt;

pub struct SideEffects;

impl<'a, const TS: bool> HelperContext<'a> for P<'a, '_, TS> {
    #[inline]
    fn arena(&self) -> &'a AstArena<'a> {
        self.arena
    }

    #[inline]
    fn stack_check(&self) -> bun_core::StackCheck {
        self.stack_check
    }

    #[inline]
    fn is_unbound(&self, ref_: Ref) -> bool {
        self.symbols[ref_.inner_index() as usize].kind == symbol::Kind::Unbound
    }

    fn ends_script(&self, call: &bun_ast::E::Call) -> bool {
        self.is_last_call(call)
    }

    fn awaits_inlining(&self, expr: Expr) -> bool {
        self.options.bundle && self.starts_with_single_use_local(expr)
    }

    #[inline]
    fn can_be_removed_if_unused(&mut self, expr: &Expr) -> bool {
        self.can_skip_evaluating(expr)
    }

    #[inline]
    fn should_mangle(&self) -> bool {
        P::should_mangle(self)
    }
}

impl SideEffects {
    pub(crate) fn simplify_boolean<'a, const TS: bool>(p: &mut P<'a, '_, TS>, expr: Expr) -> Expr {
        if !p.options.features.dead_code_elimination {
            return expr;
        }
        simplify::simplify_boolean_expr(p, expr)
    }

    // Re-exports of ExprData methods.
    #[inline(always)]
    pub(crate) fn to_number(data: &ExprData) -> Option<f64> {
        data.to_number()
    }
    #[inline(always)]
    pub(crate) fn typeof_(data: &ExprData) -> Option<&'static [u8]> {
        data.to_typeof()
    }

    pub(crate) fn is_primitive_to_reorder(data: &ExprData) -> bool {
        matches!(
            data,
            ExprData::ENull(_)
                | ExprData::EUndefined(_)
                | ExprData::EString(_)
                | ExprData::EBoolean(_)
                | ExprData::EBranchBoolean(_)
                | ExprData::ENumber(_)
                | ExprData::EBigInt(_)
                | ExprData::EInlinedEnum(_)
                | ExprData::ERequireMain
        )
    }

    pub(crate) fn simplify_unused_expr<'a, const TS: bool>(
        p: &mut P<'a, '_, TS>,
        expr: Expr,
    ) -> Option<Expr> {
        if !p.options.features.dead_code_elimination {
            // The parser made every directive an `S::Directive`, so this string is not one. It
            // prints as a template literal: as a string at the head of a body it would be one.
            // The mark goes on a copy, because an inlined constant shares its node.
            if let ExprData::EString(string) = expr.data
                && !string.prefer_template
                && !p.options.keep_directives
            {
                let mut copy = string.shallow_clone();
                copy.prefer_template = true;
                return Some(p.new_expr(copy, expr.loc));
            }
            return Some(expr);
        }
        simplify::simplify_unused_expr(p, expr)
    }

    fn find_identifiers(binding: Binding, decls: &mut Vec<G::Decl>) {
        match binding.data {
            bun_ast::binding::Data::BIdentifier(_) => {
                decls.push(G::Decl {
                    binding,
                    value: None,
                });
            }
            bun_ast::binding::Data::BArray(array) => {
                for item in array.items.slice() {
                    Self::find_identifiers(item.binding, decls);
                }
            }
            bun_ast::binding::Data::BObject(obj) => {
                for item in obj.properties.slice() {
                    Self::find_identifiers(item.value, decls);
                }
            }
            _ => {}
        }
    }

    /// "for (var {a, b = c} of d)" => "for (var [a, b] of d)". esbuild prints "for (var a, b of d)", which does not parse.
    fn should_keep_loop_variables(init: Stmt, bump: &AstArena) -> bool {
        let should_keep = Self::should_keep_stmt_in_dead_control_flow(init, bump);
        if let StmtData::SLocal(mut local) = init.data
            && local.decls.len() > 1
        {
            let items =
                bump.alloc_slice_fill_iter(local.decls.iter().map(|decl| bun_ast::ArrayBinding {
                    binding: decl.binding,
                    default_value: None,
                }));
            let pattern = bun_ast::B::Array {
                items: bun_ast::StoreSlice::new_mut(items),
                has_spread: false,
                is_single_line: true,
            };
            local.decls.truncate(1);
            local.decls[0].binding = Binding::alloc(bump, pattern, init.loc);
        }
        should_keep
    }

    pub(crate) fn should_keep_stmts_in_dead_control_flow(
        stmts: bun_ast::StmtNodeList,
        bump: &AstArena,
    ) -> bool {
        for child in stmts.slice() {
            if Self::should_keep_stmt_in_dead_control_flow(*child, bump) {
                return true;
            }
        }
        false
    }

    /// Whether one of the statements must be kept. If so, only those that must be are left in the list.
    fn trim_stmts_in_dead_control_flow(
        stmts: &mut bun_ast::StoreSlice<Stmt>,
        bump: &AstArena,
    ) -> bool {
        let list = stmts.slice();
        let must_be_kept = |stmt: &Stmt| Self::should_keep_stmt_in_dead_control_flow(*stmt, bump);
        let Some(first) = list.iter().position(must_be_kept) else {
            return false;
        };
        Self::retain_stmts_and_lexical_declarations(stmts, |index, stmt| {
            index == first || (index > first && must_be_kept(stmt))
        });
        true
    }

    /// A `let`, a `const` or a class stays: it keeps a function of its name from being hoisted.
    fn retain_stmts_and_lexical_declarations(
        stmts: &mut bun_ast::StoreSlice<Stmt>,
        is_retained: impl Fn(usize, &Stmt) -> bool,
    ) {
        let list = stmts.slice_mut();
        let mut kept = 0;
        for index in 0..list.len() {
            let stmt = list[index];
            if is_retained(index, &stmt)
                || matches!(stmt.data, StmtData::SLocal(_) | StmtData::SClass(_))
            {
                list[kept] = stmt;
                kept += 1;
            }
        }
        *stmts = bun_ast::StoreSlice::new_mut(&mut list[..kept]);
    }

    /// If this is in a dead branch, then we want to trim as much dead code as we
    /// can. Everything can be trimmed except for hoisted declarations ("var" and
    /// "function"), which affect the parent scope. For example:
    ///
    ///   function foo() {
    ///     if (false) { var x; }
    ///     x = 1;
    ///   }
    ///
    /// We can't trim the entire branch as dead or calling foo() will incorrectly
    /// assign to a global variable instead.
    ///
    /// Caller is expected to first check `p.options.dead_code_elimination` so we only check it once.
    pub(crate) fn should_keep_stmt_in_dead_control_flow(stmt: Stmt, bump: &AstArena) -> bool {
        match stmt.data {
            // Omit these statements entirely
            StmtData::SEmpty(_)
            | StmtData::SExpr(_)
            | StmtData::SThrow(_)
            | StmtData::SReturn(_)
            | StmtData::SBreak(_)
            | StmtData::SContinue(_)
            | StmtData::SClass(_)
            | StmtData::SDebugger(_) => false,

            StmtData::SLocal(mut local) => {
                if local.kind != bun_ast::S::Kind::KVar {
                    // Omit these statements entirely
                    return false;
                }

                // Omit everything except the identifiers

                // common case: single var foo = blah, don't need to allocate
                if local.decls.len_u32() == 1
                    && matches!(
                        local.decls.at(0).binding.data,
                        bun_ast::binding::Data::BIdentifier(_)
                    )
                {
                    let prev_binding = local.decls.at(0).binding;
                    *local.decls.mut_(0) = G::Decl {
                        binding: prev_binding,
                        value: None,
                    };
                    return true;
                }

                let mut decls: Vec<G::Decl> = Vec::with_capacity(local.decls.len_u32() as usize);
                for i in 0..(local.decls.len_u32() as usize) {
                    let binding = local.decls.at(i).binding;
                    Self::find_identifiers(binding, &mut decls);
                }

                // Drop the statement entirely when the destructuring pattern binds no
                // identifiers — e.g. `if (0) var []`. An empty `var;` is invalid syntax,
                // and the printer asserts it never sees an empty decl list.
                if decls.is_empty() {
                    return false;
                }

                local.decls = bun_alloc::AstAlloc::vec_from_iter(decls);
                true
            }

            StmtData::SBlock(mut block) => {
                Self::trim_stmts_in_dead_control_flow(&mut block.stmts, bump)
            }

            StmtData::STry(mut try_stmt) => {
                let try_stmt = &mut *try_stmt;
                let mut lists = [
                    Some(&mut try_stmt.body),
                    try_stmt.catch.as_mut().map(|it| &mut it.body),
                    try_stmt.finally.as_mut().map(|it| &mut it.stmts),
                ];
                let is_kept = lists.each_mut().map(|list| {
                    (list.as_mut())
                        .is_some_and(|list| Self::trim_stmts_in_dead_control_flow(list, bump))
                });
                if !is_kept.contains(&true) {
                    return false;
                }
                for (list, is_kept) in lists.into_iter().zip(is_kept) {
                    if let Some(list) = list
                        && !is_kept
                    {
                        Self::retain_stmts_and_lexical_declarations(list, |_, _| false);
                    }
                }
                true
            }

            StmtData::SIf(if_) => {
                if Self::should_keep_stmt_in_dead_control_flow(if_.yes, bump) {
                    return true;
                }
                match if_.no {
                    Some(no) => Self::should_keep_stmt_in_dead_control_flow(no, bump),
                    None => false,
                }
            }

            StmtData::SWhile(while_) => {
                Self::should_keep_stmt_in_dead_control_flow(while_.body, bump)
            }

            StmtData::SDoWhile(do_while) => {
                Self::should_keep_stmt_in_dead_control_flow(do_while.body, bump)
            }

            StmtData::SFor(for_) => {
                if let Some(init_) = for_.init {
                    if Self::should_keep_stmt_in_dead_control_flow(init_, bump) {
                        return true;
                    }
                }
                Self::should_keep_stmt_in_dead_control_flow(for_.body, bump)
            }

            StmtData::SForIn(for_) => {
                Self::should_keep_loop_variables(for_.init, bump)
                    || Self::should_keep_stmt_in_dead_control_flow(for_.body, bump)
            }

            StmtData::SForOf(for_) => {
                Self::should_keep_loop_variables(for_.init, bump)
                    || Self::should_keep_stmt_in_dead_control_flow(for_.body, bump)
            }

            StmtData::SLabel(label) => {
                Self::should_keep_stmt_in_dead_control_flow(label.stmt, bump)
            }

            _ => true,
        }
    }

    #[inline]
    pub(crate) fn to_null_or_undefined<'a, const TS: bool>(
        p: &P<'a, '_, TS>,
        exp: &ExprData,
    ) -> Option<Known> {
        if !p.options.features.dead_code_elimination {
            return None;
        }
        known_value::to_null_or_undefined_with_side_effects(exp, p.stack_check)
    }

    #[inline]
    pub(crate) fn to_boolean<'a, const TS: bool>(
        p: &P<'a, '_, TS>,
        exp: &ExprData,
    ) -> Option<Known> {
        if !p.options.features.dead_code_elimination {
            return None;
        }
        known_value::to_boolean_with_side_effects(exp, p.stack_check)
    }
}
