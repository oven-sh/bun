#![warn(unused_must_use)]
use super::mangle_stmts::CaseLiveness;
use crate::lexer as js_lexer;
use crate::p::{P, ReactRefreshExportKind};
use crate::parser::Runtime::ReplaceableExport;
use crate::parser::{
    Form, HookCalls, PrependTempRefsOpts, ReactRefresh, Ref, RelocateVarsMode, SideEffects,
    StmtsKind, StrictModeFeature, statement_cares_about_scope,
};
use bun_alloc::{ArenaVec as BumpVec, ArenaVecExt as _};
use bun_ast::ast_result::CommonJSExportValue;
use bun_ast::flags;
use bun_ast::stmt::Data as StmtData;
use bun_ast::{self as js_ast, B, Binding, E, Expr, G, S, Stmt};
use bun_collections::VecExt;
use bun_core::node_module_flags::pretends_to_be_node;

// `ListManaged(Stmt)` in the parser is arena-backed (`p.arena`).
type StmtList<'bump> = BumpVec<'bump, Stmt>;

use bun_ast::StmtNodeList;

// ─── file-local arena helpers ────────────────────────────────────────────────
// Slice fields are `StoreStr` / `StoreSlice<T>` (see ast/mod.rs). All slices
// are arena-owned and outlive the visit pass.

// ─── arena slice ↔ BumpVec helpers ──────────────────────────────────────────
// `StmtNodeList = StoreSlice<Stmt>` (arena-owned). bumpalo Vec cannot adopt the
// existing backing storage, so we copy. The arena
// reclaims both at end-of-parse.
#[inline]
fn stmts_to_list<'a>(arena: &'a bun_alloc::Arena, ptr: StmtNodeList) -> StmtList<'a> {
    bun_alloc::vec_from_iter_in(ptr.iter().copied(), arena)
}
#[inline]
fn list_to_stmts<'a>(list: StmtList<'a>) -> StmtNodeList {
    StmtNodeList::from_bump(list)
}

// a direct `impl P` block. The 30+ per-variant `s_*` helpers are private; only
// `visit_and_append_stmt` is surfaced. Full draft body preserved under  mod _draft below.

impl<'a, const TYPESCRIPT: bool> P<'a, '_, TYPESCRIPT> {
    pub(crate) fn visit_and_append_stmt(&mut self, stmts: &mut StmtList<'a>, stmt: &mut Stmt) {
        // Statements nest arbitrarily deep (e.g. hundreds of `{` blocks), and each
        // level stacks a `visit_stmts` + `s_*` frame, so guard here like
        // `visit_expr_as` does for expressions.
        if !self.stack_check.is_safe_to_recurse() || self.reported_stack_overflow.get() {
            self.report_stack_overflow(stmt.loc);
            return;
        }

        let p = self;
        // By default any statement ends the const local prefix
        let was_after_after_const_local_prefix = p.current_scope.is_after_const_local_prefix;
        p.current_scope.is_after_const_local_prefix = true;

        // Borrowck: `Stmt::Data` is `Copy` (`StoreRef<T>` is a thin
        // `NonNull`); take a copy of the enum so the StoreRef payload can be DerefMut'd
        // without aliasing the `&mut Stmt` we also pass through. The deref'd `&mut S::*`
        // points into the arena, not into `*stmt`.
        let data_copy = stmt.data;
        match data_copy {
            StmtData::SDirective(_) | StmtData::SComment(_) | StmtData::SEmpty(_) => {
                if matches!(stmt.data, StmtData::SDirective(_)) {
                    p.check_for_legacy_octal_escape(stmt.loc);
                }
                p.current_scope.is_after_const_local_prefix = was_after_after_const_local_prefix;
                stmts.push(*stmt);
            }
            StmtData::STypeScript(_) => {
                p.current_scope.is_after_const_local_prefix = was_after_after_const_local_prefix;
            }
            StmtData::SDebugger(_) => {
                p.current_scope.is_after_const_local_prefix = was_after_after_const_local_prefix;
                if p.define.drop_debugger {
                    return;
                }
                stmts.push(*stmt);
            }

            StmtData::SEnum(mut sr) => {
                Self::s_enum(p, stmts, stmt, &mut *sr, was_after_after_const_local_prefix)
            }
            StmtData::SLocal(mut sr) => {
                Self::s_local(p, stmts, stmt, &mut *sr, was_after_after_const_local_prefix)
            }

            StmtData::SImport(mut sr) => Self::s_import(p, stmts, stmt, &mut *sr),
            StmtData::SExportClause(mut sr) => Self::s_export_clause(p, stmts, stmt, &mut *sr),
            StmtData::SExportFrom(mut sr) => Self::s_export_from(p, stmts, stmt, &mut *sr),
            StmtData::SExportStar(mut sr) => Self::s_export_star(p, stmts, stmt, &mut *sr),
            StmtData::SExportDefault(mut sr) => Self::s_export_default(p, stmts, stmt, &mut *sr),
            StmtData::SFunction(mut sr) => Self::s_function(p, stmts, stmt, &mut *sr),
            StmtData::SClass(mut sr) => Self::s_class(p, stmts, stmt, &mut *sr),
            StmtData::SExportEquals(mut sr) => Self::s_export_equals(p, stmts, stmt, &mut *sr),
            StmtData::SBreak(mut sr) => Self::s_break(p, stmts, stmt, &mut *sr),
            StmtData::SContinue(mut sr) => Self::s_continue(p, stmts, stmt, &mut *sr),
            StmtData::SLabel(mut sr) => Self::s_label(p, stmts, stmt, &mut *sr),
            StmtData::SExpr(mut sr) => Self::s_expr(p, stmts, stmt, &mut *sr),
            StmtData::SThrow(mut sr) => Self::s_throw(p, stmts, stmt, &mut *sr),
            StmtData::SReturn(mut sr) => Self::s_return(p, stmts, stmt, &mut *sr),
            StmtData::SBlock(mut sr) => Self::s_block(p, stmts, stmt, &mut *sr),
            StmtData::SWith(mut sr) => Self::s_with(p, stmts, stmt, &mut *sr),
            StmtData::SWhile(mut sr) => Self::s_while(p, stmts, stmt, &mut *sr),
            StmtData::SDoWhile(mut sr) => Self::s_do_while(p, stmts, stmt, &mut *sr),
            StmtData::SIf(mut sr) => Self::s_if(p, stmts, stmt, &mut *sr),
            StmtData::SFor(mut sr) => Self::s_for(p, stmts, stmt, &mut *sr),
            StmtData::SForIn(mut sr) => Self::s_for_in(p, stmts, stmt, &mut *sr),
            StmtData::SForOf(mut sr) => Self::s_for_of(p, stmts, stmt, &mut *sr),
            StmtData::STry(mut sr) => Self::s_try(p, stmts, stmt, &mut *sr),
            StmtData::SSwitch(mut sr) => Self::s_switch(p, stmts, stmt, &mut *sr),
            StmtData::SNamespace(mut sr) => Self::s_namespace(p, stmts, stmt, &mut *sr),

            // Only used by the bundler for lazy export ASTs.
            StmtData::SLazyExport(_) => unreachable!(),
        }
    }

    // ─── visitors ───────────────────────────────────────────────────────────
    // Private associated fns on this impl so they can see the const-generic feature params.

    fn s_import(p: &mut Self, stmts: &mut StmtList<'a>, stmt: &mut Stmt, data: &mut S::Import) {
        p.record_declared_symbol(data.namespace_ref);

        if let Some(default_name) = data.default_name {
            p.record_declared_symbol(default_name.ref_);
        }

        let items = data.items.slice();
        if !items.is_empty() {
            for item in items.iter() {
                p.record_declared_symbol(item.name.ref_);
            }
        }

        stmts.push(*stmt);
    }

    fn s_export_equals(
        p: &mut Self,
        stmts: &mut StmtList<'a>,
        stmt: &mut Stmt,
        data: &mut S::ExportEquals,
    ) {
        // "module.exports = value"
        // Evaluate lhs before visiting the rhs
        // (`module_exports` builds via `new_expr`, `visit_expr` mutates parser state).
        let lhs = p.module_exports(stmt.loc);
        p.visit_expr(&mut data.value);
        stmts.push(Stmt::assign(lhs, data.value));
        p.record_usage(p.module_ref);
    }

    fn s_export_clause(
        p: &mut Self,
        stmts: &mut StmtList<'a>,
        stmt: &mut Stmt,
        data: &mut S::ExportClause,
    ) {
        // "export {foo}"
        let items = data.items.slice_mut();
        let items_len = items.len();
        let mut end: usize = 0;
        let mut any_replaced = false;
        if let Some(replace_exports) = p.options.replace_exports {
            for i in 0..items_len {
                let name = p.load_name_from_ref(items[i].name.ref_);
                let symbol = p.find_symbol(items[i].alias_loc, name);
                let ref_ = symbol.r#ref;

                // By the local name too: the declaration of an export that is deleted goes, and
                // with it the other names under which a clause exports it.
                let alias = items[i].alias.slice();
                if let Some(entry) = replace_exports
                    .get(alias)
                    .filter(|entry| alias == name || !entry.is_replace())
                    .or_else(|| replace_exports.get(name))
                {
                    if !entry.is_replace() {
                        p.ignore_usage(ref_);
                        p.record_usage_by_deleted_export(ref_);
                    }
                    let _ = p.inject_replacement_export(stmts, ref_, stmt.loc, entry);
                    any_replaced = true;
                    continue;
                }

                if p.symbols[ref_.inner_index() as usize].kind == js_ast::symbol::Kind::Unbound {
                    // Silently strip exports of non-local symbols in TypeScript, since
                    // those likely correspond to type-only exports. But report exports of
                    // non-local symbols as errors in JavaScript.
                    if !TYPESCRIPT {
                        let r = js_lexer::range_of_identifier(p.source, items[i].name.loc);
                        p.log().add_range_error_fmt(
                            Some(p.source),
                            r,
                            format_args!(
                                "\"{}\" is not declared in this file",
                                bstr::BStr::new(name)
                            ),
                        );
                    }
                    continue;
                }

                items[i].name.ref_ = ref_;
                // Compaction: items[..end] is the kept prefix; items[i] is dead
                // after this iteration and the slice is truncated to `end` below.
                items.swap(end, i);
                end += 1;
            }
        } else {
            for i in 0..items_len {
                let name = p.load_name_from_ref(items[i].name.ref_);
                let symbol = p.find_symbol(items[i].alias_loc, name);
                let ref_ = symbol.r#ref;

                if p.symbols[ref_.inner_index() as usize].kind == js_ast::symbol::Kind::Unbound {
                    // Silently strip exports of non-local symbols in TypeScript, since
                    // those likely correspond to type-only exports. But report exports of
                    // non-local symbols as errors in JavaScript.
                    if !TYPESCRIPT {
                        let r = js_lexer::range_of_identifier(p.source, items[i].name.loc);
                        p.log().add_range_error_fmt(
                            Some(p.source),
                            r,
                            format_args!(
                                "\"{}\" is not declared in this file",
                                bstr::BStr::new(name)
                            ),
                        );
                        continue;
                    }
                    continue;
                }

                items[i].name.ref_ = ref_;
                // Compaction: items[..end] is the kept prefix; items[i] is dead
                // after this iteration and the slice is truncated to `end` below.
                items.swap(end, i);
                end += 1;
            }
        }

        let remove_for_tree_shaking =
            any_replaced && end == 0 && items_len > 0 && p.options.tree_shaking;
        // Truncate `data.items` to `end` by reslicing the arena view.
        data.items.truncate(end);

        if remove_for_tree_shaking {
            return;
        }

        stmts.push(*stmt);
    }

    /// Applies a `replace_exports` entry to `alias`, a re-exported name with no local binding in this module.
    #[cold]
    #[inline(never)]
    fn replace_reexport(
        p: &mut Self,
        stmts: &mut StmtList<'a>,
        alias: &'a [u8],
        entry: &ReplaceableExport,
    ) {
        match entry {
            ReplaceableExport::Replace(value) if alias == js_ast::ClauseItem::DEFAULT_ALIAS => {
                let _ = p.inject_default_export(stmts, *value, bun_ast::Loc::EMPTY);
            }
            ReplaceableExport::Replace(_) => {
                // In TypeScript, `declare_symbol` lets a declaration replace an import with the same name.
                // Report a conflict here instead.
                if TYPESCRIPT
                    && let Some(import) = p
                        .current_scope
                        .get_member_with_hash(alias, js_ast::Scope::get_member_hash(alias))
                    && p.symbols[import.ref_.inner_index() as usize].kind
                        == js_ast::symbol::Kind::Import
                {
                    p.log().add_symbol_already_declared_error(
                        p.source,
                        alias,
                        bun_ast::Loc::EMPTY,
                        import.loc,
                    );
                    return;
                }
                let declared =
                    p.declare_symbol(js_ast::symbol::Kind::Other, bun_ast::Loc::EMPTY, alias);
                let _ = p.inject_replacement_export(stmts, declared, bun_ast::Loc::EMPTY, entry);
            }
            ReplaceableExport::Delete | ReplaceableExport::Inject { .. } => {
                let _ = p.inject_replacement_export(stmts, Ref::NONE, bun_ast::Loc::EMPTY, entry);
            }
        }
    }

    fn s_export_from(
        p: &mut Self,
        stmts: &mut StmtList<'a>,
        stmt: &mut Stmt,
        data: &mut S::ExportFrom,
    ) {
        // "export {foo} from 'path'"
        let name = p.load_name_from_ref(data.namespace_ref);

        data.namespace_ref = p.new_symbol(js_ast::symbol::Kind::Other, name);
        VecExt::append(&mut p.current_scope.generated, data.namespace_ref);
        p.record_declared_symbol(data.namespace_ref);

        let items = data.items.slice_mut();
        let mut all_deleted = !items.is_empty();

        if let Some(replace_exports) = p.options.replace_exports {
            let mut j: usize = 0;
            // This is a re-export and the symbols created here are used to reference
            for i in 0..items.len() {
                let old_ref = items[i].name.ref_;

                // alias is arena-owned (`ArenaStr`), valid for 'a.
                let alias = items[i].alias.slice();
                if let Some(entry) = replace_exports.get(alias) {
                    all_deleted &= matches!(entry, ReplaceableExport::Delete);
                    Self::replace_reexport(p, stmts, alias, entry);
                    continue;
                }
                all_deleted = false;

                let _name = p.load_name_from_ref(old_ref);
                let ref_ = p.new_symbol(js_ast::symbol::Kind::Import, _name);
                VecExt::append(&mut p.current_scope.generated, ref_);
                p.record_declared_symbol(ref_);
                // Compaction: items[..j] is the kept prefix; items[i] is dead
                // after this iteration and the slice is truncated to `j` below.
                items.swap(j, i);
                items[j].name.ref_ = ref_;
                j += 1;
            }

            // Truncate `data.items` to `j` by reslicing the arena view.
            data.items.truncate(j);

            // The other module is not imported for its side effects, as with `import` and an export
            // that uses the import.
            if all_deleted {
                p.import_records.items_mut()[data.import_record_index as usize]
                    .flags
                    .insert(bun_ast::ImportRecordFlags::IS_UNUSED);
                return;
            }
        } else {
            // This is a re-export and the symbols created here are used to reference
            for item in items.iter_mut() {
                let _name = p.load_name_from_ref(item.name.ref_);
                let ref_ = p.new_symbol(js_ast::symbol::Kind::Import, _name);
                VecExt::append(&mut p.current_scope.generated, ref_);
                p.record_declared_symbol(ref_);
                item.name.ref_ = ref_;
            }
        }

        stmts.push(*stmt);
    }

    fn s_export_star(
        p: &mut Self,
        stmts: &mut StmtList<'a>,
        stmt: &mut Stmt,
        data: &mut S::ExportStar,
    ) {
        // "export * from 'path'"
        let name = p.load_name_from_ref(data.namespace_ref);
        data.namespace_ref = p.new_symbol(js_ast::symbol::Kind::Other, name);
        VecExt::append(&mut p.current_scope.generated, data.namespace_ref);
        p.record_declared_symbol(data.namespace_ref);

        // "export * as ns from 'path'"
        if let Some(alias) = &data.alias {
            let alias_name = alias.original_name.slice();
            if let Some(entry) = p.export_replacement(alias_name) {
                Self::replace_reexport(p, stmts, alias_name, entry);
                if matches!(entry, ReplaceableExport::Delete) {
                    p.import_records.items_mut()[data.import_record_index as usize]
                        .flags
                        .insert(bun_ast::ImportRecordFlags::IS_UNUSED);
                }
                return;
            }
        }

        stmts.push(*stmt);
    }

    fn s_export_default(
        p: &mut Self,
        stmts: &mut StmtList<'a>,
        stmt: &mut Stmt,
        data: &mut S::ExportDefault,
    ) {
        // scopeguard can't borrow `p` across the body; restructured to a tail
        // closure invoked at every return site below. Guard on `is_symbol()`
        // because early returns can reach this before the parse-time name
        // ref (SourceContentsSlice/AllocatedName) has been rewritten.
        macro_rules! record_on_exit {
            () => {
                if data.default_name.ref_.is_symbol() {
                    p.record_declared_symbol(data.default_name.ref_);
                }
            };
        }

        let orig_dead = p.is_control_flow_dead;
        let orig_in_deleted = p.in_deleted_export;
        let replacement = p.export_replacement(b"default");
        if let Some(entry) = replacement {
            p.is_control_flow_dead =
                p.options.features.dead_code_elimination && !entry.is_replace();
            p.in_deleted_export = p.is_control_flow_dead;
        }

        macro_rules! restore_dead {
            () => {
                p.is_control_flow_dead = orig_dead;
                p.in_deleted_export = orig_in_deleted;
            };
        }

        // The value removed by a `replace_exports` entry is dead code, but the export the entry injects isn't.
        macro_rules! inject_for_dead_value {
            () => {
                if let Some(entry) = replacement
                    && !orig_dead
                    && !entry.is_replace()
                {
                    let _ =
                        p.inject_replacement_export(stmts, Ref::NONE, bun_ast::Loc::EMPTY, entry);
                }
            };
        }

        match &mut data.value {
            js_ast::StmtOrExpr::Expr(expr) => {
                p.propagate_name(expr, |_| {
                    Some(E::EString::init(js_ast::ClauseItem::DEFAULT_ALIAS))
                });
                // `--minify-syntax` drops an unused name. The value would then be named after the generated binding.
                let expr_name = match expr.data {
                    js_ast::ExprData::EFunction(func) => func.func.name,
                    js_ast::ExprData::EClass(class) => class.class_name,
                    _ => None,
                }
                .filter(|_| !p.options.features.minify_identifiers);
                let written = *expr;
                p.visit_expr(expr);
                p.keep_unnamed(written, expr);
                match expr.data {
                    js_ast::ExprData::EFunction(mut func) if func.func.name.is_none() => {
                        func.func.name = expr_name;
                    }
                    js_ast::ExprData::EClass(mut class) if class.class_name.is_none() => {
                        class.class_name = expr_name;
                    }
                    _ => {}
                }

                if p.is_control_flow_dead {
                    restore_dead!();
                    inject_for_dead_value!();
                    record_on_exit!();
                    return;
                }

                // Discard type-only export default statements
                if TYPESCRIPT {
                    if let js_ast::ExprData::EIdentifier(ident) = expr.data {
                        if !ident.ref_.is_source_contents_slice() {
                            let symbol = &p.symbols[ident.ref_.inner_index() as usize];
                            if symbol.kind == js_ast::symbol::Kind::Unbound {
                                let original_name = symbol.original_name;
                                if p.local_type_names.get(original_name).copied() == Some(true) {
                                    // the name points to a type — don't try to declare
                                    // this symbol, drop the statement.
                                    data.default_name.ref_ = Ref::NONE;
                                    restore_dead!();
                                    inject_for_dead_value!();
                                    record_on_exit!();
                                    return;
                                }
                            }
                        }
                    }
                }

                if !data.default_name.ref_.is_symbol() {
                    data.default_name = p.create_default_name(expr.loc);
                }

                let should_emit_temp_var = p.options.features.react_fast_refresh
                    && match expr.data {
                        js_ast::ExprData::EArrow(_) => true,
                        js_ast::ExprData::ECall(_) => p.makes_react_component(*expr),
                        js_ast::ExprData::EBinary(binary) => {
                            binary.op == js_ast::op::Code::BinComma
                                && matches!(binary.right.data, js_ast::ExprData::EArrow(_))
                        }
                        _ => false,
                    };
                if should_emit_temp_var {
                    // declare a temporary ref for this
                    let temp_id = p.generate_temp_ref(Some(b"default_export"));
                    VecExt::append(&mut p.current_scope.generated, temp_id);

                    let value_expr = *expr;
                    stmts.push(Stmt::alloc(
                        S::Local {
                            kind: S::Kind::KConst,
                            decls: G::DeclList::from_slice(&[G::Decl {
                                binding: Binding::alloc(
                                    p.arena,
                                    B::Identifier { r#ref: temp_id },
                                    stmt.loc,
                                ),
                                value: Some(value_expr),
                            }]),
                            ..Default::default()
                        },
                        stmt.loc,
                    ));

                    *expr = Expr::init_identifier(temp_id, stmt.loc);

                    p.emit_react_refresh_register(
                        stmts,
                        b"default",
                        temp_id,
                        ReactRefreshExportKind::Default,
                    );
                }

                if p.options.features.server_components.wraps_exports() {
                    *expr = p.wrap_value_for_server_component_reference(*expr, b"default");
                }

                if let Some(entry) = replacement {
                    if let ReplaceableExport::Replace(replace_expr) = *entry {
                        *expr = replace_expr;
                    } else {
                        let _ = p.inject_replacement_export(
                            stmts,
                            Ref::NONE,
                            bun_ast::Loc::EMPTY,
                            entry,
                        );
                        restore_dead!();
                        record_on_exit!();
                        return;
                    }
                }
            }

            js_ast::StmtOrExpr::Stmt(s2) => {
                // reshaped for borrowck — `s2` borrows from `data.value`; copy
                // `s2.loc`/`s2.data` (both Copy) so we can mutate `data.value` below.
                let s2_loc = s2.loc;
                let s2_data = s2.data;
                let s2_copy = *s2;
                match s2_data {
                    StmtData::SFunction(mut func_ref) => {
                        let func: &mut S::Function = &mut *func_ref;
                        let name: &'a [u8] = if let Some(func_loc) = func.func.name {
                            p.load_name_from_ref(func_loc.ref_)
                        } else {
                            if p.will_use_renamer()
                                || p.options.repl_mode
                                || p.options.features.hot_module_reloading
                                || p.options.features.react_fast_refresh
                                || p.options.features.server_components.wraps_exports()
                                || p.react_compiler.is_some()
                                || p.will_wrap_module_in_try_catch_for_using
                            {
                                func.func.name = Some(data.default_name);
                            }
                            js_ast::ClauseItem::DEFAULT_ALIAS
                        };

                        let prev_hook_calls =
                            p.react_refresh.replace_hook_calls(HookCalls::NoneSeen);

                        if p.react_compiler.is_some() {
                            p.react_compiler_candidate_name = func
                                .func
                                .name
                                .filter(|_| name != js_ast::ClauseItem::DEFAULT_ALIAS)
                                .map(|n| n.ref_);
                        }
                        let open_parens_loc = func.func.open_parens_loc;
                        func.func = p.visit_func(
                            core::mem::take(&mut func.func),
                            open_parens_loc,
                            Form::Declaration,
                        );
                        p.react_compiler_candidate_name = None;
                        let hook_calls = p.react_refresh.replace_hook_calls(prev_hook_calls);

                        if p.is_control_flow_dead {
                            restore_dead!();
                            inject_for_dead_value!();
                            record_on_exit!();
                            return;
                        }

                        if !data.default_name.ref_.is_symbol() {
                            data.default_name = p.create_default_name(stmt.loc);
                        }

                        // Capture the original function name before any `mem::take` below resets
                        // `func.func` to its default; the name is needed for the
                        // react_fast_refresh temp-var emission that follows.
                        let func_name = func.func.name;

                        if let HookCalls::Seen(hook) = hook_calls {
                            let signature_cb = hook.signature_cb;
                            stmts.push(p.get_react_refresh_hook_signal_decl(signature_cb));

                            let func_expr = p.new_expr(
                                E::Function {
                                    func: core::mem::take(&mut func.func),
                                },
                                stmt.loc,
                            );
                            data.value = js_ast::StmtOrExpr::Expr(
                                p.get_react_refresh_hook_signal_init(&hook, func_expr),
                            );
                        }

                        if let Some(entry) = replacement {
                            if let ReplaceableExport::Replace(replace_expr) = *entry {
                                data.value = js_ast::StmtOrExpr::Expr(replace_expr);
                            } else {
                                let _ = p.inject_replacement_export(
                                    stmts,
                                    Ref::NONE,
                                    bun_ast::Loc::EMPTY,
                                    entry,
                                );
                                restore_dead!();
                                record_on_exit!();
                                return;
                            }
                        }

                        if p.options.features.react_fast_refresh
                            && (ReactRefresh::is_componentish_name(name)
                                || name == js_ast::ClauseItem::DEFAULT_ALIAS)
                        {
                            // If server components or react refresh had wrapped the value (convert to .expr)
                            // then a temporary variable must be emitted.
                            //
                            // > export default _s(function App() { ... }, "...")
                            // > $RefreshReg(App, "App.tsx:default")
                            //
                            // > const default_export = _s(function App() { ... }, "...")
                            // > export default default_export;
                            // > $RefreshReg(default_export, "App.tsx:default")
                            let ref_ = if let js_ast::StmtOrExpr::Expr(e) = data.value {
                                'emit_temp_var: {
                                    let ref_to_use = 'brk: {
                                        if let Some(loc_ref) = func_name {
                                            // Input:
                                            //
                                            //  export default function Foo() {}
                                            //
                                            // Output:
                                            //
                                            //  const Foo = _s(function Foo() {})
                                            //  export default Foo;
                                            if let Some(r) = loc_ref.ref_.to_nullable() {
                                                break 'brk r;
                                            }
                                        }

                                        let temp_id = p.generate_temp_ref(Some(b"default_export"));
                                        VecExt::append(&mut p.current_scope.generated, temp_id);
                                        break 'brk temp_id;
                                    };

                                    stmts.push(Stmt::alloc(
                                        S::Local {
                                            kind: S::Kind::KConst,
                                            decls: G::DeclList::from_slice(&[G::Decl {
                                                binding: Binding::alloc(
                                                    p.arena,
                                                    B::Identifier { r#ref: ref_to_use },
                                                    stmt.loc,
                                                ),
                                                value: Some(e),
                                            }]),
                                            ..Default::default()
                                        },
                                        stmt.loc,
                                    ));

                                    data.value = js_ast::StmtOrExpr::Expr(Expr::init_identifier(
                                        ref_to_use, stmt.loc,
                                    ));

                                    break 'emit_temp_var ref_to_use;
                                }
                            } else {
                                data.default_name.ref_
                            };

                            if p.options.features.server_components.wraps_exports() {
                                let inner = if let js_ast::StmtOrExpr::Expr(e) = data.value {
                                    e
                                } else {
                                    p.new_expr(
                                        E::Function {
                                            func: core::mem::take(&mut func.func),
                                        },
                                        stmt.loc,
                                    )
                                };
                                data.value = js_ast::StmtOrExpr::Expr(
                                    p.wrap_value_for_server_component_reference(inner, b"default"),
                                );
                            }

                            stmts.push(*stmt);
                            p.emit_react_refresh_register(
                                stmts,
                                name,
                                ref_,
                                ReactRefreshExportKind::Default,
                            );
                        } else {
                            if p.options.features.server_components.wraps_exports() {
                                let func_expr = p.new_expr(
                                    E::Function {
                                        func: core::mem::take(&mut func.func),
                                    },
                                    stmt.loc,
                                );
                                data.value = js_ast::StmtOrExpr::Expr(
                                    p.wrap_value_for_server_component_reference(
                                        func_expr, b"default",
                                    ),
                                );
                            }

                            stmts.push(*stmt);
                        }

                        restore_dead!();
                        record_on_exit!();
                        return;
                    }
                    StmtData::SClass(mut class_ref) => {
                        let class: &mut S::Class = &mut *class_ref;
                        let default_name = data.default_name.ref_;
                        let mut lowering = p.visit_class(
                            s2_loc,
                            &mut class.class,
                            default_name,
                            Form::Declaration,
                            None,
                        );

                        if p.is_control_flow_dead {
                            restore_dead!();
                            inject_for_dead_value!();
                            record_on_exit!();
                            return;
                        }

                        if let Some(entry) = replacement {
                            if let ReplaceableExport::Replace(replace_expr) = *entry {
                                data.value = js_ast::StmtOrExpr::Expr(replace_expr);
                            } else {
                                let _ = p.inject_replacement_export(
                                    stmts,
                                    Ref::NONE,
                                    bun_ast::Loc::EMPTY,
                                    entry,
                                );
                                restore_dead!();
                                record_on_exit!();
                                return;
                            }
                        }

                        data.value = js_ast::StmtOrExpr::Stmt(s2_copy);
                        if p.options.features.server_components.wraps_exports() {
                            let value = match class.class.class_name {
                                // The code after the class refers to it by name.
                                Some(name) => {
                                    match lowering.take() {
                                        Some(lowering) => lowering.finish_stmt(p, s2_copy, stmts),
                                        None => stmts.push(s2_copy),
                                    }
                                    p.record_declared_symbol(name.ref_);
                                    p.record_usage(name.ref_);
                                    data.default_name = p.create_default_name(stmt.loc);
                                    Expr::init_identifier(name.ref_, name.loc)
                                }
                                None => p.new_expr(core::mem::take(&mut class.class), stmt.loc),
                            };
                            data.value = js_ast::StmtOrExpr::Expr(
                                p.wrap_value_for_server_component_reference(value, b"default"),
                            );
                        }
                        match lowering {
                            Some(lowering) => lowering.finish_stmt(p, *stmt, stmts),
                            None => stmts.push(*stmt),
                        }

                        restore_dead!();
                        record_on_exit!();
                        return;
                    }
                    _ => {}
                }
            }
        }

        stmts.push(*stmt);
        restore_dead!();
        record_on_exit!();
    }

    fn s_function(p: &mut Self, stmts: &mut StmtList<'a>, stmt: &mut Stmt, data: &mut S::Function) {
        // We mark it as dead, but the value may not actually be dead
        // We just want to be sure to not increment the usage counts for anything in the function
        let mark_as_dead = p.options.features.dead_code_elimination
            && data.func.flags.contains(flags::Function::IsExport)
            && p.options.replace_exports.is_some()
            && p.enclosing_namespace_arg_ref.is_none()
            && p.is_export_to_eliminate(data.func.name.expect("infallible: name checked").ref_);
        let original_is_dead = p.is_control_flow_dead;
        let original_in_deleted = p.in_deleted_export;

        if mark_as_dead {
            p.is_control_flow_dead = true;
            p.in_deleted_export = true;
        }

        let prev_hook_calls = p.react_refresh.replace_hook_calls(HookCalls::NoneSeen);

        if p.react_compiler.is_some() {
            p.react_compiler_candidate_name = data.func.name.map(|n| n.ref_);
        }
        let open_parens_loc = data.func.open_parens_loc;
        let this_expr_count_before = p.this_expr_count;
        data.func = p.visit_func(
            core::mem::take(&mut data.func),
            open_parens_loc,
            Form::Declaration,
        );
        p.in_deleted_export = original_in_deleted;
        p.react_compiler_candidate_name = None;
        let hook_calls = p.react_refresh.replace_hook_calls(prev_hook_calls);

        let name_ref = data.func.name.expect("infallible: name checked").ref_;
        debug_assert!(name_ref.is_symbol());
        if p.this_expr_count == this_expr_count_before {
            p.symbols[name_ref.inner_index() as usize].set_call_ignores_this(true);
        }
        let name_symbol = &p.symbols[name_ref.inner_index() as usize];
        let original_name = name_symbol.original_name;
        let remove_overwritten = name_symbol.remove_overwritten_function_declaration();

        // Handle exporting this function from a namespace
        if data.func.flags.contains(flags::Function::IsExport)
            && let Some(enclosing_namespace_arg_ref) = p.enclosing_namespace_arg_ref
        {
            data.func.flags.remove(flags::Function::IsExport);

            stmts.reserve(3);
            stmts.push(*stmt);
            let func_name = data.func.name.expect("infallible: name checked");
            stmts.push(Stmt::assign(
                p.new_expr(
                    E::Dot {
                        target: Expr::init_identifier(enclosing_namespace_arg_ref, stmt.loc),
                        name: original_name.into(),
                        name_loc: func_name.loc,
                        ..Default::default()
                    },
                    stmt.loc,
                ),
                Expr::init_identifier(func_name.ref_, func_name.loc),
            ));
        } else if !mark_as_dead {
            if remove_overwritten {
                return;
            }

            if p.options.features.server_components.wraps_exports()
                && data.func.flags.contains(flags::Function::IsExport)
            {
                // Convert this into `export var <name> = registerClientReference(<func>, ...);`
                let name = data.func.name.expect("infallible: name checked");
                // From the inner scope, have code reference the wrapped function.
                data.func.name = None;
                let func_expr = p.new_expr(
                    E::Function {
                        func: core::mem::take(&mut data.func),
                    },
                    stmt.loc,
                );
                let wrapped = p.wrap_value_for_server_component_reference(func_expr, original_name);
                let binding = p.b(B::Identifier { r#ref: name_ref }, name.loc);
                stmts.push(p.s(
                    S::Local {
                        kind: S::Kind::KVar,
                        is_export: true,
                        decls: G::DeclList::from_slice(&[G::Decl {
                            binding,
                            value: Some(wrapped),
                        }]),
                        ..Default::default()
                    },
                    stmt.loc,
                ));
            } else {
                if p.inlines_after_linking() {
                    p.mark_empty_or_identity_function(&data.func);
                }
                stmts.push(*stmt);
            }
        } else if mark_as_dead {
            if let Some(replacement) = p.export_replacement(original_name) {
                let _ = p.inject_replacement_export(
                    stmts,
                    name_ref,
                    data.func.name.expect("infallible: name checked").loc,
                    replacement,
                );
            }
        }

        if p.options.features.react_fast_refresh {
            if let HookCalls::Seen(hook) = hook_calls {
                let signature_cb = hook.signature_cb;
                stmts.push(p.get_react_refresh_hook_signal_decl(signature_cb));
                let init = p.get_react_refresh_hook_signal_init(
                    &hook,
                    Expr::init_identifier(name_ref, bun_ast::Loc::EMPTY),
                );
                stmts.push(p.s(
                    S::SExpr {
                        value: init,
                        ..Default::default()
                    },
                    bun_ast::Loc::EMPTY,
                ));
            }

            if p.is_in_module_scope() {
                p.handle_react_refresh_register(
                    stmts,
                    original_name,
                    name_ref,
                    ReactRefreshExportKind::Named,
                );
            }
        }

        if mark_as_dead {
            p.is_control_flow_dead = original_is_dead;
        }
    }

    fn s_class(p: &mut Self, stmts: &mut StmtList<'a>, stmt: &mut Stmt, data: &mut S::Class) {
        let mark_as_dead = p.options.features.dead_code_elimination
            && data.is_export
            && p.options.replace_exports.is_some()
            && p.enclosing_namespace_arg_ref.is_none()
            && p.is_export_to_eliminate(
                data.class
                    .class_name
                    .expect("infallible: name checked")
                    .ref_,
            );
        let original_is_dead = p.is_control_flow_dead;
        let original_in_deleted = p.in_deleted_export;

        if mark_as_dead {
            p.is_control_flow_dead = true;
            p.in_deleted_export = true;
        }

        let lowering = p.visit_class(
            stmt.loc,
            &mut data.class,
            Ref::NONE,
            Form::Declaration,
            None,
        );
        p.in_deleted_export = original_in_deleted;

        // Remove the export flag inside a namespace
        let was_export_inside_namespace = data.is_export && p.enclosing_namespace_arg_ref.is_some();
        if was_export_inside_namespace {
            data.is_export = false;
        }

        if !mark_as_dead || was_export_inside_namespace {
            match lowering {
                Some(lowering) => lowering.finish_stmt(p, *stmt, stmts),
                None => stmts.push(*stmt),
            }
        } else {
            let ref_ = data
                .class
                .class_name
                .expect("infallible: name checked")
                .ref_;
            let name = p.load_name_from_ref(ref_);
            if let Some(replacement) = p.export_replacement(name) {
                if p.inject_replacement_export(
                    stmts,
                    ref_,
                    data.class.class_name.expect("infallible: name checked").loc,
                    replacement,
                ) {
                    p.is_control_flow_dead = original_is_dead;
                }
            }
        }

        // Handle exporting this class from a namespace
        if was_export_inside_namespace {
            let class_name = data.class.class_name.expect("infallible: name checked");
            let class_name_ref = class_name.ref_;
            let original_name = p.symbols[class_name_ref.inner_index() as usize].original_name;
            stmts.push(Stmt::assign(
                p.new_expr(
                    E::Dot {
                        target: Expr::init_identifier(
                            p.enclosing_namespace_arg_ref
                                .expect("infallible: in namespace"),
                            stmt.loc,
                        ),
                        name: original_name.into(),
                        name_loc: class_name.loc,
                        ..Default::default()
                    },
                    stmt.loc,
                ),
                Expr::init_identifier(class_name_ref, class_name.loc),
            ));
        }

        if mark_as_dead {
            p.is_control_flow_dead = original_is_dead;
        }
    }

    #[inline]
    pub(crate) fn visit_await_of_using(&mut self, local: &mut S::Local, loc: bun_ast::Loc) {
        if local.kind == S::Kind::KAwaitUsing
            && self.fn_or_arrow_data_visit.is_outside_fn_or_arrow
            && !self.keep_top_level_await(loc)
        {
            local.kind = S::Kind::KUsing;
        }
    }

    fn s_local(
        p: &mut Self,
        stmts: &mut StmtList<'a>,
        stmt: &mut Stmt,
        data: &mut S::Local,
        was_after_after_const_local_prefix: bool,
    ) {
        p.visit_await_of_using(data, stmt.loc);

        // Local statements do not end the const local prefix
        p.current_scope.is_after_const_local_prefix = was_after_after_const_local_prefix;

        // visit_decls returns the surviving decl count; truncate `data.decls.len` to it.
        let new_len = if !(data.is_export && p.options.replace_exports.is_some()) {
            p.visit_decls::<false>(data.decls.slice_mut(), data.kind, data.is_export)
        } else {
            if p.enclosing_namespace_arg_ref.is_none() {
                for decl in data.decls.slice() {
                    if let js_ast::binding::Data::BIdentifier(id) = decl.binding.data
                        && let Some(entry) = p.export_replacement(p.load_name_from_ref(id.r#ref))
                        && entry.injects_default()
                    {
                        let _ =
                            p.inject_replacement_export(stmts, Ref::NONE, decl.binding.loc, entry);
                    }
                }
            }
            p.visit_decls::<true>(data.decls.slice_mut(), data.kind, data.is_export)
        };
        // Drop the whole statement when every decl was
        // eliminated; otherwise we'd emit an empty `var;`/`let;`/`const;`.
        if data.decls.len_u32() > 0 && new_len == 0 {
            return;
        }
        data.decls.truncate(new_len);

        if p.leaves_out_var_require && data.kind == S::Kind::KVar {
            let decls = data.decls.slice_mut();
            let mut kept = 0;
            for at in 0..decls.len() {
                let is_var_require = decls[at].value.is_none()
                    && matches!(decls[at].binding.data, js_ast::binding::Data::BIdentifier(id)
                        if p.is_var_require(id.r#ref));
                if !is_var_require {
                    decls.swap(kept, at);
                    kept += 1;
                }
            }
            if kept == 0 && new_len > 0 {
                return;
            }
            data.decls.truncate(kept);
        }

        if data.kind.is_using()
            && p.options.features.hot_module_reloading
            && !p.options.features.lower_using
            && p.is_in_module_scope()
        {
            p.alias_top_level_using(stmts, data, stmt.loc);
            return;
        }

        // Handle being exported inside a namespace
        if data.is_export
            && let Some(enclosing_namespace_arg_ref) = p.enclosing_namespace_arg_ref
        {
            for d in data.decls.slice() {
                if let Some(val) = d.value {
                    p.record_usage(enclosing_namespace_arg_ref);
                    // TODO: is it necessary to lowerAssign? why does esbuild do it _most_ of the time?
                    let lhs =
                        Binding::to_expr(&d.binding, p.arena, p, Self::wrap_identifier_namespace);
                    stmts.push(p.s(
                        S::SExpr {
                            value: Expr::assign(lhs, val),
                            ..Default::default()
                        },
                        stmt.loc,
                    ));
                }
            }

            return;
        }

        // "let a = undefined;" => "let a;"
        if p.should_mangle() && data.kind == S::Kind::KLet {
            for decl in data.decls.slice_mut() {
                if matches!(decl.binding.data, js_ast::binding::Data::BIdentifier(_)) {
                    decl.value
                        .take_if(|value| matches!(value.data, js_ast::ExprData::EUndefined(_)));
                }
            }
        }

        // Optimization: Avoid unnecessary "using" machinery by changing ones
        // initialized to "null" or "undefined" into a normal variable. Note that
        // "await using" still needs the "await", so we can't do it for those.
        if p.options.features.minify_syntax && data.kind == S::Kind::KUsing {
            data.kind = S::Kind::KConst;
            for d in data.decls.slice() {
                if let Some(val) = d.value {
                    if !matches!(val.data, js_ast::ExprData::ENull(_))
                        && !matches!(val.data, js_ast::ExprData::EUndefined(_))
                    {
                        data.kind = S::Kind::KUsing;
                        break;
                    }
                }
            }
        }

        // We must relocate vars in order to safely handle removing if/else depending on NODE_ENV.
        // Edgecase:
        //  `export var` is skipped because it's unnecessary. That *should* be a noop, but it loses the `is_export` flag if we're in HMR.
        let kind = p.select_local_kind(data.kind);
        if kind == S::Kind::KVar && !data.is_export {
            let relocated =
                p.maybe_relocate_vars_to_top_level(data.decls.slice(), RelocateVarsMode::Normal);
            if relocated.ok {
                if let Some(new_stmt) = relocated.stmt {
                    stmts.push(new_stmt);
                }

                return;
            }
        }

        // `if (x) var y = z;` has no scope of its own, so nothing relocated it.
        if kind == S::Kind::KVar && p.is_inside_single_stmt_body {
            for decl in data.decls.slice() {
                if decl.value.is_some() {
                    p.note_nested_var_assignment(&decl.binding);
                }
            }
        }

        data.kind = kind;

        stmts.push(*stmt);

        if p.options.features.react_fast_refresh && p.is_in_module_scope() {
            for decl in data.decls.slice() {
                'try_register: {
                    let Some(val) = decl.value else {
                        break 'try_register;
                    };
                    if !p.makes_react_component(val) {
                        break 'try_register;
                    }
                    let id = match decl.binding.data {
                        js_ast::binding::Data::BIdentifier(b) => b.r#ref,
                        _ => break 'try_register,
                    };
                    let original_name = p.symbols[id.inner_index() as usize].original_name;
                    p.handle_react_refresh_register(
                        stmts,
                        original_name,
                        id,
                        ReactRefreshExportKind::Named,
                    );
                }
            }
        }

        if data.is_export && p.options.features.server_components.wraps_exports() {
            for decl in data.decls.slice_mut() {
                'try_annotate: {
                    let Some(val) = decl.value else {
                        break 'try_annotate;
                    };
                    let id = match decl.binding.data {
                        js_ast::binding::Data::BIdentifier(b) => b.r#ref,
                        _ => break 'try_annotate,
                    };
                    let original_name = p.symbols[id.inner_index() as usize].original_name;
                    decl.value =
                        Some(p.wrap_value_for_server_component_reference(val, original_name));
                }
            }
        }
    }

    // ─── control-flow / scope visitors ──────────────────────────────────────

    fn s_break(p: &mut Self, stmts: &mut StmtList<'a>, stmt: &mut Stmt, data: &mut S::Break) {
        if let Some(label) = &mut data.label {
            let name = p.load_name_from_ref(label.ref_);
            match p.find_label_symbol(label.loc, name) {
                Some(found) => label.ref_ = found.r#ref,
                None => data.label = None,
            }
        } else if !p.fn_or_arrow_data_visit.is_inside_loop
            && !p.fn_or_arrow_data_visit.is_inside_switch
        {
            let r = js_lexer::range_of_identifier(p.source, stmt.loc);
            p.log()
                .add_range_error(Some(p.source), r, b"Cannot use \"break\" here");
        }

        stmts.push(*stmt);
    }

    fn s_continue(p: &mut Self, stmts: &mut StmtList<'a>, stmt: &mut Stmt, data: &mut S::Continue) {
        if let Some(label) = &mut data.label {
            let name = p.load_name_from_ref(label.ref_);
            let found = p.find_label_symbol(label.loc, name);
            label.ref_ = found.map_or(Ref::NONE, |it| it.r#ref);
            if found.is_some_and(|it| !it.is_loop) {
                let r = js_lexer::range_of_identifier(p.source, stmt.loc);
                p.log().add_range_error_fmt(
                    Some(p.source),
                    r,
                    format_args!("Cannot \"continue\" to label {}", bstr::BStr::new(name)),
                );
            }
        } else if !p.fn_or_arrow_data_visit.is_inside_loop {
            let r = js_lexer::range_of_identifier(p.source, stmt.loc);
            p.log()
                .add_range_error(Some(p.source), r, b"Cannot use \"continue\" here");
        }

        stmts.push(*stmt);
    }

    fn s_label(p: &mut Self, stmts: &mut StmtList<'a>, stmt: &mut Stmt, data: &mut S::Label) {
        p.push_scope_for_visit_pass(js_ast::scope::Kind::Label, stmt.loc);
        let name = p.load_name_from_ref(data.name.ref_);
        if js_lexer::is_strict_mode_reserved_word(name) {
            p.mark_feature_if_still_strict(
                StrictModeFeature::ReservedWord,
                js_lexer::range_of_identifier(p.source, data.name.loc),
                name,
            );
        }
        let was_open = p.open_labels.insert(name, ()).is_some();
        if was_open
            && p.open_scopes()
                .take_while(|scope| !scope.kind_stops_hoisting())
                .any(|scope| {
                    scope.label_ref.is_valid() && p.load_name_from_ref(scope.label_ref) == name
                })
        {
            p.log().add_range_error_fmt(
                Some(p.source),
                js_lexer::range_of_identifier(p.source, data.name.loc),
                format_args!("Duplicate label \"{}\"", bstr::BStr::new(name)),
            );
        }
        let ref_ = p.new_symbol(js_ast::symbol::Kind::Label, name);
        data.name.ref_ = ref_;
        p.current_scope.label_ref = ref_;
        // Every label in a row before a loop names the loop.
        let mut labeled = data.stmt;
        while let StmtData::SLabel(label) = labeled.data {
            labeled = label.stmt;
        }
        match labeled.data {
            StmtData::SFor(_)
            | StmtData::SForIn(_)
            | StmtData::SForOf(_)
            | StmtData::SWhile(_)
            | StmtData::SDoWhile(_) => {
                p.current_scope.label_stmt_is_loop = true;
            }
            _ => {}
        }

        // If we're dropping this statement, consider control flow to be dead
        let should_drop_label = p.define.drop_labels.iter().any(|label| **label == *name);
        let was_dead = (p.is_control_flow_dead, p.is_in_dead_clause);
        if should_drop_label {
            p.enter_dead_branch();
        }

        data.stmt = p.visit_single_stmt(data.stmt, StmtsKind::None);
        p.pop_scope();
        if !was_open {
            p.open_labels.remove(&name);
        }

        if should_drop_label {
            (p.is_control_flow_dead, p.is_in_dead_clause) = was_dead;
            // Unlike in esbuild, a "var" inside stays declared
            if SideEffects::should_keep_stmt_in_dead_control_flow(data.stmt, p.arena) {
                let test = p.new_expr(E::Boolean { value: false }, stmt.loc);
                stmts.push(p.s(
                    S::If {
                        test,
                        yes: *stmt,
                        no: None,
                        else_loc: bun_ast::Loc::EMPTY,
                    },
                    stmt.loc,
                ));
            }
            return;
        }

        if p.should_mangle() {
            // "x: break x" => ""
            if let StmtData::SBreak(child) = data.stmt.data
                && child.label.is_some_and(|label| label.ref_ == ref_)
            {
                return;
            }

            if p.symbols[ref_.inner_index() as usize].use_count_estimate == 0 {
                p.append_if_or_label_body_preserving_scope(stmts, data.stmt);
                return;
            }
        }

        stmts.push(*stmt);
    }

    fn s_expr(p: &mut Self, stmts: &mut StmtList<'a>, stmt: &mut Stmt, data: &mut S::SExpr) {
        let should_trim_primitive = p.options.features.dead_code_elimination
            && (p.options.features.minify_syntax && data.value.is_primitive_literal());
        p.stmt_expr_value = data.value.data;

        let is_top_level = p.is_in_module_scope() && !p.is_inside_single_stmt_body;
        if p.should_unwrap_common_js_to_esm() {
            p.commonjs_named_exports_needs_conversion = if is_top_level {
                u32::MAX
            } else {
                p.commonjs_named_exports_needs_conversion
            };
        }

        let this_expr_count_before = p.this_expr_count;
        let is_super_call = (data.value.data.e_call())
            .is_some_and(|call| matches!(call.target.data, js_ast::ExprData::ESuper(_)));
        p.visit_expr(&mut data.value);
        if is_super_call && p.current_scope.kind == js_ast::scope::Kind::FunctionBody {
            p.fn_only_data_visit.is_this_possibly_uninitialized = false;
        }

        // `import(x);` / `await import(x);` / `[await] import(x).catch(..);` /
        // `require(x);` / `await require(x);` as a statement: the namespace is
        // never looked at (an awaited `require()` result only has its `then`
        // read), so the importee is loaded for its side effects only.
        if p.options.bundle {
            match bare_statement_namespace(data.value.data) {
                BareStatementNamespace::Import(ns) => p.note_tracked_namespace_use(ns),
                BareStatementNamespace::Require(req, awaited) => {
                    if let Some(ns) = p.require_namespace_ref(req)
                        && awaited
                    {
                        p.import_items_for_namespace.get_mut(&ns).unwrap().put(
                            b"then",
                            js_ast::LocRef {
                                loc: stmt.loc,
                                ref_: js_ast::Ref::NONE,
                            },
                        );
                    }
                }
                BareStatementNamespace::None => {}
            }
        }

        // `p.stmt_expr_value` is reset to EMissing at every return below.
        macro_rules! restore_stmt_expr {
            () => {
                p.stmt_expr_value = js_ast::ExprData::EMissing(E::Missing {});
            };
        }

        if should_trim_primitive && data.value.is_primitive_literal() {
            restore_stmt_expr!();
            return;
        }

        // simplify unused
        let Some(simplified) = SideEffects::simplify_unused_expr(p, data.value) else {
            restore_stmt_expr!();
            return;
        };
        data.value = simplified;

        if p.should_unwrap_common_js_to_esm() {
            if is_top_level {
                if matches!(data.value.data, js_ast::ExprData::EBinary(_)) {
                    let to_convert = p.commonjs_named_exports_needs_conversion;
                    if to_convert != u32::MAX {
                        p.commonjs_named_exports_needs_conversion = u32::MAX;
                        'convert: {
                            // reshaped for borrowck — copy StoreRef so DerefMut
                            // points into the arena, freeing `&mut data.value`.
                            let js_ast::ExprData::EBinary(mut bin_ref) = data.value.data else {
                                break 'convert;
                            };
                            let bin: &mut E::Binary = &mut *bin_ref;
                            if bin.op == js_ast::OpCode::BinAssign
                                && let js_ast::ExprData::ECommonjsExportIdentifier(left) =
                                    bin.left.data
                            {
                                // last entry's value — `keys()` borrows the map; wrap as
                                // `StoreStr` so the borrow is detached before re-borrowing
                                // `commonjs_named_exports` mutably below.
                                let key: &'a [u8] = js_ast::StoreStr::new(
                                    &p.commonjs_named_exports.keys()[to_convert as usize][..],
                                )
                                .slice();
                                let decl_value = match bin.right.data {
                                    js_ast::ExprData::EArrow(_)
                                    | js_ast::ExprData::EFunction(_)
                                        if p.this_expr_count == this_expr_count_before =>
                                    {
                                        CommonJSExportValue::FunctionIgnoringThis
                                    }
                                    js_ast::ExprData::EIdentifier(id) => {
                                        CommonJSExportValue::Identifier(id.ref_)
                                    }
                                    _ => CommonJSExportValue::Other,
                                };
                                let last =
                                    &mut p.commonjs_named_exports.values_mut()[to_convert as usize];
                                if !last.needs_decl {
                                    break 'convert;
                                }
                                last.needs_decl = false;
                                last.decl_value = decl_value;
                                let last_loc = last.loc_ref.loc;

                                let mut decls = G::DeclList::init_capacity(1);
                                let ref_ = left.ref_;
                                VecExt::append(
                                    &mut decls,
                                    G::Decl {
                                        binding: p.b(B::Identifier { r#ref: ref_ }, bin.left.loc),
                                        value: Some(bin.right),
                                    },
                                );
                                // we have to ensure these are known to be top-level
                                p.declared_symbols
                                    .append(js_ast::DeclaredSymbol {
                                        ref_,
                                        is_top_level: true,
                                    })
                                    .expect("oom");
                                p.had_commonjs_named_exports_this_visit = true;
                                let clause_items =
                                    core::slice::from_mut(p.arena.alloc(js_ast::ClauseItem {
                                        // We want the generated name to not conflict
                                        alias: js_ast::StoreStr::new(key),
                                        alias_loc: bin.left.loc,
                                        name: js_ast::LocRef {
                                            ref_,
                                            loc: last_loc,
                                        },
                                        ..Default::default()
                                    }));
                                let local = p.s(
                                    S::Local {
                                        kind: S::Kind::KVar,
                                        is_export: false,
                                        origin: S::LocalOrigin::CommonJsExport,
                                        decls,
                                    },
                                    stmt.loc,
                                );
                                let export = p.s(
                                    S::ExportClause {
                                        items: bun_ast::StoreSlice::new_mut(clause_items),
                                        is_single_line: true,
                                    },
                                    stmt.loc,
                                );
                                stmts.extend_from_slice(&[local, export]);

                                restore_stmt_expr!();
                                return;
                            }
                        }
                    } else if p.commonjs_replacement_stmts.len() > 0 {
                        // `commonjs_replacement_stmts` is `StmtNodeList = StoreSlice<Stmt>`
                        // here, so copy then clear.
                        let repl: &[Stmt] = p.commonjs_replacement_stmts.slice();
                        if stmts.is_empty() {
                            *stmts = bun_alloc::vec_from_iter_in(repl.iter().copied(), p.arena);
                        } else {
                            stmts.extend_from_slice(repl);
                        }
                        p.commonjs_replacement_stmts = StmtNodeList::EMPTY;

                        restore_stmt_expr!();
                        return;
                    }
                }
            }
        }

        stmts.push(*stmt);
        restore_stmt_expr!();
    }

    fn s_throw(p: &mut Self, stmts: &mut StmtList<'a>, stmt: &mut Stmt, data: &mut S::Throw) {
        p.visit_expr(&mut data.value);
        stmts.push(*stmt);
    }

    fn s_return(p: &mut Self, stmts: &mut StmtList<'a>, stmt: &mut Stmt, data: &mut S::Return) {
        // Forbid top-level return inside modules with ECMAScript-style exports
        if p.fn_or_arrow_data_visit.is_outside_fn_or_arrow {
            let where_ = if p.esm_export_keyword.len > 0 {
                p.esm_export_keyword
            } else if p.top_level_await_keyword.len > 0 {
                p.top_level_await_keyword
            } else {
                bun_ast::Range::NONE
            };

            if where_.len > 0 {
                p.log().add_range_error(
                    Some(p.source),
                    where_,
                    b"Top-level return cannot be used inside an ECMAScript module",
                );
            } else if !p.is_control_flow_dead {
                // The dev server puts each file in a function already
                p.has_top_level_return = !p.options.features.hot_module_reloading;
            }
        }

        if let Some(val) = data.value.as_mut() {
            p.fn_or_arrow_data_visit.has_return = true;
            val.any_in_tail_position(&mut |last| {
                if let js_ast::ExprData::ENew(mut new) = last.data {
                    new.is_in_tail_position = true;
                }
                false
            });
            p.visit_expr(val);

            // Returning undefined is implicit, except that an async generator awaits it
            if matches!(val.data, js_ast::ExprData::EUndefined(_))
                && !p.fn_or_arrow_data_visit.is_async_generator
            {
                data.value = None;
            }
        }

        if let Some(returned) = data.value.as_mut()
            && let Some(call) = p.keep_frame_for_returned_call(returned)
        {
            stmts.push(call);
        }

        stmts.push(*stmt);
    }

    fn s_block(p: &mut Self, stmts: &mut StmtList<'a>, stmt: &mut Stmt, data: &mut S::Block) {
        {
            p.push_scope_for_visit_pass(js_ast::scope::Kind::Block, stmt.loc);

            // Pass the "is loop body" status on to the direct children of a block used
            // as a loop body. This is used to enable optimizations specific to the
            // topmost scope in a loop body block.
            let kind = if core::mem::discriminant(&p.loop_body)
                == core::mem::discriminant(&stmt.data)
                && match (p.loop_body, stmt.data) {
                    (StmtData::SBlock(a), StmtData::SBlock(b)) => {
                        core::ptr::eq(&raw const *a, &raw const *b)
                    }
                    _ => false,
                } {
                StmtsKind::LoopBody
            } else {
                StmtsKind::None
            };
            let mut _stmts = stmts_to_list(p.arena, data.stmts);
            p.visit_stmts(&mut _stmts, kind);
            data.stmts = list_to_stmts(_stmts);
            p.pop_scope();
        }

        if p.options.features.minify_syntax {
            // // trim empty statements
            let block_stmts: &[Stmt] = data.stmts.slice();
            if block_stmts.is_empty() {
                stmts.push(Stmt {
                    data: Stmt::empty().data,
                    loc: stmt.loc,
                });
                return;
            } else if let [only] = block_stmts
                && !statement_cares_about_scope(only)
            {
                // Unwrap blocks containing a single statement
                stmts.push(*only);
                return;
            }
        }

        stmts.push(*stmt);
    }

    fn s_with(p: &mut Self, stmts: &mut StmtList<'a>, stmt: &mut Stmt, data: &mut S::With) {
        p.mark_feature_if_still_strict(
            StrictModeFeature::WithStatement,
            bun_ast::Range {
                loc: stmt.loc,
                len: 4,
            },
            b"",
        );
        p.visit_expr(&mut data.value);

        p.push_scope_for_visit_pass(js_ast::scope::Kind::With, data.body_loc);

        // This can be many different kinds of statements.
        // example code:
        //
        //      with(this.document.defaultView || Object.create(null))
        //         with(this.document)
        //           with(this.form)
        //             with(this.element)
        //
        data.body = p.visit_single_stmt(data.body, StmtsKind::None);

        p.pop_scope();
        stmts.push(*stmt);
    }

    fn s_while(p: &mut Self, stmts: &mut StmtList<'a>, stmt: &mut Stmt, data: &mut S::While) {
        p.visit_loop_head(|p| p.visit_expr(&mut data.test));
        data.body = p.visit_loop_body(data.body);

        data.test = SideEffects::simplify_boolean(p, data.test);
        let constant = SideEffects::to_boolean(p, &data.test.data)
            .and_then(|known| known.without_side_effects());
        if let Some(value) = constant {
            data.test = p.new_expr(E::Boolean { value }, data.test.loc);
        }

        // "while (a) {}" => "for (;a;) {}"
        // TypeScript does not treat `while (!0)` as an infinite loop.
        let features = &p.options.features;
        if p.should_mangle()
            || (constant == Some(true) && features.minify_syntax && features.is_library)
        {
            let mut for_loop = S::For {
                init: None,
                test: (constant != Some(true)).then_some(data.test),
                update: None,
                body: data.body,
            };
            if p.should_mangle() {
                p.mangle_for(&mut for_loop);
            }
            stmts.push(p.s(for_loop, stmt.loc));
            return;
        }

        stmts.push(*stmt);
    }

    fn s_do_while(p: &mut Self, stmts: &mut StmtList<'a>, stmt: &mut Stmt, data: &mut S::DoWhile) {
        data.body = p.visit_loop_body(data.body);
        p.visit_loop_head(|p| p.visit_expr(&mut data.test));

        data.test = SideEffects::simplify_boolean(p, data.test);
        stmts.push(*stmt);
    }

    fn s_if(p: &mut Self, stmts: &mut StmtList<'a>, stmt: &mut Stmt, data: &mut S::If) {
        let negated = |expr| js_ast::simplify::operand_of(expr, js_ast::OpCode::UnNot);
        let written = negated(data.test).and_then(negated).unwrap_or(data.test);

        let prev_in_branch = p.in_branch_condition;
        p.in_branch_condition = true;
        p.visit_expr(&mut data.test);
        p.in_branch_condition = prev_in_branch;
        p.ignore_namespace_local_test_use(&data.test);

        if p.options.features.minify_syntax {
            data.test = SideEffects::simplify_boolean(p, data.test);
        }
        if p.should_mangle() {
            p.save_original_branch(stmt.loc, written, data.test, data.yes.loc);
        }

        let effects = SideEffects::to_boolean(p, &data.test.data);

        // As the body of the "if" it would become an assignment, which tree shaking keeps
        if matches!(data.yes.data, StmtData::SLocal(_))
            && data.no.is_none()
            && effects.and_then(|known| known.without_side_effects()) == Some(true)
            && p.should_remove_dead_statements()
        {
            return p.visit_and_append_stmt(stmts, &mut data.yes);
        }

        if effects.is_some_and(|k| !k.value) {
            let was_dead = p.enter_dead_branch();
            data.yes = p.visit_single_stmt(data.yes, StmtsKind::None);
            (p.is_control_flow_dead, p.is_in_dead_clause) = was_dead;
        } else {
            data.yes = p.visit_single_stmt(data.yes, StmtsKind::None);
        }

        // The "else" clause is optional
        if let Some(no) = data.no {
            if effects.is_some_and(|k| k.value) {
                let was_dead = p.enter_dead_branch();
                data.no = Some(p.visit_single_stmt(no, StmtsKind::None));
                (p.is_control_flow_dead, p.is_in_dead_clause) = was_dead;
            } else {
                data.no = Some(p.visit_single_stmt(no, StmtsKind::None));
            }

            // Trim an "else" clause whose body was emptied by dead-code
            // elimination. This avoids emitting `else {}` for e.g.
            // `if (true) { A } else { B }` where B was pruned. Gated on
            // the union of DCE and minify_syntax so the pre-existing
            // `deadCodeElimination: false, minify: { syntax: true }`
            // configuration (which already dropped the `else {}`)
            // doesn't regress to `else ;`.
            if p.options.features.dead_code_elimination || p.options.features.minify_syntax {
                if let Some(no2) = data.no {
                    let no_is_empty = match no2.data {
                        StmtData::SEmpty(_) => true,
                        StmtData::SBlock(block) => block.stmts.len() == 0,
                        _ => false,
                    };
                    if no_is_empty {
                        data.no = None;
                    }
                }
            }
        }

        if p.should_mangle() {
            p.mangle_if(stmts, stmt.loc, data.test, data.yes, data.no);
            return;
        }

        if p.should_remove_dead_statements() {
            if effects.is_some() && p.append_taken_branch(stmts, data.test, data.yes, data.no) {
                return;
            }

            let is_empty = match data.yes.data {
                StmtData::SEmpty(_) => true,
                StmtData::SBlock(yes) => yes.stmts.is_empty(),
                _ => false,
            };
            if is_empty && data.no.is_none() && p.can_skip_evaluating(&data.test) {
                return;
            }
        }

        // `if (a);` is TS1313.
        if p.options.features.is_library && matches!(data.yes.data, StmtData::SEmpty(_)) {
            data.yes = p.s(S::Block::default(), data.yes.loc);
        }

        stmts.push(*stmt);
    }

    fn s_for(p: &mut Self, stmts: &mut StmtList<'a>, stmt: &mut Stmt, data: &mut S::For) {
        p.push_scope_for_visit_pass(js_ast::scope::Kind::Block, stmt.loc);

        if let Some(initst) = data.init {
            p.visit_loop_head(|p| data.init = Some(p.visit_for_loop_init(initst, false)));
        }

        if let Some(mut test) = data.test {
            p.visit_loop_head(|p| p.visit_expr(&mut test));
            data.test = Some(SideEffects::simplify_boolean(p, test));

            if let Some(result) = SideEffects::to_boolean(p, &data.test.unwrap().data) {
                if result.value && !result.could_have_side_effects {
                    data.test = None;
                }
            }
        }

        if let Some(update) = data.update.as_mut() {
            p.visit_loop_head(|p| p.visit_expr(update));
        }

        data.body = p.visit_loop_body(data.body);

        if let Some(for_init) = data.init {
            if let StmtData::SLocal(local) = for_init.data {
                // Potentially relocate "var" declarations to the top level. Note that this
                // must be done inside the scope of the for loop or they won't be relocated.
                if local.kind == S::Kind::KVar {
                    let relocate = p.maybe_relocate_vars_to_top_level(
                        local.decls.slice(),
                        RelocateVarsMode::Normal,
                    );
                    if relocate.ok && (p.options.bundle || relocate.stmt.is_some()) {
                        data.init = relocate.stmt;
                    }
                }
            }
        }

        p.pop_scope();

        if p.should_mangle() {
            p.mangle_for(data);
        }

        stmts.push(*stmt);
    }

    fn s_for_in(p: &mut Self, stmts: &mut StmtList<'a>, stmt: &mut Stmt, data: &mut S::ForIn) {
        {
            p.push_scope_for_visit_pass(js_ast::scope::Kind::Block, stmt.loc);
            p.visit_loop_head(|p| p.visit_for_loop_init(data.init, true));
            p.visit_loop_head(|p| p.visit_expr(&mut data.value));
            data.body = p.visit_loop_body(data.body);

            // Check for a variable initializer
            if let StmtData::SLocal(mut local_ref) = data.init.data {
                let local: &mut S::Local = &mut *local_ref;
                if local.kind == S::Kind::KVar {
                    // Lower for-in variable initializers in case the output is used in strict mode
                    if local.decls.len_u32() == 1 {
                        let decl: &mut G::Decl = &mut local.decls.slice_mut()[0];
                        if let js_ast::binding::Data::BIdentifier(b_id) = decl.binding.data {
                            if let Some(val) = decl.value {
                                let id_ref = b_id.r#ref;
                                stmts.push(Stmt::assign(
                                    Expr::init_identifier(id_ref, decl.binding.loc),
                                    val,
                                ));
                                decl.value = None;
                            }
                        }
                    }

                    let relocate = p.maybe_relocate_vars_to_top_level(
                        local.decls.slice(),
                        RelocateVarsMode::ForInOrForOf,
                    );
                    if let Some(relocated_stmt) = relocate.stmt {
                        data.init = relocated_stmt;
                    }
                }
            }
            p.pop_scope();
        }

        stmts.push(*stmt);
    }

    fn s_for_of(p: &mut Self, stmts: &mut StmtList<'a>, stmt: &mut Stmt, data: &mut S::ForOf) {
        if data.is_await && p.fn_or_arrow_data_visit.is_outside_fn_or_arrow {
            data.is_await = p.keep_top_level_await(stmt.loc);
        }

        p.push_scope_for_visit_pass(js_ast::scope::Kind::Block, stmt.loc);
        p.visit_loop_head(|p| p.visit_for_loop_init(data.init, true));
        p.visit_loop_head(|p| p.visit_expr(&mut data.value));
        data.body = p.visit_loop_body(data.body);

        if let StmtData::SLocal(_) = data.init.data {
            if let StmtData::SLocal(local) = data.init.data {
                if local.kind == S::Kind::KVar {
                    let relocate = p.maybe_relocate_vars_to_top_level(
                        local.decls.slice(),
                        RelocateVarsMode::ForInOrForOf,
                    );
                    if let Some(relocated_stmt) = relocate.stmt {
                        data.init = relocated_stmt;
                    }
                }
            }

            // Handle "for (using x of y)" and "for (await using x of y)"
            if let StmtData::SLocal(mut init2_ref) = data.init.data {
                let init2: &mut S::Local = &mut *init2_ref;
                if init2.kind.is_using() && p.options.features.lower_using {
                    // fn lowerUsingDeclarationInForOf()
                    let loc = data.init.loc;
                    let binding = init2.decls.at(0).binding;
                    // `StoreRef<B::Identifier>` is `Copy` + `Deref`/`DerefMut` over the
                    // arena node, so hoisting it to a local lets every read/write below
                    // go through the safe accessor instead of a raw `as_ptr()` deref.
                    let mut id = match binding.data {
                        js_ast::binding::Data::BIdentifier(b) => b,
                        _ => unreachable!("for-of using must bind an identifier"),
                    };
                    let id_original_name = p.symbols[id.r#ref.inner_index() as usize].original_name;
                    let temp_ref = p.generate_temp_ref(Some(id_original_name));

                    let mut first_decls = G::DeclList::init_capacity(1);
                    VecExt::append(
                        &mut first_decls,
                        G::Decl {
                            binding: p.b(B::Identifier { r#ref: id.r#ref }, loc),
                            value: Some(Expr::init_identifier(temp_ref, loc)),
                        },
                    );
                    let first = p.s(
                        S::Local {
                            kind: init2.kind,
                            decls: first_decls,
                            ..Default::default()
                        },
                        loc,
                    );

                    let length = if let StmtData::SBlock(b) = data.body.data {
                        b.stmts.len()
                    } else {
                        1
                    };
                    let mut statements: BumpVec<'a, Stmt> =
                        BumpVec::with_capacity_in(1 + length, p.arena);
                    statements.push(first);
                    if let StmtData::SBlock(b) = data.body.data {
                        statements.extend_from_slice(b.stmts.slice());
                    } else {
                        statements.push(data.body);
                    }

                    let mut ctx = crate::p::LowerUsingDeclarationsContext::init(p);
                    let stmts_slice = statements.into_bump_slice_mut();
                    ctx.scan_stmts(p, stmts_slice);
                    let visited_stmts = ctx.finalize(p, stmts_slice, false);
                    if let StmtData::SBlock(mut b) = data.body.data {
                        b.stmts = list_to_stmts(visited_stmts);
                    } else {
                        data.body = p.s(
                            S::Block {
                                stmts: list_to_stmts(visited_stmts),
                                ..Default::default()
                            },
                            loc,
                        );
                    }
                    id.r#ref = temp_ref;
                    init2.kind = S::Kind::KConst;
                }
            }
        }

        p.pop_scope();
        stmts.push(*stmt);
    }

    /// For code that a constant condition or "--drop" rules out, like "a" in "0 && a". Such code never decides whether the
    /// file is CommonJS, also inside a dead clause. Returns what to restore.
    pub(super) fn enter_dead_branch(&mut self) -> (bool, bool) {
        let was_dead = (self.is_control_flow_dead, self.is_in_dead_clause);
        // A value that `Define::insert_in_specifiers` inlines can change, so no branch on it is dead
        self.is_control_flow_dead |= !self.uses_specifier_defines;
        self.is_in_dead_clause = false;
        was_dead
    }

    fn enter_dead_clause(&mut self) {
        self.is_in_dead_clause |= !self.is_control_flow_dead;
        self.is_control_flow_dead = true;
    }

    fn s_try(p: &mut Self, stmts: &mut StmtList<'a>, stmt: &mut Stmt, data: &mut S::Try) {
        let old_has_return = core::mem::take(&mut p.fn_or_arrow_data_visit.has_return);
        p.push_scope_for_visit_pass(js_ast::scope::Kind::Block, stmt.loc);
        {
            let mut _stmts = stmts_to_list(p.arena, data.body);
            p.fn_or_arrow_data_visit.try_body_count += 1;
            p.visit_stmts(&mut _stmts, StmtsKind::None);
            p.fn_or_arrow_data_visit.try_body_count -= 1;
            data.body = list_to_stmts(_stmts);
        }
        p.pop_scope();

        if let Some(catch) = &mut data.catch {
            let was_dead = (p.is_control_flow_dead, p.is_in_dead_clause);
            if data.body.is_empty() && p.should_find_dead_clauses() {
                p.enter_dead_clause();
            }

            p.push_scope_for_visit_pass(js_ast::scope::Kind::CatchBinding, catch.loc);
            {
                if let Some(catch_binding) = catch.binding {
                    p.visit_binding(catch_binding, None);
                }
                let mut _stmts = stmts_to_list(p.arena, catch.body);
                p.push_scope_for_visit_pass(js_ast::scope::Kind::Block, catch.body_loc);
                p.fn_or_arrow_data_visit.try_body_count += 1;
                p.visit_stmts(&mut _stmts, StmtsKind::None);
                p.fn_or_arrow_data_visit.try_body_count -= 1;
                p.pop_scope();
                catch.body = list_to_stmts(_stmts);
            }

            // "try { x() } catch (y) {}" => "try { x() } catch {}"
            if p.should_mangle()
                && !p.current_scope.contains_direct_eval
                && let Some(js_ast::binding::Data::BIdentifier(id)) =
                    catch.binding.map(|binding| binding.data)
            {
                // In "catch (y) { var y = 1 }" the two are linked, and the binding takes the assignment
                let symbol = &p.symbols[id.r#ref.inner_index() as usize];
                if symbol.use_count_estimate == 0 && !symbol.has_link() {
                    catch.binding = None;
                }
            }

            p.pop_scope();
            (p.is_control_flow_dead, p.is_in_dead_clause) = was_dead;
        }

        if let Some(finally) = &mut data.finally {
            p.push_scope_for_visit_pass(js_ast::scope::Kind::Block, finally.loc);
            {
                let mut _stmts = stmts_to_list(p.arena, finally.stmts);
                p.visit_stmts(&mut _stmts, StmtsKind::None);
                finally.stmts = list_to_stmts(_stmts);
            }
            p.pop_scope();
        }

        let has_return = p.fn_or_arrow_data_visit.has_return;
        p.fn_or_arrow_data_visit.has_return |= old_has_return;
        if !(p.should_mangle()
            && p.should_find_dead_clauses()
            && p.mangle_try(stmts, data, has_return))
        {
            stmts.push(*stmt);
        }
    }

    #[inline(never)]
    fn take_const_values(&mut self, stmts: &[Stmt], taken: &mut Vec<(Ref, Expr)>) {
        for stmt in stmts {
            if let StmtData::SLocal(local) = stmt.data {
                for decl in local.decls.iter() {
                    if let B::B::BIdentifier(id) = decl.binding.data
                        && self.symbols[id.r#ref.inner_index() as usize].kind
                            == js_ast::symbol::Kind::Constant
                        && let Some((ref_, value)) = self.const_values.fetch_swap_remove(&id.r#ref)
                    {
                        self.build_time_values.put(ref_, value);
                        taken.push((ref_, value));
                    }
                }
            }
        }
    }

    /// esbuild visits the values first anyway, so it reads a "const enum" that has not run.
    fn may_read_enum_of_earlier_case(cases: &[js_ast::Case]) -> bool {
        (cases.iter())
            .skip_while(|case| !(case.body.iter()).any(|it| matches!(it.data, StmtData::SEnum(_))))
            .skip(1)
            .any(|case| case.value.is_some_and(|it| !it.is_primitive_literal()))
    }

    fn s_switch(p: &mut Self, stmts: &mut StmtList<'a>, stmt: &mut Stmt, data: &mut S::Switch) {
        let written = data.test;
        p.visit_expr(&mut data.test);
        if p.should_mangle() {
            p.save_original_branch(stmt.loc, written, data.test, data.body_loc);
        }
        let first_stmt = stmts.len();
        let functions_around = core::mem::take(&mut p.functions_kept_in_switch);
        let mut lowered_using = false;
        {
            p.push_scope_for_visit_pass(js_ast::scope::Kind::Block, data.body_loc);
            let old_is_inside_switch = p.fn_or_arrow_data_visit.is_inside_switch;
            p.fn_or_arrow_data_visit.is_inside_switch = true;

            // Which cases are dead depends on all of the values, so those come first
            let mut liveness = Vec::new();
            if data.test.unwrap_inlined().is_primitive_literal()
                && p.should_find_dead_clauses()
                && !Self::may_read_enum_of_earlier_case(&data.cases)
            {
                for value in data
                    .cases
                    .slice_mut()
                    .iter_mut()
                    .filter_map(|case| case.value.as_mut())
                {
                    p.visit_expr(value);
                }
                p.current_scope.next_child = 0;
                liveness = p.analyze_switch_cases_for_liveness(data);
            }

            let was_dead = (p.is_control_flow_dead, p.is_in_dead_clause);
            let mut constants = Vec::new();
            let cases = data.cases.slice_mut();
            for i in 0..cases.len() {
                if let Some(&liveness) = liveness.get(i) {
                    if liveness == CaseLiveness::Dead {
                        p.enter_dead_clause();
                    }
                } else if let Some(val) = cases[i].value.as_mut() {
                    p.visit_expr(val);
                    // TODO: error messages
                    // Check("case", *c.Value, c.Value.Loc)
                    //                 p.warnAboutTypeofAndString(s.Test, *c.Value)
                }
                let is_in_prefix = !p.current_scope.is_after_const_local_prefix;
                let mut _stmts = stmts_to_list(p.arena, cases[i].body);
                p.visit_stmts(&mut _stmts, StmtsKind::SwitchStmt);
                cases[i].body = list_to_stmts(_stmts);
                (p.is_control_flow_dead, p.is_in_dead_clause) = was_dead;

                // A later case can run without the declarations of this one.
                if is_in_prefix && p.const_values.count() > 0 {
                    p.take_const_values(&cases[i].body, &mut constants);
                }
            }
            // For `remove_inlined_constants`
            for (ref_, value) in constants {
                p.const_values.put(ref_, value);
            }
            p.fn_or_arrow_data_visit.is_inside_switch = old_is_inside_switch;
            p.hoist_functions_in_cases(cases);

            if p.options.features.minify_syntax && p.options.features.dead_code_elimination {
                for case in cases.iter_mut() {
                    if p.may_mangle_stmts(&case.body) {
                        let body = p.mangle_stmts(case.body.slice_mut(), StmtsKind::SwitchStmt);
                        case.body = list_to_stmts(body);
                    }
                }
            }

            for i in 0..cases.len() {
                if p.should_lower_using_declarations(cases[i].body.slice()) {
                    lowered_using = true;
                    break;
                }
            }
            if lowered_using {
                let mut ctx = crate::p::LowerUsingDeclarationsContext::init(p);
                for i in 0..cases.len() {
                    ctx.scan_stmts(p, cases[i].body.slice_mut());
                }
                let switch_stmt = p.arena.alloc_slice_copy(&[*stmt]);
                stmts.extend_from_slice(&ctx.finalize(p, switch_stmt, false));
            }

            p.pop_scope();
        }
        // TODO: duplicate case checker

        let functions = core::mem::replace(&mut p.functions_kept_in_switch, functions_around);
        let may_replace = p.should_mangle() && functions.is_empty();
        if !lowered_using && !(may_replace && p.minify_switch_stmt(stmts, stmt.loc, data)) {
            stmts.push(*stmt);
        }
        if !functions.is_empty() {
            let inner = p.arena.alloc_slice_copy(&stmts[first_stmt..]);
            stmts.truncate(first_stmt);
            stmts.push(p.keep_functions_in_switch(data, inner, &functions, stmt.loc));
        }
    }

    /// `typeof Enum["Previous"] === "number" ? Enum["Previous"] + 1 : undefined`
    #[cold]
    fn enum_value_after(p: &mut Self, enum_ref: Ref, previous: &'a [u8], loc: js_ast::Loc) -> Expr {
        let read_previous = |p: &mut Self| {
            p.record_usage(enum_ref);
            let index = E::Index {
                target: Expr::init_identifier(enum_ref, loc),
                index: p.new_expr(E::String::init_re_encode_utf8(previous, p.arena), loc),
                optional_chain: None,
                is_import_property_use: false,
            };
            p.new_expr(index, loc)
        };
        let type_of = E::Unary {
            op: js_ast::OpCode::UnTypeof,
            value: read_previous(p),
            flags: E::UnaryFlags::empty(),
        };
        let is_number = E::Binary {
            op: js_ast::OpCode::BinStrictEq,
            left: p.new_expr(type_of, loc),
            right: p.new_expr(E::String::init(b"number"), loc),
        };
        let plus_one = E::Binary {
            op: js_ast::OpCode::BinAdd,
            left: read_previous(p),
            right: p.new_expr(E::Number::new(1.0), loc),
        };
        let value = E::If {
            test: p.new_expr(is_number, loc),
            yes: p.new_expr(plus_one, loc),
            no: p.new_expr(E::Undefined {}, loc),
        };
        p.new_expr(value, loc)
    }

    fn s_enum(
        p: &mut Self,
        stmts: &mut StmtList<'a>,
        stmt: &mut Stmt,
        data: &mut S::Enum,
        was_after_after_const_local_prefix: bool,
    ) {
        // Do not end the const local prefix after TypeScript enums. We process
        // them first within their scope so that they are inlined into all code in
        // that scope. We don't want that to cause the const local prefix to end.
        p.current_scope.is_after_const_local_prefix = was_after_after_const_local_prefix;

        // Track cross-module enum constants during bundling. This
        // part of the code is different from esbuilt in that we are
        // only storing a list of enum indexes. At the time of
        // referencing, `esbuild` builds a separate hash map of hash
        // maps. We are avoiding that to reduce memory usage, since
        // enum inlining already uses alot of hash maps.
        if p.is_in_module_scope() && p.options.bundle {
            p.top_level_enums.push(data.name.ref_);
        }

        p.record_declared_symbol(data.name.ref_);
        p.push_scope_for_visit_pass(js_ast::scope::Kind::Entry, stmt.loc);
        p.record_declared_symbol(data.arg);

        // Scan ahead for any variables inside this namespace. This must be done
        // ahead of time before visiting any statements inside the namespace
        // because we may end up visiting the uses before the declarations.
        // We need to convert the uses into property accesses on the namespace.
        let values = data.values.slice_mut();
        for value in values.iter() {
            if value.ref_.is_valid() {
                p.is_exported_inside_namespace.insert(value.ref_, data.arg);
            }
        }

        // Values without initializers are initialized to one more than the
        // previous value if the previous value is numeric. Otherwise values
        // without initializers are initialized to undefined.
        let mut next_numeric_value: Option<f64> = Some(0.0);
        let mut previous_name: &'a [u8] = b"";

        let mut value_exprs: BumpVec<'a, Expr> = BumpVec::with_capacity_in(values.len(), p.arena);

        let mut all_values_are_pure = true;

        // ts_namespace is set for the enum scope (push_scope_for_visit_pass populated it
        // during the parse pass); exported_members is an arena-backed `StoreRef`.
        let ts_namespace = p.current_scope.ts_namespace.as_ref().unwrap();
        let mut exported_members = ts_namespace.exported_members;

        // We normally don't fold numeric constants because they might increase code
        // size, but it's important to fold numeric constants inside enums since
        // that's what the TypeScript compiler does.
        let old_should_fold_typescript_constant_expressions =
            p.should_fold_typescript_constant_expressions;
        p.should_fold_typescript_constant_expressions = true;

        // Create an assignment for each enum value
        for value in values.iter_mut() {
            let name: &'a [u8] = value.name.slice();

            let mut has_string_value = false;
            if let Some(enum_value) = value.value {
                next_numeric_value = None;

                let mut visited = enum_value;
                p.visit_expr(&mut visited);

                // "See through" any wrapped comments
                let underlying_value = if let js_ast::ExprData::EInlinedEnum(ie) = visited.data {
                    ie.value
                } else {
                    visited
                };
                value.value = Some(underlying_value);

                match underlying_value.data {
                    js_ast::ExprData::ENumber(num) => {
                        exported_members.get_ptr_mut(name).unwrap().data =
                            js_ast::ts::Data::EnumNumber(num.value());

                        p.ref_to_ts_namespace_member
                            .insert(value.ref_, js_ast::ts::Data::EnumNumber(num.value()));

                        next_numeric_value = Some(num.value() + 1.0);
                    }
                    js_ast::ExprData::EString(mut str_) => {
                        has_string_value = true;

                        // Inlined uses share this node's rope and folds append to ropes in place: store it flat.
                        str_.resolve_rope_if_needed(p.arena);

                        exported_members.get_ptr_mut(name).unwrap().data =
                            js_ast::ts::Data::EnumString(str_);

                        p.ref_to_ts_namespace_member
                            .insert(value.ref_, js_ast::ts::Data::EnumString(str_));
                    }
                    _ => {
                        if visited.known_primitive() == js_ast::expr::PrimitiveType::String {
                            has_string_value = true;
                        }

                        if !p.expr_can_be_removed_if_unused(&visited) {
                            all_values_are_pure = false;
                        }
                    }
                }
            } else if let Some(num) = next_numeric_value {
                value.value = Some(p.new_expr(E::Number::new(num), value.loc));

                next_numeric_value = Some(num + 1.0);

                exported_members.get_ptr_mut(name).unwrap().data =
                    js_ast::ts::Data::EnumNumber(num);

                p.ref_to_ts_namespace_member
                    .insert(value.ref_, js_ast::ts::Data::EnumNumber(num));
            } else if p.options.features.commonjs_at_runtime && pretends_to_be_node() {
                // `node` folds fewer initializers than `bun run`, whose values `--aot` has to match.
                value.value = Some(Self::enum_value_after(
                    p,
                    data.arg,
                    previous_name,
                    value.loc,
                ));
            } else {
                value.value = Some(p.new_expr(E::Undefined {}, value.loc));
            }
            previous_name = name;

            let is_assign_target =
                p.options.features.minify_syntax && js_lexer::is_identifier(name);

            let name_as_e_string = if !is_assign_target || !has_string_value {
                Some(p.new_expr(value.name_as_e_string(p.arena), value.loc))
            } else {
                None
            };

            let assign_target = if is_assign_target {
                // "Enum.Name = value"
                Expr::assign(
                    p.new_expr(
                        E::Dot {
                            target: Expr::init_identifier(data.arg, value.loc),
                            name: name.into(),
                            name_loc: value.loc,
                            ..Default::default()
                        },
                        value.loc,
                    ),
                    value.value.unwrap(),
                )
            } else {
                // "Enum['Name'] = value"
                Expr::assign(
                    p.new_expr(
                        E::Index {
                            target: Expr::init_identifier(data.arg, value.loc),
                            index: name_as_e_string.unwrap(),
                            optional_chain: None,
                            is_import_property_use: false,
                        },
                        value.loc,
                    ),
                    value.value.unwrap(),
                )
            };

            p.record_usage(data.arg);

            // String-valued enums do not form a two-way map
            if has_string_value {
                value_exprs.push(assign_target);
            } else {
                // "Enum[assignTarget] = 'Name'"
                value_exprs.push(Expr::assign(
                    p.new_expr(
                        E::Index {
                            target: Expr::init_identifier(data.arg, value.loc),
                            index: assign_target,
                            optional_chain: None,
                            is_import_property_use: false,
                        },
                        value.loc,
                    ),
                    name_as_e_string.unwrap(),
                ));
                p.record_usage(data.arg);
            }
        }

        p.pop_scope();
        p.should_fold_typescript_constant_expressions =
            old_should_fold_typescript_constant_expressions;

        let mut value_stmts: StmtList<'a> = BumpVec::with_capacity_in(value_exprs.len(), p.arena);
        // Generate statements from expressions
        for expr in value_exprs.iter() {
            value_stmts.push(p.s(
                S::SExpr {
                    value: *expr,
                    ..Default::default()
                },
                expr.loc,
            ));
        }
        drop(value_exprs);
        p.generate_closure_for_type_script_namespace_or_enum(
            stmts,
            stmt.loc,
            data.is_export,
            data.name.loc,
            data.name.ref_,
            data.arg,
            value_stmts.into_bump_slice_mut(),
            all_values_are_pure,
        );
    }

    fn s_namespace(
        p: &mut Self,
        stmts: &mut StmtList<'a>,
        stmt: &mut Stmt,
        data: &mut S::Namespace,
    ) {
        p.record_declared_symbol(data.name.ref_);

        // Scan ahead for any variables inside this namespace. This must be done
        // ahead of time before visiting any statements inside the namespace
        // because we may end up visiting the uses before the declarations.
        // We need to convert the uses into property accesses on the namespace.
        let child_stmts: &[Stmt] = data.stmts.slice();
        for child_stmt in child_stmts.iter() {
            if let StmtData::SLocal(local) = child_stmt.data {
                if local.is_export {
                    p.mark_exported_decls_inside_namespace(data.arg, local.decls.slice());
                }
            }
        }

        let mut prepend_temp_refs = PrependTempRefsOpts {
            kind: StmtsKind::FnBody,
            ..Default::default()
        };
        let mut prepend_list = stmts_to_list(p.arena, data.stmts);

        let old_enclosing_namespace_arg_ref = p.enclosing_namespace_arg_ref;
        p.enclosing_namespace_arg_ref = Some(data.arg);
        p.push_scope_for_visit_pass(js_ast::scope::Kind::Entry, stmt.loc);
        p.record_declared_symbol(data.arg);
        p.visit_stmts_and_prepend_temp_refs(&mut prepend_list, &mut prepend_temp_refs);
        p.pop_scope();
        p.enclosing_namespace_arg_ref = old_enclosing_namespace_arg_ref;

        p.generate_closure_for_type_script_namespace_or_enum(
            stmts,
            stmt.loc,
            data.is_export,
            data.name.loc,
            data.name.ref_,
            data.arg,
            prepend_list.into_bump_slice_mut(),
            false,
        );
    }
}

enum BareStatementNamespace {
    None,
    /// `import(x);`, `await import(x);`, `[await] import(x).catch/finally(..);`
    Import(js_ast::Ref),
    /// `require(x);` / `await require(x);` (the bool: awaited)
    Require(E::RequireString, bool),
}

/// Classify an expression statement whose value is a discarded
/// `import()` / `require()` result.
fn bare_statement_namespace(value: js_ast::ExprData) -> BareStatementNamespace {
    let (awaited, mut e) = match value {
        js_ast::ExprData::EAwait(aw) => (true, aw.value.data),
        e => (false, e),
    };
    // `.catch` / `.finally` on the import() promise, not on a namespace.
    if let js_ast::ExprData::ECall(call) = e
        && let js_ast::ExprData::EDot(dot) = call.target.data
        && matches!(dot.name.slice(), b"catch" | b"finally")
        && matches!(dot.target.data, js_ast::ExprData::EImport(_))
    {
        e = dot.target.data;
    }
    match e {
        js_ast::ExprData::EImport(im) if im.namespace_ref.is_valid() => {
            BareStatementNamespace::Import(im.namespace_ref)
        }
        js_ast::ExprData::ERequireString(req) => BareStatementNamespace::Require(req, awaited),
        _ => BareStatementNamespace::None,
    }
}
