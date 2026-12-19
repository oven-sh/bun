#![warn(unused_must_use)]
//! AST visitor pass: visits statements, expressions, bindings, function bodies,
//! classes, and declarations. This is the second pass after parsing.

mod mangle_expr;
mod mangle_stmts;
pub(crate) mod substitute;
pub mod visit_binary;
mod visit_define;
pub(crate) mod visit_expr;
mod visit_jsx;
pub(crate) mod visit_stmt;

use crate::lexer as js_lexer;
use crate::lower::lower_class::{self, LowerClassContext};
use crate::p::{LowerUsingDeclarationsContext, P};
use crate::parser::{
    ARGUMENTS_STR, FnOnlyDataVisit, FnOrArrowDataVisit, Form, HookCalls, ImportItemForNamespaceMap,
    PrependTempRefsOpts, Ref, RelocateVarsMode, StmtsKind, StrictModeFeature, StringVoidMap,
    UsedAs, VisitArgsOpts, VisitDeclOpts, is_eval_or_arguments,
};
use bun_alloc::{ArenaVec as BumpVec, ArenaVecExt as _};
use bun_ast as js_ast;
use bun_ast::G::{Decl, PropertyKind};
use bun_ast::b::B as BData;
use bun_ast::flags;
use bun_ast::s::Kind as LocalKind;
use bun_ast::scope::{Kind as ScopeKind, Member as ScopeMember};
use bun_ast::symbol::Kind as SymbolKind;
use bun_ast::{B, Binding, BindingNodeIndex, E, Expr, ExprData, G, S, Stmt, StmtData};
use bun_collections::VecExt;
// `parser::SideEffects` is a stub enum without the assoc fns; the real
// `should_keep_stmt_in_dead_control_flow` lives on `ast::side_effects::SideEffects`.
use crate::scan::scan_side_effects::SideEffects;

// In the AST crate, ListManaged is arena-backed.
type ListManaged<'bump, T> = BumpVec<'bump, T>;

impl<'a, const TYPESCRIPT: bool> P<'a, '_, TYPESCRIPT> {
    /// Outside of the current block, `arguments` is not a `let`, for example.
    fn is_arguments_variable_of_function(&self) -> bool {
        let hash = js_ast::Scope::get_member_hash(b"arguments");
        for scope in self.outer_scopes.iter().rev() {
            let member = scope.get_member_with_hash(b"arguments", hash);
            let kind = member.map(|it| self.symbols[it.ref_.inner_index() as usize].kind);
            if scope.kind_stops_hoisting() {
                return matches!(
                    kind,
                    Some(
                        SymbolKind::Arguments
                            | SymbolKind::Hoisted
                            | SymbolKind::HoistedFunction
                            | SymbolKind::GeneratorOrAsyncFunction
                    )
                );
            }
            // A `var` in a block is a variable of the function.
            let is_of_block = kind.is_some_and(|kind| kind != SymbolKind::Hoisted);
            if is_of_block || scope.kind == ScopeKind::With {
                return false;
            }
        }
        false
    }

    /// `{ function arguments$1() {} arguments = arguments$1; }`. Under its own name, the function
    /// in the block of a generator or an async function would replace the arguments object before
    /// the block runs.
    fn store_function_named_arguments(&mut self, name: js_ast::LocRef) -> Stmt {
        let renamed = self.temp_var_name(b"arguments");
        self.symbols[name.ref_.inner_index() as usize].original_name = renamed;
        let arguments = self.new_symbol(SymbolKind::Unbound, b"arguments");
        let left = Expr::init_identifier(arguments, name.loc);
        let right = Expr::init_identifier(name.ref_, name.loc);
        let op = js_ast::OpCode::BinAssign;
        let value = self.new_expr(E::Binary { op, left, right }, name.loc);
        self.s(
            S::SExpr {
                value,
                ..Default::default()
            },
            name.loc,
        )
    }

    fn declare_arguments_in_body(&mut self, stmts: &mut ListManaged<'a, Stmt>, loc: bun_ast::Loc) {
        let arguments = self.new_symbol(SymbolKind::Unbound, ARGUMENTS_STR);
        let mut decls: ListManaged<'a, G::Decl> = ListManaged::new_in(self.arena);
        decls.push(G::Decl {
            binding: self.b(B::Identifier { r#ref: arguments }, loc),
            value: None,
        });
        let variable = self.s(
            S::Local {
                kind: LocalKind::KVar,
                decls: G::DeclList::from_bump_vec(decls),
                ..Default::default()
            },
            loc,
        );
        let is_directive = |stmt: &&Stmt| matches!(stmt.data, StmtData::SDirective(_));
        let directives = stmts.iter().take_while(is_directive).count();
        stmts.insert(directives, variable);
    }

    pub(crate) fn visit_stmts_and_prepend_temp_refs(
        &mut self,
        stmts: &mut ListManaged<'a, Stmt>,
        opts: &mut PrependTempRefsOpts,
    ) {
        debug_assert!(
            !self.scan_only,
            "only_scan_imports_and_do_not_visit must not run this."
        );

        self.visit_stmts(stmts, opts.kind);
    }

    pub(crate) fn record_declared_symbol(&mut self, r#ref: Ref) {
        self.record_declared_symbol_in(r#ref, false);
    }

    /// `own_scope`: the name of a function or class expression, bound in the
    /// expression's own scope rather than the one being visited.
    pub(crate) fn record_declared_symbol_in(&mut self, r#ref: Ref, own_scope: bool) {
        debug_assert!(r#ref.is_symbol());
        self.declared_symbols
            .append(bun_ast::DeclaredSymbol {
                ref_: r#ref,
                is_top_level: !own_scope && self.is_in_module_scope(),
            })
            .expect("oom");
    }

    pub(crate) fn visit_func(
        &mut self,
        mut func: G::Fn,
        open_parens_loc: bun_ast::Loc,
        form: Form,
    ) -> G::Fn {
        debug_assert!(
            !self.scan_only,
            "only_scan_imports_and_do_not_visit must not run this."
        );

        let old_fn_or_arrow_data = self.fn_or_arrow_data_visit;
        let old_fn_only_data = core::mem::take(&mut self.fn_only_data_visit);
        self.fn_or_arrow_data_visit = FnOrArrowDataVisit {
            is_generator_or_async_fn: func.flags.contains(flags::Function::IsAsync)
                || func.flags.contains(flags::Function::IsGenerator),
            is_async_generator: func.flags.contains(flags::Function::IsAsync)
                && func.flags.contains(flags::Function::IsGenerator),
            ..Default::default()
        };
        self.fn_only_data_visit = FnOnlyDataVisit {
            is_this_nested: true,
            is_this_possibly_uninitialized: self.derived_constructor.take()
                == Some(open_parens_loc),
            ..Default::default()
        };

        let entered = self.while_loading.enter_function(open_parens_loc);

        if let Some(name) = func.name {
            if let Some(name_ref) = name.ref_.to_nullable() {
                self.record_declared_symbol_in(name_ref, form == Form::Expression);
            }
        }

        let body_loc = func.body.loc;
        let body_stmts: &'a [Stmt] = func.body.stmts.slice();
        let rc_candidate = self.enter_react_compiler_candidate(
            func.flags
                .contains(flags::Function::IsUniqueFormalParameters),
            self.is_in_module_scope(),
            func.flags
                .contains(flags::Function::HasReactHooksSuppression),
            func.args.slice(),
            func.flags.contains(flags::Function::HasRestArg),
            body_stmts,
        );

        self.push_scope_for_visit_pass(ScopeKind::FunctionArgs, open_parens_loc);
        if let Some(name) = func.name
            && name.ref_.is_valid()
        {
            self.validate_declared_symbol_name(name.loc, self.load_name_from_ref(name.ref_));
        }
        let args: &mut [G::Arg] = func.args.slice_mut();
        self.visit_args(
            args,
            &VisitArgsOpts {
                has_rest_arg: func.flags.contains(flags::Function::HasRestArg),
                body: body_stmts,
                is_unique_formal_parameters: func
                    .flags
                    .contains(flags::Function::IsUniqueFormalParameters),
            },
        );

        self.push_scope_for_visit_pass(ScopeKind::FunctionBody, body_loc);
        // Stmt is Copy — copy the slice into a bump-backed Vec.
        let mut stmts = BumpVec::with_capacity_in(body_stmts.len(), self.arena);
        stmts.extend_from_slice(body_stmts);
        let mut temp_opts = PrependTempRefsOpts {
            kind: StmtsKind::FnBody,
        };
        if let Some(taken) = rc_candidate.taken {
            self.react_compiler_pending = Some(bun_react_compiler::PendingCompile {
                args: func.args,
                flags: func.flags,
                body_loc,
                args_loc: func.open_parens_loc,
                binding: taken.binding,
                own_name: func.name.map(|n| n.ref_).filter(|r| r.is_valid()),
                in_react_hoc: taken.in_react_hoc,
                is_top_level: taken.is_top_level,
            });
        }
        self.visit_stmts_and_prepend_temp_refs(&mut stmts, &mut temp_opts);
        self.react_compiler_pending = None;
        if let Some(result) = self.react_compiler_result.take() {
            func.args = result.args;
            func.flags = result.flags;
            if let Some(b) = rc_candidate.taken.and_then(|it| it.binding) {
                self.record_usage(b);
            }
        }

        if let HookCalls::Seen(hook) = &self.react_refresh.hook_calls {
            self.handle_react_refresh_post_visit_function_body(&mut stmts, hook.signature_cb);
        }

        if self
            .fn_or_arrow_data_visit
            .has_block_function_named_arguments
            && func.arguments_ref.is_valid()
            && !Self::is_simple_parameter_list(
                func.args.slice(),
                func.flags.contains(flags::Function::HasRestArg),
            )
        {
            self.declare_arguments_in_body(&mut stmts, body_loc);
        }

        func.body = G::FnBody {
            stmts: bun_ast::StoreSlice::new_mut(stmts.into_bump_slice_mut()),
            loc: body_loc,
        };

        // A sloppy-mode function with a simple parameter list has a mapped
        // `arguments` object: `arguments[0] = v` rebinds the first parameter.
        if !self.is_strict_mode()
            && func.arguments_ref.is_valid()
            && self.symbols[func.arguments_ref.inner_index() as usize].use_count_estimate > 0
            && Self::is_simple_parameter_list(
                func.args.slice(),
                func.flags.contains(flags::Function::HasRestArg),
            )
        {
            for arg in func.args.slice() {
                if let BData::BIdentifier(id) = arg.binding.data {
                    Self::record_assignment(&mut self.symbols, id.r#ref);
                }
            }
        }

        self.pop_scope();
        self.pop_scope();

        self.react_compiler_may_replace_body = rc_candidate.prev_may_replace_body;
        self.fn_or_arrow_data_visit = old_fn_or_arrow_data;
        self.fn_only_data_visit = old_fn_only_data;
        self.while_loading.functions_around -= entered;

        func
    }

    /// A bundle can be strict where its input is not. Only the last parameter of a name can be read.
    fn rename_duplicate_args(&mut self, args: &[G::Arg]) {
        for arg in args {
            if let BData::BIdentifier(mut id) = arg.binding.data
                && let symbol = &self.symbols[id.r#ref.inner_index() as usize]
                && symbol.has_link()
                && let name = symbol.original_name
                && (self.current_scope.members.get(name)).is_some_and(|last| last.ref_ != id.r#ref)
            {
                id.r#ref = self.generate_temp_ref(Some(name));
            }
        }
    }

    pub(crate) fn visit_args(&mut self, args: &mut [G::Arg], opts: &VisitArgsOpts) {
        let strict_loc = fn_body_contains_use_strict(opts.body);
        let has_simple_args = Self::is_simple_parameter_list(args, opts.has_rest_arg);
        // StringVoidMap::get returns a pool guard; Drop releases.
        let mut duplicate_args_check: Option<bun_collections::pool::PoolGuard<StringVoidMap>> =
            None;

        // Section 15.2.1 Static Semantics: Early Errors: "It is a Syntax Error if
        // FunctionBodyContainsUseStrict of FunctionBody is true and
        // IsSimpleParameterList of FormalParameters is false."
        if let Some(strict_loc) = strict_loc
            && !has_simple_args
        {
            self.log()
                .add_range_error(
                    Some(self.source),
                    self.source.range_of_string(strict_loc),
                    b"Cannot use a \"use strict\" directive in a function with a non-simple parameter list".as_slice(),
                );
        }

        // Section 15.1.1 Static Semantics: Early Errors: "Multiple occurrences of
        // the same BindingIdentifier in a FormalParameterList is only allowed for
        // functions which have simple parameter lists and which are not defined in
        // strict mode code."
        if opts.is_unique_formal_parameters
            || strict_loc.is_some()
            || !has_simple_args
            || self.is_strict_mode()
        {
            duplicate_args_check = Some(StringVoidMap::get());
        } else if self.options.bundle {
            self.rename_duplicate_args(args);
        }

        for arg in args.iter_mut() {
            // reborrow per-iter.
            let dup: Option<&mut StringVoidMap> = duplicate_args_check.as_deref_mut();
            self.visit_binding(arg.binding, dup);
            if let Some(default) = arg.default.as_mut() {
                self.visit_value_of_binding(arg.binding, default);
            }
        }
    }

    pub(crate) fn visit_ts_decorators(&mut self, decs: js_ast::StoreSlice<Expr>) {
        for dec in decs.slice_mut() {
            self.visit_expr(dec);
        }
    }

    pub(crate) fn visit_decls<const IS_POSSIBLY_DECL_TO_REMOVE: bool>(
        &mut self,
        decls: &mut [G::Decl],
        kind: LocalKind,
        is_export: bool,
    ) -> usize {
        let was_const = kind == LocalKind::KConst;
        // A namespace member isn't a module export.
        let can_replace_exports =
            IS_POSSIBLY_DECL_TO_REMOVE && self.enclosing_namespace_arg_ref.is_none();
        let mut j: usize = 0;
        // Iterate by index so kept entries can be written back through `decls[j]`
        // while scanning ahead.
        'outer: for i in 0..decls.len() {
            let decl = &mut decls[i];

            self.visit_binding(decl.binding, None);

            if let Some(counted) = decl.value {
                let mut val = counted.without_counters();
                let prev_require_to_convert_count = self.imports_to_convert_from_require.len();
                let prev_macro_call_count = self.macro_call_count;
                let orig_dead = self.is_control_flow_dead;
                let orig_in_deleted = self.in_deleted_export;
                let mut replacement = None;
                if can_replace_exports {
                    if let BData::BIdentifier(id) = decl.binding.data {
                        let id_ref = id.r#ref;
                        let name = self.load_name_from_ref(id_ref);
                        replacement = self.export_replacement(name);
                        if self.options.features.dead_code_elimination
                            && replacement.is_some_and(|it| !it.is_replace())
                        {
                            self.is_control_flow_dead = true;
                            self.in_deleted_export = true;
                        }
                    }
                }

                if self.options.features.react_fast_refresh {
                    self.react_refresh.last_hook_seen = None;
                }

                debug_assert!(
                    !self.scan_only,
                    "only_scan_imports_and_do_not_visit must not run this."
                );
                let written = val;
                self.propagate_name_of_binding(decl.binding, &val);
                if self.react_compiler.is_some()
                    && let BData::BIdentifier(id) = decl.binding.data
                    && let Some(in_hoc) = self.react_compiler_candidate_expr(&val)
                {
                    self.react_compiler_candidate_name = Some(id.r#ref);
                    self.react_compiler_in_react_hoc = in_hoc;
                }
                // If "let a = Number(macro())" were folded, `visit_decl` would take "a" for a constant.
                let restructure = self.options.features.minify_restructure;
                if restructure && !was_const && !self.macro_.refs.is_empty() {
                    self.options.features.minify_restructure = false;
                }
                // `s_local` leaves out "var require = require || fn", which reads nothing but "require"
                let was_dead = (self.is_control_flow_dead, self.is_in_dead_clause);
                if self.leaves_out_var_require
                    && matches!(decl.binding.data, BData::BIdentifier(id) if self.is_var_require(id.r#ref))
                {
                    self.enter_dead_clause();
                }
                self.visit_expr_as(
                    &mut val,
                    if matches!(decl.binding.data, BData::BObject(_)) {
                        UsedAs::DestructuredInitializer
                    } else {
                        UsedAs::Initializer
                    },
                );
                (self.is_control_flow_dead, self.is_in_dead_clause) = was_dead;
                self.options.features.minify_restructure = restructure;
                self.react_compiler_candidate_name = None;
                self.react_compiler_in_react_hoc = false;
                if let BData::BIdentifier(_) = decl.binding.data {
                    self.keep_unnamed(written, &mut val);
                }
                decl.value = Some(val);

                // When hooks are immediately assigned to something, we need to hash the binding.
                if let HookCalls::Seen(hook) = &mut self.react_refresh.hook_calls
                    && let Some(call) = val.data.e_call()
                    && self.react_refresh.last_hook_seen == Some(call)
                {
                    decl.binding
                        .data
                        .write_to_hasher(&mut hook.hasher, &self.symbols);
                }

                if self.should_unwrap_common_js_to_esm() {
                    if prev_require_to_convert_count < self.imports_to_convert_from_require.len() {
                        if let BData::BIdentifier(id) = decl.binding.data {
                            let ref_ = id.r#ref;
                            if let Some(value) = decl.value {
                                if let ExprData::ERequireString(req) = value.data {
                                    if let Some(unwrapped_id) = req.unwrapped_id.get() {
                                        let deferred = &mut self.imports_to_convert_from_require
                                            [unwrapped_id.get_usize()];
                                        deferred.namespace.ref_ = ref_;
                                        self.import_items_for_namespace
                                            .insert(ref_, ImportItemForNamespaceMap::default());
                                        continue 'outer;
                                    }
                                }
                            }
                        }
                    }
                }

                // `const|let|var <binding> = await import("str")` — record which
                // exports of the importee are observed so the linker can drop
                // the rest from its namespace. The statement is left as written.
                'dyn_import_await: {
                    if !self.options.bundle {
                        break 'dyn_import_await;
                    }
                    // `await import(x)`, or a local already holding a tracked
                    // namespace (`const ns = await import(x); const { a } = ns`).
                    let (namespace_ref, records): (_, Vec<u32>) = match val.data {
                        ExprData::EAwait(aw) => match aw.value.data {
                            ExprData::EImport(im) if im.namespace_ref.is_valid() => {
                                (im.namespace_ref, vec![im.import_record_index])
                            }
                            _ => break 'dyn_import_await,
                        },
                        ExprData::EIdentifier(id) => {
                            match self.dynamic_import_namespace_locals.get(&id.ref_) {
                                Some(records) if matches!(decl.binding.data, BData::BObject(_)) => {
                                    (id.ref_, records.clone())
                                }
                                _ => break 'dyn_import_await,
                            }
                        }
                        _ => break 'dyn_import_await,
                    };
                    match decl.binding.data {
                        BData::BObject(obj) => {
                            if self
                                .try_track_dynamic_import_destructure(
                                    namespace_ref,
                                    &records,
                                    obj.properties(),
                                    is_export,
                                )
                                .is_some()
                            {
                                self.note_tracked_namespace_use(namespace_ref);
                                // Another `var` declaration is the same variable.
                                if kind != LocalKind::KVar && !is_export {
                                    self.note_destructured_locals(obj.properties());
                                }
                            }
                        }
                        // `var ns` redeclaration resolves to the same ref;
                        // accesses after the second decl would be tracked
                        // against the FIRST decl's record.
                        BData::BIdentifier(id) if kind != LocalKind::KVar && !is_export => {
                            let local = id.r#ref;
                            if self.import_items_for_namespace.contains_key(&local) {
                                break 'dyn_import_await;
                            }
                            self.register_dynamic_import_namespace_local_multi(
                                local,
                                decl.binding.loc,
                                &records,
                            );
                            self.note_tracked_namespace_use(namespace_ref);
                        }
                        _ => {}
                    }
                }

                // `const ns = cond ? require("./a") : null` — a local bound to one
                // of several namespaces (or nothing).
                'conditional: {
                    if !self.options.bundle || is_export || kind == LocalKind::KVar {
                        break 'conditional;
                    }
                    let (ExprData::EIf(_), BData::BIdentifier(id)) = (val.data, decl.binding.data)
                    else {
                        break 'conditional;
                    };
                    let mut records = Vec::new();
                    if self
                        .conditional_namespace_records(val, &mut records)
                        .is_none()
                    {
                        // `await import()` branches already consumed above must escape.
                        for r in records {
                            self.dynamic_import_escaped_records.insert(r, ());
                        }
                        break 'conditional;
                    }
                    // `ns.a` can't become `a`: `ns` may be null.
                    for &r in &records {
                        self.dynamic_import_needs_object.insert(r, ());
                    }
                    if !records.is_empty()
                        && !self.import_items_for_namespace.contains_key(&id.r#ref)
                    {
                        self.register_dynamic_import_namespace_local_multi(
                            id.r#ref,
                            decl.binding.loc,
                            &records,
                        );
                    }
                }

                // `const [{a}, ns] = await Promise.all([import("a"), import("b")])`
                'promise_all: {
                    if !self.options.bundle || is_export || kind == LocalKind::KVar {
                        break 'promise_all;
                    }
                    let ExprData::EAwait(aw) = val.data else {
                        break 'promise_all;
                    };
                    let ExprData::ECall(call) = aw.value.data else {
                        break 'promise_all;
                    };
                    let BData::BArray(pattern) = decl.binding.data else {
                        break 'promise_all;
                    };
                    let Some(items) = self.promise_all_import_items(&call) else {
                        break 'promise_all;
                    };
                    self.track_promise_all_destructure(items, &pattern);
                }

                // `const {x} = require("str")` / `const ns = require("str")`
                'split_require: {
                    let ExprData::ERequireString(req) = val.data else {
                        break 'split_require;
                    };
                    match decl.binding.data {
                        BData::BObject(obj) => {
                            let Some(ns) = self.require_namespace_ref(req) else {
                                break 'split_require;
                            };
                            if self
                                .try_track_dynamic_import_destructure(
                                    ns,
                                    &[req.import_record_index],
                                    obj.properties(),
                                    is_export,
                                )
                                .is_none()
                            {
                                self.dynamic_import_escaped_records
                                    .insert(req.import_record_index, ());
                            } else if kind != LocalKind::KVar && !is_export {
                                self.note_destructured_locals(obj.properties());
                            }
                        }
                        BData::BIdentifier(id) if kind != LocalKind::KVar && !is_export => {
                            let local = id.r#ref;
                            if self.import_items_for_namespace.contains_key(&local)
                                || !self.options.bundle
                                || req.unwrapped_id.get().is_some()
                            {
                                break 'split_require;
                            }
                            self.register_dynamic_import_namespace_local(
                                local,
                                decl.binding.loc,
                                req.import_record_index,
                            );
                        }
                        _ => {}
                    }
                }

                if can_replace_exports {
                    self.is_control_flow_dead = orig_dead;
                    self.in_deleted_export = orig_in_deleted;
                    if let BData::BIdentifier(_) = decl.binding.data {
                        if let Some(replacer) = replacement {
                            if !self.replace_decl_and_possibly_remove(decl, replacer) {
                                continue 'outer;
                            }
                        }
                    }
                }

                let is_after = self.current_scope.is_after_const_local_prefix;
                self.visit_decl(
                    decl,
                    VisitDeclOpts {
                        could_be_const_value: was_const && !is_after,
                        could_be_macro: if Self::ALLOW_MACROS {
                            prev_macro_call_count != self.macro_call_count
                        } else {
                            false
                        },
                    },
                );
                if self.coverage_counters.is_some() {
                    decl.value = decl.value.map(|it| counted.with_counted_value(it));
                }
            } else if can_replace_exports {
                if let BData::BIdentifier(id) = decl.binding.data {
                    let id_ref = id.r#ref;
                    let name = self.load_name_from_ref(id_ref);
                    if let Some(replacer) = self.export_replacement(name) {
                        if !self.replace_decl_and_possibly_remove(decl, replacer) {
                            continue 'outer;
                        }
                        let is_after = self.current_scope.is_after_const_local_prefix;
                        self.visit_decl(
                            decl,
                            VisitDeclOpts {
                                could_be_const_value: was_const && !is_after,
                                could_be_macro: false,
                            },
                        );
                    }
                }
            }

            if j < i {
                decls[j] = decls[i];
            }
            j += 1;
        }

        j
    }

    /// The result of a macro is inlined for a "let" too. An assignment that comes later is an error.
    fn put_const_value(&mut self, ref_: Ref, value: Expr) {
        let symbol = &self.symbols[ref_.inner_index() as usize];
        if symbol.kind == SymbolKind::Constant || !symbol.has_been_assigned_to() {
            self.const_values.put(ref_, value);
        } else {
            self.build_time_values.put(ref_, value);
        }
        self.may_have_const_value.insert(ref_);
    }

    pub(crate) fn const_value(&self, ref_: Ref) -> Option<Expr> {
        if let Some(&value) = self.const_values.get(&ref_) {
            return Some(value);
        }
        let is_bundled_path = self.is_in_specifier
            && self.options.bundle
            && self.symbols[ref_.inner_index() as usize].kind == SymbolKind::Constant;
        (self.build_time_values.get(&ref_).copied())
            .filter(|_| self.is_in_macro_args || is_bundled_path)
    }

    /// For the target of an assignment whose reads are inlined.
    #[cold]
    pub(crate) fn assign_to_const_value(&mut self, ref_: Ref, loc: bun_ast::Loc) -> Option<Expr> {
        if self.symbols[ref_.inner_index() as usize].kind == SymbolKind::Constant
            || self.macro_call_count == 0
            || self.is_control_flow_dead
        {
            return None;
        }
        // Tree shaking may yet remove the assignment
        if self.options.bundle && !self.options.features.hot_module_reloading {
            let data = ExprData::ESpecial(E::Special::InlinedMacroResult);
            return Some(Expr { data, loc });
        }
        crate::log_assignment_to_macro_result(self.log(), self.source, loc);
        None
    }

    /// A default that is not a literal is ignored, because a macro could no longer be given the variable.
    fn value_or_default(value: Expr, default: Option<Expr>) -> Expr {
        match (value.data, default.map(Expr::without_counters)) {
            (ExprData::EUndefined(_), Some(default))
                if default.unwrap_inlined().is_primitive_literal()
                    && default.can_be_const_value() =>
            {
                default
            }
            _ => value,
        }
    }

    pub(crate) fn visit_binding_and_expr_for_macro(&mut self, binding: Binding, expr: Expr) {
        match binding.data {
            BData::BObject(bound_object) => {
                let bound_object = bound_object.get();
                if let ExprData::EObject(mut object) = expr.data {
                    if object.was_originally_macro {
                        for property in bound_object.properties() {
                            if property.flags.contains(flags::Property::IsSpread) {
                                return;
                            }
                        }
                        let mut end: u32 = 0;
                        for property in bound_object.properties() {
                            if let Some(name) = property.key.as_string_literal(self.arena) {
                                if let Some(query) = object.as_property(name) {
                                    match query.expr.data {
                                        ExprData::EObject(_) | ExprData::EArray(_) => {
                                            self.visit_binding_and_expr_for_macro(
                                                property.value,
                                                query.expr,
                                            );
                                        }
                                        _ => {
                                            if self.options.features.inlining {
                                                if let BData::BIdentifier(id) = property.value.data
                                                {
                                                    let value = Self::value_or_default(
                                                        query.expr,
                                                        property.default_value,
                                                    );
                                                    self.put_const_value(id.r#ref, value);
                                                }
                                            }
                                        }
                                    }
                                    let i = query.i as usize;
                                    if i >= end as usize {
                                        object.properties.slice_mut().swap(i, end as usize);
                                        end += 1;
                                    }
                                }
                            }
                        }
                        object.properties.truncate(end as usize);
                    }
                }
            }
            BData::BArray(bound_array) => {
                let bound_array = bound_array.get();
                if let ExprData::EArray(mut array) = expr.data {
                    if array.was_originally_macro && !bound_array.has_spread {
                        let bound_items = bound_array.items();
                        let trunc_n = array.items.len().min(bound_items.len());
                        array.items.truncate(trunc_n);
                        let n = array.items.len_u32() as usize;
                        for (item, child_expr) in bound_items[..n]
                            .iter()
                            .zip(array.items.slice_mut().iter_mut())
                        {
                            if matches!(item.binding.data, BData::BMissing(_)) {
                                *child_expr = self.new_expr(E::Missing {}, expr.loc);
                                continue;
                            }
                            let value = Self::value_or_default(*child_expr, item.default_value);
                            self.visit_binding_and_expr_for_macro(item.binding, value);
                        }
                    }
                }
            }
            BData::BIdentifier(id) => {
                if self.options.features.inlining {
                    self.put_const_value(id.r#ref, expr);
                }
            }
            BData::BMissing(_) => {}
        }
    }

    pub(crate) fn visit_decl(&mut self, decl: &mut G::Decl, opts: VisitDeclOpts) {
        let VisitDeclOpts {
            could_be_const_value,
            could_be_macro,
        } = opts;
        match decl.binding.data {
            BData::BIdentifier(id) => {
                let id_ref = id.r#ref;
                if could_be_const_value || (Self::ALLOW_MACROS && could_be_macro) {
                    if let Some(val) = decl.value {
                        if val.can_be_const_value() {
                            self.put_const_value(id_ref, val);
                        }
                    }
                } else {
                    self.current_scope.is_after_const_local_prefix = true;
                }
            }
            BData::BObject(_) | BData::BArray(_) => {
                if Self::ALLOW_MACROS {
                    if could_be_macro && let Some(value) = decl.value {
                        self.visit_binding_and_expr_for_macro(decl.binding, value);
                    }
                }
            }
            BData::BMissing(_) => {}
        }
    }

    pub(crate) fn visit_for_loop_init(&mut self, stmt: Stmt, is_in_or_of: bool) -> Stmt {
        match stmt.data {
            StmtData::SExpr(mut st) => {
                let used_as = if is_in_or_of {
                    UsedAs::AssignTarget
                } else {
                    UsedAs::Value
                };
                self.stmt_expr_value = st.value.data;
                self.visit_expr_as(&mut st.value, used_as);
            }
            StmtData::SLocal(mut st) => {
                self.visit_await_of_using(&mut st, stmt.loc);
                for dec in st.decls.slice_mut() {
                    self.visit_binding(dec.binding, None);
                    if let Some(val) = dec.value.as_mut() {
                        self.visit_value_of_binding(dec.binding, val);
                    }
                }
                st.kind = self.select_local_kind(st.kind);
            }
            _ => {
                self.panic("Unexpected stmt in visitForLoopInit", format_args!(""));
            }
        }

        stmt
    }

    #[inline]
    fn validate_declared_symbol_name(&mut self, loc: bun_ast::Loc, name: &[u8]) {
        if is_eval_or_arguments(name) {
            self.mark_strict_mode_feature(
                StrictModeFeature::EvalOrArguments,
                js_lexer::range_of_identifier(self.source, loc),
                name,
            );
        }
    }

    pub(crate) fn visit_binding(
        &mut self,
        binding: BindingNodeIndex,
        mut duplicate_arg_check: Option<&mut StringVoidMap>,
    ) {
        if !self.stack_check.is_safe_to_recurse() {
            self.report_stack_overflow(binding.loc);
            return;
        }
        match binding.data {
            BData::BMissing(_) => {}
            BData::BIdentifier(bind) => {
                let bind = bind.get();
                self.record_declared_symbol(bind.r#ref);
                // Bindings the renamer must see outside the scope that owns
                // them (`ScopeUses::sees`): a hoisted `var`, a parameter, a
                // catch binding.
                let scope_kind = self.current_scope.kind;
                if scope_kind == js_ast::scope::Kind::FunctionArgs
                    || scope_kind == js_ast::scope::Kind::CatchBinding
                    || (self.symbols[bind.r#ref.inner_index() as usize].is_hoisted()
                        && !self.current_scope.kind_stops_hoisting())
                {
                    self.record_scope_use(bind.r#ref);
                }
                let name = self.symbols[bind.r#ref.inner_index() as usize].original_name;
                self.validate_declared_symbol_name(binding.loc, name);
                if let Some(dup) = duplicate_arg_check {
                    if dup.get_or_put_contains(name) {
                        self.log().add_range_error_fmt(
                            Some(self.source),
                            js_lexer::range_of_identifier(self.source, binding.loc),
                            format_args!(
                                "\"{}\" cannot be bound multiple times in the same parameter list",
                                bstr::BStr::new(name)
                            ),
                        );
                    }
                }
            }
            BData::BArray(mut bind) => {
                // Arena-owned B::Array valid for 'a; exclusive during visit pass.
                for item in bind.items_mut() {
                    self.visit_binding(item.binding, duplicate_arg_check.as_deref_mut());
                    if let Some(value) = &mut item.default_value {
                        self.visit_value_of_binding(item.binding, value);
                    }
                }
            }
            BData::BObject(mut bind) => {
                // Arena-owned B::Object valid for 'a; exclusive during visit pass.
                for property in bind.properties_mut() {
                    if !property.flags.contains(flags::Property::IsSpread) {
                        self.visit_expr(&mut property.key);
                    }

                    self.visit_binding(property.value, duplicate_arg_check.as_deref_mut());
                    if let Some(value) = &mut property.default_value {
                        self.visit_value_of_binding(property.value, value);
                    }
                }
            }
        }
    }

    #[inline]
    pub(crate) fn visit_loop_head<T>(&mut self, visit: impl FnOnce(&mut Self) -> T) {
        self.fn_or_arrow_data_visit.is_in_loop_head = true;
        self.fn_or_arrow_data_visit.has_await_or_yield = false;
        visit(self);
        self.fn_or_arrow_data_visit.is_in_loop_head = false;
    }

    pub(crate) fn visit_loop_body(&mut self, stmt: Stmt) -> Stmt {
        let old_is_inside_loop = self.fn_or_arrow_data_visit.is_inside_loop;
        self.fn_or_arrow_data_visit.is_inside_loop = true;
        self.loop_body = stmt.data;
        let res = self.visit_single_stmt(stmt, StmtsKind::LoopBody);
        self.fn_or_arrow_data_visit.is_inside_loop = old_is_inside_loop;
        res
    }

    pub(crate) fn visit_single_stmt_block(&mut self, stmt: Stmt, kind: StmtsKind) -> Stmt {
        let mut new_stmt = stmt;
        self.push_scope_for_visit_pass(ScopeKind::Block, stmt.loc);
        let block_stmts: &[Stmt] = match stmt.data {
            StmtData::SBlock(b) => b.stmts.slice(),
            _ => unreachable!(),
        };
        let mut stmts = BumpVec::with_capacity_in(block_stmts.len(), self.arena);
        stmts.extend_from_slice(block_stmts);
        self.visit_stmts(&mut stmts, kind);
        self.pop_scope();
        let items: &'a mut [Stmt] = stmts.into_bump_slice_mut();
        if let StmtData::SBlock(mut b) = new_stmt.data {
            b.stmts = bun_ast::StoreSlice::new_mut(items);
        }
        if self.options.features.minify_syntax {
            // `stmts` was consumed above; `items` aliases the slice now
            // stored in `s_block.stmts`.
            new_stmt = self.stmts_to_single_stmt(stmt.loc, items);
        }

        new_stmt
    }

    /// What has to stay of a statement that never runs.
    pub(crate) fn mangle_unreachable_stmt(&mut self, stmt: Stmt) -> Option<Stmt> {
        if SideEffects::should_keep_stmt_in_dead_control_flow(stmt, self.arena) {
            return Some(stmt);
        }
        // Without the name of this `let`, `const` or class, the engine would hoist a function past it
        let mut names = Vec::new();
        let mut add_name = |name: js_ast::LocRef| {
            if self.names_that_stop_block_fn.contains_key(&name.ref_) {
                names.push(name);
            }
        };
        match stmt.data {
            StmtData::SLocal(local) if local.kind != LocalKind::KVar => {
                for decl in local.decls.iter() {
                    decl.binding.for_each_identifier(&mut add_name);
                }
            }
            StmtData::SClass(class) => {
                if let Some(name) = class.class.class_name {
                    add_name(name);
                }
            }
            _ => {}
        }
        if names.is_empty() {
            return None;
        }
        let decls: Vec<G::Decl> = names
            .into_iter()
            .map(|name| G::Decl {
                binding: self.b(B::Identifier { r#ref: name.ref_ }, name.loc),
                value: None,
            })
            .collect();
        Some(self.s(
            S::Local {
                kind: LocalKind::KLet,
                decls: G::DeclList::from_slice(&decls),
                ..Default::default()
            },
            stmt.loc,
        ))
    }

    /// Also write the function to the hoisted sibling symbol if applicable
    fn hoisted_decl_for_block_level_fn(&mut self, name: js_ast::LocRef) -> Option<G::Decl> {
        let hoisted_ref = *self.hoisted_ref_for_sloppy_mode_block_fn.get(&name.ref_)?;
        if self.current_scope.contains_direct_eval {
            // Merge the two identifiers back into a single one
            self.symbols[hoisted_ref.inner_index() as usize]
                .link
                .set(name.ref_);
            return None;
        }
        // The renamer does not know that the "var" has taken this name
        let symbol = &mut self.symbols[name.ref_.inner_index() as usize];
        if symbol.original_name == ARGUMENTS_STR {
            symbol.original_name = b"_arguments";
            self.rename_catch_parameters_named_arguments();
        }
        self.record_declared_symbol(hoisted_ref);
        self.record_scope_use(hoisted_ref);
        self.record_usage(name.ref_);
        Some(G::Decl {
            binding: self.b(B::Identifier { r#ref: hoisted_ref }, name.loc),
            value: Some(Expr::init_identifier(name.ref_, name.loc)),
        })
    }

    fn rename_catch_parameters_named_arguments(&mut self) {
        let hash = js_ast::Scope::get_member_hash(ARGUMENTS_STR);
        for scope in self.outer_scopes.iter().rev() {
            if scope.kind_stops_hoisting() {
                break;
            }
            if scope.kind == ScopeKind::CatchBinding
                && let Some(parameter) = scope.get_member_with_hash(ARGUMENTS_STR, hash)
            {
                self.symbols[parameter.ref_.inner_index() as usize].original_name = b"_arguments";
            }
        }
    }

    fn hoisted_decls_to_stmt(&mut self, decls: &[G::Decl]) -> Option<Stmt> {
        let loc = decls.first()?.binding.loc;
        let relocated = self.maybe_relocate_vars_to_top_level(decls, RelocateVarsMode::Normal);
        if relocated.ok {
            return relocated.stmt;
        }
        Some(self.s(
            S::Local {
                kind: LocalKind::KVar,
                decls: G::DeclList::from_slice(decls),
                ..Default::default()
            },
            loc,
        ))
    }

    /// A function in a `switch` stays a declaration, because a later case would jump over a `let`.
    pub(crate) fn hoist_functions_in_cases(&mut self, cases: &mut [js_ast::Case]) {
        if !self.will_use_renamer() {
            return;
        }
        for case in cases {
            let is_function = |stmt: &Stmt| matches!(stmt.data, StmtData::SFunction(_));
            if !case.body.iter().any(is_function) {
                continue;
            }
            let mut body = BumpVec::new_in(self.arena);
            for &stmt in case.body.slice() {
                body.push(stmt);
                if let StmtData::SFunction(function) = stmt.data
                    && let Some(name) = function.func.name
                {
                    if self.is_in_block_of_repl() && self.current_scope.contains_direct_eval {
                        self.functions_kept_in_switch.push(name);
                        body.extend(self.store_block_function_of_repl(name));
                    }
                    self.guard_against_hoisting(name);
                    let decl = self.hoisted_decl_for_block_level_fn(name);
                    body.extend(self.hoisted_decls_to_stmt(decl.as_slice()));
                }
            }
            case.body = bun_ast::StoreSlice::from_bump(body);
        }
    }

    /// Sloppy output also makes a function in a `switch` a variable of the function around it.
    /// That includes "esm" output without imports or exports, which Node.js runs as CommonJS.
    fn guard_against_hoisting(&mut self, name: js_ast::LocRef) {
        if self.symbols[name.ref_.inner_index() as usize].kind != SymbolKind::HoistedFunction {
            return;
        }
        // A top-level name that is free would be taken from another file
        if !self.options.features.minify_identifiers
            && self.fn_or_arrow_data_visit.is_outside_fn_or_arrow
            && self.is_strict_mode()
        {
            self.functions_kept_in_switch.push(name);
        } else {
            self.reserve_name_of_function_in_case(name.ref_);
        }
    }

    /// In sloppy output the engine also makes the function a variable of the function around it, so its name must be
    /// free there. Functions in other cases can have the same name, because nothing reads that variable.
    fn reserve_name_of_function_in_case(&mut self, ref_: Ref) {
        let ref_ = js_ast::symbol::follow_symbols(self.symbols.as_slice(), ref_);
        let scope = &*self.current_scope;
        if self.fn_or_arrow_data_visit.is_outside_fn_or_arrow
            || self.react_compiler_may_replace_body
            || scope.contains_direct_eval
            || scope.contains_with
        {
            self.declare_temp_var(ref_);
            return;
        }
        let name = self.symbols[ref_.inner_index() as usize].original_name;
        let mut scopes = self.open_scopes().skip_while(|scope| !scope.is_var_scope());
        let body = scopes.next().unwrap();
        let key = (core::ptr::from_ref(&**body).addr(), name);
        let same_name = match self.declaration_that_stops_hoisting(name, body, scopes.next()) {
            Some(declaration) => {
                // It has to stay for that, also after a jump
                self.names_that_stop_block_fn.insert(declaration, ());
                declaration
            }
            None => *self.functions_in_cases.entry(key).or_insert(ref_),
        };
        let same_name = js_ast::symbol::follow_symbols(self.symbols.as_slice(), same_name);
        if same_name == ref_ {
            self.declare_temp_var(ref_);
        } else {
            self.symbols[ref_.inner_index() as usize]
                .link
                .set(same_name);
        }
    }

    /// The engine makes no variable if a parameter or a `let`, `const` or class of the function has the name. One in a
    /// block does not count, because it can be inlined.
    fn declaration_that_stops_hoisting(
        &self,
        name: &[u8],
        body: &js_ast::Scope<'a>,
        around_body: Option<&&'a mut js_ast::Scope<'a>>,
    ) -> Option<Ref> {
        let hash = js_ast::Scope::get_member_hash(name);
        let find = |scope: &js_ast::Scope<'a>| {
            let ref_ = scope.get_member_with_hash(name, hash)?.ref_;
            Some((ref_, self.symbols[ref_.inner_index() as usize].kind))
        };
        if let Some(arguments) = around_body
            && arguments.kind == ScopeKind::FunctionArgs
            && let Some((parameter, SymbolKind::Hoisted)) = find(arguments)
        {
            return Some(parameter);
        }
        let (ref_, kind) = find(body)?;
        matches!(
            kind,
            SymbolKind::Other | SymbolKind::Constant | SymbolKind::Class
        )
        .then_some(ref_)
    }

    #[cold]
    #[inline(never)]
    fn visit_counted_stmt(&mut self, stmts: &mut [Stmt], kind: StmtsKind) {
        if let [_, body] = stmts {
            *body = self.visit_single_stmt(*body, kind);
        }
    }

    pub(crate) fn visit_single_stmt(&mut self, stmt: Stmt, kind: StmtsKind) -> Stmt {
        if let Some(counted) = stmt.as_counted() {
            self.visit_counted_stmt(counted.stmts.slice_mut(), kind);
            return stmt;
        }

        if matches!(stmt.data, StmtData::SBlock(_)) {
            return self.visit_single_stmt_block(stmt, kind);
        }

        let has_if_scope = match stmt.data {
            StmtData::SFunction(f) => f.func.flags.contains(flags::Function::HasIfScope),
            _ => false,
        };

        // Introduce a fake block scope for function declarations inside if statements
        if has_if_scope {
            self.push_scope_for_visit_pass(ScopeKind::Block, stmt.loc);
        }

        let old_is_inside_single_stmt_body = self.is_inside_single_stmt_body;
        self.is_inside_single_stmt_body = true;

        let mut stmts = BumpVec::with_capacity_in(1, self.arena);
        stmts.push(stmt);
        self.visit_stmts(&mut stmts, kind);

        self.is_inside_single_stmt_body = old_is_inside_single_stmt_body;

        if has_if_scope {
            self.pop_scope();
        }

        self.stmts_to_single_stmt(stmt.loc, stmts.into_bump_slice_mut())
    }

    pub(crate) fn visit_class(
        &mut self,
        name_scope_loc: bun_ast::Loc,
        class: &mut G::Class,
        default_name_ref: Ref,
        form: Form,
        name_from_context: Option<E::EString>,
    ) -> Option<Box<LowerClassContext<'a, TYPESCRIPT>>> {
        debug_assert!(
            !self.scan_only,
            "only_scan_imports_and_do_not_visit must not run this."
        );

        self.visit_ts_decorators(class.ts_decorators);

        let mut lowering = LowerClassContext::new(
            self,
            class,
            name_scope_loc,
            default_name_ref,
            form,
            name_from_context,
        );
        let inner_class_name_ref = lowering.as_ref().and_then(|it| it.inner_class_name_ref);

        if let Some(name) = class.class_name {
            self.record_declared_symbol_in(name.ref_, form == Form::Expression);
        }

        self.push_scope_for_visit_pass(ScopeKind::ClassName, name_scope_loc);
        let old_enclosing_class_keyword = self.enclosing_class_keyword;
        self.enclosing_class_keyword = class.class_keyword;
        if let Some(name) = class.class_name {
            self.validate_declared_symbol_name(name.loc, self.load_name_from_ref(name.ref_));
        }

        // Insert a shadowing name that spans the whole class, which matches
        // JavaScript's semantics. The class body (and extends clause) "captures" the
        // original value of the name. This matters for class statements because the
        // symbol can be re-assigned to something else later. The captured values
        // must be the original value of the name, not the re-assigned value.
        // Use "const" for this symbol to match JavaScript run-time semantics. You
        // are not allowed to assign to this symbol (it throws a TypeError).
        //
        // With standard class decorators the body reads the class through
        // `inner_class_name_ref`, which is set to what the decorators return.
        if let Some(name) = class.class_name {
            if let Some(inner_ref) = inner_class_name_ref {
                self.decorated_class_names.push((inner_ref, name.ref_));
                // The name of a class expression is declared nowhere else:
                // the renamer still has to number it around its neighbors.
                if form == Form::Expression {
                    VecExt::append(&mut self.current_scope.generated, name.ref_);
                }
            }
            let original_name = self.load_name_from_ref(name.ref_);
            self.current_scope.members.put(
                original_name,
                ScopeMember {
                    ref_: inner_class_name_ref.unwrap_or(name.ref_),
                    loc: name.loc,
                },
            );
            self.record_declared_symbol(name.ref_);
        }

        if let Some(extends) = class.extends.as_mut() {
            self.visit_expr(extends);
        }

        {
            self.push_scope_for_visit_pass(ScopeKind::ClassBody, class.body_loc);

            let properties: &mut [G::Property] = class.properties.slice_mut();
            for property in properties.iter_mut() {
                if property.kind == PropertyKind::ClassStaticBlock {
                    let old_fn_or_arrow_data = self.fn_or_arrow_data_visit;
                    let old_fn_only_data = core::mem::take(&mut self.fn_only_data_visit);
                    self.fn_or_arrow_data_visit = FnOrArrowDataVisit::default();
                    self.fn_only_data_visit = FnOnlyDataVisit {
                        is_this_nested: true,
                        ..Default::default()
                    };
                    // PropertyKind::ClassStaticBlock guarantees `Some`; arena-owned for 'a.
                    let csb = property.class_static_block_mut().unwrap();
                    self.push_scope_for_visit_pass(ScopeKind::ClassStaticInit, csb.loc);

                    // Make it an error to use "arguments" in a static class block
                    self.current_scope.forbid_arguments = true;

                    // Stmt is Copy — copy the slice into a bump-backed Vec.
                    let csb_stmts = csb.stmts.slice();
                    let mut list = BumpVec::with_capacity_in(csb_stmts.len(), self.arena);
                    list.extend_from_slice(csb_stmts);
                    self.visit_stmts(&mut list, StmtsKind::FnBody);
                    csb.stmts = Vec::from_bump_vec(list);
                    self.pop_scope();

                    self.fn_or_arrow_data_visit = old_fn_or_arrow_data;
                    self.fn_only_data_visit = old_fn_only_data;

                    continue;
                }
                if let Some(lowering) = &mut lowering {
                    lowering.visit_decorators(self, property.ts_decorators);
                }

                let is_key_behind_class =
                    (lowering.as_ref()).is_some_and(|it| it.evaluates_key_behind_class(property));

                // Special-case EPrivateIdentifier to allow it here

                if let Some(key) = &property.key
                    && let ExprData::EPrivateIdentifier(pi) = &key.data
                {
                    self.record_declared_symbol(pi.ref_);
                } else if let Some(mut key) = property.key {
                    // The key of a field can move into the constructor with it
                    let depth = self.field_init_class_bodies.len();
                    if !property.flags.contains(flags::Property::IsMethod) {
                        self.field_init_class_bodies
                            .push(self.current_scope.visit_span[0]);
                    }
                    match &mut lowering {
                        Some(lowering) if is_key_behind_class => {
                            lowering.visit_key_behind_class(self, property, &mut key);
                        }
                        _ => self.visit_expr(&mut key),
                    }
                    self.field_init_class_bodies.truncate(depth);
                    if property.flags.contains(flags::Property::IsComputed)
                        && let Some(name) = class.class_name
                        && !is_key_behind_class
                    {
                        self.check_early_class_access(&mut key, name.ref_, inner_class_name_ref);
                    }
                    property.key = Some(key);
                }

                if let Some(lowering) = &mut lowering {
                    for arg in lower_class::args_of(property).iter() {
                        lowering.visit_decorators(self, arg.ts_decorators);
                    }
                }

                // Make it an error to use "arguments" in a class body
                self.current_scope.forbid_arguments = true;

                // The value of "this" is shadowed inside property values
                let old_is_this_captured = self.fn_only_data_visit.is_this_nested;
                self.fn_only_data_visit.is_this_nested = true;

                let is_constructor = lower_class::is_constructor(property);
                if let Some(value) = &mut property.value {
                    if is_constructor
                        && class.extends.is_some()
                        && let ExprData::EFunction(constructor) = value.data
                    {
                        self.derived_constructor = Some(constructor.func.open_parens_loc);
                    }
                    let old_super_ctor = self.super_ctor.take();
                    match &mut lowering {
                        Some(lowering) if is_constructor => lowering.visit_constructor(self, value),
                        _ => self.visit_expr(value),
                    }
                    self.super_ctor = old_super_ctor;
                }

                if let Some(mut value) = property.initializer {
                    let class_body = self.current_scope.visit_span[0];
                    self.field_init_class_bodies.push(class_body);
                    let written = value.without_counters();
                    self.propagate_name_of_key(property.key, &value);
                    match &mut lowering {
                        Some(lowering) => lowering.visit_initializer(self, property, &mut value),
                        None => self.visit_expr(&mut value),
                    }
                    self.keep_unnamed(written, &mut value);
                    property.initializer = Some(value);
                    self.field_init_class_bodies.pop();
                }

                // manual restore for the two `defer`s above
                self.current_scope.forbid_arguments = false;
                self.fn_only_data_visit.is_this_nested = old_is_this_captured;
            }

            if self.should_mangle() {
                self.mangle_class(class);
            }

            // It would import helpers that nothing calls
            if self.in_deleted_export {
                lowering = None;
            }
            if let Some(lowering) = &mut lowering {
                lowering.lower_class(self, class);
            }

            if !self.span_uses.is_empty() {
                let (first, count) = (self.current_scope.visit_span[0], self.visit_scope_count);
                self.class_body_ends.resize(count as usize, u32::MAX);
                self.class_body_ends[first as usize] = count - 1;
            }

            // manual restore for the block-level `defer`
            self.pop_scope();
            self.enclosing_class_keyword = old_enclosing_class_keyword;
        }

        // class name scope
        self.pop_scope();
        if inner_class_name_ref.is_some() {
            self.decorated_class_names.pop();
        }

        lowering
    }

    /// "class Foo { [Foo.key] }" reads the name before it is initialized.
    fn check_early_class_access(&mut self, key: &mut Expr, name_ref: Ref, inner_ref: Option<Ref>) {
        let mut root = key;
        while matches!(root.data, ExprData::EDot(_)) {
            let ExprData::EDot(dot) = &mut root.data else {
                return;
            };
            root = &mut dot.target;
        }
        let ExprData::EIdentifier(id) = &mut root.data else {
            return;
        };
        if id.ref_ != inner_ref.unwrap_or(name_ref) {
            return;
        }

        // The inner name of a decorated class is a "var", which would not throw.
        self.ignore_usage(id.ref_);
        self.record_usage(name_ref);
        id.ref_ = name_ref;

        if self.warns_about_weird_code() {
            self.log().add_range_warning_fmt(
                Some(self.source),
                js_lexer::range_of_identifier(self.source, root.loc),
                format_args!(
                    "Accessing class \"{}\" before initialization will throw",
                    bstr::BStr::new(self.load_name_from_ref(name_ref))
                ),
            );
        }
    }

    // Try separating the list for appending, so that it's not a pointer.
    pub(crate) fn visit_stmts(&mut self, stmts: &mut ListManaged<'a, Stmt>, kind: StmtsKind) {
        debug_assert!(
            !self.scan_only,
            "only_scan_imports_and_do_not_visit must not run this."
        );

        let p = self;

        // Consume before recursing so a nested function body's `visit_stmts`
        // doesn't compile the wrong target.
        let rc_pending = if kind == StmtsKind::FnBody {
            p.react_compiler_pending.take()
        } else {
            None
        };

        #[cfg(debug_assertions)]
        let initial_scope = p.current_scope.visit_span[0];

        // What came before is from an expression that this list is in: it belongs to the list around.
        let outlined_around = p.react_compiler_outlined_from_nested.len();

        {
            // Save the current control-flow liveness. This represents if we are
            // currently inside an "if (false) { ... }" block.
            let old_is_control_flow_dead = p.is_control_flow_dead;
            // Restored manually at block end. The error
            // path (`?`) skips restore; acceptable because callers `.expect()` or
            // propagate fatally (parse abort) — no resumption after error.

            let mut after: ListManaged<'a, Stmt> = ListManaged::new_in(p.arena);

            // Preprocess TypeScript enums to improve code generation. Otherwise
            // uses of an enum before that enum has been declared won't be inlined:
            //
            //   console.log(Foo.FOO) // We want "FOO" to be inlined here
            //   const enum Foo { FOO = 0 }
            //
            // The TypeScript compiler itself contains code with this pattern, so
            // it's important to implement this optimization.
            let mut preprocessed_enums: ListManaged<'a, &'a [Stmt]> = ListManaged::new_in(p.arena);
            if p.has_enum_stmts {
                let old_next_child = p.current_scope.next_child;
                for stmt in stmts.iter_mut() {
                    if matches!(stmt.data, StmtData::SEnum(_)) {
                        let mut temp = ListManaged::new_in(p.arena);
                        p.visit_and_append_stmt(&mut temp, stmt);
                        preprocessed_enums.push(temp.into_bump_slice());
                    }
                }
                p.current_scope.next_child = old_next_child;
            }

            // visit all statements first
            let mut visited: ListManaged<'a, Stmt> =
                ListManaged::with_capacity_in(stmts.len(), p.arena);

            let prev_nearest_stmt_list = p.nearest_stmt_list.replace(ListManaged::new_in(p.arena));
            // Where in `visited` each block-level function was declared
            let mut places_of_functions: Vec<(core::ops::Range<usize>, js_ast::LocRef)> =
                Vec::new();

            let mut preprocessed_enum_i: usize = 0;

            'stmt_loop: for stmt in stmts.iter_mut() {
                let start = visited.len();
                let mut hoisted_start = None;
                let mut function_in_block = None;
                let mut function_in_switch = None;
                let mut function_named_arguments = None;
                let list: &mut ListManaged<'a, Stmt> = 'list_getter: {
                    match stmt.data {
                        StmtData::SExportEquals(_) => {
                            // TypeScript "export = value;" becomes "module.exports = value;". This
                            // must happen at the end after everything is parsed because TypeScript
                            // moves this statement to the end when it generates code.
                            break 'list_getter &mut after;
                        }
                        StmtData::SFunction(data)
                            if data.func.name.is_some_and(|name| {
                                p.is_labeled_function_beside_variable(name.ref_)
                            }) =>
                        {
                            hoisted_start = Some(visited.len());
                        }
                        StmtData::SFunction(data) => {
                            // Manually hoist block-level function declarations to preserve semantics.
                            // This is only done for function declarations that are not generators
                            // or async functions, since this is a backwards-compatibility hack from
                            // Annex B of the JavaScript standard.
                            if !p.current_scope.kind_stops_hoisting()
                                && let Some(name) = data.func.name
                                && p.symbols[name.ref_.inner_index() as usize].kind
                                    == SymbolKind::HoistedFunction
                            {
                                // Of several with one name, only the last is in the map.
                                let name = js_ast::LocRef {
                                    ref_: js_ast::symbol::follow_symbols(
                                        p.symbols.as_slice(),
                                        name.ref_,
                                    ),
                                    ..name
                                };
                                let hoisted_ref = p
                                    .hoisted_ref_for_sloppy_mode_block_fn
                                    .get(&name.ref_)
                                    .copied();
                                if let Some(hoisted_ref) = hoisted_ref {
                                    Self::record_assignment(&mut p.symbols, hoisted_ref);
                                    if !p.will_use_renamer() {
                                        p.record_declared_symbol(hoisted_ref);
                                    }
                                }

                                // Only a renamer can give the "let" and the "var" different names.
                                // Without one the function stays as it is, and the engine hoists it.
                                if p.will_use_renamer()
                                    || p.is_strict_mode()
                                    || p.has_typescript_commonjs_syntax
                                    // The "let" that keeps it from being hoisted is removed
                                    || (hoisted_ref.is_none() && p.is_control_flow_dead)
                                    || p.would_block_level_fn_replace_enum(name.ref_)
                                    || p.is_in_block_of_repl()
                                {
                                    if kind == StmtsKind::SwitchStmt && !p.is_control_flow_dead {
                                        function_in_switch = Some(name);
                                    } else {
                                        function_in_block = Some(name);
                                    }
                                } else if hoisted_ref
                                    .is_some_and(|it| p.load_name_from_ref(it) == ARGUMENTS_STR)
                                {
                                    let visit = &mut p.fn_or_arrow_data_visit;
                                    visit.has_block_function_named_arguments = true;
                                    if visit.is_generator_or_async_fn
                                        && !p.current_scope.contains_direct_eval
                                        && p.is_arguments_variable_of_function()
                                    {
                                        function_named_arguments = Some(name);
                                    }
                                }
                            }
                        }
                        StmtData::SEnum(_) => {
                            let enum_stmts = preprocessed_enums[preprocessed_enum_i];
                            preprocessed_enum_i += 1;
                            visited.extend_from_slice(enum_stmts);

                            p.current_scope.next_child = p.index_of_enum_scope_at(stmt.loc) + 1;
                            continue 'stmt_loop;
                        }
                        _ => {}
                    }
                    break 'list_getter &mut visited;
                };
                p.visit_and_append_stmt(list, stmt);
                if let Some(start) = hoisted_start
                    && let Some(before) = &mut p.nearest_stmt_list
                {
                    before.extend_from_slice(&visited[start..]);
                    visited.truncate(start);
                }
                if let Some(name) = function_in_block
                    // In dead code, only the last of several with one name has to declare the "var"
                    && !(p.is_control_flow_dead && visited.len() == start)
                {
                    places_of_functions.push((start..visited.len(), name));
                }
                if let Some(name) = function_named_arguments {
                    visited.push(p.store_function_named_arguments(name));
                }
                if let Some(name) = function_in_switch
                    && ((p.is_in_block_of_repl() && !p.will_use_renamer())
                        || p.would_block_level_fn_replace_enum(name.ref_)
                        || (p.has_typescript_commonjs_syntax && !p.is_strict_mode()))
                {
                    p.functions_kept_in_switch.push(name);
                    visited.extend(p.store_block_function_of_repl(name));
                }
                // Outlined functions can use variables from this scope, so they can't go at the end of the module.
                if p.react_compiler_outlined_from_nested.len() > outlined_around {
                    visited.extend(
                        p.react_compiler_outlined_from_nested
                            .drain(outlined_around..),
                    );
                }
            }

            let mut before = core::mem::replace(&mut p.nearest_stmt_list, prev_nearest_stmt_list)
                .unwrap_or_else(|| ListManaged::new_in(p.arena));

            // Transform block-level function declarations into variable declarations
            if before.len() > 0 || !places_of_functions.is_empty() {
                if !p.current_scope.contains_direct_eval {
                    for (place, _) in &places_of_functions {
                        before.extend_from_slice(&visited[place.clone()]);
                    }
                }
                let mut let_decls: ListManaged<'a, G::Decl> = ListManaged::new_in(p.arena);
                let mut non_fn_stmts: ListManaged<'a, Stmt> = ListManaged::new_in(p.arena);
                let mut labeled_functions: Vec<G::Decl> = Vec::new();

                for stmt in before.iter().copied() {
                    match stmt.data {
                        StmtData::SFunction(mut data) => {
                            // This transformation of function declarations in nested scopes is
                            // intended to preserve the hoisting semantics of the original code. In
                            // JavaScript, function hoisting works differently in strict mode vs.
                            // sloppy mode code. We want the code we generate to use the semantics of
                            // the original environment, not the generated environment. However, if
                            // direct "eval" is present then it's not possible to preserve the
                            // semantics because we need two identifiers to do that and direct "eval"
                            // means neither identifier can be renamed to something else. So in that
                            // case the function stays a declaration, and the engine hoists it.
                            let name = data.func.name.unwrap();
                            let written_name = p.load_name_from_ref(name.ref_);
                            if p.is_labeled_function_beside_variable(name.ref_) {
                                Self::record_assignment(&mut p.symbols, name.ref_);
                                data.func.name = None;
                                let value = p.new_expr(E::Function { func: data.func }, stmt.loc);
                                labeled_functions.push(G::Decl {
                                    binding: p.b(B::Identifier { r#ref: name.ref_ }, name.loc),
                                    value: Some(value),
                                });
                                continue;
                            }
                            if p.current_scope.contains_direct_eval {
                                non_fn_stmts.push(stmt);
                                continue;
                            }
                            // Nothing runs that could call it. A later case of a `switch` can still have a
                            // direct "eval", and then a "let" would have the same name as the "var".
                            if p.is_control_flow_dead && p.options.features.dead_code_elimination {
                                continue;
                            }

                            // Inside a named function expression, the name is a constant.
                            if !p.would_block_level_fn_replace_enum(name.ref_)
                                || p.symbols[name.ref_.inner_index() as usize]
                                    .has_been_assigned_to()
                            {
                                data.func.name = None;
                            }
                            let mut value = p.new_expr(E::Function { func: data.func }, stmt.loc);
                            // The "var" takes the name, and the printer cannot restore it next to "with" or "eval".
                            if p.options.features.minify_keep_names
                                && !p.options.features.minify_identifiers
                                && p.hoisted_ref_for_sloppy_mode_block_fn
                                    .get(&name.ref_)
                                    .is_some()
                            {
                                value = lower_class::with_name(p.arena, written_name, value);
                            }
                            let_decls.push(G::Decl {
                                binding: p.b(B::Identifier { r#ref: name.ref_ }, name.loc),
                                value: Some(value),
                            });
                        }
                        _ => {
                            non_fn_stmts.push(stmt);
                        }
                    }
                }
                before.clear();

                before.reserve(usize::from(let_decls.len() > 0) + non_fn_stmts.len());

                if let_decls.len() > 0 {
                    let decls = G::DeclList::from_bump_vec(let_decls);
                    let loc = decls.at(0).value.unwrap().loc;
                    before.push(p.s(
                        S::Local {
                            kind: LocalKind::KLet,
                            decls,
                            ..Default::default()
                        },
                        loc,
                    ));
                }

                before.extend(p.hoisted_decls_to_stmt(&labeled_functions));
                before.extend_from_slice(&non_fn_stmts);

                // The block can use the function from its start, but the "var" only gets it
                // when the declaration is reached: "{ g(); function f() {} }"
                let mut with_vars = ListManaged::with_capacity_in(visited.len() + 1, p.arena);
                let mut functions_beside_eval =
                    bun_collections::HashMap::<Ref, core::ops::Range<usize>>::default();
                if p.current_scope.contains_direct_eval {
                    for (place, name) in &places_of_functions {
                        if !place.is_empty() {
                            functions_beside_eval.insert(name.ref_, place.clone());
                        }
                    }
                }
                let mut copied = 0;
                for functions in places_of_functions.chunk_by(|a, b| a.0.end == b.0.start) {
                    with_vars.extend_from_slice(&visited[copied..functions[0].0.start]);
                    let mut var_decls: Vec<G::Decl> = Vec::new();
                    for (place, name) in functions {
                        copied = place.end;
                        // The last of several with one name replaces the others, so it is printed where the first was
                        if let Some(function) = functions_beside_eval.remove(&name.ref_) {
                            with_vars.extend_from_slice(&visited[function]);
                        }
                        let is_stored = if p.current_scope.contains_direct_eval {
                            p.is_in_block_of_repl()
                        } else {
                            !p.will_use_renamer()
                        };
                        if is_stored {
                            with_vars.extend(p.store_block_function_of_repl(*name));
                        } else {
                            var_decls.extend(p.hoisted_decl_for_block_level_fn(*name));
                        }
                    }
                    with_vars.extend(p.hoisted_decls_to_stmt(&var_decls));
                }
                with_vars.extend_from_slice(&visited[copied..]);
                visited = with_vars;

                // A directive only counts while it comes first, so the prologue of
                // `visited` moves ahead of these statements.
                let prologue_len = leading_directive_count(&visited);
                if prologue_len > 0 {
                    let mut with_prologue =
                        ListManaged::with_capacity_in(prologue_len + before.len(), p.arena);
                    with_prologue.extend_from_slice(&visited[..prologue_len]);
                    with_prologue.extend_from_slice(&before);
                    before = with_prologue;
                    visited.copy_within(prologue_len.., 0);
                    let rest = visited.len() - prologue_len;
                    visited.truncate(rest);
                }
            }

            let mut visited_count = visited.len();
            if p.is_control_flow_dead && p.options.features.dead_code_elimination {
                let mut end: usize = 0;
                for idx in 0..visited.len() {
                    let Some(item) = p.mangle_unreachable_stmt(visited[idx]) else {
                        continue;
                    };

                    visited[end] = item;
                    end += 1;
                }
                visited_count = end;
            }

            // `Stmt: Copy`, so clear+extend avoids a `Stmt::default()`
            // filler value.
            stmts.clear();
            stmts.reserve(visited_count + before.len() + after.len());
            for list in [&before[..], &visited[..visited_count], &after[..]] {
                if !list.is_empty() {
                    stmts.extend_from_slice(list);
                }
            }

            p.is_control_flow_dead = old_is_control_flow_dead;
        }

        // Lower using declarations
        if kind != StmtsKind::SwitchStmt && p.should_lower_using_declarations(stmts.as_slice()) {
            let mut ctx = LowerUsingDeclarationsContext::init(p);
            ctx.scan_stmts(p, stmts.as_mut_slice());
            // `finalize` stores a sub-slice of the old buffer as the lowered
            // S.Try `body`, so the buffer must outlive the assignment. Leak
            // the old buffer into the 'a arena via `into_bump_slice_mut`
            // (reclaimed on arena reset) before installing the new list —
            // dropping the old `Vec<_, &MimallocArena>` would `mi_free` it
            // and leave the S.Try body dangling.
            let arena = p.arena;
            let raw = core::mem::replace(stmts, ListManaged::new_in(arena)).into_bump_slice_mut();
            *stmts = ctx.finalize(p, raw, p.is_in_module_scope());
        }

        #[cfg(debug_assertions)]
        // if this fails it means that scope pushing/popping is not balanced
        debug_assert!(p.current_scope.visit_span[0] == initial_scope);

        if let Some(pending) = rc_pending
            && p.react_compiler_may_replace_body
            && let Some(mut rc) = p.react_compiler.take()
        {
            let name = pending.binding.map(|r| p.load_name_from_ref(r));
            // `Host::new_local` appends the locals of the compiled function here.
            let generated_len = p.current_scope.generated.len();
            let outlined_len = rc.outlined_len();
            let compiled = {
                let arena = p.arena;
                let host = &mut crate::react_compiler_host::ReactCompilerHost::new(p);
                bun_react_compiler::maybe_compile_pending(
                    &mut rc,
                    host,
                    arena,
                    &pending,
                    stmts.as_mut_slice(),
                    name,
                )
            };
            if !pending.is_top_level {
                p.react_compiler_outlined_from_nested
                    .extend(rc.take_outlined_from(outlined_len));
            }
            p.react_compiler = Some(rc);
            if let Some((new_body, result)) = compiled {
                stmts.clear();
                stmts.extend(new_body);
                p.react_compiler_result = Some(result);
                p.drop_symbols_of_replaced_function(pending.own_name);
            } else {
                p.current_scope.generated.truncate(generated_len);
            }
        }

        if !p.should_remove_dead_statements() || !p.options.features.dead_code_elimination {
            return;
        }

        if !p.options.features.minify_syntax {
            let mut is_control_flow_dead = false;
            let mut kept = 0;
            for i in 0..stmts.len() {
                let mut stmt = stmts[i];
                if is_control_flow_dead {
                    match p.mangle_unreachable_stmt(stmt) {
                        Some(rest) => stmt = rest,
                        None => continue,
                    }
                }
                match stmt.data {
                    StmtData::SEmpty(_) => continue,
                    StmtData::SBlock(block) if block.stmts.is_empty() => continue,
                    StmtData::SReturn(_)
                    | StmtData::SBreak(_)
                    | StmtData::SContinue(_)
                    | StmtData::SThrow(_) => is_control_flow_dead = true,
                    _ => {}
                }
                stmts[kept] = stmt;
                kept += 1;
            }
            stmts.truncate(kept);
            return;
        }

        // The cases of a "switch" share one scope, so `s_switch` does this once it has seen every use.
        if kind != StmtsKind::SwitchStmt && p.may_mangle_stmts(stmts) {
            *stmts = p.mangle_stmts(stmts, kind);
        }
    }

    fn remove_inlined_constants(&mut self, stmts: &mut [Stmt]) {
        let p = self;
        if !p.is_in_module_scope() && !p.current_scope.contains_direct_eval {
            // Remove inlined constants now that we know whether any of these statements
            // contained a direct eval() or not. This can't be done earlier when we
            // encounter the constant because we haven't encountered the eval() yet.
            // Inlined constants are not removed if they are in a top-level scope or
            // if they are exported (which could be in a nested TypeScript namespace).
            if p.const_values.count() > 0 {
                for stmt in stmts {
                    match stmt.data {
                        StmtData::SEmpty(_)
                        | StmtData::SComment(_)
                        | StmtData::SDirective(_)
                        | StmtData::SDebugger(_)
                        | StmtData::STypeScript(_) => continue,
                        StmtData::SLocal(mut local) => {
                            // "using" / "await using" declarations have disposal
                            // side-effects on scope exit. Their refs can end up in
                            // `const_values` via the macro path in `visitDecl`
                            // (`could_be_macro`), so skip them here to avoid
                            // silently dropping the declaration.
                            if local.kind.is_using() {
                                continue;
                            }
                            if !local.is_export && !local.origin.is_commonjs_export() {
                                let mut any_decl_in_const_values = local.kind == LocalKind::KConst;
                                let decls: &mut [Decl] = local.decls.slice_mut();
                                let mut end: usize = 0;
                                for idx in 0..decls.len() {
                                    if let BData::BIdentifier(id_ptr) = decls[idx].binding.data {
                                        let id_ref = id_ptr.r#ref;
                                        if p.const_values.contains(&id_ref) {
                                            any_decl_in_const_values = true;
                                            let symbol = &p.symbols[id_ref.inner_index() as usize];
                                            if symbol.use_count_estimate == 0 {
                                                // Skip declarations that are constants with zero usage
                                                continue;
                                            }
                                        }
                                    }
                                    if end < idx {
                                        decls[end] = decls[idx];
                                    }
                                    end += 1;
                                }
                                local.decls.truncate(end);
                                if any_decl_in_const_values {
                                    if end == 0 {
                                        *stmt = stmt.to_empty();
                                    }
                                    continue;
                                }
                            }
                        }
                        _ => {}
                    }

                    // Break after processing relevant statements
                    break;
                }
            }
        }
    }

    pub(crate) fn index_of_enum_scope_at(&self, loc: bun_ast::Loc) -> u32 {
        self.index_of_scope_at(loc)
            .expect("every enum statement has a scope") as u32
    }
}

/// The length of the directive prologue at the head of a body: its directives and the legal
/// comments between them. A statement that a transform adds to the body goes after it.
pub(crate) fn leading_directive_count(stmts: &[Stmt]) -> usize {
    let mut count = 0;
    for (i, stmt) in stmts.iter().enumerate() {
        match stmt.data {
            bun_ast::stmt::Data::SDirective(_) => count = i + 1,
            bun_ast::stmt::Data::SComment(_) => {}
            _ => break,
        }
    }
    count
}

fn fn_body_contains_use_strict(body: &[Stmt]) -> Option<bun_ast::Loc> {
    use bun_ast::stmt::Data as StmtData;
    for stmt in body {
        // "use strict" has to appear at the top of the function body
        // but we can allow comments
        match &stmt.data {
            StmtData::SComment(_) => continue,
            StmtData::SDirective(dir) => {
                // SAFETY: arena-owned slice valid for the parse.
                if dir.value.slice() == b"use strict" {
                    return Some(stmt.loc);
                }
            }
            StmtData::SEmpty(_) => {}
            _ => return None,
        }
    }
    None
}
