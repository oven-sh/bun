//! What `exports` and `module` refer to in a file.

use bun_ast::G::Decl;
use bun_ast::b::B as BData;
use bun_ast::symbol::{Kind, follow_symbols};
use bun_ast::{
    B, DeclaredSymbol, DeclaredSymbolList, E, Expr, ExprData, ExprNodeList, G, Loc, LocalKind,
    OpCode, Part, Range, Ref, S, Stmt, StmtData, Target,
};
use bun_collections::VecExt as _;
use bun_core::strings;
use bun_resolve_builtins::{Alias, Cfg};

use crate::p::P;
use crate::parser::options::Format;

impl<'a> P<'a, '_> {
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
        // There, each module has a `require` of its own, so that it has one does not tell whose it is.
        let is_own_in_dev_server = self.reassignments.assigns_module_require
            && self.options.output_format == Format::InternalBakeDev;
        let require_hidden_from = if is_own_in_dev_server {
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
        self.is_module_initialized && end != i32::MAX && !runs_before
    }

    /// Whether "module.require()" stays as it is written. At run time, the `module` of a CommonJS file has a `require`, which the
    /// program may have replaced. A file with the syntax of an ES module has no `module`.
    pub(crate) fn keeps_module_require(&self) -> bool {
        self.options.features.commonjs_at_runtime
            && !self.options.bundle
            && !self.has_es_module_syntax
            && !self.options.is_without_commonjs_wrapper
    }

    /// Whether the target of a call is the "module.require" that `keeps_module_require` is about.
    pub(crate) fn is_kept_module_require(&self, target: &Expr) -> bool {
        let object = match target.data {
            ExprData::EDot(dot)
                if dot.name.slice() == b"require" && dot.optional_chain.is_none() =>
            {
                dot.target
            }
            ExprData::EIndex(index) if index.optional_chain.is_none() => match index.index.data {
                ExprData::EString(name) if name.eql_comptime(b"require") => index.target,
                _ => return false,
            },
            _ => return false,
        };
        matches!(object.data, ExprData::EIdentifier(id) if id.ref_.eql(self.module_ref))
            && self.keeps_module_require()
    }

    /// The transpiler prints `require("bun:fs")` as `require("fs")`, and so it does with `module.require("bun:fs")`. The loader
    /// doesn't know the longer name.
    pub(crate) fn print_builtin_as_in_require(&mut self, name: &mut Expr) {
        match name.data {
            ExprData::EString(mut text) => {
                text.resolve_rope_if_needed(self.arena);
                if let Some(builtin) = Alias::bun_prefixed_builtin(text.string(self.arena)) {
                    *name = self.new_expr(E::String::init(builtin), name.loc);
                }
            }
            ExprData::EIf(mut choice) => {
                self.print_builtin_as_in_require(&mut choice.yes);
                self.print_builtin_as_in_require(&mut choice.no);
            }
            _ => {}
        }
    }

    /// Whether the file has no other use of `module` than to call the `module.require` that it keeps, so nothing in it replaces that.
    pub(crate) fn only_calls_module_require(&self) -> bool {
        let uses = self.symbols[self.module_ref.inner_index() as usize].use_count_estimate;
        uses > 0 && uses == self.module_requires_kept
    }

    /// Whether this can be "module.require" in a bundled file that also declares `module`, other than with a plain "var module".
    pub(crate) fn is_require_of_declared_module(&self, expr: Expr) -> bool {
        self.options.bundle
            && (self.is_module_initialized || self.has_function_named_module_in_block)
            && match expr.data {
                ExprData::EDot(e) => self.is_named_module(e.target),
                // "module[q]" can become it when `q` is replaced by its value.
                ExprData::EIndex(e) => self.is_named_module(e.target),
                _ => false,
            }
    }

    fn own_module_require(&mut self, loc: Loc) -> Expr {
        self.record_usage(self.module_ref);
        let require = E::Dot {
            target: Expr::init_identifier(self.module_ref, loc),
            name: b"require".as_slice().into(),
            name_loc: loc,
            ..Default::default()
        };
        self.new_expr(require, loc)
    }

    /// The `module` of a bundled file has no `require`. If there is one, the file or a function that it passed `module` to has set
    /// it. In the entry point of a CommonJS bundle, `module` is that of the runtime: "module.require !== module_require".
    fn has_own_module_require(&mut self, loc: Loc) -> Expr {
        let left = self.own_module_require(loc);
        let Some(right) = self.original_module_require(loc) else {
            return left;
        };
        let is_other = E::Binary {
            left,
            right,
            op: OpCode::BinStrictNe,
        };
        self.new_expr(is_other, loc)
    }

    fn has_module_of_runtime(&self) -> bool {
        self.options.output_format == Format::Cjs && self.options.is_entry_point
    }

    /// Whether `module.require` of this path must not become `require`: the file can assign to that, and the path is not bundled.
    pub(crate) fn needs_original_module_require(&mut self, path: &[u8]) -> bool {
        self.has_module_of_runtime()
            && self.reassignments.may_assign(b"require", self.define)
            && (path.starts_with(b"bun:") || Alias::has(path, Target::Node, Cfg::default()))
    }

    /// What `module.require` is before the entry point of a CommonJS bundle runs. The variable `require` does not tell, as a file
    /// can assign to it, and it is another function in Node.js.
    fn original_module_require(&mut self, loc: Loc) -> Option<Expr> {
        if !self.has_module_of_runtime() {
            return None;
        }
        if !self.module_require_ref.is_valid() {
            self.module_require_ref = self.declare_generated_symbol(Kind::Other, b"module_require");
        }
        self.record_usage(self.module_require_ref);
        Some(Expr::init_identifier(self.module_require_ref, loc))
    }

    /// "var module_require = module && module.require", in front of the file's code.
    pub(crate) fn declaration_of_module_require(&mut self) -> Option<Part> {
        let ref_ = self.module_require_ref;
        if !ref_.is_valid() {
            return None;
        }
        let loc = Loc::EMPTY;
        self.record_usage(self.module_ref);
        let value = E::Binary {
            left: Expr::init_identifier(self.module_ref, loc),
            right: self.own_module_require(loc),
            op: OpCode::BinLogicalAnd,
        };
        let local = S::Local {
            kind: LocalKind::KVar,
            decls: G::DeclList::init_one(Decl {
                binding: self.b(B::Identifier { r#ref: ref_ }, loc),
                value: Some(self.new_expr(value, loc)),
            }),
            ..Default::default()
        };
        let mut declared_symbols = DeclaredSymbolList::init_capacity(1).expect("oom");
        declared_symbols.append_assume_capacity(DeclaredSymbol {
            ref_,
            is_top_level: true,
        });
        let stmt = self.s(local, loc);
        Some(Part {
            stmts: self.arena.alloc_slice_copy(&[stmt]).into(),
            declared_symbols,
            symbol_uses: self.take_symbol_uses(),
            ..Default::default()
        })
    }

    /// "module.require ? module.require(path) : require(path)", for a path that is bundled.
    pub(crate) fn prefer_own_module_require(
        &mut self,
        path: Expr,
        bundled: Expr,
        loc: Loc,
    ) -> Expr {
        let test = self.has_own_module_require(loc);
        let own = E::Call {
            target: self.own_module_require(loc),
            args: ExprNodeList::init_one(path),
            ..Default::default()
        };
        let yes = self.new_expr(own, loc);
        self.new_expr(
            E::If {
                test,
                yes,
                no: bundled,
            },
            loc,
        )
    }

    /// "(module.require ? module.require : require).call(module, ...args)", for a path that is only known at run time.
    pub(crate) fn call_own_module_require_or(&mut self, require: Expr, args: &[Expr]) -> E::Call {
        let loc = require.loc;
        let no = match self.original_module_require(loc) {
            Some(left) => {
                let either = E::Binary {
                    left,
                    right: require,
                    op: OpCode::BinLogicalOr,
                };
                self.new_expr(either, loc)
            }
            None => require,
        };
        let either = E::If {
            test: self.has_own_module_require(loc),
            yes: self.own_module_require(loc),
            no,
        };
        let call = E::Dot {
            target: self.new_expr(either, loc),
            name: b"call".as_slice().into(),
            name_loc: loc,
            ..Default::default()
        };
        self.record_usage(self.module_ref);
        let mut all = vec![Expr::init_identifier(self.module_ref, loc)];
        all.extend_from_slice(args);
        E::Call {
            target: self.new_expr(call, loc),
            args: ExprNodeList::from_slice(&all),
            ..Default::default()
        }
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

    /// `yes` or `no`, if `test` checks for `module`, in the CommonJS wrapper.
    fn choose_by_module<T>(&self, test: Expr, yes: T, no: T) -> Option<T> {
        self.choose_by_check((b"module", b"object"), test, yes, no)
    }

    /// `yes` or `no`, if `test` checks for a variable that is there and has this type: "module", "!module", "module !== void 0",
    /// "typeof module === 'object'" or "typeof module < 'u'".
    pub(crate) fn choose_by_check<T>(
        &self,
        (name, type_name): (&[u8], &[u8]),
        mut test: Expr,
        yes: T,
        no: T,
    ) -> Option<T> {
        let is_variable = |it: Expr| matches!(it.data, ExprData::EIdentifier(id) if self.load_name_from_ref(id.ref_) == name);
        let is_type =
            |it| bun_ast::simplify::operand_of(it, OpCode::UnTypeof).is_some_and(is_variable);
        let mut is_negated = false;
        while let Some(negated) = bun_ast::simplify::operand_of(test, OpCode::UnNot) {
            test = negated;
            is_negated = !is_negated;
        }
        let is_true = match test.data {
            ExprData::EBinary(e) if is_type(e.left) || is_type(e.right) => {
                let is_left = is_type(e.left);
                let other = if is_left { e.right } else { e.left };
                let order = type_name.cmp(other.data.e_string()?.string(self.arena));
                let order = if is_left { order } else { order.reverse() };
                match e.op {
                    OpCode::BinLooseEq | OpCode::BinStrictEq => order.is_eq(),
                    OpCode::BinLooseNe | OpCode::BinStrictNe => order.is_ne(),
                    OpCode::BinLt => order.is_lt(),
                    OpCode::BinLe => order.is_le(),
                    OpCode::BinGt => order.is_gt(),
                    OpCode::BinGe => order.is_ge(),
                    _ => return None,
                }
            }
            ExprData::EBinary(e)
                if (is_variable(e.left) && self.is_undefined_or_null(e.right))
                    || (is_variable(e.right) && self.is_undefined_or_null(e.left)) =>
            {
                match e.op {
                    OpCode::BinLooseEq | OpCode::BinStrictEq => false,
                    OpCode::BinLooseNe | OpCode::BinStrictNe => true,
                    _ => return None,
                }
            }
            _ if is_variable(test) => true,
            _ => return None,
        };
        Some(if is_true != is_negated { yes } else { no })
    }

    fn is_undefined_or_null(&self, expr: Expr) -> bool {
        match expr.data {
            ExprData::ENull(_) | ExprData::EUndefined(_) => true,
            ExprData::EUnary(e) => e.op == OpCode::UnVoid && e.value.is_primitive_literal(),
            ExprData::EIdentifier(id) => self.load_name_from_ref(id.ref_) == b"undefined",
            _ => false,
        }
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

    /// "typeof exports" => "typeof undefined" in a bundled ES module, and the same for "module"
    pub(crate) fn fold_commonjs_check_in_esm(&mut self, operand: &mut Expr) {
        // CommonJS that is written in TypeScript has "export" too, if only for its types.
        if !self.options.ts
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

    /// "module.exports = ...", "exports.foo = ..." and "module.exports.foo = ..."
    pub(crate) fn warn_about_commonjs_export_in_esm(&mut self, assign_target: Expr) {
        if !self.options.ts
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
