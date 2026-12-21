//! What `exports` and `module` refer to in a file.

use bun_ast::G::Decl;
use bun_ast::b::B as BData;
use bun_ast::symbol::{Kind, Use, follow_symbols};
use bun_ast::{Expr, ExprData, Loc, OpCode, Part, Range, Ref, Stmt, StmtData};
use bun_core::strings;

use crate::p::P;
use crate::parser::UsedAs;

impl<'a, const TYPESCRIPT: bool> P<'a, '_, TYPESCRIPT> {
    pub(crate) fn declare_exports_and_module(&mut self) {
        // You can still use "require" in ESM, just not "module" or "exports". Unlike
        // esbuild, only syntax counts: Bun runs CommonJS in a "type": "module" package.
        let kind = match self.why_es_module() {
            Some(_) => Kind::Unbound,
            None => Kind::Hoisted,
        };
        self.exports_ref = self.declare_common_js_symbol(kind, b"exports");
        self.module_ref = self.declare_common_js_symbol(kind, b"module");
        self.may_be_commonjs_with_imports = self.options.bundle
            && self.has_es_module_syntax
            && kind == Kind::Hoisted
            && (strings::contains(self.source.contents(), b"exports")
                || strings::contains(self.source.contents(), b"module"));
    }

    /// After "var exports = {}", "exports" is not "module.exports". Runs after `scan_for_hidden_module`, before `stmts` are visited.
    pub(crate) fn scan_for_rebound_exports(&mut self, stmts: &[Stmt]) {
        if self.is_redeclared(b"exports", self.exports_ref)
            && (self.is_module_initialized || !self.var_exports_keeps_value(stmts))
        {
            self.deoptimize_common_js_named_exports();
        }
    }

    /// Whether the only declaration of the name is "var exports" or "var exports = module.exports".
    #[cold]
    fn var_exports_keeps_value(&self, stmts: &[Stmt]) -> bool {
        let is_module = |expr: Expr| {
            matches!(expr.data, ExprData::EIdentifier(id)
            if (self.module_scope().members.get(self.load_name_from_ref(id.ref_))).is_some_and(|it| it.ref_ == self.module_ref))
        };
        let keeps_value = |decl: &Decl| {
            matches!(decl.binding.data, BData::BIdentifier(id) if id.r#ref == self.exports_ref)
                && decl.value.is_none_or(|it| matches!(it.data, ExprData::EDot(e) if e.name.slice() == b"exports" && is_module(e.target)))
        };
        (self.symbols.iter().filter(|it| it.original_name == b"exports")).count() == 1
            && (stmts.iter()).any(|it| matches!(it.data, StmtData::SLocal(local) if local.decls.iter().any(keeps_value)))
    }

    /// Whether the file has a top-level "var" for this parameter of its CommonJS wrapper.
    pub(crate) fn is_redeclared(&self, name: &[u8], ref_: Ref) -> bool {
        let member = self.module_scope().members.get(name);
        member.is_some_and(|member| member.ref_.eql(ref_) && !member.loc.is_empty())
    }

    /// "var module" keeps the value of the CommonJS wrapper's parameter, and "var module = {}" hides it.
    /// `stmts` are those of the file, before the visit pass.
    pub(crate) fn scan_for_hidden_module(&mut self, stmts: &[Stmt]) {
        if !self.is_redeclared(b"module", self.module_ref) {
            return;
        }
        let is_module = |ref_| follow_symbols(&self.symbols, ref_).eql(self.module_ref);
        // Each declaration has its own symbol, linked to that of the last one.
        let linked = (self.symbols.iter())
            .filter(|symbol| symbol.has_link() && is_module(symbol.link.get()))
            .count();
        let count = |stmt: &Stmt, is_harmless: &dyn Fn(Expr) -> bool| match stmt.data {
            StmtData::SLocal(local) => (local.decls.iter())
                .filter(
                    |it| matches!(it.binding.data, BData::BIdentifier(id) if is_module(id.r#ref)),
                )
                .filter(|it| it.value.is_none_or(is_harmless))
                .count(),
            _ => 0,
        };
        let without_value = stmts.iter().map(|it| count(it, &|_| false)).sum::<usize>();
        self.is_module_initialized = without_value < linked + 1;
        let has_only_harmless = |is_lenient: bool| {
            let harmless = (stmts.iter())
                .map(|stmt| match stmt.data {
                    // "if (typeof module === 'undefined') var module = {}"
                    StmtData::SIf(s) => {
                        let checked = s.no.filter(|_| is_lenient);
                        let dead = self.choose_by_module(s.test, checked, Some(s.yes));
                        dead.flatten().map_or(0, |dead| match dead.data {
                            StmtData::SBlock(block) => {
                                block.stmts.iter().map(|it| count(it, &|_| true)).sum()
                            }
                            _ => count(&dead, &|_| true),
                        })
                    }
                    _ => count(stmt, &|value| self.evaluates_to_module(value, is_lenient)),
                })
                .sum::<usize>();
            harmless > linked
        };
        let is_hidden = !has_only_harmless(false);
        let require_hidden_from = if !is_hidden || self.reassignments.assigns_module_require {
            Loc::EMPTY
        } else if has_only_harmless(true) {
            Loc { start: i32::MAX }
        } else {
            let keeps_module = |stmt: &&Stmt| match stmt.data {
                StmtData::SLocal(local) => local.decls.iter().all(|it| match it.binding.data {
                    BData::BIdentifier(id) if is_module(id.r#ref) => {
                        (it.value).is_none_or(|value| self.evaluates_to_module(value, true))
                    }
                    BData::BIdentifier(_) => true,
                    _ => false,
                }),
                StmtData::SExpr(_)
                | StmtData::SFunction(_)
                | StmtData::SClass(_)
                | StmtData::SComment(_)
                | StmtData::SDirective(_)
                | StmtData::SEmpty(_) => true,
                _ => false,
            };
            let end = stmts.iter().take_while(keeps_module).count();
            stmts.get(end).map_or(Loc::EMPTY, |it| it.loc)
        };
        self.is_module_hidden = is_hidden;
        self.module_require_hidden_from = require_hidden_from;
    }

    /// Whether the `module.require` at this place is not that of the CommonJS wrapper, or may not be.
    pub(crate) fn is_module_require_hidden(&self, loc: Loc) -> bool {
        // Where the file runs, `module` has a `require`, and the file can have set another one.
        if !self.options.bundle {
            return self.is_module_initialized;
        }
        let end = self.module_require_hidden_from.start;
        // "module.require('x'); var module = {}"
        let runs_before = loc.start < end
            && self.fn_or_arrow_data_visit.is_outside_fn_or_arrow
            && self.field_init_class_bodies.is_empty();
        self.is_module_hidden && end != i32::MAX && !runs_before
    }

    pub(crate) fn is_named_module(&self, expr: Expr) -> bool {
        matches!(expr.data, ExprData::EIdentifier(id) if self.load_name_from_ref(id.ref_) == b"module")
    }

    /// "module || {}" or "typeof module === 'object' ? module : {}".
    /// If lenient, also "typeof module === 'object' && module || {}" and the like.
    fn evaluates_to_module(&self, mut expr: Expr, is_lenient: bool) -> bool {
        loop {
            expr = match expr.data {
                ExprData::EBinary(e)
                    if matches!(e.op, OpCode::BinLogicalOr | OpCode::BinNullishCoalescing) =>
                {
                    e.left
                }
                ExprData::EBinary(e) if is_lenient && e.op == OpCode::BinLogicalAnd => {
                    match self.choose_by_module(e.left, e.right, e.left) {
                        Some(value) => value,
                        None => return false,
                    }
                }
                ExprData::EIf(e) => match self.choose_by_module(e.test, e.yes, e.no) {
                    Some(value) => value,
                    None => return false,
                },
                _ => return self.is_named_module(expr),
            };
            if !is_lenient {
                return self.is_named_module(expr);
            }
        }
    }

    /// `yes` or `no`, if `test` is "module", "!module" or "typeof module === 'object'", in the CommonJS wrapper.
    fn choose_by_module<T>(&self, test: Expr, yes: T, no: T) -> Option<T> {
        let is_type = |it| {
            bun_ast::simplify::operand_of(it, OpCode::UnTypeof)
                .is_some_and(|it| self.is_named_module(it))
        };
        match test.data {
            ExprData::EUnary(e) if e.op == OpCode::UnNot => {
                self.is_named_module(e.value).then_some(no)
            }
            ExprData::EBinary(e) => {
                let name = if is_type(e.left) {
                    e.right
                } else if is_type(e.right) {
                    e.left
                } else {
                    return None;
                };
                let is_object = name.data.e_string()?.eql_comptime(b"object");
                match e.op {
                    OpCode::BinLooseEq | OpCode::BinStrictEq => {
                        Some(if is_object { yes } else { no })
                    }
                    OpCode::BinLooseNe | OpCode::BinStrictNe => {
                        Some(if is_object { no } else { yes })
                    }
                    _ => None,
                }
            }
            _ => self.is_named_module(test).then_some(yes),
        }
    }

    /// Node retries a file of no declared type as an ES module if it does not compile in the CommonJS wrapper.
    pub(crate) fn conflicts_with_commonjs_wrapper(&self) -> bool {
        const PARAMETERS: [&[u8]; 5] = [
            b"exports",
            b"require",
            b"module",
            b"__filename",
            b"__dirname",
        ];
        !TYPESCRIPT
            && bun_core::node_module_flags::detects_module()
            && self.options.features.commonjs_at_runtime
            && self.options.module_type == crate::parser::options::ModuleType::Unknown
            && (PARAMETERS.iter())
                .filter_map(|&name| self.module_scope().members.get(name))
                .map(|member| self.symbols[member.ref_.inner_index() as usize].kind)
                .any(|kind| matches!(kind, Kind::Constant | Kind::Other | Kind::Class))
    }

    /// Removing a dead clause must not turn a CommonJS file into an ES module.
    #[cold]
    pub(crate) fn count_commonjs_use_in_dead_clause(&mut self, ref_: Ref, change: i32) {
        if !self.has_es_module_syntax
            && [self.exports_ref, self.module_ref, self.require_ref].contains(&ref_)
        {
            let count = &mut self.symbols[ref_.inner_index() as usize].use_count_estimate;
            *count = count.saturating_add_signed(change);
        }
    }

    /// Unlike in esbuild, what no define has replaced does not stay a global, which would be that
    /// of the whole bundle. An ES module that uses `exports` without a check gets its namespace object.
    pub(crate) fn bind_exports_and_module(&mut self) {
        for ref_ in [self.exports_ref, self.module_ref] {
            let symbol = &mut self.symbols[ref_.inner_index() as usize];
            if symbol.kind == Kind::Unbound {
                symbol.kind = Kind::Hoisted;
            }
        }
    }

    /// An ES module stores `exports.foo` on its namespace object unless a top-level statement declares the export, so
    /// the parts that name it need that object.
    pub(crate) fn use_exports_for_undeclared_names(&mut self, parts: &mut [Part]) {
        // A named use does not count as one of the object.
        self.reads_any_own_export = self.passes_exports_as_this
            || self.symbols[self.exports_ref.inner_index() as usize].use_count_estimate > 0;
        for export in self.commonjs_named_exports.values() {
            if !export.needs_decl {
                continue;
            }
            for part in parts.iter_mut() {
                let Some(uses) = part.symbol_uses.get(&export.loc_ref.ref_) else {
                    continue;
                };
                let count = uses.count_estimate();
                (part.symbol_uses)
                    .get_or_put_value(self.exports_ref, Use::default())
                    .value_ptr
                    .merge(Use::unscoped(count));
                self.symbols[self.exports_ref.inner_index() as usize].use_count_estimate += count;
            }
        }
    }

    /// "typeof exports" => "typeof undefined" in a bundled ES module, and the same for "module"
    pub(crate) fn fold_commonjs_check_in_esm(&mut self, operand: &mut Expr) {
        // CommonJS that is written in TypeScript has "export" too, if only for its types.
        if !TYPESCRIPT
            && self.options.bundle
            && let ExprData::EIdentifier(id) = operand.data
            && (id.ref_.eql(self.exports_ref) || id.ref_.eql(self.module_ref))
            && self.why_es_module().is_some()
        {
            self.ignore_usage(id.ref_);
            operand.data = ExprData::EUndefined(bun_ast::E::Undefined {});
            self.has_commonjs_check_in_esm = true;
        }
    }

    /// What such a check guards must not become an export, which can turn the file into CommonJS.
    pub(crate) fn may_be_behind_commonjs_check(&self) -> bool {
        self.has_commonjs_check_in_esm
            && self.commonjs_named_exports.count() == 0
            && !(self.is_in_module_scope()
                && !self.is_inside_single_stmt_body
                && matches!(self.stmt_expr_value, ExprData::EBinary(e) if e.op == OpCode::BinAssign))
    }

    pub(crate) fn why_es_module(&self) -> Option<(&'static str, Range)> {
        [
            ("\"export\"", self.esm_export_keyword),
            ("top-level \"await\"", self.top_level_await_keyword),
        ]
        .into_iter()
        .find(|(_, keyword)| !keyword.is_empty())
    }

    /// The identifier in "exports" or "module.exports", unless the code declares it.
    fn root_of_exports(&self, expr: Expr) -> Option<(&'static str, Range)> {
        let (name, root) = match expr.data {
            ExprData::EDot(dot) if dot.name == b"exports" => ("module", dot.target),
            _ => ("exports", expr),
        };
        let ExprData::EIdentifier(id) = root.data else {
            return None;
        };
        if self.load_name_from_ref(id.ref_) != name.as_bytes() {
            return None;
        }
        let is_declared = self
            .open_scopes()
            .find_map(|scope| scope.members.get(name.as_bytes()))
            .is_some_and(|member| {
                !member.ref_.eql(self.exports_ref)
                    && !member.ref_.eql(self.module_ref)
                    && self.symbols[member.ref_.inner_index() as usize].kind != Kind::Unbound
            });
        let len = name.len() as i32;
        (!is_declared).then_some((name, Range { loc: root.loc, len }))
    }

    /// "exports.foo = ...", "exports[foo] = ..." and "module.exports.foo = ..."
    pub(crate) fn note_store_on_exports_in_esm(&mut self, assign_target: Expr) {
        if self.options.bundle
            && !self.stores_on_exports_in_esm
            && !self.is_control_flow_dead
            && self.why_es_module().is_some()
        {
            let object = match assign_target.data {
                ExprData::EDot(dot) => dot.target,
                ExprData::EIndex(index) => index.target,
                _ => return,
            };
            self.stores_on_exports_in_esm = self.root_of_exports(object).is_some();
        }
    }

    pub(crate) fn note_use_of_exports_object(&mut self, used_as: UsedAs) {
        self.exports_escape |= !self.is_control_flow_dead
            && !used_as.is_object()
            && used_as != UsedAs::ObjectKeysArgument;
    }

    pub(crate) fn may_store_on_exports(&self) -> bool {
        self.stores_on_exports_in_esm || self.exports_escape
    }

    /// "module.exports = ...", "exports.foo = ..." and "module.exports.foo = ..."
    pub(crate) fn warn_about_commonjs_export_in_esm(&mut self, assign_target: Expr) {
        if !TYPESCRIPT
            && let ExprData::EDot(dot) = assign_target.data
            && !self.is_control_flow_dead
            && !self.did_warn_about_commonjs_in_esm
            && let Some((why, keyword)) = self.why_es_module()
            && let Some((name, range)) = self
                .root_of_exports(assign_target)
                .or_else(|| self.root_of_exports(dot.target))
            && !self.source.path.is_node_module()
        {
            self.did_warn_about_commonjs_in_esm = true;
            self.log().add_range_warning_fmt_with_note(
                Some(self.source),
                range,
                format_args!(
                    "The CommonJS \"{name}\" variable does not exist in an ECMAScript module and may not work as expected"
                ),
                format_args!(
                    "This file is considered to be an ECMAScript module because of the {why} keyword here"
                ),
                keyword,
            );
        }
    }
}
