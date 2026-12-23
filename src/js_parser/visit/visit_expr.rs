#![warn(unused_must_use)]
use bun_collections::VecExt;

use bstr::BStr;
use bun_core::strings;

use super::visit_define::{allow_missing_import_meta_env, end_substituted_optional_chain};
use crate::defines::{DefineData, DefineExpr, DefineFlags};
use crate::lexer as js_lexer;
use crate::lower::defer_requires::function_called_in_place;
use crate::lower::import_meta_glob::is_object_keys_call;
use crate::p::P;
use crate::parser::{
    Consumer, DroppedCalls, ExprOut, FnOrArrowDataVisit, Form, HookCalls, PrependTempRefsOpts,
    ReactRefresh, Ref, StrictModeFeature, Substituted, ThenCatchChain, TransposeState, UsedAs,
    VisitArgsOpts, prefill,
};
use crate::scan::scan_side_effects::SideEffects;
use bun_alloc::ArenaVecExt as _;
use bun_ast as js_ast;
use bun_ast::ImportKind;
use bun_ast::flags as Flags;
use bun_ast::simplify;
use bun_ast::{E, Expr, ExprNodeList, G, Stmt, Symbol};

// Local short-hands used heavily in the visitor bodies.
use js_ast::ExprData as Data;
use js_ast::ExprTag as Tag;
use js_ast::OpCode as Op;

// The 25+ per-variant `e_*` helpers are private; only `visit_expr` /
// `visit_expr_as` are surfaced.

impl<'a, const TYPESCRIPT: bool> P<'a, '_, TYPESCRIPT> {
    // PERF(port:noalias): `e: &mut Expr` is lowered to a `noalias` LLVM param, so reads
    // through `e` can be cached in registers across child recursion. The by-value
    // `Expr -> Expr` shape moved 24B in + 24B out per frame; the in-place form moves 8B
    // and only writes back when the visitor produces a *different* node.
    #[inline]
    pub(crate) fn visit_expr(&mut self, e: &mut Expr) {
        // A scan must never reach the visit pass.
        debug_assert!(
            !self.scan_only,
            "only_scan_imports_and_do_not_visit must not run visit_expr",
        );
        self.visit_expr_as(e, UsedAs::Value)
    }

    #[inline(always)]
    fn can_visit_deeper(&self) -> bool {
        self.stack_check.is_safe_to_recurse() && !self.reported_stack_overflow.get()
    }

    /// Visits "x" in "x()" and "x.a", so never an assignment target. `visit_expr_as` does not
    /// return the `ExprOut` itself because its arms would stop being tail calls.
    #[inline(always)]
    fn visit_expr_out(&mut self, e: &mut Expr, used_as: UsedAs) -> ExprOut {
        match e.data.tag() {
            Tag::EIdentifier if self.can_visit_deeper() => Self::e_identifier(self, e, used_as),
            Tag::EIndex if self.can_visit_deeper() => Self::e_index(self, e, used_as),
            Tag::EDot if self.can_visit_deeper() => Self::e_dot(self, e, used_as),
            _ => {
                self.visit_expr_as(e, used_as);
                ExprOut::default()
            }
        }
    }

    pub(crate) fn visit_expr_as(&mut self, e: &mut Expr, used_as: UsedAs) {
        if !self.can_visit_deeper() {
            // The caller assumes `e` was visited, so replace it.
            e.data = Data::EMissing(E::Missing {});
            self.report_stack_overflow(e.loc);
            return;
        }

        if used_as.is_assigned() && !self.is_valid_assignment_target(e) {
            self.log()
                .add_error(Some(self.source), e.loc, b"Invalid assignment target");
        }

        // Explicit match over the tags that have a visitor defined below.
        // Any tag without a visitor leaves `*e` unchanged.
        use js_ast::ExprTag as Tag;
        match e.data.tag() {
            Tag::ENewTarget => Self::e_new_target(self, e),
            Tag::EString => Self::e_string(self, e),
            Tag::ENumber => Self::e_number(self, e),
            Tag::EThis => Self::e_this(self, e, used_as),
            Tag::EImportMeta => Self::e_import_meta(self, e, used_as),
            Tag::ESpread => Self::e_spread(self, e),
            Tag::EIdentifier => _ = Self::e_identifier(self, e, used_as),
            Tag::EJsxElement => Self::e_jsx_element(self, e),
            Tag::ETemplate => Self::e_template(self, e),
            Tag::EBinary => Self::e_binary(self, e),
            Tag::EIndex => _ = Self::e_index(self, e, used_as),
            Tag::EUnary => Self::e_unary(self, e),
            Tag::EDot => _ = Self::e_dot(self, e, used_as),
            Tag::EIf => Self::e_if(self, e),
            Tag::EAwait => Self::e_await(self, e),
            Tag::EYield => Self::e_yield(self, e),
            Tag::EArray => Self::e_array(self, e, used_as),
            Tag::EObject => Self::e_object(self, e, used_as),
            Tag::EImport => Self::e_import(self, e),
            Tag::ECall => Self::e_call(self, e, used_as),
            Tag::ENew => Self::e_new(self, e),
            Tag::EArrow => Self::e_arrow(self, e),
            Tag::EFunction => Self::e_function(self, e),
            Tag::EClass => Self::e_class(self, e),
            _ => {}
        }
    }

    // ─── visitors ───────────────────────────────────────────────────────────
    // Private associated fns on this impl so they can see the const-generic
    // feature params.

    fn e_new_target(p: &mut Self, _e: &mut Expr) {
        // The "Cannot use \"new.target\" here" range error is intentionally
        // not emitted: it is not necessary and it was causing breakages.
        if !p.fn_only_data_visit.is_this_nested {
            p.deoptimize_common_js_named_exports();
        }
    }

    fn e_string(p: &mut Self, e: &mut Expr) {
        p.check_for_legacy_octal_escape(e.loc);
    }

    fn e_number(_: &mut Self, _e: &mut Expr) {
        // idc about legacy octal loc
    }

    fn e_this(p: &mut Self, e: &mut Expr, used_as: UsedAs) {
        // Substitute user-specified defines for a top-level "this"
        if !p.fn_only_data_visit.is_this_nested
            && let Some(DefineData {
                expr: Some(value), ..
            }) = p.define.get(&[b"this"])
        {
            *e = p.instantiate_define_expr(e.loc, value, used_as);
            return;
        }
        Self::resolve_this(p, e);
    }

    #[inline]
    pub(super) fn resolve_this(p: &mut Self, e: &mut Expr) {
        p.this_expr_count = p.this_expr_count.wrapping_add(1);
        if let Some(exp) = p.value_for_this(e.loc) {
            *e = exp;
            return;
        }
    }

    fn e_spread(p: &mut Self, e: &mut Expr) {
        if let js_ast::ExprData::ESpread(mut exp) = e.data {
            p.visit_expr(&mut exp.value);
        }
    }

    fn e_await(p: &mut Self, e: &mut Expr) {
        if let js_ast::ExprData::EAwait(mut e_) = e.data {
            p.await_target = Some(e_.value.data);
            p.visit_expr(&mut e_.value);
            p.fn_or_arrow_data_visit.has_await_or_yield = true;
            if p.fn_or_arrow_data_visit.is_outside_fn_or_arrow && !p.keep_top_level_await(e.loc) {
                *e = e_.value;
            }
        }
    }

    fn e_yield(p: &mut Self, e: &mut Expr) {
        if let js_ast::ExprData::EYield(mut e_) = e.data {
            if let Some(val) = e_.value.as_mut() {
                p.visit_expr(val);
            }
            p.fn_or_arrow_data_visit.has_await_or_yield = true;
        }
    }

    // ─── heavy visitors ─────────────────────────────────────────────────────
    // e_* accessors on `expr::Data` return Option<StoreRef<T>> / Option<T>.

    fn e_import_meta(p: &mut Self, e: &mut Expr, used_as: UsedAs) {
        // Substitute user-specified defines
        if let Some(define) = p.find_dot_define(*e, b"meta", UsedAs::Value)
            && let Some(value) = &define.data.expr
        {
            *e = p.instantiate_define_expr(e.loc, value, used_as);
            return;
        }
        p.note_import_meta(e.loc);
    }

    /// Finds the symbol for `name`, and records that it is read or assigned.
    #[inline(always)]
    pub(super) fn resolve_identifier(
        p: &mut Self,
        loc: bun_ast::Loc,
        name: &'a [u8],
        used_as: UsedAs,
    ) -> E::Identifier {
        let result = p.find_symbol(loc, name);
        let mut e_ = E::Identifier::init(result.r#ref);

        if p.options.features.defers_requires
            && (p.while_loading.functions_around == 0
                || result.is_inside_with_scope
                || used_as == UsedAs::DeleteTarget)
        {
            p.while_loading.note_read(result.r#ref);
        }

        // Handle assigning to a constant
        if used_as.is_assigned() {
            // A write to the name of a class with lowered class decorators goes to
            // the class's own immutable binding, not to `inner_class_name_ref`.
            if let Some(&(inner_ref, name_ref)) = p
                .decorated_class_names
                .iter()
                .find(|(inner, _)| *inner == result.r#ref)
            {
                p.ignore_usage(inner_ref);
                p.record_usage(name_ref);
                e_.ref_ = name_ref;
            }

            if p.symbols[result.r#ref.inner_index() as usize].kind == js_ast::symbol::Kind::Constant
            {
                p.report_assignment_to_constant(loc, result.r#ref, result.declare_loc);
            } else if p.exports_ref.eql(e_.ref_) {
                // Assigning to `exports` in a CommonJS module must be tracked to undo the
                // `module.exports` -> `exports` optimization.
                p.commonjs_module_exports_assigned_deoptimized = true;
            }

            Self::record_assignment(&mut p.symbols, result.r#ref);
        }

        e_.with_must_keep_due_to_with_stmt(result.is_inside_with_scope)
    }

    fn e_identifier(p: &mut Self, e: &mut Expr, used_as: UsedAs) -> ExprOut {
        let expr = *e;
        let e_ = expr
            .data
            .e_identifier()
            .expect("infallible: variant checked");

        let name = p.load_name_from_ref(e_.ref_);
        if p.is_strict_mode() && js_lexer::is_strict_mode_reserved_word(name) {
            p.mark_strict_mode_feature(
                StrictModeFeature::ReservedWord,
                js_lexer::range_of_identifier(p.source, expr.loc),
                name,
            );
        }

        let mut e_ = Self::resolve_identifier(p, expr.loc, name, used_as);
        let mut out = ExprOut::default();

        // Substitute user-specified defines for unbound symbols
        if p.symbols[e_.ref_.inner_index() as usize].kind == js_ast::symbol::Kind::Unbound
            && !e_.must_keep_due_to_with_stmt()
            && used_as != UsedAs::DeleteTarget
        {
            if let Some(DefineData { expr: value, flags }) = p.define.for_identifier(name) {
                if let Some(value) = value
                    && p.substitute_define(e, &[name], value, *flags, used_as)
                {
                    p.ignore_usage(e_.ref_);
                    if matches!(value, DefineExpr::Parts(parts) if parts.len() > 1) {
                        out.substituted = Substituted::NameWithPath;
                    }
                    return out;
                }

                // Copy the side effect flags over in case this expression is unused
                if flags.contains(DefineFlags::CAN_BE_REMOVED_IF_UNUSED) && !p.may_be_feature_test()
                {
                    e_.set_can_be_removed_if_unused(true);
                }

                // If the user passed --drop=console, drop all property accesses to console.
                if flags.contains(DefineFlags::METHOD_CALLS_MUST_BE_REPLACED_WITH_UNDEFINED) {
                    out.dropped_calls = DroppedCalls::All;
                }
            }

            // See `bind_exports_and_module`
            if p.exports_ref.eql(e_.ref_) || p.module_ref.eql(e_.ref_) {
                e_.set_can_be_removed_if_unused(true);
            }

            // Substitute uncalled "require" for the require target
            if p.require_ref.eql(e_.ref_) && !p.is_source_runtime() {
                // mark a reference to __require only if this is not about to be used for a call target
                if used_as != UsedAs::CallTarget && p.options.features.allow_runtime {
                    p.record_usage_of_runtime_require();
                }

                *e = p.value_for_require(expr.loc);
                return out;
            }
        }

        *e = p.handle_identifier(expr.loc, e_, used_as);
        out
    }

    #[cold]
    #[inline(never)]
    fn report_assignment_to_constant(
        &self,
        loc: bun_ast::Loc,
        ref_: Ref,
        declare_loc: Option<bun_ast::Loc>,
    ) {
        let name = BStr::new(self.load_name_from_ref(ref_));
        let r = js_lexer::range_of_identifier(self.source, loc);
        let notes = Box::new([bun_ast::range_data(
            Some(self.source),
            js_lexer::range_of_identifier(self.source, declare_loc.unwrap_or(loc)),
            format!("The symbol \"{name}\" was declared a constant here:").into_bytes(),
        )]);

        // Make this an error if the "const" may become a "var" or a property, which would not throw
        if self.options.bundle
            || self.is_exported_inside_namespace.contains_key(&ref_)
            || ((self.will_wrap_module_in_try_catch_for_using || self.options.repl_mode)
                && self
                    .module_scope()
                    .members
                    .get(name)
                    .is_some_and(|it| it.ref_ == ref_))
        {
            self.log().add_range_error_fmt_with_notes(
                Some(self.source),
                r,
                notes,
                format_args!("Cannot assign to \"{name}\" because it is a constant"),
            );
        } else if self.warns_about_weird_code() {
            self.log().add_range_warning_fmt_with_notes(
                Some(self.source),
                r,
                notes,
                format_args!("This assignment will throw because \"{name}\" is a constant"),
            );
        }
    }

    #[inline(never)] // PERF(port:frame): see e_jsx_element.
    fn e_template(p: &mut Self, e: &mut Expr) {
        let expr = *e;
        let mut e_ = expr.data.e_template().expect("infallible: variant checked");
        if let Some(tag) = e_.tag.as_mut() {
            let was_name = matches!(tag.expr.data, Data::EIdentifier(..));
            p.visit_callee(&mut tag.expr, &mut tag.kind, UsedAs::TemplateTag);
            if was_name && p.is_in_parameter_list() {
                tag.kind = E::CallKind::AsPrinted;
            }
            tag.can_be_unwrapped_if_unused =
                p.infers_pure_calls() && p.is_declared_without_side_effects(&tag.expr);
            p.part_has_inferred_pure_call |=
                tag.can_be_unwrapped_if_unused && !p.is_control_flow_dead;
        }

        // Visit the interpolation values before the macro dispatch below: its
        // early-return paths (dead code, macros disabled, node_modules, macro
        // failure) replace the whole expression without visiting the parts,
        // whose scopes have to be entered. Mirrors e_call, which visits
        // its arguments before macro handling.
        // `Template.parts` is arena-owned.
        for part in e_.parts_mut().iter_mut() {
            p.visit_expr(&mut part.value);
        }

        if let Some(E::TemplateTag { expr: tag, .. }) = &e_.tag {
            if Self::ALLOW_MACROS {
                if let Some(ref_) = p.macro_ref_of(tag)
                    && !p.options.features.is_macro_runtime
                {
                    // After a stack overflow, part of the template wasn't visited, so don't run the macro.
                    if let Some(macro_ref_data) = p.macro_.refs.get(&ref_).copied()
                        && !p.reported_stack_overflow.get()
                    {
                        p.ignore_usage(ref_);
                        if p.is_control_flow_dead {
                            *e = p.new_expr(E::Undefined {}, tag.loc);
                            return;
                        }

                        // We must visit it to convert inline_identifiers and record usage
                        let Ok(macro_result) = p.call_macro(macro_ref_data, expr, *tag, tag.loc)
                        else {
                            return;
                        };

                        if !matches!(macro_result.data, Data::ETemplate(..)) {
                            *e = macro_result;
                            p.visit_expr(e);
                            return;
                        }
                    }
                }
            }
        }

        if let Some(call) = p.call_tag_with_raw_strings(expr) {
            *e = call;
            return;
        }

        // When mangling, inline string values into the template literal. Note that
        // it may no longer be a template literal after this point (it may turn into
        // a plain string literal instead).
        if p.should_fold_typescript_constant_expressions || p.options.features.inlining {
            *e = e_.fold(p.arena, expr.loc);
            return;
        }
    }

    #[inline]
    pub(super) fn macro_ref_of(&self, callee: &Expr) -> Option<Ref> {
        let ref_ = match callee.data {
            Data::EImportIdentifier(id) => id.ref_,
            Data::EDot(dot) => dot.target.data.e_identifier()?.ref_,
            _ => return None,
        };
        (Self::ALLOW_MACROS && self.macro_.refs.contains_key(&ref_)).then_some(ref_)
    }

    #[cold]
    pub(super) fn expand_macro_call(
        &mut self,
        ref_: Ref,
        call: Expr,
        callee: Expr,
    ) -> Option<Expr> {
        // After a stack overflow, some arguments weren't visited, so don't run the macro.
        if self.options.features.is_macro_runtime || self.reported_stack_overflow.get() {
            return None;
        }
        let macro_ref_data = *self.macro_.refs.get(&ref_)?;
        self.ignore_usage(ref_);
        if self.is_control_flow_dead {
            return Some(self.new_expr(E::Undefined {}, callee.loc));
        }

        let start_error_count = self.log().msgs.len();
        let Ok(mut result) = self.call_macro(macro_ref_data, call, callee, call.loc) else {
            if self.log().msgs.len() == start_error_count {
                (self.log()).add_error(
                    Some(self.source),
                    call.loc,
                    b"This macro threw an exception",
                );
            }
            return Some(call);
        };
        if matches!(result.data, Data::ECall(..)) {
            return None;
        }
        self.visit_expr(&mut result);
        Some(result)
    }

    /// A macro that may not run logs an error and evaluates to `undefined`.
    fn call_macro(
        &mut self,
        macro_ref_data: crate::parser::MacroRefData<'a>,
        caller: Expr,
        callee: Expr,
        loc_if_disabled: bun_ast::Loc,
    ) -> Result<Expr, crate::Error> {
        let log = self.log();
        let path = &self.source.path;
        let no_macros = self.options.features.no_macros;
        let host = self.host.as_deref_mut().filter(|_| !no_macros);
        let (loc, message): (_, &[u8]) = match host {
            None => (loc_if_disabled, b"Macros are disabled"),
            Some(_) if path.is_dependency() => (
                caller.loc,
                b"For security reasons, macros cannot be run from node_modules.",
            ),
            Some(_) if path.text.starts_with(b"data:") => (
                caller.loc,
                b"Macros cannot be run from a \"data:\" URL module.",
            ),
            Some(host) => {
                self.macro_call_count += 1;
                let name: &[u8] = macro_ref_data.name.unwrap_or_else(|| {
                    let dot = callee.data.e_dot();
                    dot.expect("infallible: variant checked").name.slice()
                });
                let record = &self.import_records.items()[macro_ref_data.import_record_id as usize];
                return host.call_macro(
                    self.arena,
                    record.path.text,
                    path.source_dir(),
                    log,
                    self.source,
                    record.range,
                    caller,
                    name,
                );
            }
        };
        log.add_error(Some(self.source), loc, message);
        Ok(self.new_expr(E::Undefined {}, loc))
    }

    /// No parentheses are added to a name there: libraries end the list at the first ")" of `fn.toString()`.
    fn is_in_parameter_list(&self) -> bool {
        self.current_scope.kind == js_ast::scope::Kind::FunctionArgs
    }

    /// `` tag`é${x}` `` to `` tag(__rawTemplate(["é", ""])`\u00E9${0}`, x) ``. Escaped text would reach the tag in `strings.raw`.
    #[optimize(size)]
    #[inline(never)]
    fn call_tag_with_raw_strings(&mut self, expr: Expr) -> Option<Expr> {
        let features = &self.options.features;
        if !features.allow_runtime {
            return None;
        }
        let mut template = expr.data.e_template()?;
        let tag = template.tag?;
        let E::TemplateContents::Raw(head) = &template.head else {
            return None;
        };
        let head = *head;
        let needs_escape = |raw: &[u8]| {
            (features.ascii_only && !strings::is_all_ascii(raw))
                || (features.inline_script
                    && strings::index_of_closing_tag(raw, b"/script").is_some())
        };
        let mut is_escaped = needs_escape(head.slice());
        for part in template.parts() {
            let E::TemplateContents::Raw(tail) = &part.tail else {
                return None;
            };
            is_escaped = is_escaped || needs_escape(tail.slice());
        }
        if !is_escaped {
            return None;
        }
        let arena = self.arena;
        let escape = |raw: E::Str| {
            E::TemplateContents::Raw(match strings::escape_closing_tag(raw.slice(), b"/script") {
                std::borrow::Cow::Borrowed(_) => raw,
                std::borrow::Cow::Owned(text) => E::Str::new(arena.alloc_slice_copy(&text)),
            })
        };
        template.head = escape(head);

        let count = template.parts().len() + 1;
        let mut raw = bun_alloc::ArenaVec::<Expr>::with_capacity_in(count, self.arena);
        let mut args = bun_alloc::ArenaVec::<Expr>::with_capacity_in(count, self.arena);
        raw.push(self.new_expr(E::String::init(head.slice()), expr.loc));
        args.push(expr);
        for part in template.parts_mut() {
            if let E::TemplateContents::Raw(tail) = &part.tail {
                raw.push(Expr::init(E::String::init(tail.slice()), part.tail_loc));
                part.tail = escape(*tail);
            }
            args.push(part.value);
            part.value = Expr::init(E::Number::new(0.0), part.value.loc);
        }
        let raw = self.new_expr(
            E::Array {
                items: ExprNodeList::from_bump_vec(raw),
                ..Default::default()
            },
            expr.loc,
        );
        template.tag = Some(E::TemplateTag::new(self.call_runtime(
            expr.loc,
            b"__rawTemplate",
            ExprNodeList::init_one(raw),
        )));
        Some(self.new_expr(
            E::Call {
                target: tag.expr,
                kind: tag.kind,
                args: ExprNodeList::from_bump_vec(args),
                ..Default::default()
            },
            expr.loc,
        ))
    }

    /// Visits the target of a call, or the tag of a template.
    #[inline(always)] // Not one more stack frame for each link of "a()()()"
    fn visit_callee(
        &mut self,
        callee: &mut Expr,
        kind: &mut E::CallKind,
        used_as: UsedAs,
    ) -> ExprOut {
        let was_name = matches!(callee.data, Data::EIdentifier(..));
        let out = self.visit_expr_out(callee, used_as);
        if was_name && out.substituted == Substituted::NameWithPath {
            *kind = E::CallKind::AsPrinted;
        }
        // Unlike in esbuild, this is "import_ns.fn()": CommonJS packages read "this" in their exports
        if was_name && self.options.bundle && matches!(callee.data, Data::EImportIdentifier(_)) {
            *kind = E::CallKind::AsPrinted;
        }
        // tsc calls a member of a namespace on the namespace
        if TYPESCRIPT && was_name {
            let is_member = match callee.data {
                Data::EImportIdentifier(id) => {
                    let symbol = &self.symbols[id.ref_.inner_index() as usize];
                    symbol.kind != js_ast::symbol::Kind::Import && symbol.namespace_alias.is_some()
                }
                _ => kind.drops_this_of(callee),
            };
            if is_member {
                *kind = E::CallKind::AsPrinted;
            }
        }
        out
    }

    fn e_binary(p: &mut Self, e: &mut Expr) {
        let expr = *e;
        use crate::visit::visit_binary::BinaryExpressionVisitor;
        let e_ = expr.data.e_binary().expect("infallible: variant checked");
        js_ast::prefetch_after(&raw const *e_);

        // The handling of binary expressions is convoluted because we're using
        // iteration on the heap instead of recursion on the call stack to avoid
        // stack overflow for deeply-nested ASTs.
        //
        // `BinaryExpressionVisitor.e` is the `StoreRef<E::Binary>` arena
        // handle — `Copy` + safe `Deref`/`DerefMut`, so no raw-pointer detach
        // is needed here.
        let mut v: BinaryExpressionVisitor = BinaryExpressionVisitor {
            e: e_,
            loc: expr.loc,
            left_used_as: UsedAs::Value,
        };

        // Everything uses a single stack to reduce allocation overhead. This stack
        // should almost always be very small, and almost all visits should reuse
        // existing memory without allocating anything.
        let stack_bottom = p.binary_expression_stack.len();

        // Assigned on every `break` arm of the loop below; the initial input
        // `expr` is never read directly.
        let mut current;

        // Iterate down into the AST along the left node of the binary operation.
        // Continue iterating until we encounter something that's not a binary node.
        loop {
            if let Some(out) = BinaryExpressionVisitor::check_and_prepare(&mut v, p) {
                current = out;
                break;
            }

            // Grab the arguments to our nested "visit_expr_as" call for the left
            // node. We only care about deeply-nested left nodes because most binary
            // operators in JavaScript are left-associative and the problematic edge
            // cases we're trying to avoid crashing on have lots of left-associative
            // binary operators chained together without parentheses (e.g. "1+2+...").
            let left = v.e.left;
            let left_used_as = v.left_used_as;

            let left_binary: Option<js_ast::StoreRef<E::Binary>> = left.data.e_binary();

            // Stop iterating if iteration doesn't apply to the left node. This checks
            // the assignment target because "visit_expr_as" has additional behavior
            // in that case that we don't want to miss (before the top-level "switch"
            // statement).
            if left_binary.is_none() || left_used_as.is_assigned() {
                p.visit_expr_as(&mut v.e.left, left_used_as);
                current = BinaryExpressionVisitor::visit_right_and_finish(&mut v, p);
                break;
            }

            // Note that we only append to the stack (and therefore allocate memory
            // on the heap) when there are nested binary expressions. A single binary
            // expression doesn't add anything to the stack.
            p.binary_expression_stack.push(v);
            v = BinaryExpressionVisitor {
                e: left_binary.unwrap(),
                loc: left.loc,
                left_used_as: UsedAs::Value,
            };
        }

        // Process all binary operations from the deepest-visited node back toward
        // our original top-level binary operation.
        while p.binary_expression_stack.len() > stack_bottom {
            v = p.binary_expression_stack.pop().unwrap();
            v.e.left = current;
            current = BinaryExpressionVisitor::visit_right_and_finish(&mut v, p);
        }

        *e = current;
    }

    fn e_index(p: &mut Self, e: &mut Expr, used_as: UsedAs) -> ExprOut {
        let expr = *e;
        let mut e_ = expr.data.e_index().expect("infallible: variant checked");

        // "a['b']" => "a.b"
        if p.options.features.minify_syntax && !p.options.features.is_library {
            if let Some(mut s) = e_.index.data.e_string() {
                if !s.is_utf16() && s.is_identifier(p.arena) {
                    let dot = p.new_expr(
                        E::Dot {
                            name: s.data,
                            name_loc: e_.index.loc,
                            target: e_.target,
                            optional_chain: e_.optional_chain,
                            ..Default::default()
                        },
                        expr.loc,
                    );

                    *e = dot;
                    return Self::e_dot(p, e, used_as);
                }
            }
        }

        // Substitute user-specified defines
        let name = (e_.index.data.e_string())
            .filter(|name| !name.is_utf16() || p.define.has_non_ascii_dot)
            .map(|name| name.string(p.arena));
        let mut is_dropped = false;
        if let Some(define) = name.and_then(|name| p.find_dot_define(expr, name, used_as)) {
            let DefineData { expr: value, flags } = &define.data;
            if let Some(value) = value
                && p.substitute_define(e, &define.parts, value, *flags, used_as)
            {
                return ExprOut {
                    substituted: Substituted::PropertyAccess,
                    ..Default::default()
                };
            }
            is_dropped = flags.contains(DefineFlags::METHOD_CALLS_MUST_BE_REPLACED_WITH_UNDEFINED);
        }

        let mut out = p.visit_expr_out(
            &mut e_.target,
            match used_as {
                UsedAs::DeleteTarget => UsedAs::Value,
                _ => UsedAs::Object,
            },
        );
        if out.dropped_calls != DroppedCalls::None && matches!(name, Some(b"bind")) {
            out = p.bind_dropped_function(&mut e_.target, used_as);
        }
        out.dropped_calls = match name {
            _ if is_dropped => DroppedCalls::All,
            Some(name) => out.dropped_calls.of_property(name),
            // "console[Symbol.asyncIterator]()" reads stdin. That key is a known global.
            None if out.dropped_calls == DroppedCalls::All
                && (p.find_dot_define(e_.index, b"asyncIterator", UsedAs::Value)).is_some() =>
            {
                DroppedCalls::None
            }
            None => out.dropped_calls.of_computed_property(&e_.index),
        };
        let link = &mut *e_;
        end_substituted_optional_chain(&mut link.optional_chain, &link.target, &mut out);
        if p.define.allows_missing_import_meta_env {
            allow_missing_import_meta_env(&mut link.optional_chain, &link.target, used_as);
        }
        match e_.index.data {
            Data::EPrivateIdentifier(mut private) => {
                let name = p.load_name_from_ref(private.ref_);
                let result = p.find_symbol(e_.index.loc, name);
                private.ref_ = result.r#ref;

                // Unlike regular identifiers, there are no unbound private identifiers
                let kind: js_ast::symbol::Kind =
                    p.symbols[result.r#ref.inner_index() as usize].kind;
                if !Symbol::is_kind_private(kind) {
                    let r = bun_ast::Range {
                        loc: e_.index.loc,
                        len: i32::try_from(name.len()).expect("int cast"),
                    };
                    p.log().add_range_error_fmt(
                        Some(p.source),
                        r,
                        format_args!(
                            "Private name \"{}\" must be declared in an enclosing class",
                            BStr::new(name)
                        ),
                    );
                } else if p.warns_about_weird_code() {
                    if used_as.is_assigned()
                        && (kind == js_ast::symbol::Kind::PrivateMethod
                            || kind == js_ast::symbol::Kind::PrivateStaticMethod)
                    {
                        let r = bun_ast::Range {
                            loc: e_.index.loc,
                            len: i32::try_from(name.len()).expect("int cast"),
                        };
                        p.log().add_range_warning_fmt(
                            Some(p.source),
                            r,
                            format_args!(
                                "Writing to read-only method \"{}\" will throw",
                                BStr::new(name)
                            ),
                        );
                    } else if used_as.is_assigned()
                        && (kind == js_ast::symbol::Kind::PrivateGet
                            || kind == js_ast::symbol::Kind::PrivateStaticGet)
                    {
                        let r = bun_ast::Range {
                            loc: e_.index.loc,
                            len: i32::try_from(name.len()).expect("int cast"),
                        };
                        p.log().add_range_warning_fmt(
                            Some(p.source),
                            r,
                            format_args!(
                                "Writing to getter-only property \"{}\" will throw",
                                BStr::new(name)
                            ),
                        );
                    } else if used_as != UsedAs::AssignTarget
                        && (kind == js_ast::symbol::Kind::PrivateSet
                            || kind == js_ast::symbol::Kind::PrivateStaticSet)
                    {
                        let r = bun_ast::Range {
                            loc: e_.index.loc,
                            len: i32::try_from(name.len()).expect("int cast"),
                        };
                        p.log().add_range_warning_fmt(
                            Some(p.source),
                            r,
                            format_args!(
                                "Reading from setter-only property \"{}\" will throw",
                                BStr::new(name)
                            ),
                        );
                    }
                }

                e_.index = Expr {
                    data: Data::EPrivateIdentifier(private),
                    loc: e_.index.loc,
                };
            }
            _ => {
                p.visit_expr(&mut e_.index);

                let unwrapped = e_.index.unwrap_inlined();
                if let Some(mut s) = unwrapped.data.e_string() {
                    if !s.is_utf16() {
                        // A folded `"a" + "b"` is a rope whose `data` is only "a".
                        s.resolve_rope_if_needed(p.arena);

                        // "a['b' + '']" => "a.b"
                        // "enum A { B = 'b' }; a[A.B]" => "a.b"
                        if p.options.features.minify_syntax
                            && !p.options.features.is_library
                            && s.is_identifier(p.arena)
                        {
                            // Unlike esbuild, the linker binds such a use to the export, and a call would lose its "this"
                            let is_import_property_use = e_.optional_chain.is_none()
                                && !used_as.is_callee()
                                && p.record_import_property_use(
                                    &e_.target,
                                    s.data.slice(),
                                    used_as,
                                );
                            let dot = p.new_expr(
                                E::Dot {
                                    name: s.data,
                                    name_loc: unwrapped.loc,
                                    is_import_property_use,
                                    target: e_.target,
                                    optional_chain: e_.optional_chain,
                                    ..Default::default()
                                },
                                expr.loc,
                            );

                            // don't call visit_expr on `dot` because we've already visited `target` above!
                            *e = dot;
                            if e_.optional_chain.is_some() && p.should_mangle() {
                                *e = p.fold_optional_chain(e_.target).unwrap_or(dot);
                            }
                            return out;
                        }

                        // Handle property rewrites to ensure things
                        // like .e_import_identifier tracking works
                        // Reminder that this can only be done after
                        // `target` is visited.
                        if e_.optional_chain.is_none() {
                            if let Some(rewrite) = p.maybe_rewrite_property_access(
                                expr.loc,
                                e_.target,
                                s.data.slice(),
                                unwrapped.loc,
                                used_as,
                                &mut out,
                            ) {
                                *e = rewrite;
                                if let Data::EImportIdentifier(id) = &mut e.data {
                                    id.set_prefer_quoted_key(!p.options.features.minify_syntax);
                                }
                                return out;
                            }
                            e_.is_import_property_use =
                                p.record_import_property_use(&e_.target, s.data.slice(), used_as);
                        }
                    }
                }
            }
        }

        if p.should_mangle() {
            p.mangle_index(&mut e_);
            if e_.optional_chain.is_some()
                && let Some(folded) = p.fold_optional_chain(e_.target)
            {
                *e = folded;
                return out;
            }
        }

        // `[x][0] = v`, `delete [x][0]` and `[x][0]()` use the temporary.
        if p.options.features.minify_syntax
            && !used_as.is_assigned_or_deleted()
            && let Some(item) = p.fold_index_of_literal(expr.loc, &e_)
            && (!used_as.is_callee()
                || used_as == UsedAs::CallTarget && p.is_resolved_when_called(&item))
        {
            *e = item;
            return out;
        }

        // Create an error for assigning to an import namespace when bundling. Even
        // though this is a run-time error, we make it a compile-time error when
        // bundling because scope hoisting means these will no longer be run-time
        // errors.
        if p.options.bundle
            && used_as.is_assigned_or_deleted()
            && let Data::EIdentifier(id) = &e_.target.data
            && p.symbols[id.ref_.inner_index() as usize].kind == js_ast::symbol::Kind::Import
        {
            let r = js_lexer::range_of_identifier(p.source, e_.target.loc);
            p.log().add_range_error_fmt(
                Some(p.source),
                r,
                format_args!(
                    "Cannot assign to property on import \"{}\"",
                    BStr::new(p.symbols[id.ref_.inner_index() as usize].original_name)
                ),
            );
        }

        // `e_` is `StoreRef<E::Index>` — mutations above wrote through
        // DerefMut into the same arena slot `expr.data` already points at,
        // so `*e` is already up to date.
        out
    }

    pub(super) fn fold_index_of_literal(
        &mut self,
        loc: bun_ast::Loc,
        e: &E::Index,
    ) -> Option<Expr> {
        let number = e.index.unwrap_inlined().data.as_e_number()?.value();
        let index = (number >= 0.0 && number % 1.0 == 0.0).then_some(number as usize)?;
        let target = e.target.unwrap_inlined();

        // "foo"[2] -> "o"
        if let Some(string) = target.data.as_e_string().filter(|it| !it.is_utf16()) {
            let unit = string.code_unit_at(index).filter(|&unit| unit < 0x80)?;
            let text = self.arena.alloc_slice_copy(&[unit as u8]);
            return Some(self.new_expr(E::String::init(text), loc));
        }

        // [x][0] -> x
        // ['a', 'b', 'c'][1] -> 'b'
        let array = target.data.as_e_array()?;
        let item = *array.items.get(index)?;
        if array.items.len() > 1
            && ((array.items.iter()).any(|item| matches!(item.data, Data::ESpread(_)))
                || !(array.items.iter().enumerate())
                    .all(|(i, item)| i == index || self.can_skip_evaluating(item)))
        {
            return None;
        }
        // "[null]?.[0].a" throws, and would look like a chain that was cut short
        if e.optional_chain.is_some()
            && (item.is_missing()
                || SideEffects::to_null_or_undefined(self, &item.data)
                    .is_some_and(|known| known.value))
        {
            return None;
        }
        // ['a', , 'c'][1] -> undefined
        if item.is_missing() {
            return Some(self.new_expr(E::Undefined {}, item.loc));
        }
        item.can_be_inlined_from_property_access().then_some(item)
    }

    fn e_unary(p: &mut Self, e: &mut Expr) {
        let expr = *e;
        let mut e_ = expr.data.e_unary().expect("infallible: variant checked");
        match e_.op {
            Op::UnTypeof => {
                let id_before = matches!(e_.value.data, Data::EIdentifier(..));
                p.visit_expr(&mut e_.value);
                p.fold_commonjs_check_in_esm(&mut e_.value);
                let id_after = matches!(e_.value.data, Data::EIdentifier(..));
                p.ignore_namespace_local_test_use(&e_.value);

                // The expression "typeof (0, x)" must not become "typeof x" if "x"
                // is unbound because that could suppress a ReferenceError from "x"
                if !id_before
                    && id_after
                    && p.symbols[e_
                        .value
                        .data
                        .e_identifier()
                        .expect("infallible: variant checked")
                        .ref_
                        .inner_index() as usize]
                        .kind
                        == js_ast::symbol::Kind::Unbound
                {
                    e_.value = Expr {
                        loc: e_.value.loc,
                        data: prefill::data::ZERO,
                    }
                    .join_with_comma(e_.value);
                }
            }
            Op::UnDelete => {
                let was_identifier = matches!(e_.value.data, Data::EIdentifier(_));
                p.visit_expr_as(&mut e_.value, UsedAs::DeleteTarget);

                // A member of a namespace has become a property access
                if was_identifier && !matches!(e_.value.data, Data::EDot(_)) {
                    p.mark_feature_if_still_strict(
                        StrictModeFeature::DeleteBareName,
                        js_lexer::range_of_identifier(p.source, e_.value.loc),
                        b"",
                    );

                    // "delete a" is a SyntaxError in an ES module, and in a bundle that starts with the
                    // "use strict" of another file. It is false for a declared variable.
                    if let Data::EIdentifier(id) = e_.value.data
                        && p.options.bundle
                        && !id.must_keep_due_to_with_stmt()
                        && p.symbols[id.ref_.inner_index() as usize].kind
                            != js_ast::symbol::Kind::Unbound
                        // A later sloppy "eval" can declare a variable that shadows it
                        && (p.is_strict_mode_output_format() || !p.reassignments.calls_eval)
                    {
                        p.ignore_usage(id.ref_);
                        *e = p.new_expr(E::Boolean { value: false }, expr.loc);
                        return;
                    }
                }
            }
            _ => {
                let value_used_as = Op::unary_assign_target(e_.op).into();
                p.visit_expr_as(&mut e_.value, value_used_as);
                if e_.op == Op::UnNot {
                    p.ignore_namespace_local_test_use(&e_.value);
                }
            }
        }

        if let Some(folded) = p.fold_visited_unary(expr.loc, &mut e_) {
            *e = folded;
        }
    }

    pub(super) fn fold_visited_unary(
        &mut self,
        loc: bun_ast::Loc,
        e: &mut E::Unary,
    ) -> Option<Expr> {
        let minify_syntax = self.options.features.minify_syntax;
        match e.op {
            Op::UnTypeof => {
                let name = match e.value.data {
                    Data::ERequireCallTarget => {
                        self.ignore_usage_of_runtime_require();
                        b"function"
                    }
                    _ => SideEffects::typeof_(&e.value.data)?,
                };
                return Some(self.new_expr(E::String::init(name), loc));
            }
            Op::UnNot => {
                if minify_syntax {
                    e.value = SideEffects::simplify_boolean(self, e.value);
                }

                if let Some(known) = SideEffects::to_boolean(self, &e.value.data)
                    && (!known.could_have_side_effects || self.can_skip_evaluating(&e.value))
                {
                    let value = !known.value;
                    return Some(self.new_expr(E::Boolean { value }, loc));
                }

                if minify_syntax {
                    if let Data::EImportMetaMain(main) = &mut e.value.data {
                        main.inverted = !main.inverted;
                        return Some(e.value);
                    }

                    // "!(a, b)" => "a, !b". In place, unlike in esbuild: a copy for each "!" of "!(a, !(b, c))" is quadratic.
                    let comma_of = |it: Expr| it.data.e_binary().filter(|it| it.op == Op::BinComma);
                    let commas = core::iter::successors(comma_of(e.value), |it| comma_of(it.right));
                    if let Some(mut last) = commas.last() {
                        last.right = last.right.not();
                        return Some(e.value);
                    }
                    return e.value.maybe_simplify_not();
                }
            }
            Op::UnCpl => {
                if self.should_fold_typescript_constant_expressions
                    && let Some(value) = SideEffects::to_number(&e.value.data)
                {
                    let value = f64::from(!js_ast::known_value::to_int32(value));
                    return Some(self.new_expr(E::Number::new(value), loc));
                }
            }
            Op::UnVoid => {
                if self.can_skip_evaluating(&e.value) {
                    return Some(Expr::init(E::Undefined {}, e.value.loc));
                }
            }
            Op::UnPos => {
                if let Some(num) = SideEffects::to_number(&e.value.data) {
                    return Some(self.new_expr(E::Number::new(num), loc));
                }
            }
            Op::UnNeg => {
                if let Some(num) = SideEffects::to_number(&e.value.data) {
                    return Some(self.new_expr(E::Number::new(-num), loc));
                }
            }
            _ => return None,
        }

        // "-(a, b)" => "a, -b"
        let (left, value) =
            simplify::operands_of(e.value, Op::BinComma).filter(|_| minify_syntax)?;
        Some(left.join_with_comma(self.new_expr(E::Unary { value, ..*e }, value.loc)))
    }

    fn e_dot(p: &mut Self, e: &mut Expr, used_as: UsedAs) -> ExprOut {
        let expr = *e;
        let mut e_ = expr.data.e_dot().expect("infallible: variant checked");
        js_ast::prefetch_after(&raw const *e_);

        // Check both user-specified defines and known globals
        let mut is_dropped = false;
        if let Some(define) = p.find_dot_define(expr, &e_.name, used_as) {
            let DefineData { expr: value, flags } = &define.data;
            if let Some(value) = value
                && p.substitute_define(e, &define.parts, value, *flags, used_as)
            {
                return ExprOut {
                    substituted: Substituted::PropertyAccess,
                    ..Default::default()
                };
            }

            // Copy the side effect flags over in case this expression is unused
            e_.can_be_removed_if_unused |= flags.contains(DefineFlags::CAN_BE_REMOVED_IF_UNUSED);
            if flags.contains(DefineFlags::CALL_CAN_BE_UNWRAPPED_IF_TO_STRING_SAFE)
                && e_.optional_chain.is_none()
                && !p.options.ignore_dce_annotations
            {
                e_.call_can_be_unwrapped_if_unused = E::CallUnwrap::IfUnusedAndToStringSafe;
            }
            is_dropped = flags.contains(DefineFlags::METHOD_CALLS_MUST_BE_REPLACED_WITH_UNDEFINED);
        }

        // Track ".then().catch()" chains
        if used_as == UsedAs::CallTarget
            && matches!(p.then_catch_chain.next_target, Data::EDot(nt) if core::ptr::eq(&raw const *e_, &raw const *nt))
        {
            if e_.name == b"catch" {
                p.then_catch_chain = ThenCatchChain {
                    next_target: e_.target.data,
                    has_catch: true,
                    has_multiple_args: false,
                };
            } else if e_.name == b"then" {
                p.then_catch_chain = ThenCatchChain {
                    next_target: e_.target.data,
                    has_catch: p.then_catch_chain.has_catch || p.then_catch_chain.has_multiple_args,
                    has_multiple_args: false,
                };
            } else if e_.name == b"finally" {
                p.then_catch_chain = ThenCatchChain {
                    next_target: e_.target.data,
                    has_catch: p.then_catch_chain.has_catch,
                    has_multiple_args: false,
                };
            }
        }

        let mut out = p.visit_expr_out(
            &mut e_.target,
            match used_as {
                UsedAs::DeleteTarget => UsedAs::Value,
                _ => UsedAs::Object,
            },
        );
        if out.dropped_calls != DroppedCalls::None && e_.name == b"bind" {
            out = p.bind_dropped_function(&mut e_.target, used_as);
        }
        out.dropped_calls = match is_dropped {
            true => DroppedCalls::All,
            false => out.dropped_calls.of_property(&e_.name),
        };
        let link = &mut *e_;
        end_substituted_optional_chain(&mut link.optional_chain, &link.target, &mut out);
        if p.define.allows_missing_import_meta_env {
            allow_missing_import_meta_env(&mut link.optional_chain, &link.target, used_as);
        }

        // 'require.resolve' -> .e_require_resolve_call_target
        if matches!(e_.target.data, Data::ERequireCallTarget) && e_.name == b"resolve" {
            // we do not need to call p.recordUsageOfRuntimeRequire(); because `require`
            // was not a call target. even if the call target is `require.resolve`, it should be set.
            *e = Expr {
                data: Data::ERequireResolveCallTarget,
                loc: expr.loc,
            };
            return out;
        }

        // `ns?.foo` on an import()/require() namespace local reads `foo`.
        if e_.optional_chain == Some(js_ast::OptionalChain::Start)
            && let Data::EIdentifier(id) = e_.target.data
            && p.dynamic_import_namespace_locals.contains_key(&id.ref_)
            && !used_as.is_assigned_or_deleted()
        {
            if let Some(map) = p.import_items_for_namespace.get_mut(&id.ref_) {
                map.put(
                    e_.name.slice(),
                    js_ast::LocRef {
                        loc: e_.name_loc,
                        ref_: js_ast::Ref::NONE,
                    },
                );
                p.note_tracked_namespace_use(id.ref_);
            }
        }

        if e_.optional_chain.is_none() {
            if let Some(_expr) = p.maybe_rewrite_property_access(
                expr.loc,
                e_.target,
                e_.name.slice(),
                e_.name_loc,
                used_as,
                &mut out,
            ) {
                *e = _expr;
                return out;
            }
            e_.is_import_property_use =
                p.record_import_property_use(&e_.target, e_.name.slice(), used_as);

            if Self::ALLOW_MACROS {
                if !p.options.features.is_macro_runtime {
                    if p.macro_call_count > 0
                        && let Data::EObject(object) = e_.target.data
                        && object.was_originally_macro
                    {
                        if let Some(obj) = e_.target.get(&e_.name) {
                            *e = obj;
                            return out;
                        }
                    }
                }
            }
        } else if p.should_mangle()
            && let Some(folded) = p.fold_optional_chain(e_.target)
        {
            *e = folded;
        }
        out
    }

    fn e_if(p: &mut Self, e: &mut Expr) {
        let mut e_ = e.data.e_if().expect("infallible: variant checked");

        // See `Define::insert_in_specifiers`
        let is_path = core::mem::take(&mut p.is_choice_of_path);
        p.uses_specifier_defines &= !is_path;
        let prev_in_branch = p.in_branch_condition;
        p.in_branch_condition = true;
        p.visit_expr(&mut e_.test);
        p.in_branch_condition = prev_in_branch;
        p.uses_specifier_defines |= is_path;
        p.ignore_namespace_local_test_use(&e_.test);

        e_.test = SideEffects::simplify_boolean(p, e_.test);

        let Some(side_effects) = SideEffects::to_boolean(p, &e_.test.data) else {
            p.visit_branch(&mut e_.yes, is_path);
            p.visit_branch(&mut e_.no, is_path);
            if p.should_mangle() {
                let mangled = simplify::mangle_if_expr(p, e.loc, e_.test, e_.yes, e_.no);
                if !mangled.can_be_const_value() || p.may_uncover_constants() {
                    *e = mangled;
                }
            }
            return;
        };

        // Mark the control flow as dead if the branch is never taken
        if side_effects.value {
            // "true ? live : dead"
            p.visit_branch(&mut e_.yes, is_path);
            let was_dead = p.enter_dead_branch();
            p.visit_branch(&mut e_.no, is_path);
            (p.is_control_flow_dead, p.is_in_dead_clause) = was_dead;

            if side_effects.could_have_side_effects {
                *e = SideEffects::simplify_unused_expr(p, e_.test)
                    .unwrap_or_else(|| p.new_expr(E::Missing {}, e_.test.loc))
                    .join_with_comma(e_.yes);
                return;
            }

            *e = e_.yes;
        } else {
            // "false ? dead : live"
            let was_dead = p.enter_dead_branch();
            p.visit_branch(&mut e_.yes, is_path);
            (p.is_control_flow_dead, p.is_in_dead_clause) = was_dead;
            p.visit_branch(&mut e_.no, is_path);

            // "(a, false) ? b : c" => "a, c"
            if side_effects.could_have_side_effects {
                *e = SideEffects::simplify_unused_expr(p, e_.test)
                    .unwrap_or_else(|| p.new_expr(E::Missing {}, e_.test.loc))
                    .join_with_comma(e_.no);
                return;
            }

            *e = e_.no;
        }
    }

    #[inline(never)] // PERF(port:frame): see e_jsx_element.
    fn e_array(p: &mut Self, e: &mut Expr, used_as: UsedAs) {
        let mut e_ = e.data.e_array().expect("infallible: variant checked");
        if used_as.is_assigned() {
            p.maybe_comma_spread_error(e_.comma_after_spread);
        }
        let items = e_.items.slice_mut();
        let mut has_spread_to_inline = false;
        for item in items {
            match &mut item.data {
                Data::EMissing(..) => {}
                Data::ESpread(spread) => {
                    p.visit_expr_as(&mut spread.value, used_as.of_item());
                    has_spread_to_inline |= matches!(spread.value.data, Data::EArray(array) if !array.items.is_empty() || p.should_mangle());
                }
                Data::EBinary(e2) => {
                    if used_as.is_assigned() && e2.op == Op::BinAssign {
                        let written_target = e2.left;
                        p.visit_expr_as(&mut e2.left, UsedAs::AssignTarget);
                        p.visit_value_of_target(&written_target, &mut e2.right);
                    } else {
                        p.visit_expr_as(item, used_as.of_item());
                    }
                }
                _ => {
                    p.visit_expr_as(item, used_as.of_item());
                }
            }
        }

        // "[1, ...[2, 3], 4]" => "[1, 2, 3, 4]"
        if p.options.features.minify_syntax && has_spread_to_inline && !used_as.is_assigned() {
            if let Some(items) = simplify::inline_spreads_of_array_literals(&e_.items) {
                e_.items = items;
            }
        }
    }

    #[inline(never)] // PERF(port:frame): see e_jsx_element.
    fn e_object(p: &mut Self, e: &mut Expr, used_as: UsedAs) {
        let mut e_ = e.data.e_object().expect("infallible: variant checked");
        if used_as.is_assigned() {
            p.maybe_comma_spread_error(e_.comma_after_spread);
        }

        let mut has_spread = false;
        let mut has_proto = false;
        for property in e_.properties.slice_mut() {
            if property.kind != G::PropertyKind::Spread {
                p.visit_expr(
                    property
                        .key
                        .as_mut()
                        .unwrap_or_else(|| panic!("Expected property key")),
                );
                let key = property.key.expect("infallible: prop has key");
                // Forbid duplicate "__proto__" properties according to the specification
                if !property.flags.contains(Flags::Property::IsComputed)
                    && !property.flags.contains(Flags::Property::WasShorthand)
                    && !property.flags.contains(Flags::Property::IsMethod)
                    && !used_as.is_assigned()
                    && let Data::EString(key_str) = key.data
                    && key_str.eql_comptime(b"__proto__")
                {
                    if has_proto {
                        let r = js_lexer::range_of_identifier(p.source, key.loc);
                        p.log().add_range_error(
                            Some(p.source),
                            r,
                            b"Cannot specify the \"__proto__\" property more than once per object",
                        );
                    }
                    has_proto = true;
                }
            } else {
                has_spread = true;
            }

            // Extract the initializer for expressions like "({ a: b = c } = d)"
            if used_as.is_assigned()
                && property.initializer.is_none()
                && let Some(value) = property.value
            {
                if let Data::EBinary(bin) = &value.data {
                    if bin.op == Op::BinAssign {
                        property.initializer = Some(bin.right);
                        property.value = Some(bin.left);
                    }
                }
            }

            if let Some(value) = &mut property.value {
                let written = *value;
                p.propagate_name_of_key(property.key, value);
                p.visit_expr_as(value, used_as.of_item());
                if property.kind == G::PropertyKind::Normal {
                    p.keep_unnamed(written, value);
                }
            }

            if let Some(initializer) = &mut property.initializer {
                match &property.value {
                    Some(target) => p.visit_value_of_target(target, initializer),
                    None => p.visit_expr(initializer),
                }
            }
        }

        if p.should_mangle() {
            p.mangle_object(&mut e_, has_spread && !used_as.is_assigned());
        }
    }
    #[inline(never)] // PERF(port:frame): see e_jsx_element.
    fn e_import(p: &mut Self, e: &mut Expr) {
        let mut e_ = e.data.e_import().expect("infallible: variant checked");
        // We want to forcefully fold constants inside of imports
        // even when minification is disabled, so that if we have an
        // import based on a string template, it does not cause a
        // bundle error. This is especially relevant for bundling NAPI
        // modules with 'bun build --compile':
        //
        // const binding = await import(`./${process.platform}-${process.arch}.node`);
        //
        // Restored manually before each return.
        let prev_should_fold_typescript_constant_expressions = true;
        p.should_fold_typescript_constant_expressions = true;

        p.visit_specifier(&mut e_.expr);
        p.visit_expr(&mut e_.options);

        // Import transposition is able to duplicate the options structure, so
        // only perform it if the expression is side effect free.
        //
        // TODO: make this more like esbuild by emitting warnings that explain
        // why this import was not analyzed. (see esbuild 'unsupported-dynamic-import')
        if p.expr_can_be_removed_if_unused(&e_.options) {
            let consumer = match (p.then_catch_chain.next_target, p.await_target) {
                (Data::EImport(nt), _)
                    if p.then_catch_chain.has_catch
                        && core::ptr::eq(&raw const *e_, &raw const *nt) =>
                {
                    Consumer::CatchChain
                }
                (_, Some(Data::EImport(at))) if core::ptr::eq(&raw const *e_, &raw const *at) => {
                    Consumer::Await
                }
                _ => Consumer::Other,
            };
            let state = TransposeState {
                consumer,
                import_options: e_.options,
                import_phase: e_.phase_without_record().unwrap_or_default(),
                loc: e.loc,
                ..Default::default()
            };

            p.should_fold_typescript_constant_expressions =
                prev_should_fold_typescript_constant_expressions;
            if let Some(transposed) = p.maybe_transpose_if_import(e_.expr, &state) {
                *e = transposed;
            }
            return;
        }
        // The call is not transposed, so it stays without an import record.
        p.reject_phase_import_without_record_in_dev_server(
            e_.phase_without_record().unwrap_or_default(),
            e.loc,
        );
        if e_.phase_without_record() == Some(bun_ast::ImportPhase::Source)
            && let Some(call) = p.lower_source_import_without_record(e_.expr, e_.options, e.loc)
        {
            *e = call;
        }
        p.should_fold_typescript_constant_expressions =
            prev_should_fold_typescript_constant_expressions;
    }

    /// Minifying must not change what gets bundled: "(a, b) ? 'x' : 'y'" is two paths, and "String('x')" is none.
    #[inline(never)]
    fn visit_specifier(&mut self, specifier: &mut Expr) {
        let restructure = core::mem::take(&mut self.options.features.minify_restructure);
        let was_in_specifier = core::mem::replace(&mut self.is_in_specifier, true);
        let used_specifier_defines = core::mem::replace(
            &mut self.uses_specifier_defines,
            self.define.has_specifier_defines,
        );
        self.visit_branch(specifier, self.uses_specifier_defines);
        self.uses_specifier_defines = used_specifier_defines;
        self.is_in_specifier = was_in_specifier;
        self.options.features.minify_restructure = restructure;
    }

    #[inline]
    fn visit_branch(&mut self, branch: &mut Expr, is_path: bool) {
        self.is_choice_of_path = is_path && matches!(branch.data, Data::EIf(_));
        self.visit_expr(branch);
    }

    fn e_call(p: &mut Self, e: &mut Expr, used_as: UsedAs) {
        let expr = *e;
        let mut e_ = expr.data.e_call().expect("infallible: variant checked");
        js_ast::prefetch_after(&raw const *e_);
        js_ast::prefetch_after(e_.args.as_ptr());
        let mut import_meta_glob = None;
        if p.has_import_meta && p.is_import_meta_glob_call(&e_) {
            match p.is_control_flow_dead {
                // Dead code can be printed, and `import.meta` is a syntax error in a script.
                true => e_.target.data = Data::ENull(E::Null {}),
                false => import_meta_glob = Some(p.read_import_meta_glob_call(&e_, expr.loc)),
            }
        }

        p.then_catch_chain = ThenCatchChain {
            next_target: e_.target.data,
            has_multiple_args: e_.args.len_u32() >= 2,
            has_catch: matches!(
                p.then_catch_chain.next_target,
                Data::ECall(nt) if core::ptr::eq(&raw const *e_, &raw const *nt)
            ) && p.then_catch_chain.has_catch,
        };

        if p.options.features.lists_loads {
            p.while_loading.called = function_called_in_place(&e_).map(|it| it.0);
        }

        let target_was_identifier_before_visit = matches!(e_.target.data, Data::EIdentifier(..));
        // "var module = module || {}" is for a file that also runs where `module.require` does not exist.
        // It can check for that, so a path that is not found is left to run time.
        let was_aliased_require =
            p.options.bundle && p.is_module_initialized && !target_was_identifier_before_visit;
        let call = &mut *e_;
        let mut target_out = p.visit_callee(&mut call.target, &mut call.kind, UsedAs::CallTarget);
        end_substituted_optional_chain(&mut call.optional_chain, &call.target, &mut target_out);

        // Copy the call side effect flag over if this is a known target
        // copy the small inline payloads out first so the `match &e_.target.data`
        // borrow doesn't overlap the `e_.can_be_unwrapped_if_unused = …` write below.
        match e_.target.data {
            Data::EIdentifier(ident) => {
                if ident.call_can_be_unwrapped_if_unused()
                    && e_.can_be_unwrapped_if_unused == E::CallUnwrap::Never
                {
                    e_.can_be_unwrapped_if_unused = E::CallUnwrap::IfUnused;
                }

                // Detect if this is a direct eval. Note that "(1 ? eval : 0)(x)" will
                // become "eval(x)" after we visit the target due to dead code elimination,
                // but that doesn't mean it should become a direct eval.
                //
                // Note that "eval?.(x)" is considered an indirect eval. There was debate
                // about this after everyone implemented it as a direct eval, but the
                // language committee said it was indirect and everyone had to change it:
                // https://github.com/tc39/ecma262/issues/2062.
                if e_.optional_chain.is_none()
                    && target_was_identifier_before_visit
                    && p.symbols[ident.ref_.inner_index() as usize].original_name == b"eval"
                {
                    e_.kind = E::CallKind::DirectEval;

                    // Pessimistically assume that if this looks like a CommonJS module
                    // (e.g. no "export" keywords), a direct call to "eval" means that
                    // code could potentially access "module" or "exports".
                    if p.options.bundle && !p.is_file_considered_to_have_esm_exports {
                        p.record_usage(p.module_ref);
                        p.record_usage(p.exports_ref);
                    }

                    if p.options.bundle {
                        p.scope_contains_direct_eval
                            .resize(p.visit_scope_count as usize, false);
                    }
                    for scope in p.outer_scopes.iter_mut().chain([&mut p.current_scope]) {
                        scope.contains_direct_eval = true;
                        let index = scope.visit_span[0] as usize;
                        if let Some(flag) = p.scope_contains_direct_eval.get_mut(index) {
                            *flag = true;
                        }
                    }

                    // TODO: Log a build note for this like esbuild does
                }
            }
            // Automatically mark immediately-invoked function expressions for eager compilation
            Data::EFunction(mut function) => {
                function.func.flags.insert(Flags::Function::IsParenthesized);
            }
            Data::EDot(dot) => {
                if dot.call_can_be_unwrapped_if_unused != E::CallUnwrap::Never
                    && e_.can_be_unwrapped_if_unused == E::CallUnwrap::Never
                {
                    e_.can_be_unwrapped_if_unused = dot.call_can_be_unwrapped_if_unused;
                }
            }
            Data::ESuper(_) => p.maybe_shim_super_ctor_call(&mut e_.target),
            _ => {}
        }

        // `Promise.all([import("a"), …]).then(([{x}, ns]) => …)`
        'promise_all_then: {
            if !p.options.bundle {
                break 'promise_all_then;
            }
            let Data::EDot(dot) = e_.target.data else {
                break 'promise_all_then;
            };
            if dot.name.slice() != b"then" || dot.optional_chain.is_some() {
                break 'promise_all_then;
            }
            let Data::ECall(inner) = dot.target.data else {
                break 'promise_all_then;
            };
            let Some(items) = p.promise_all_import_items(&inner) else {
                break 'promise_all_then;
            };
            let ([callback] | [callback, _]) = e_.args.slice() else {
                break 'promise_all_then;
            };
            let Data::EArrow(arrow) = callback.data else {
                break 'promise_all_then;
            };
            if arrow.has_rest_arg {
                break 'promise_all_then;
            }
            let fn_args = arrow.args.slice();
            match fn_args.first() {
                None => {
                    for item in items.items.slice() {
                        if let Data::EImport(im) = item.data {
                            if im.namespace_ref.is_valid() {
                                p.note_tracked_namespace_use(im.namespace_ref);
                            }
                        }
                    }
                }
                Some(first) => {
                    if first.default.is_some() {
                        break 'promise_all_then;
                    }
                    let js_ast::binding::Data::BArray(pattern) = first.binding.data else {
                        break 'promise_all_then;
                    };
                    p.track_promise_all_destructure(items, &pattern);
                }
            }
        }

        // `import("str").then(<fn>)` — record which exports the callback
        // observes so the linker can drop the rest. The call is left as written.
        'dyn_import_then: {
            if !p.options.bundle {
                break 'dyn_import_then;
            }
            let Data::EDot(dot) = e_.target.data else {
                break 'dyn_import_then;
            };
            if dot.name.slice() != b"then" {
                break 'dyn_import_then;
            }
            let Data::EImport(im) = dot.target.data else {
                break 'dyn_import_then;
            };
            if !im.namespace_ref.is_valid() {
                break 'dyn_import_then;
            }
            let ([callback] | [callback, _]) = e_.args.slice() else {
                break 'dyn_import_then;
            };
            // Only arrows are safe: a `function(m){…}` body can reach the
            // namespace via `arguments[0]` without ever referencing `m`.
            let Data::EArrow(arrow) = callback.data else {
                break 'dyn_import_then;
            };
            // `(...ns) => …` binds `ns` to `[namespace]`, not the namespace.
            if arrow.has_rest_arg {
                break 'dyn_import_then;
            }
            match arrow.args.slice().first() {
                None => {
                    // `.then(() => …)` — no exports observed.
                    p.note_tracked_namespace_use(im.namespace_ref);
                }
                Some(first_param) => {
                    if first_param.default.is_some() {
                        break 'dyn_import_then;
                    }
                    match first_param.binding.data {
                        js_ast::binding::Data::BObject(obj) => {
                            if p.try_track_dynamic_import_destructure(
                                im.namespace_ref,
                                &[im.import_record_index],
                                obj.properties(),
                                false,
                            )
                            .is_some()
                            {
                                p.note_tracked_namespace_use(im.namespace_ref);
                                p.note_destructured_locals(obj.properties());
                            }
                        }
                        js_ast::binding::Data::BIdentifier(id) => {
                            // The body is visited *after* this block so the
                            // registration is observed there.
                            p.register_dynamic_import_namespace_local(
                                id.r#ref,
                                first_param.binding.loc,
                                im.import_record_index,
                            );
                            p.note_tracked_namespace_use(im.namespace_ref);
                        }
                        _ => {}
                    }
                }
            }
        }

        let macro_ref = p.macro_ref_of(&e_.target);
        let is_macro_ref = macro_ref.is_some();

        {
            let old_ce = p.options.ignore_dce_annotations;
            // Restored manually below.
            let old_should_fold_typescript_constant_expressions =
                p.should_fold_typescript_constant_expressions;
            let was_dead = (p.is_control_flow_dead, p.is_in_dead_clause);

            // We want to forcefully fold constants inside of
            // certain calls even when minification is disabled, so
            // that if we have an import based on a string template,
            // it does not cause a bundle error. This is relevant for
            // macros, as they require constant known values, but also
            // for `require` and `require.resolve`, as they go through
            // the module resolver.
            if is_macro_ref
                || matches!(e_.target.data, Data::ERequireCallTarget)
                || matches!(e_.target.data, Data::ERequireResolveCallTarget)
            {
                p.options.ignore_dce_annotations = true;
                p.should_fold_typescript_constant_expressions = true;
            }

            // When a value is targeted by `--drop`, it will be removed.
            // The HMR APIs in `import.meta.hot` are implicitly dropped when HMR is disabled.
            let mut method_call_should_be_replaced_with_undefined =
                target_out.dropped_calls != DroppedCalls::None;
            if method_call_should_be_replaced_with_undefined {
                match &e_.target.data {
                    // If we're removing this call, don't count any arguments as symbol uses
                    Data::EIndex(..) | Data::EDot(..) | Data::EIdentifier(..) => {
                        p.enter_dead_branch();
                    }
                    // Special case from `import.meta.hot.*` functions.
                    Data::EUndefined(..) => {
                        p.enter_dead_branch();
                    }
                    _ => {
                        method_call_should_be_replaced_with_undefined = false;
                    }
                }
            }

            let visited_args = if matches!(
                e_.target.data,
                Data::ERequireCallTarget | Data::ERequireResolveCallTarget
            ) && let [specifier] = e_.args.slice_mut()
            {
                p.visit_specifier(specifier);
                1
            } else {
                usize::from(
                    p.options.features.test_role.injects_globals()
                        && p.visit_import_in_mock_path(&mut e_),
                )
            };
            let mut arg_used_as = if p.has_import_meta && is_object_keys_call(&p.symbols, &e_) {
                UsedAs::ObjectKeysArgument
            } else {
                UsedAs::Value
            };
            // Upstream only checks a function's immediate parent call, so the `fn` in `memo(forwardRef(fn))` counts too.
            if p.react_compiler.is_some() && p.react_compiler_candidate_expr(&expr) == Some(true) {
                p.react_compiler_in_react_hoc = true;
            }
            let was_in_macro_args = p.is_in_macro_args;
            p.is_in_macro_args |= is_macro_ref;
            for arg in &mut e_.args.slice_mut()[visited_args..] {
                p.visit_expr_as(arg, arg_used_as);
                arg_used_as = UsedAs::Value;
                p.react_compiler_candidate_name = None;
                p.react_compiler_in_react_hoc = false;
            }

            // Restore saved state.
            p.is_in_macro_args = was_in_macro_args;
            p.options.ignore_dce_annotations = old_ce;
            p.should_fold_typescript_constant_expressions =
                old_should_fold_typescript_constant_expressions;

            if method_call_should_be_replaced_with_undefined {
                (p.is_control_flow_dead, p.is_in_dead_clause) = was_dead;
                *e = Expr {
                    data: Data::EUndefined(E::Undefined {}),
                    loc: expr.loc,
                };
                return;
            }
        }

        if p.infers_pure_calls()
            && e_.can_be_unwrapped_if_unused == E::CallUnwrap::Never
            && !p.may_be_feature_test()
            && p.is_known_pure_call(&e_)
            && !p.returns_result_of_script(&e_)
        {
            p.part_has_inferred_pure_call |= !p.is_control_flow_dead;
            e_.can_be_unwrapped_if_unused = E::CallUnwrap::IfUnused;
        }

        if let Some(arguments) = import_meta_glob {
            p.expand_import_meta_glob(e, arguments, used_as == UsedAs::ObjectKeysArgument);
            return;
        }

        // Handle `feature("FLAG_NAME")` calls from `import { feature } from "bun:bundle"`
        // Check if the bundler_feature_flag_ref is set before calling the function
        // to avoid stack memory usage from copying values back and forth.
        if p.bundler_feature_flag_ref.is_valid() {
            if let Some(result) = Self::maybe_replace_bundler_feature_call(p, &mut *e_, expr.loc) {
                *e = result;
                return;
            }
        }

        if matches!(e_.target.data, Data::ERequireCallTarget) {
            e_.can_be_unwrapped_if_unused = E::CallUnwrap::Never;

            // Heuristic: omit warnings inside try/catch blocks because presumably
            // the try/catch statement is there to handle the potential run-time
            // error from the unbundled require() call failing.
            if e_.args.len_u32() == 1 {
                let first = e_.args.slice()[0];
                let state = TransposeState {
                    consumer: match first.data {
                        Data::EString(..) if used_as.is_initializer() => Consumer::Declaration,
                        _ => Consumer::Other,
                    },
                    was_aliased_require,
                    loc: expr.loc,
                    ..Default::default()
                };
                match &first.data {
                    Data::EString(..) => {
                        // require(FOO) => require(FOO)
                        *e = p.transpose_require(first, &state);
                        return;
                    }
                    Data::EIf(..) => {
                        // require(FOO  ? '123' : '456') => FOO ? require('123') : require('456')
                        // This makes static analysis later easier
                        if let Some(transposed) = p.maybe_transpose_if_require(first, &state) {
                            *e = transposed;
                        }
                        return;
                    }
                    _ => {}
                }
            }

            // Ignore calls to require() if the control flow is provably
            // dead here. We don't want to spend time scanning the required files
            // if they will never be used.
            if p.is_control_flow_dead {
                *e = p.new_expr(E::Null {}, expr.loc);
                return;
            }

            if p.options.warn_about_unbundled_modules {
                let r = js_lexer::range_of_identifier(p.source, e_.target.loc);
                p.log()
                    .add_range_debug(
                        Some(p.source),
                        r,
                        b"This call to \"require\" will not be bundled because it has multiple arguments",
                    );
            }

            if e_.args.len_u32() >= 1 {
                p.check_dynamic_specifier(e_.args.slice()[0], e_.target.loc, "require()");
            }

            if p.options.features.allow_runtime {
                p.record_usage_of_runtime_require();
            }

            return;
        } else if matches!(e_.target.data, Data::ERequireResolveCallTarget) {
            // Ignore calls to require.resolve() if the control flow is provably
            // dead here. We don't want to spend time scanning the required files
            // if they will never be used.
            if p.is_control_flow_dead {
                *e = p.new_expr(E::Null {}, expr.loc);
                return;
            }

            if e_.args.len_u32() == 1 {
                let first = e_.args.slice()[0];
                match &first.data {
                    Data::EString(..) => {
                        // require.resolve(FOO) => require.resolve(FOO)
                        // (this will register dependencies)
                        *e = p.transpose_require_resolve_known_string(first, expr.loc);
                        return;
                    }
                    Data::EIf(..) => {
                        // require.resolve(FOO  ? '123' : '456')
                        //  =>
                        // FOO ? require.resolve('123') : require.resolve('456')
                        // This makes static analysis later easier
                        if let Some(transposed) =
                            p.maybe_transpose_if_require_resolve(first, e_.target)
                        {
                            *e = transposed;
                        }
                        return;
                    }
                    _ => {}
                }
            }

            if e_.args.len_u32() >= 1 {
                p.check_dynamic_specifier(e_.args.slice()[0], e_.target.loc, "require.resolve()");
            }

            return;
        } else if let Some(special) = e_.target.data.e_special() {
            match special {
                E::Special::HotAccept => {
                    p.handle_import_meta_hot_accept_call(&mut *e_);
                    // After validating that the import.meta.hot
                    // code is correct, discard the entire
                    // expression in production.
                    if !p.options.features.hot_module_reloading {
                        *e = Expr {
                            data: Data::EUndefined(E::Undefined {}),
                            loc: expr.loc,
                        };
                        return;
                    }
                }
                _ => {}
            }
        }

        if let Some(ref_) = macro_ref
            && let Some(result) = p.expand_macro_call(ref_, expr, e_.target)
        {
            *e = result;
            return;
        }

        // In fast refresh, any function call that looks like a hook (/^use[A-Z]/) is a
        // hook, even if it is not the value of `SExpr` or `SLocal`. It can be anywhere
        // in the function call. This makes sense for some weird situations with `useCallback`,
        // where it is not assigned to a variable.
        //
        // When we see a hook call, we need to hash it, and then mark a flag so that if
        // it is assigned to a variable, that variable also get's hashed.
        if p.options.features.react_fast_refresh
            || p.options.features.server_components.is_server_side()
        {
            'try_record_hook: {
                let original_name: &[u8] = match &e_.target.data {
                    Data::EIdentifier(id) => {
                        p.symbols[id.ref_.inner_index() as usize].original_name
                    }
                    Data::EImportIdentifier(id) => {
                        p.symbols[id.ref_.inner_index() as usize].original_name
                    }
                    Data::ECommonjsExportIdentifier(id) => {
                        p.symbols[id.ref_.inner_index() as usize].original_name
                    }
                    Data::EDot(dot) => dot.name.slice(),
                    _ => break 'try_record_hook,
                };
                if !ReactRefresh::is_hook_name(original_name) {
                    break 'try_record_hook;
                }
                if p.options.features.react_fast_refresh {
                    p.handle_react_refresh_hook_call(e_, original_name);
                } else if
                // If we're here it means we're in server component.
                // Error if the user is using the `useState` hook as it
                // is disallowed in server components.
                //
                // We're also specifically checking that the target is
                // `.e_import_identifier`.
                //
                // Why? Because we *don't* want to check for uses of
                // `useState` _inside_ React, and we know React uses
                // commonjs so it will never be `.e_import_identifier`.
                'check_for_usestate: {
                    if matches!(e_.target.data, Data::EImportIdentifier(..)) {
                        break 'check_for_usestate true;
                    }
                    // Also check for `React.useState(...)`
                    if let Data::EDot(dot) = &e_.target.data {
                        if let Data::EImportIdentifier(id) = &dot.target.data {
                            let name = p.symbols[id.ref_.inner_index() as usize].original_name;
                            break 'check_for_usestate name == b"React";
                        }
                    }
                    break 'check_for_usestate false;
                } {
                    debug_assert!(p.options.features.server_components.is_server_side());
                    if !strings::starts_with(p.source.path.pretty, b"node_modules")
                        && original_name == b"useState"
                    {
                        p.log()
                            .add_error(
                                Some(p.source),
                                expr.loc,
                                b"\"useState\" is not available in a server component. If you need interactivity, consider converting part of this to a Client Component (by adding `\"use client\";` to the top of the file).",
                            );
                    }
                }
            }
        }

        if p.should_mangle() {
            if let Some(mangled) = p.mangle_call(expr.loc, &mut e_)
                && !p.hides_from_bundler(mangled)
            {
                *e = mangled;
            } else if p.inlines_after_linking() {
                p.record_symbol_call_use(&e_);
            }
            return;
        }

        // Implement constant folding for 'string'.charCodeAt(n)
        if e_.args.len_u32() == 1 {
            if let Some(dot) = e_.target.data.e_dot() {
                if let Some(target_str) = dot.target.data.e_string() {
                    if !target_str.is_utf16() && dot.name == b"charCodeAt"
            // esbuild also folds "(0, 'a'.charCodeAt)(0)", which throws
            && !e_.kind.drops_this_of(&e_.target)
                    {
                        let arg1 = e_.args.at(0).unwrap_inlined();
                        if let Data::ENumber(n) = &arg1.data {
                            let float = n.value();
                            if float % 1.0 == 0.0
                                && float >= 0.0
                                && let Some(char_ @ ..0x80) =
                                    target_str.code_unit_at(float as usize)
                            {
                                *e = p.new_expr(E::Number::new(f64::from(char_)), expr.loc);
                            }
                        }
                    }
                }
            }
        }
    }

    #[inline(never)] // PERF(port:frame): see e_jsx_element.
    fn e_new(p: &mut Self, e: &mut Expr) {
        let expr = *e;
        let mut e_ = expr.data.e_new().expect("infallible: variant checked");
        p.visit_expr(&mut e_.target);

        // Decided before the arguments are visited: in CommonJS output `import.meta.url` is inlined to
        // the build path while visiting, but the file still has to be found at runtime inside `$bunfs`.
        let is_url_of_import_meta = p.options.features.embed_new_url_assets
            && p.unbound_global_name(&e_.target).is_some_and(|n| n == b"URL")
            && e_.args.len_u32() == 2
            && matches!(
                &e_.args.slice()[1].data,
                Data::EDot(dot) if matches!(dot.target.data, Data::EImportMeta(..)) && dot.name.slice() == b"url"
            );

        let is_worker = p.options.features.embed_new_url_assets
            && p.unbound_global_name(&e_.target).is_some_and(|n| n == b"Worker" || n == b"SharedWorker");

        for (i, arg) in e_.args.slice_mut().iter_mut().enumerate() {
            let saved = p.in_worker_url_arg;
            p.in_worker_url_arg = if is_worker { i == 0 } else { saved };
            p.visit_expr(arg);
            p.in_worker_url_arg = saved;
        }

        if is_url_of_import_meta && !p.in_worker_url_arg {
            p.embed_new_url_asset(&mut *e_);
        }

        // "new foo(1, ...[2, 3], 4)" => "new foo(1, 2, 3, 4)"
        if p.should_mangle()
            && let Some(args) = simplify::inline_spreads_in_arguments(&e_.args)
        {
            e_.args = args;
        }

        if p.options.features.minify_syntax {
            if let Some(minified) = js_ast::known_global::KnownGlobal::minify_global_constructor(
                p.arena,
                &mut *e_,
                &p.symbols,
                expr.loc,
                p.options.features.minify_whitespace,
            ) {
                *e = minified;
                return;
            }
        }
    }

    /// The name of `target` when it is a reference to an unbound global.
    fn unbound_global_name(&self, target: &Expr) -> Option<&[u8]> {
        let Data::EIdentifier(ident) = target.data else {
            return None;
        };
        let symbol = &self.symbols[ident.ref_.inner_index() as usize];
        (symbol.kind == js_ast::symbol::Kind::Unbound).then(|| symbol.original_name)
    }

    /// `--compile`: rewrite `new URL("./file", import.meta.url)` to `new URL(require("./file"), import.meta.url)`
    /// with the import record loaded by the file loader, so the file is embedded in `$bunfs` and the URL
    /// resolves to the embedded copy. A target that does not exist at build time is left as written.
    fn embed_new_url_asset(&mut self, e_: &mut E::New) {
        if self.is_control_flow_dead {
            return;
        }
        let args = e_.args.slice_mut();
        let arg_loc = args[0].loc;
        let Some(mut specifier) = args[0].data.as_e_string() else {
            return;
        };
        if specifier.is_utf16() {
            return;
        }
        let specifier = specifier.slice(self.arena);
        // Only plain relative file paths: a query, fragment or escape would make the URL differ from the file name.
        if !(specifier.starts_with(b"./") || specifier.starts_with(b"../"))
            || specifier.iter().any(|&c| matches!(c, b'?' | b'#' | b'%' | b'\\' | 0))
        {
            return;
        }
        // Source files are reached through Worker/import() (and a `--compile` entry point is embedded under its
        // own name), so a URL naming one keeps its existing handling.
        let ext = bun_paths::extension(specifier);
        if [".js", ".mjs", ".cjs", ".ts", ".mts", ".cts", ".jsx", ".tsx"]
            .iter()
            .any(|e| ext.eq_ignore_ascii_case(e.as_bytes()))
        {
            return;
        }
        // Only a module that is a file on disk has a directory to resolve against. A plugin's virtual
        // module (another namespace, or a relative path) would make the check below probe the wrong place,
        // so its URL is left as written, like any target that does not exist at build time.
        let source = self.source;
        if !(source.path.is_file() && bun_paths::is_absolute(source.path.text)) {
            return;
        }
        let dir = source.path.name().dir;
        let joined = bun_paths::Path::resolve(&[dir, specifier]);
        if !matches!(
            bun_sys::exists_at_type(bun_sys::Fd::cwd(), &joined),
            Ok(bun_sys::ExistsAtType::File)
        ) {
            return;
        }

        let import_record_index = self.add_import_record(ImportKind::Require, arg_loc, specifier);
        self.import_records.items_mut()[import_record_index as usize].loader =
            Some(bun_ast::Loader::File);
        self.import_records_for_current_part.push(import_record_index);
        args[0] = self.new_expr(
            E::RequireString {
                import_record_index,
                ..Default::default()
            },
            arg_loc,
        );
    }

    /// Whether `e_call` only recognizes "item" when it is the callee itself. None of these
    /// read `this`, so "[item][0]()" can become "item()", which no longer passes the array.
    fn is_resolved_when_called(&self, item: &Expr) -> bool {
        match item.data {
            Data::ERequireCallTarget | Data::ERequireResolveCallTarget => true,
            // "feature" from "bun:bundle"
            Data::EIdentifier(id) => id.ref_.eql(self.bundler_feature_flag_ref),
            _ => self.macro_ref_of(item).is_some(),
        }
    }

    /// Note: Caller must check `p.bundler_feature_flag_ref.is_valid()` before calling.
    pub(super) fn maybe_replace_bundler_feature_call(
        p: &mut Self,
        e_: &mut E::Call,
        loc: bun_ast::Loc,
    ) -> Option<Expr> {
        // Check if the target is the `feature` function from "bun:bundle"
        // It could be e_identifier (for unbound) or e_import_identifier (for imports)
        let target_ref: Option<Ref> = match &e_.target.data {
            Data::EIdentifier(ident) => Some(ident.ref_),
            Data::EImportIdentifier(ident) => Some(ident.ref_),
            _ => None,
        };

        if !target_ref.is_some_and(|ref_| ref_.eql(p.bundler_feature_flag_ref)) {
            return None;
        }

        // If control flow is dead, just return false without validation errors
        if p.is_control_flow_dead {
            return Some(p.new_expr(E::Boolean { value: false }, loc));
        }

        // Validate: exactly one argument required
        if e_.args.len_u32() != 1 {
            p.log().add_error(
                Some(p.source),
                loc,
                b"feature() requires exactly one string argument",
            );
            return Some(p.new_expr(E::Boolean { value: false }, loc));
        }

        let arg = e_.args.slice()[0];

        // Validate: argument must be a string literal
        let Data::EString(flag_string) = arg.data else {
            p.log().add_error(
                Some(p.source),
                arg.loc,
                b"feature() argument must be a string literal",
            );
            return Some(p.new_expr(E::Boolean { value: false }, loc));
        };

        // Check if the feature flag is enabled
        // Use the underlying string data directly without allocation.
        // Feature flag names should be ASCII identifiers, so UTF-16 is unexpected.
        if flag_string.is_utf16() {
            p.log().add_error(
                Some(p.source),
                arg.loc,
                b"feature() flag name must be an ASCII string",
            );
            return Some(p.new_expr(E::Boolean { value: false }, loc));
        }

        // feature() can only be used directly in an if statement or ternary condition
        if !p.in_branch_condition {
            p.log()
                .add_error(
                    Some(p.source),
                    loc,
                    b"feature() from \"bun:bundle\" can only be used directly in an if statement or ternary condition",
                );
            return Some(p.new_expr(E::Boolean { value: false }, loc));
        }

        let is_enabled: bool = p
            .options
            .features
            .bundler_feature_flags
            .as_ref()
            .is_some_and(|flags| flags.contains(&flag_string.data));
        Some(Expr {
            data: Data::EBranchBoolean(E::Boolean { value: is_enabled }),
            loc,
        })
    }
    #[inline(never)] // PERF(port:frame): see e_jsx_element.
    fn e_arrow(p: &mut Self, e: &mut Expr) {
        let expr = *e;
        let mut e_ = expr.data.e_arrow().expect("infallible: variant checked");

        // The struct is `Copy`, so save/restore is a plain copy.
        let old_fn_or_arrow_data = p.fn_or_arrow_data_visit;
        p.fn_or_arrow_data_visit = FnOrArrowDataVisit {
            ..Default::default()
        };
        let entered = p.while_loading.enter_function(expr.loc);

        p.push_scope_for_visit_pass(js_ast::scope::Kind::FunctionArgs, expr.loc);
        let dupe: &'a mut [Stmt] = p.arena.alloc_slice_copy(e_.body.stmts.slice());
        let rc_candidate = p.enter_react_compiler_candidate(
            false,
            p.outer_scopes.len() == 1,
            e_.flags.contains(Flags::Arrow::HasReactHooksSuppression),
            e_.args.slice(),
            e_.has_rest_arg,
            dupe,
        );

        let args_mut: &mut [G::Arg] = e_.args.slice_mut();
        p.visit_args(
            args_mut,
            &VisitArgsOpts {
                has_rest_arg: e_.has_rest_arg,
                body: dupe,
                is_unique_formal_parameters: true,
            },
        );
        p.push_scope_for_visit_pass(js_ast::scope::Kind::FunctionBody, e_.body.loc);

        let prev_hook_calls = p.react_refresh.replace_hook_calls(HookCalls::NoneSeen);

        // bumpalo Vec cannot adopt an existing slice, so this copies.
        // PERF: profile if it shows up on a hot path (react-refresh only).
        let mut stmts_list = bun_alloc::vec_from_iter_in(dupe.iter().copied(), p.arena);
        let mut temp_opts = PrependTempRefsOpts {
            kind: crate::parser::StmtsKind::FnBody,
            ..Default::default()
        };
        if let Some(taken) = rc_candidate.taken {
            let mut flags = bun_ast::flags::FUNCTION_NONE;
            if e_.is_async {
                flags |= bun_ast::flags::Function::IsAsync;
            }
            if e_.has_rest_arg {
                flags |= bun_ast::flags::Function::HasRestArg;
            }
            if e_.flags.contains(Flags::Arrow::HasReactHooksSuppression) {
                flags |= bun_ast::flags::Function::HasReactHooksSuppression;
            }
            p.react_compiler_pending = Some(bun_react_compiler::PendingCompile {
                args: e_.args,
                flags,
                body_loc: e_.body.loc,
                args_loc: e_.body.loc,
                binding: taken.binding,
                own_name: None,
                in_react_hoc: taken.in_react_hoc,
                is_top_level: taken.is_top_level,
            });
        }
        p.visit_stmts_and_prepend_temp_refs(&mut stmts_list, &mut temp_opts);
        p.react_compiler_pending = None;
        if let Some(result) = p.react_compiler_result.take() {
            e_.args = result.args;
            e_.is_async = result.flags.contains(bun_ast::flags::Function::IsAsync);
            e_.has_rest_arg = result.flags.contains(bun_ast::flags::Function::HasRestArg);
            e_.prefer_expr = false;
            if let Some(b) = rc_candidate.taken.and_then(|it| it.binding) {
                p.record_usage(b);
            }
        }
        p.pop_scope();
        p.pop_scope();

        p.react_compiler_may_replace_body = rc_candidate.prev_may_replace_body;
        p.fn_or_arrow_data_visit = old_fn_or_arrow_data;
        p.while_loading.functions_around -= entered;

        if let HookCalls::Seen(hook) = p.react_refresh.replace_hook_calls(prev_hook_calls)
            && let Some(mut nearest_stmt_list) = p.nearest_stmt_list.take()
        {
            nearest_stmt_list.push(p.get_react_refresh_hook_signal_decl(hook.signature_cb));
            p.nearest_stmt_list = Some(nearest_stmt_list);

            p.handle_react_refresh_post_visit_function_body(&mut stmts_list, hook.signature_cb);
            e_.body.stmts = bun_ast::StoreSlice::new_mut(stmts_list.into_bump_slice_mut());

            *e = p.get_react_refresh_hook_signal_init(&hook, expr);
            return;
        }

        // Collapse a single-`return` body to a shorthand expression body when
        // minifying syntax: `(a) => { return a; }` becomes
        // `(a) => a`. The printer (see js_printer EArrow) emits the shorthand
        // when `prefer_expr` is set and the lone statement is a `return` with a
        // value. A bare `return;` (no value) keeps the block body.
        if (p.should_mangle() || (p.options.features.minify_syntax && p.options.bundle))
            && stmts_list.len() == 1
            && matches!(
                stmts_list[0].data,
                js_ast::StmtData::SReturn(ret) if ret.value.is_some(),
            )
        {
            e_.prefer_expr = true;
        }

        e_.body.stmts = bun_ast::StoreSlice::new_mut(stmts_list.into_bump_slice_mut());
    }
    #[inline(never)] // PERF(port:frame): see e_jsx_element.
    fn e_function(p: &mut Self, e: &mut Expr) {
        let expr = *e;
        let mut e_ = expr.data.e_function().expect("infallible: variant checked");

        // A method cannot be wrapped in a call. Like react-refresh/babel, ignore its hook calls.
        let is_method = e_
            .func
            .flags
            .contains(Flags::Function::IsUniqueFormalParameters);
        let prev_hook_calls = p.react_refresh.replace_hook_calls(if is_method {
            HookCalls::Ignored
        } else {
            HookCalls::NoneSeen
        });

        // For function *expressions* the .function_args scope is pushed at the
        // `function` keyword loc, not at open_parens_loc. (s_function correctly
        // uses open_parens_loc.)
        e_.func = p.visit_func(core::mem::take(&mut e_.func), expr.loc, Form::Expression);

        let hook_calls = p.react_refresh.replace_hook_calls(prev_hook_calls);

        // Remove unused function names when minifying (only when bundling is enabled)
        // unless --keep-names is specified
        if p.options.features.minify_syntax
            && p.options.bundle
            && !p.options.features.minify_keep_names
            && !p.current_scope.contains_direct_eval
            && let Some(name) = e_.func.name
            && !name.ref_.is_empty()
            && p.symbols[name.ref_.inner_index() as usize].use_count_estimate == 0
        {
            p.unused_expression_names.insert(e_.as_ptr().addr(), name);
            e_.func.name = None;
        }

        if let HookCalls::Seen(hook) = hook_calls
            && let Some(mut nearest_stmt_list) = p.nearest_stmt_list.take()
        {
            nearest_stmt_list.push(p.get_react_refresh_hook_signal_decl(hook.signature_cb));
            p.nearest_stmt_list = Some(nearest_stmt_list);
            *e = p.get_react_refresh_hook_signal_init(&hook, expr);
        }
    }
    #[inline(never)] // PERF(port:frame): see e_jsx_element.
    fn e_class(p: &mut Self, e: &mut Expr) {
        let expr = *e;
        let mut e_ = expr.data.e_class().expect("infallible: variant checked");

        let name_to_keep = p.name_to_keep.take();
        let is_decorated = e_.decorators == G::ClassDecorators::StandardToLower;
        if let Some(lowering) =
            p.visit_class(expr.loc, &mut e_, Ref::NONE, Form::Expression, name_to_keep)
        {
            *e = lowering.finish_expr(p, expr);
        }
        if is_decorated {
            return;
        }

        // Remove unused class names when minifying (only when bundling is enabled)
        // unless --keep-names is specified
        if p.options.features.minify_syntax
            && p.options.bundle
            && !p.options.features.minify_keep_names
            && !p.current_scope.contains_direct_eval
            && let Some(name) = e_.class_name
            && !name.ref_.is_empty()
            && p.symbols[name.ref_.inner_index() as usize].use_count_estimate == 0
        {
            p.unused_expression_names.insert(e_.as_ptr().addr(), name);
            e_.class_name = None;
        }
    }
}
