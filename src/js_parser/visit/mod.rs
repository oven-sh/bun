#![warn(unused_must_use)]
//! AST visitor pass: visits statements, expressions, bindings, function bodies,
//! classes, and declarations. This is the second pass after parsing.

pub mod visit_binary;
pub(crate) mod visit_expr;
pub(crate) mod visit_stmt;

use crate::lexer as js_lexer;
use crate::p::{LowerUsingDeclarationsContext, P};
use crate::parser::{
    FnOnlyDataVisit, FnOrArrowDataVisit, Form, HookCalls, ImportItemForNamespaceMap,
    PrependTempRefsOpts, Ref, RelocateVarsMode, StmtsKind, StrictModeFeature, StringVoidMap,
    UsedAs, VisitArgsOpts, VisitDeclOpts, is_eval_or_arguments,
};
use bun_alloc::{ArenaVec as BumpVec, ArenaVecExt as _};
use bun_ast as js_ast;
use bun_ast::G::{Decl, PropertyKind};
use bun_ast::OpCode;
use bun_ast::b::B as BData;
use bun_ast::flags;
use bun_ast::s::Kind as LocalKind;
use bun_ast::scope::{Kind as ScopeKind, Member as ScopeMember};
use bun_ast::symbol::Kind as SymbolKind;
use bun_ast::{
    B, Binding, BindingNodeIndex, E, Expr, ExprData, ExprNodeList, G, LocRef, S, Stmt, StmtData,
    Symbol,
};
use bun_collections::VecExt;
// `parser::SideEffects` is a stub enum without the assoc fns; the real
// `should_keep_stmt_in_dead_control_flow` lives on `ast::side_effects::SideEffects`.
use crate::scan::scan_side_effects::SideEffects;
use bun_ast::StrictModeKind;
use bun_collections::HashMap;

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
    fn store_function_named_arguments(&mut self, name: LocRef) -> Stmt {
        let renamed = self.temp_var_name(b"arguments");
        self.symbols[name.ref_.inner_index() as usize].original_name = renamed;
        let arguments = self.new_symbol(SymbolKind::Unbound, b"arguments");
        let left = Expr::init_identifier(arguments, name.loc);
        let right = Expr::init_identifier(name.ref_, name.loc);
        let op = OpCode::BinAssign;
        let value = self.new_expr(E::Binary { op, left, right }, name.loc);
        self.s(
            S::SExpr {
                value,
                ..Default::default()
            },
            name.loc,
        )
    }

    fn store_in_hoisted_variable(&mut self, name: LocRef, hoisted_ref: Ref) -> Option<Stmt> {
        self.record_usage(name.ref_);
        self.record_scope_use(hoisted_ref);
        let value = Expr::init_identifier(name.ref_, name.loc);
        let binding = self.b(B::Identifier { r#ref: hoisted_ref }, name.loc);
        let mut decls: ListManaged<'a, G::Decl> = ListManaged::new_in(self.arena);
        decls.push(G::Decl {
            binding,
            value: Some(value),
        });
        let relocated = self.maybe_relocate_vars_to_top_level(&decls, RelocateVarsMode::Normal);
        if relocated.ok {
            return relocated.stmt;
        }
        Some(self.s(
            S::Local {
                kind: LocalKind::KVar,
                decls: G::DeclList::from_bump_vec(decls),
                ..Default::default()
            },
            name.loc,
        ))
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

        // p.temp_refs_to_declare.deinit(p.arena); + reset to empty
        self.temp_refs_to_declare = BumpVec::new_in(self.arena);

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
            is_generator_or_async_fn_with_arguments: func.arguments_ref.is_valid()
                && (func.flags.contains(flags::Function::IsAsync)
                    || func.flags.contains(flags::Function::IsGenerator)),
            ..Default::default()
        };
        self.fn_only_data_visit = FnOnlyDataVisit {
            is_this_nested: true,
            ..Default::default()
        };

        self.fn_only_data_visit.is_this_possibly_uninitialized =
            self.derived_constructor.take() == Some(open_parens_loc);
        self.fn_only_data_visit.is_async_generator = func.flags.contains(flags::Function::IsAsync)
            && func.flags.contains(flags::Function::IsGenerator);

        let entered = self.while_loading.enter_function(open_parens_loc);

        if let Some(name) = func.name {
            if let Some(name_ref) = name.ref_.to_nullable() {
                self.record_declared_symbol_in(name_ref, form == Form::Expression);
                let symbol_name = self.load_name_from_ref(name_ref);
                if is_eval_or_arguments(symbol_name) {
                    self.mark_strict_mode_feature(
                        StrictModeFeature::EvalOrArguments,
                        js_lexer::range_of_identifier(self.source, name.loc),
                        symbol_name,
                    );
                }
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
        let args: &mut [G::Arg] = func.args.slice_mut();
        self.visit_args(
            args,
            &VisitArgsOpts {
                has_rest_arg: func.flags.contains(flags::Function::HasRestArg),
                body: body_stmts,
                is_unique_formal_parameters: func
                    .flags
                    .contains(flags::Function::IsUniqueFormalParameters)
                    || self.is_strict_mode_output_format(),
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
        }

        for arg in args.iter_mut() {
            self.visit_ts_decorators(arg.ts_decorators);

            // reborrow per-iter.
            let dup: Option<&mut StringVoidMap> = duplicate_args_check.as_deref_mut();
            self.visit_binding(arg.binding, dup);
            if let Some(default) = arg.default.as_mut() {
                self.visit_expr(default);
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

            if let Some(mut val) = decl.value {
                let was_anonymous_named_expr = val.is_anonymous_named();
                let was_function_or_class = val.is_function_or_class();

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
                // Propagate name from binding to anonymous decorated class expressions
                let prev_decorator_class_name = self.decorator_class_name;
                if was_anonymous_named_expr {
                    if let ExprData::EClass(e_class) = &val.data {
                        if e_class.should_lower_standard_decorators {
                            if let BData::BIdentifier(id) = decl.binding.data {
                                let id = id.get();
                                self.decorator_class_name = Some(self.load_name_from_ref(id.r#ref));
                            }
                        }
                    }
                }
                if self.react_compiler.is_some()
                    && let BData::BIdentifier(id) = decl.binding.data
                    && let Some(in_hoc) = self.react_compiler_candidate_expr(&val)
                {
                    self.react_compiler_candidate_name = Some(id.r#ref);
                    self.react_compiler_in_react_hoc = in_hoc;
                }
                self.visit_expr_as(
                    &mut val,
                    if matches!(decl.binding.data, BData::BObject(_)) {
                        UsedAs::DestructuredInitializer
                    } else {
                        UsedAs::Initializer
                    },
                );
                self.react_compiler_candidate_name = None;
                self.react_compiler_in_react_hoc = false;
                decl.value = Some(val);
                self.decorator_class_name = prev_decorator_class_name;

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
                        was_function_or_class,
                        could_be_const_value: was_const && !is_after,
                        could_be_macro: if Self::ALLOW_MACROS {
                            prev_macro_call_count != self.macro_call_count
                        } else {
                            false
                        },
                    },
                );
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
                                was_function_or_class: true,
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
                                                    self.const_values.put(id.r#ref, query.expr);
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
                            self.visit_binding_and_expr_for_macro(item.binding, *child_expr);
                        }
                    }
                }
            }
            BData::BIdentifier(id) => {
                if self.options.features.inlining {
                    self.const_values.put(id.r#ref, expr);
                }
            }
            BData::BMissing(_) => {}
        }
    }

    pub(crate) fn visit_decl(&mut self, decl: &mut G::Decl, opts: VisitDeclOpts) {
        let VisitDeclOpts {
            was_function_or_class,
            could_be_const_value,
            could_be_macro,
        } = opts;
        // Optionally preserve the name
        match decl.binding.data {
            BData::BIdentifier(id) => {
                let id_ref = id.r#ref;
                if could_be_const_value || (Self::ALLOW_MACROS && could_be_macro) {
                    if let Some(val) = decl.value {
                        if val.can_be_const_value() {
                            self.const_values.put(id_ref, val);
                        }
                    }
                } else {
                    self.current_scope.is_after_const_local_prefix = true;
                }
                let original_name = self.symbols[id_ref.inner_index() as usize].original_name;
                decl.value = Some(self.maybe_keep_expr_symbol_name(
                    decl.value.unwrap(),
                    original_name,
                    was_function_or_class,
                ));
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
                for dec in st.decls.slice_mut() {
                    self.visit_binding(dec.binding, None);
                    if let Some(val) = dec.value.as_mut() {
                        let was_function_or_class = val.is_function_or_class();
                        self.visit_expr(val);
                        if let BData::BIdentifier(id) = dec.binding.data {
                            let name = self.symbols[id.r#ref.inner_index() as usize].original_name;
                            *val =
                                self.maybe_keep_expr_symbol_name(*val, name, was_function_or_class);
                        }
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
                if is_eval_or_arguments(name) {
                    self.mark_strict_mode_feature(
                        StrictModeFeature::EvalOrArguments,
                        js_lexer::range_of_identifier(self.source, binding.loc),
                        name,
                    );
                }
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
                    if let Some(default_value) = &mut item.default_value {
                        let was_anonymous_named_expr = default_value.is_anonymous_named();
                        let was_function_or_class = default_value.is_function_or_class();
                        let prev_decorator_class_name2 = self.decorator_class_name;
                        if was_anonymous_named_expr {
                            if let ExprData::EClass(e_class) = &default_value.data {
                                if e_class.should_lower_standard_decorators {
                                    if let BData::BIdentifier(id) = item.binding.data {
                                        let id = id.get();
                                        self.decorator_class_name =
                                            Some(self.load_name_from_ref(id.r#ref));
                                    }
                                }
                            }
                        }
                        self.visit_expr(default_value);
                        self.decorator_class_name = prev_decorator_class_name2;

                        if let BData::BIdentifier(bind_) = item.binding.data {
                            let bind_ = bind_.get();
                            let name =
                                self.symbols[bind_.r#ref.inner_index() as usize].original_name;
                            *default_value = self.maybe_keep_expr_symbol_name(
                                *default_value,
                                name,
                                was_function_or_class,
                            );
                        }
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
                    if let Some(default_value) = &mut property.default_value {
                        let was_anonymous_named_expr = default_value.is_anonymous_named();
                        let was_function_or_class = default_value.is_function_or_class();
                        let prev_decorator_class_name3 = self.decorator_class_name;
                        if was_anonymous_named_expr {
                            if let ExprData::EClass(e_class) = &default_value.data {
                                if e_class.should_lower_standard_decorators {
                                    if let BData::BIdentifier(id) = property.value.data {
                                        let id = id.get();
                                        self.decorator_class_name =
                                            Some(self.load_name_from_ref(id.r#ref));
                                    }
                                }
                            }
                        }
                        self.visit_expr(default_value);
                        self.decorator_class_name = prev_decorator_class_name3;

                        if let BData::BIdentifier(bind_) = property.value.data {
                            let bind_ = bind_.get();
                            let name =
                                self.symbols[bind_.r#ref.inner_index() as usize].original_name;
                            *default_value = self.maybe_keep_expr_symbol_name(
                                *default_value,
                                name,
                                was_function_or_class,
                            );
                        }
                    }
                }
            }
        }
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

    pub(crate) fn visit_single_stmt(&mut self, stmt: Stmt, kind: StmtsKind) -> Stmt {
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
    ) -> Ref {
        debug_assert!(
            !self.scan_only,
            "only_scan_imports_and_do_not_visit must not run this."
        );

        self.visit_ts_decorators(class.ts_decorators);

        if let Some(name) = class.class_name {
            self.record_declared_symbol_in(name.ref_, form == Form::Expression);
        }

        self.push_scope_for_visit_pass(ScopeKind::ClassName, name_scope_loc);
        let old_enclosing_class_keyword = self.enclosing_class_keyword;
        self.enclosing_class_keyword = class.class_keyword;
        self.current_scope
            .recursive_set_strict_mode(StrictModeKind::ImplicitStrictModeClass);

        // Insert a shadowing name that spans the whole class, which matches
        // JavaScript's semantics. The class body (and extends clause) "captures" the
        // original value of the name. This matters for class statements because the
        // symbol can be re-assigned to something else later. The captured values
        // must be the original value of the name, not the re-assigned value.
        // Use "const" for this symbol to match JavaScript run-time semantics. You
        // are not allowed to assign to this symbol (it throws a TypeError).
        //
        // With lowered class decorators the body reads the class through
        // `inner_class_ref`, which the lowering sets to what the decorators
        // return (the spec initializes the inner binding with that class).
        let mut shadow_ref = if let Some(name) = class.class_name {
            let name_ref = name.ref_;
            let original_name = self.symbols[name_ref.inner_index() as usize].original_name;
            let body_ref = if class.should_lower_standard_decorators
                && !class.ts_decorators.is_empty()
            {
                let inner_ref = self.generate_temp_var(self.bump_name3(b"_", original_name, b""));
                class.inner_class_ref = inner_ref;
                self.decorated_class_names.push((inner_ref, name_ref));
                // The name of a class expression is declared nowhere else:
                // the renamer still has to number it around its neighbors.
                if form == Form::Expression {
                    VecExt::append(&mut self.current_scope.generated, name_ref);
                }
                inner_ref
            } else {
                name_ref
            };
            self.current_scope.members.put(
                original_name,
                ScopeMember {
                    ref_: body_ref,
                    loc: name.loc,
                },
            );
            name_ref
        } else {
            let name_str: &'a [u8] = if default_name_ref.is_empty() {
                b"_this"
            } else {
                b"_default"
            };
            self.new_symbol(SymbolKind::Constant, name_str)
        };

        self.record_declared_symbol(shadow_ref);

        if let Some(extends) = class.extends.as_mut() {
            self.visit_expr(extends);
        }

        {
            self.push_scope_for_visit_pass(ScopeKind::ClassBody, class.body_loc);

            let mut constructor_function: Option<bun_ast::StoreRef<E::Function>> = None;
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
                self.visit_ts_decorators(property.ts_decorators);
                let is_private = if let Some(key) = property.key {
                    matches!(key.data, ExprData::EPrivateIdentifier(_))
                } else {
                    false
                };

                // Special-case EPrivateIdentifier to allow it here

                if is_private {
                    let priv_ref = match property.key.expect("infallible: prop has key").data {
                        ExprData::EPrivateIdentifier(pi) => pi.ref_,
                        _ => unreachable!(),
                    };
                    self.record_declared_symbol(priv_ref);
                } else if let Some(key) = property.key.as_mut() {
                    // Lowering may move a field's computed key into the
                    // constructor along with its initializer.
                    let is_field = !property.flags.contains(flags::Property::IsMethod);
                    if is_field {
                        let class_body = self.current_scope.visit_span[0];
                        self.field_init_class_bodies.push(class_body);
                    }
                    self.visit_expr(key);
                    if is_field {
                        self.field_init_class_bodies.pop();
                    }
                }

                // Make it an error to use "arguments" in a class body
                self.current_scope.forbid_arguments = true;

                // The value of "this" is shadowed inside property values
                let old_is_this_captured = self.fn_only_data_visit.is_this_nested;
                self.fn_only_data_visit.is_this_nested = true;

                // We need to explicitly assign the name to the property initializer if it
                // will be transformed such that it is no longer an inline initializer.

                let mut constructor_function_: Option<bun_ast::StoreRef<E::Function>> = None;

                let mut name_to_keep: Option<&'a [u8]> = None;
                if is_private {
                    // (no-op)
                } else if !property.flags.contains(flags::Property::IsMethod)
                    && !property.flags.contains(flags::Property::IsComputed)
                {
                    if let Some(key) = property.key {
                        if let ExprData::EString(e_str) = key.data {
                            name_to_keep = Some(e_str.string(self.arena));
                        }
                    }
                } else if property.flags.contains(flags::Property::IsMethod) {
                    if Self::IS_TYPESCRIPT_ENABLED
                        && !property.flags.contains(flags::Property::IsStatic)
                        && !property.flags.contains(flags::Property::IsComputed)
                    {
                        if let (Some(value), Some(key)) = (property.value, property.key) {
                            if let (ExprData::EFunction(e_func), ExprData::EString(e_str)) =
                                (value.data, key.data)
                            {
                                if e_str.eql_comptime(b"constructor") {
                                    // `StoreRef` points into property.value's arena slot,
                                    // so it can be re-read after visit_expr overwrites the
                                    // value below.
                                    constructor_function_ = Some(e_func);
                                    constructor_function = constructor_function_;
                                }
                            }
                        }
                    }
                }

                if class.extends.is_some()
                    && property.flags.contains(flags::Property::IsMethod)
                    && !property.flags.contains(flags::Property::IsStatic)
                    && !property.flags.contains(flags::Property::IsComputed)
                    && let (Some(value), Some(key)) = (property.value, property.key)
                    && let (ExprData::EFunction(e_func), ExprData::EString(e_str)) =
                        (value.data, key.data)
                    && e_str.eql_comptime(b"constructor")
                {
                    self.derived_constructor = Some(e_func.func.open_parens_loc);
                }

                if let Some(val) = property.value {
                    if let Some(name) = name_to_keep {
                        let was_function_or_class = val.is_function_or_class();
                        let prev_dcn = self.decorator_class_name;
                        if let ExprData::EClass(e_class) = &val.data {
                            if e_class.class_name.is_none()
                                && e_class.should_lower_standard_decorators
                            {
                                self.decorator_class_name = Some(name);
                            }
                        }
                        let mut visited = val;
                        self.visit_expr(&mut visited);
                        property.value = Some(self.maybe_keep_expr_symbol_name(
                            visited,
                            name,
                            was_function_or_class,
                        ));
                        self.decorator_class_name = prev_dcn;
                    } else {
                        self.visit_expr(property.value.as_mut().unwrap());
                    }

                    if Self::IS_TYPESCRIPT_ENABLED {
                        if constructor_function_.is_some() {
                            if let Some(value) = property.value {
                                if let ExprData::EFunction(e_func) = value.data {
                                    constructor_function = Some(e_func);
                                }
                            }
                        }
                    }
                }

                if let Some(val) = property.initializer {
                    let class_body = self.current_scope.visit_span[0];
                    self.field_init_class_bodies.push(class_body);
                    if let Some(name) = name_to_keep {
                        let was_function_or_class = val.is_function_or_class();
                        let prev_dcn2 = self.decorator_class_name;
                        if let ExprData::EClass(e_class) = &val.data {
                            if e_class.class_name.is_none()
                                && e_class.should_lower_standard_decorators
                            {
                                self.decorator_class_name = Some(name);
                            }
                        }
                        let mut visited = val;
                        self.visit_expr(&mut visited);
                        property.initializer = Some(self.maybe_keep_expr_symbol_name(
                            visited,
                            name,
                            was_function_or_class,
                        ));
                        self.decorator_class_name = prev_dcn2;
                    } else {
                        self.visit_expr(property.initializer.as_mut().unwrap());
                    }
                    self.field_init_class_bodies.pop();
                }

                // manual restore for the two `defer`s above
                self.current_scope.forbid_arguments = false;
                self.fn_only_data_visit.is_this_nested = old_is_this_captured;
            }

            if Self::IS_TYPESCRIPT_ENABLED {
                // Standard decorator lowering wraps field initializers where they are.
                let use_define = self.options.use_define_for_class_fields
                    || class.should_lower_standard_decorators;

                let (func_args, param_props): (bun_ast::StoreSlice<G::Arg>, usize) =
                    match constructor_function {
                        Some(cf) => {
                            let args = cf.func.args;
                            let n = args
                                .iter()
                                .filter(|a| {
                                    a.is_typescript_ctor_field
                                        && matches!(a.binding.data, BData::BIdentifier(_))
                                })
                                .count();
                            (args, n)
                        }
                        None => (bun_ast::StoreSlice::EMPTY, 0),
                    };

                // useDefineForClassFields: false => instance field -> `this.x = init` in ctor.
                let is_instance_field = |p: &G::Property| {
                    p.kind == PropertyKind::Normal
                        && !p.flags.contains(flags::Property::IsMethod)
                        && !p.flags.contains(flags::Property::IsStatic)
                        && p.value.is_none()
                        && p.key.is_some()
                };
                // A `[K]` / `[K] = init` field can't be lowered without hoisting the key.
                let lower_fields = !use_define
                    && !class.properties.slice().iter().any(|p| {
                        is_instance_field(p)
                            && p.flags.contains(flags::Property::IsComputed)
                            && !matches!(
                                p.key.map(|k| k.data),
                                Some(ExprData::EString(_) | ExprData::ENumber(_))
                            )
                    });
                class.assigns_fields_in_constructor = lower_fields;

                let fields_to_lower = if lower_fields {
                    class
                        .properties
                        .slice()
                        .iter()
                        .filter(|p| is_instance_field(p))
                        .count()
                } else {
                    0
                };

                if param_props > 0 || fields_to_lower > 0 {
                    let mut injected = BumpVec::<Stmt>::with_capacity_in(
                        param_props + fields_to_lower,
                        self.arena,
                    );
                    let mut class_body = BumpVec::<G::Property>::with_capacity_in(
                        class.properties.len() + param_props,
                        self.arena,
                    );

                    for arg in func_args.iter() {
                        let BData::BIdentifier(id) = arg.binding.data else {
                            continue;
                        };
                        if !arg.is_typescript_ctor_field {
                            continue;
                        }
                        let (id_ref, bind_loc) = (id.r#ref, arg.binding.loc);
                        let name = self.symbols[id_ref.inner_index() as usize].original_name;
                        let arg_ident = self.new_expr(E::Identifier::init(id_ref), bind_loc);
                        let this_target = self.new_expr(E::This {}, bind_loc);
                        let dot = self.new_expr(
                            E::Dot {
                                target: this_target,
                                name: name.into(),
                                name_loc: bind_loc,
                                ..Default::default()
                            },
                            bind_loc,
                        );
                        injected.push(Stmt::assign(dot, arg_ident));

                        if use_define {
                            // New symbol so renaming can't desync the field from the arg.
                            let field_symbol_ref =
                                self.declare_symbol(SymbolKind::Other, bind_loc, name);
                            self.symbols[field_symbol_ref.inner_index() as usize]
                                .set_must_not_be_renamed(true);
                            let field_ident =
                                self.new_expr(E::Identifier::init(field_symbol_ref), bind_loc);
                            class_body.push(G::Property {
                                key: Some(field_ident),
                                ..Default::default()
                            });
                        }
                    }

                    for slot in class.properties.slice_mut().iter_mut() {
                        let prop = core::mem::take(slot);
                        if !lower_fields || !is_instance_field(&prop) {
                            class_body.push(prop);
                            continue;
                        }
                        let key = prop.key.expect("infallible: lowerable field has key");
                        let is_private = matches!(key.data, ExprData::EPrivateIdentifier(_));
                        if let Some(init) = prop.initializer {
                            let this_target = self.new_expr(E::This {}, key.loc);
                            let target = match &key.data {
                                ExprData::EString(s)
                                    if s.is_utf8()
                                        && !prop.flags.contains(flags::Property::IsComputed) =>
                                {
                                    self.new_expr(
                                        E::Dot {
                                            target: this_target,
                                            name: s.data,
                                            name_loc: key.loc,
                                            ..Default::default()
                                        },
                                        key.loc,
                                    )
                                }
                                _ => self.new_expr(
                                    E::Index {
                                        target: this_target,
                                        index: key,
                                        optional_chain: None,
                                        is_import_property_use: false,
                                    },
                                    key.loc,
                                ),
                            };
                            injected.push(Stmt::assign(target, init));
                        }
                        // Keep `#x;` for brand; keep decorated props for `lower_class`.
                        if is_private || !prop.ts_decorators.is_empty() {
                            class_body.push(G::Property {
                                initializer: None,
                                ..prop
                            });
                        }
                    }

                    if let Some(mut cf) = constructor_function {
                        let old_body: &[Stmt] = cf.func.body.stmts.slice();
                        // Without a `super()` call, the assignments go after the directive prologue.
                        let prologue_len = leading_directive_count(old_body);
                        let super_end = if class.extends.is_some() {
                            old_body
                                .iter()
                                .position(|s| {
                                    matches!(&s.data, StmtData::SExpr(se)
                                        if matches!(&se.value.data, ExprData::ECall(c)
                                            if matches!(c.target.data, ExprData::ESuper(_))))
                                })
                                .map_or(prologue_len, |i| i + 1)
                        } else {
                            prologue_len
                        };
                        let mut stmts = BumpVec::<Stmt>::with_capacity_in(
                            old_body.len() + injected.len(),
                            self.arena,
                        );
                        stmts.extend_from_slice(&old_body[..super_end]);
                        stmts.extend_from_slice(&injected);
                        stmts.extend_from_slice(&old_body[super_end..]);
                        cf.func.body.stmts = bun_ast::StoreSlice::from_bump(stmts);
                    } else {
                        let loc = class.body_loc;
                        let mut ctor_stmts = BumpVec::<Stmt>::with_capacity_in(
                            injected.len() + usize::from(class.extends.is_some()),
                            self.arena,
                        );
                        if class.extends.is_some() {
                            let target = self.new_expr(E::Super {}, loc);
                            let arguments_ref =
                                self.new_symbol(SymbolKind::Unbound, crate::parser::ARGUMENTS_STR);
                            VecExt::append(&mut self.current_scope.generated, arguments_ref);
                            let spread_inner =
                                self.new_expr(E::Identifier::init(arguments_ref), loc);
                            let spread = self.new_expr(
                                E::Spread {
                                    value: spread_inner,
                                },
                                loc,
                            );
                            let args = ExprNodeList::init_one(spread);
                            let call = self.new_expr(
                                E::Call {
                                    target,
                                    args,
                                    ..Default::default()
                                },
                                loc,
                            );
                            ctor_stmts.push(self.s(
                                S::SExpr {
                                    value: call,
                                    ..Default::default()
                                },
                                loc,
                            ));
                        }
                        ctor_stmts.extend_from_slice(&injected);
                        let key_expr = self.new_expr(E::EString::from_static(b"constructor"), loc);
                        let value_expr = self.new_expr(
                            E::Function {
                                func: G::Fn {
                                    name: None,
                                    open_parens_loc: bun_ast::Loc::EMPTY,
                                    args: bun_ast::StoreSlice::EMPTY,
                                    body: G::FnBody {
                                        loc,
                                        stmts: bun_ast::StoreSlice::from_bump(ctor_stmts),
                                    },
                                    flags: flags::FUNCTION_NONE,
                                    ..Default::default()
                                },
                            },
                            loc,
                        );
                        class_body.insert(
                            0,
                            G::Property {
                                flags: flags::Property::IsMethod.into(),
                                key: Some(key_expr),
                                value: Some(value_expr),
                                ..Default::default()
                            },
                        );
                    }

                    class.properties = bun_ast::StoreSlice::from_bump(class_body);
                }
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

        if self.symbols[shadow_ref.inner_index() as usize].use_count_estimate == 0 {
            // If there was originally no class name but something inside needed one
            // (e.g. there was a static property initializer that referenced "this"),
            // store our generated name so the class expression ends up with a name.
            shadow_ref = Ref::NONE;
        } else if class.class_name.is_none() {
            class.class_name = Some(LocRef {
                ref_: shadow_ref,
                loc: name_scope_loc,
            });
            self.record_declared_symbol(shadow_ref);
        }

        // class name scope
        self.pop_scope();
        if class.inner_class_ref.is_symbol() {
            self.decorated_class_names.pop();
        }

        shadow_ref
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
            let mut places_of_functions: Vec<(usize, LocRef)> = Vec::new();

            let mut preprocessed_enum_i: usize = 0;

            'stmt_loop: for stmt in stmts.iter_mut() {
                let mut hoisted_start = None;
                let mut function_in_switch: Option<LocRef> = None;
                let mut function_named_arguments: Option<LocRef> = None;
                let list: &mut ListManaged<'a, Stmt> = 'list_getter: {
                    match stmt.data {
                        StmtData::SExportEquals(_) => {
                            // TypeScript "export = value;" becomes "module.exports = value;". This
                            // must happen at the end after everything is parsed because TypeScript
                            // moves this statement to the end when it generates code.
                            break 'list_getter &mut after;
                        }
                        StmtData::SFunction(data)
                            if p.is_labeled_function_beside_variable(
                                data.func.name.unwrap().ref_,
                            ) =>
                        {
                            hoisted_start = Some(visited.len());
                        }
                        StmtData::SFunction(data) => {
                            // Manually hoist block-level function declarations to preserve semantics.
                            // This is only done for function declarations that are not generators
                            // or async functions, since this is a backwards-compatibility hack from
                            // Annex B of the JavaScript standard.
                            let symbol =
                                &p.symbols[data.func.name.unwrap().ref_.inner_index() as usize];
                            if !p.current_scope.kind_stops_hoisting()
                                && symbol.kind == SymbolKind::HoistedFunction
                            {
                                if p.is_strict_mode()
                                    || p.has_typescript_commonjs_syntax
                                    || p.will_use_renamer()
                                    || p.is_in_block_of_repl()
                                {
                                    if kind == StmtsKind::SwitchStmt {
                                        function_in_switch = data.func.name;
                                        break 'list_getter &mut visited;
                                    }
                                    hoisted_start = Some(visited.len());
                                    places_of_functions
                                        .extend(data.func.name.map(|name| (visited.len(), name)));
                                } else if p
                                    .fn_or_arrow_data_visit
                                    .is_generator_or_async_fn_with_arguments
                                    && !p.current_scope.contains_direct_eval
                                    && symbol.original_name == b"arguments"
                                    && p.is_arguments_variable_of_function()
                                {
                                    function_named_arguments = data.func.name;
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
                if let Some(name) = function_named_arguments {
                    let stored = p.store_function_named_arguments(name);
                    visited.push(stored);
                }
                if let Some(name) = function_in_switch
                    && (p.is_in_block_of_repl()
                        || (p.has_typescript_commonjs_syntax && !p.is_strict_mode()))
                {
                    p.functions_kept_in_switch.push(name);
                    if p.is_in_block_of_repl() && p.is_variable_of_repl(name.ref_) {
                        let stored = p.store_block_function_of_repl(name);
                        visited.push(stored);
                    }
                }
                if let Some(name) = function_in_switch
                    && p.will_use_renamer()
                {
                    p.declare_where_var_hoists_to(name.ref_);
                }
                if let Some(name) = function_in_switch
                    && let Some(&hoisted_ref) =
                        p.hoisted_ref_for_sloppy_mode_block_fn.get(&name.ref_)
                {
                    if p.current_scope.contains_direct_eval {
                        p.symbols[hoisted_ref.inner_index() as usize]
                            .link
                            .set(name.ref_);
                    } else {
                        p.hoisted_functions_in_switch.push((name.ref_, hoisted_ref));
                        visited.extend(p.store_in_hoisted_variable(name, hoisted_ref));
                    }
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
            if before.len() > 0 {
                for &(place, name) in places_of_functions.iter().rev() {
                    let is_assigned =
                        p.symbols[name.ref_.inner_index() as usize].has_been_assigned_to();
                    if !is_assigned || p.current_scope.contains_direct_eval {
                        continue;
                    }
                    if let Some(&hoisted_ref) =
                        p.hoisted_ref_for_sloppy_mode_block_fn.get(&name.ref_)
                        && let Some(stored) = p.store_in_hoisted_variable(name, hoisted_ref)
                    {
                        visited.insert(place, stored);
                    }
                }
                let mut let_decls: ListManaged<'a, G::Decl> = ListManaged::new_in(p.arena);
                let mut var_decls: ListManaged<'a, G::Decl> = ListManaged::new_in(p.arena);
                let mut non_fn_stmts: ListManaged<'a, Stmt> = ListManaged::new_in(p.arena);
                let mut stored_in_repl: ListManaged<'a, Stmt> = ListManaged::new_in(p.arena);
                let mut fn_stmts: HashMap<Ref, (bool, u32)> = HashMap::default();
                let mut copies: ListManaged<'a, G::Decl> = ListManaged::new_in(p.arena);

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
                            // case we give up and do not preserve the semantics of the original code.
                            let name = data.func.name.unwrap();
                            let name_ref = name.ref_;
                            let is_beside_variable =
                                p.is_labeled_function_beside_variable(name_ref);
                            if p.current_scope.contains_direct_eval && !is_beside_variable {
                                if let Some(hoisted_ref) =
                                    p.hoisted_ref_for_sloppy_mode_block_fn.get(&name_ref)
                                {
                                    // Merge the two identifiers back into a single one
                                    p.symbols[hoisted_ref.inner_index() as usize]
                                        .link
                                        .set(name_ref);
                                }
                                non_fn_stmts.push(stmt);
                                continue;
                            }

                            let gpe = fn_stmts.get_or_put(name_ref).expect("oom");
                            let (mut is_made_hoisted, mut index) = *gpe.value_ptr;
                            if !gpe.found_existing {
                                let hoisted_ref = p
                                    .hoisted_ref_for_sloppy_mode_block_fn
                                    .get(&name_ref)
                                    .copied();
                                let is_assigned = p.symbols[name_ref.inner_index() as usize]
                                    .has_been_assigned_to();
                                // The variable in the block is renamed, and the function would take its new name.
                                let is_used = p.symbols[name_ref.inner_index() as usize]
                                    .use_count_estimate
                                    > 0;
                                is_made_hoisted = is_beside_variable
                                    || p.options.features.minify_keep_names
                                        && hoisted_ref.is_some_and(|it| {
                                            // Inside a `with`, the hoisted name may belong to its object.
                                            !is_used
                                                || !p.symbols[it.inner_index() as usize]
                                                    .must_not_be_renamed()
                                        });
                                let decls = if is_made_hoisted {
                                    &mut var_decls
                                } else {
                                    &mut let_decls
                                };
                                index = u32::try_from(decls.len()).expect("int cast");
                                *gpe.value_ptr = (is_made_hoisted, index);
                                let declared = match hoisted_ref {
                                    Some(hoisted_ref) if is_made_hoisted => hoisted_ref,
                                    _ => name_ref,
                                };
                                decls.push(G::Decl {
                                    binding: p.b(B::Identifier { r#ref: declared }, name.loc),
                                    value: None,
                                });

                                if p.is_in_block_of_repl() && p.is_variable_of_repl(name_ref) {
                                    stored_in_repl.push(p.store_block_function_of_repl(name));
                                }

                                // Also write the function to the hoisted sibling symbol if applicable
                                if is_made_hoisted {
                                    p.record_scope_use(declared);
                                    if is_used && !is_beside_variable {
                                        p.record_usage(declared);
                                        let value = p.new_expr(
                                            E::Identifier {
                                                ref_: declared,
                                                ..Default::default()
                                            },
                                            name.loc,
                                        );
                                        copies.push(G::Decl {
                                            binding: p
                                                .b(B::Identifier { r#ref: name_ref }, name.loc),
                                            value: Some(value),
                                        });
                                    }
                                } else if let Some(hoisted_ref) = hoisted_ref
                                    && !is_assigned
                                {
                                    p.record_usage(name_ref);
                                    p.record_scope_use(hoisted_ref);
                                    let value = p.new_expr(
                                        E::Identifier {
                                            ref_: name_ref,
                                            ..Default::default()
                                        },
                                        name.loc,
                                    );
                                    var_decls.push(G::Decl {
                                        binding: p
                                            .b(B::Identifier { r#ref: hoisted_ref }, name.loc),
                                        value: Some(value),
                                    });
                                }
                            }

                            // The last function statement for a given symbol wins
                            data.func.name = None;
                            let value = p.new_expr(E::Function { func: data.func }, stmt.loc);
                            let decls = if is_made_hoisted {
                                &mut var_decls
                            } else {
                                &mut let_decls
                            };
                            decls[index as usize].value = Some(value);
                        }
                        _ => {
                            non_fn_stmts.push(stmt);
                        }
                    }
                }
                before.clear();

                before.reserve(
                    usize::from(let_decls.len() > 0)
                        + usize::from(var_decls.len() > 0)
                        + usize::from(copies.len() > 0)
                        + stored_in_repl.len()
                        + non_fn_stmts.len(),
                );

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

                if var_decls.len() > 0 {
                    let relocated =
                        p.maybe_relocate_vars_to_top_level(&var_decls, RelocateVarsMode::Normal);
                    if relocated.ok {
                        if let Some(new) = relocated.stmt {
                            before.push(new);
                        }
                    } else {
                        let decls = G::DeclList::from_bump_vec(var_decls);
                        let loc = decls.at(0).value.unwrap().loc;
                        before.push(p.s(
                            S::Local {
                                kind: LocalKind::KVar,
                                decls,
                                ..Default::default()
                            },
                            loc,
                        ));
                    }
                }

                if copies.len() > 0 {
                    let decls = G::DeclList::from_bump_vec(copies);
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

                before.extend_from_slice(&stored_in_repl);
                before.extend_from_slice(&non_fn_stmts);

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
                    let item = visited[idx];
                    if !SideEffects::should_keep_stmt_in_dead_control_flow(item, p.arena) {
                        continue;
                    }

                    visited[end] = item;
                    end += 1;
                }
                visited_count = end;
            }

            // `Stmt: Copy`, so clear+extend avoids a `Stmt::default()`
            // filler value.
            stmts.clear();
            stmts.reserve(visited_count + before.len() + after.len());
            stmts.extend_from_slice(&before);
            stmts.extend_from_slice(&visited[..visited_count]);
            stmts.extend_from_slice(&after);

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
            stmts.retain(|stmt| {
                if is_control_flow_dead
                    && !SideEffects::should_keep_stmt_in_dead_control_flow(*stmt, p.arena)
                {
                    return false;
                }
                match stmt.data {
                    StmtData::SEmpty(_) => return false,
                    StmtData::SBlock(block) if block.stmts.is_empty() => return false,
                    StmtData::SReturn(_)
                    | StmtData::SBreak(_)
                    | StmtData::SContinue(_)
                    | StmtData::SThrow(_) => is_control_flow_dead = true,
                    _ => {}
                }
                true
            });
            return;
        }

        if !p.is_in_module_scope() && !p.current_scope.contains_direct_eval {
            // Remove inlined constants now that we know whether any of these statements
            // contained a direct eval() or not. This can't be done earlier when we
            // encounter the constant because we haven't encountered the eval() yet.
            // Inlined constants are not removed if they are in a top-level scope or
            // if they are exported (which could be in a nested TypeScript namespace).
            if p.const_values.count() > 0 {
                let items: &mut [Stmt] = stmts.as_mut_slice();
                for stmt in items.iter_mut() {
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

        let mut is_control_flow_dead = false;

        let mut output: ListManaged<'a, Stmt> = ListManaged::with_capacity_in(stmts.len(), p.arena);

        let dead_code_elimination = p.options.features.dead_code_elimination;
        for stmt in stmts.iter().copied() {
            if is_control_flow_dead
                && dead_code_elimination
                && !SideEffects::should_keep_stmt_in_dead_control_flow(stmt, p.arena)
            {
                // Strip unnecessary statements if the control flow is dead here
                continue;
            }

            // Inline single-use variable declarations where possible:
            //
            //   // Before
            //   let x = fn();
            //   return x.y();
            //
            //   // After
            //   return fn().y();
            //
            // The declaration must not be exported. We can't just check for the
            // "export" keyword because something might do "export {id};" later on.
            // Instead we just ignore all top-level declarations for now. That means
            // this optimization currently only applies in nested scopes.
            //
            // Ignore declarations if the scope is shadowed by a direct "eval" call.
            // The eval'd code may indirectly reference this symbol and the actual
            // use count may be greater than 1.
            if !p.is_in_module_scope()
                && !p.current_scope.contains_direct_eval
                && !p.options.features.is_library
            {
                // Keep inlining variables until a failure or until there are none left.
                // That handles cases like this:
                //
                //   // Before
                //   let x = fn();
                //   let y = x.prop;
                //   return y;
                //
                //   // After
                //   return fn().prop;
                //
                'inner: while output.len() > 0 {
                    // Ignore "var" declarations since those have function-level scope and
                    // we may not have visited all of their uses yet by this point. We
                    // should have visited all the uses of "let" and "const" declarations
                    // by now since they are scoped to this block which we just finished
                    // visiting.
                    let prev_idx = output.len() - 1;
                    // borrowck: read the `StoreRef` (Copy) first, then re-borrow
                    // `output` only when truncating.
                    let StmtData::SLocal(mut local) = output[prev_idx].data else {
                        break;
                    };
                    // "using" / "await using" declarations have disposal
                    // side-effects on scope exit, so they must not be
                    // removed by inlining their initializer into the use.
                    if local.decls.len_u32() == 0
                        || local.kind == LocalKind::KVar
                        || local.kind.is_using()
                        || local.is_export
                    {
                        break;
                    }

                    // The variable must be initialized, since we will be substituting
                    // the value into the usage.
                    let last_idx = (local.decls.len_u32() - 1) as usize;
                    let last: &mut Decl = &mut local.decls.slice_mut()[last_idx];
                    let Some(replacement) = last.value else { break };

                    // The binding must be an identifier that is only used once.
                    // Ignore destructuring bindings since that's not the simple case.
                    // Destructuring bindings could potentially execute side-effecting
                    // code which would invalidate reordering.
                    let BData::BIdentifier(ident_ptr) = last.binding.data else {
                        break;
                    };
                    let id = ident_ptr.r#ref;

                    // Only a bundle may take away the name that a function or a class gets from its variable.
                    if (!p.options.bundle || p.options.features.minify_keep_names)
                        && replacement.is_anonymous_named()
                    {
                        break;
                    }

                    let symbol: &Symbol = &p.symbols[id.inner_index() as usize];

                    // Try to substitute the identifier with the initializer. This will
                    // fail if something with side effects is in between the declaration
                    // and the usage.
                    if symbol.use_count_estimate == 1
                        && p.substitute_single_use_symbol_in_stmt(stmt, id, replacement)
                    {
                        // `const ns = await import(x); return ns` — the single use just
                        // moved into `replacement`; unless it was an accounted-for read
                        // (`f(ns.a)`), the namespace escapes there.
                        if p.dynamic_import_namespace_locals.contains_key(&id)
                            && p.namespace_tracked_uses.get(&id).copied().unwrap_or(0) == 0
                        {
                            // Read as "more uses than accounted for" when finalizing.
                            p.namespace_tracked_uses.insert(id, u32::MAX);
                        }
                        match local.decls.len_u32() {
                            1 => {
                                local.decls.clear();
                                let new_len = output.len() - 1;
                                output.truncate(new_len);
                                continue 'inner;
                            }
                            _ => {
                                let n = local.decls.len() - 1;
                                local.decls.truncate(n);
                                continue 'inner;
                            }
                        }
                    }
                    break;
                }
            }

            // don't merge super calls to ensure they are called before "this" is accessed
            if stmt.is_super_call() {
                output.push(stmt);
                continue;
            }

            // The following calls to `joinWithComma` are only enabled during bundling. We do this
            // to avoid changing line numbers too much for source maps

            match stmt.data {
                StmtData::SEmpty(_) => continue,

                StmtData::SLocal(local) => {
                    // Merge adjacent local statements
                    if output.len() > 0 {
                        let prev_idx = output.len() - 1;
                        let prev_stmt = &mut output[prev_idx];
                        if let StmtData::SLocal(mut prev_local) = prev_stmt.data {
                            if local.can_merge_with(&prev_local) {
                                prev_local.decls.extend_from_slice(local.decls.slice());
                                continue;
                            }
                        }
                    }
                }

                StmtData::SExpr(s_expr) => {
                    // Merge adjacent expression statements
                    if output.len() > 0 {
                        let prev_idx = output.len() - 1;
                        let prev_stmt = &mut output[prev_idx];
                        if let StmtData::SExpr(mut prev_expr) = prev_stmt.data {
                            if !prev_stmt.is_super_call()
                                && p.options.runtime_merge_adjacent_expression_statements()
                            {
                                prev_expr.does_not_affect_tree_shaking = prev_expr
                                    .does_not_affect_tree_shaking
                                    && s_expr.does_not_affect_tree_shaking;
                                prev_expr.value =
                                    Expr::join_with_comma(prev_expr.value, s_expr.value);
                                continue;
                            }
                        } else if let StmtData::SLocal(prev_local) = prev_stmt.data {
                            //
                            // Input:
                            //      var f;
                            //      f = 123;
                            // Output:
                            //      var f = 123;
                            //
                            // This doesn't handle every case. Only the very simple one.
                            if let ExprData::EBinary(bin_assign) = s_expr.value.data {
                                if prev_local.decls.len_u32() == 1
                                    && bin_assign.op == OpCode::BinAssign
                                    // we can only do this with var because var is hoisted
                                    // the statement we are merging into may use the statement before its defined.
                                    && prev_local.kind == LocalKind::KVar
                                {
                                    if let ExprData::EIdentifier(left_id) = bin_assign.left.data {
                                        // `prev_local` is a `StoreRef` (Copy) so
                                        // re-slicing here writes through to the arena slot.
                                        let mut prev_local = prev_local;
                                        let decl = &mut prev_local.decls.slice_mut()[0];
                                        if let BData::BIdentifier(bid_ptr) = decl.binding.data {
                                            let bid_ref = bid_ptr.r#ref;
                                            if bid_ref.eql(left_id.ref_)
                                                // If the value was assigned, we shouldn't merge it incase it was used in the current statement
                                                // https://github.com/oven-sh/bun/issues/2948
                                                // We don't have a more granular way to check symbol usage so this is the best we can do
                                                && decl.value.is_none()
                                            {
                                                decl.value = Some(bin_assign.right);
                                                p.ignore_usage(left_id.ref_);
                                                continue;
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
                StmtData::SSwitch(mut s_switch) => {
                    // Absorb a previous expression statement
                    if output.len() > 0 && p.options.runtime_merge_adjacent_expression_statements()
                    {
                        let prev_idx = output.len() - 1;
                        let prev_stmt = output[prev_idx];
                        if let StmtData::SExpr(prev_expr) = prev_stmt.data {
                            if !prev_stmt.is_super_call() {
                                s_switch.test =
                                    Expr::join_with_comma(prev_expr.value, s_switch.test);
                                output.truncate(prev_idx);
                            }
                        }
                    }
                }
                StmtData::SIf(mut s_if) => {
                    // Absorb a previous expression statement
                    if output.len() > 0 && p.options.runtime_merge_adjacent_expression_statements()
                    {
                        let prev_idx = output.len() - 1;
                        let prev_stmt = output[prev_idx];
                        if let StmtData::SExpr(prev_expr) = prev_stmt.data {
                            if !prev_stmt.is_super_call() {
                                s_if.test = Expr::join_with_comma(prev_expr.value, s_if.test);
                                output.truncate(prev_idx);
                            }
                        }
                    }

                    // TODO: optimize jump
                }

                StmtData::SReturn(mut ret) => {
                    // Merge return statements with the previous expression statement
                    if output.len() > 0
                        && ret.value.is_some()
                        && p.options.runtime_merge_adjacent_expression_statements()
                    {
                        let prev_idx = output.len() - 1;
                        let prev_stmt = output[prev_idx];
                        if let StmtData::SExpr(prev_expr) = prev_stmt.data {
                            if !prev_stmt.is_super_call() {
                                ret.value = Some(Expr::join_with_comma(
                                    prev_expr.value,
                                    ret.value.unwrap(),
                                ));
                                output[prev_idx] = stmt;
                                continue;
                            }
                        }
                    }

                    is_control_flow_dead = true;
                }

                StmtData::SBreak(_) | StmtData::SContinue(_) => {
                    is_control_flow_dead = true;
                }

                StmtData::SThrow(s_throw) => {
                    // Merge throw statements with the previous expression statement
                    if output.len() > 0 && p.options.runtime_merge_adjacent_expression_statements()
                    {
                        let prev_idx = output.len() - 1;
                        let prev_stmt = output[prev_idx];
                        if let StmtData::SExpr(prev_expr) = prev_stmt.data {
                            if !prev_stmt.is_super_call() {
                                output[prev_idx] = p.s(
                                    S::Throw {
                                        value: Expr::join_with_comma(
                                            prev_expr.value,
                                            s_throw.value,
                                        ),
                                    },
                                    stmt.loc,
                                );
                                continue;
                            }
                        }
                    }

                    is_control_flow_dead = true;
                }

                _ => {}
            }

            output.push(stmt);
        }

        // stmts.deinit(); — Drop handles freeing the old buffer (BumpVec is arena-backed).
        *stmts = output;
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
