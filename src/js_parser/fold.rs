#![warn(unused_must_use)]
use bun_collections::VecExt;
use bun_core::feature_flags as FeatureFlags;

use crate::p::P;
use crate::parser::{self as js_parser, RelocateVars, RelocateVarsMode, UsedAs};
use bun_ast::ast_result::CommonJSNamedExport;
use bun_ast::{self as js_ast, Binding, E, Expr, Flags, G, LocRef, S};

// ── local EString shims ────────────────────────────────────────────────────
// E.rs currently carries two `impl EString` blocks (live + round-C draft) with
// overlapping inherent methods, so calls like `EString::init`/`javascript_length`
// /`eql_bytes` are E0034-ambiguous from here. These thin wrappers go through
// public fields directly and are removed once E.rs is deduped.
#[inline]
fn e_string_init(data: &[u8]) -> E::EString {
    E::EString {
        data: data.into(),
        ..Default::default()
    }
}

#[inline]
fn e_string_javascript_length(s: &E::EString) -> Option<u32> {
    if s.rope_len > 0 {
        // We only support ascii ropes for now
        return Some(s.rope_len);
    }
    if !s.is_utf16() {
        if !s.data.iter().all(|&b| b < 128) {
            return None;
        }
        return Some(s.data.len() as u32);
    }
    // UTF-16: `data.len()` stores the u16 element count (see EString::init_utf16).
    Some(s.data.len() as u32)
}

#[inline]
fn e_string_eql_bytes(s: &E::EString, other: &[u8]) -> bool {
    if !s.is_utf16() {
        s.data == other
    } else {
        let s16 = s.slice16();
        s16.len() == other.len() && s16.iter().zip(other).all(|(&c, &b)| c == b as u16)
    }
}

// File-split mixin pattern: a direct `impl P` block.

impl<'a, const TYPESCRIPT: bool> P<'a, '_, TYPESCRIPT> {
    pub(crate) fn maybe_relocate_vars_to_top_level(
        &mut self,
        decls: &[G::Decl],
        mode: RelocateVarsMode,
    ) -> RelocateVars {
        let p = self;
        // Only do this when the scope is not already top-level and when we're not inside a function.
        if p.is_in_module_scope() {
            return RelocateVars {
                ok: false,
                ..Default::default()
            };
        }

        let scope = p.open_scopes().find(|s| s.kind_stops_hoisting()).unwrap();

        if scope.loc != js_parser::LOC_MODULE_SCOPE {
            return RelocateVars {
                ok: false,
                ..Default::default()
            };
        }

        let mut value: Expr = Expr::EMPTY;
        for decl in decls {
            if decl.value.is_some() || mode == RelocateVarsMode::ForInOrForOf {
                p.note_nested_var_assignment(&decl.binding);
            }
            let binding =
                Binding::to_expr(&decl.binding, p.arena, p, Self::wrap_identifier_hoisting);
            if let Some(decl_value) = decl.value {
                value = Expr::join_with_comma(value, Expr::assign(binding, decl_value));
            } else if mode == RelocateVarsMode::ForInOrForOf {
                value = Expr::join_with_comma(value, binding);
            }
        }

        if matches!(value.data, js_ast::ExprData::EMissing(_)) {
            return RelocateVars {
                ok: true,
                ..Default::default()
            };
        }

        RelocateVars {
            stmt: Some(p.s(
                S::SExpr {
                    value,
                    does_not_affect_tree_shaking: false,
                },
                value.loc,
            )),
            ok: true,
        }
    }

    /// Dev server: a `var` in a nested statement assigns the top-level `var` of that name.
    pub(crate) fn note_nested_var_assignment(&mut self, binding: &Binding) {
        if !self.options.features.hot_module_reloading {
            return;
        }
        match binding.data {
            js_ast::b::B::BMissing(_) => {}
            js_ast::b::B::BIdentifier(id) => {
                Self::record_assignment(&mut self.symbols, id.r#ref);
            }
            js_ast::b::B::BArray(array) => {
                for item in array.items.iter() {
                    self.note_nested_var_assignment(&item.binding);
                }
            }
            js_ast::b::B::BObject(object) => {
                for item in object.properties.iter() {
                    self.note_nested_var_assignment(&item.value);
                }
            }
        }
    }

    /// Dev server, native `using x = v`: `using tmp = v; var x = tmp;`, as the functions outside the body closure read `x`.
    pub(crate) fn alias_top_level_using(
        &mut self,
        stmts: &mut bun_alloc::ArenaVec<'a, js_ast::Stmt>,
        data: &S::Local,
        loc: bun_ast::Loc,
    ) {
        for decl in data.decls.slice() {
            let js_ast::b::B::BIdentifier(id) = decl.binding.data else {
                unreachable!("a `using` declaration binds identifiers")
            };
            let name = self.symbols[id.r#ref.inner_index() as usize].original_name;
            let resource = self.generate_temp_ref(Some(name));
            bun_core::handle_oom(self.declared_symbols.append(js_ast::DeclaredSymbol {
                ref_: resource,
                is_top_level: true,
            }));
            self.record_usage(resource);
            let resource_binding =
                self.b(js_ast::b::Identifier { r#ref: resource }, decl.binding.loc);
            stmts.push(self.s(
                S::Local {
                    kind: data.kind,
                    decls: G::DeclList::init_one(G::Decl {
                        binding: resource_binding,
                        value: decl.value,
                    }),
                    ..Default::default()
                },
                loc,
            ));
            stmts.push(self.s(
                S::Local {
                    kind: js_ast::s::Kind::KVar,
                    decls: G::DeclList::init_one(G::Decl {
                        binding: decl.binding,
                        value: Some(Expr::init_identifier(resource, decl.binding.loc)),
                    }),
                    ..Default::default()
                },
                loc,
            ));
        }
    }

    /// A package that is CommonJS has no `import.meta`. The printer puts an object in `import_meta_ref`.
    pub(crate) fn note_import_meta(&mut self, loc: bun_ast::Loc) {
        if !self.options.features.is_library
            || !self.options.bundle
            || self.options.output_format != js_parser::options::Format::Cjs
            || self.is_control_flow_dead
            || self.is_revisit_for_substitution
            || self.is_source_runtime()
        {
            return;
        }
        if !self.import_meta_ref.is_valid() {
            self.import_meta_ref =
                self.declare_generated_symbol(js_ast::symbol::Kind::Hoisted, b"import_meta");
        }
        self.record_usage(self.import_meta_ref);
        self.import_metas.push((loc, b""));
    }

    fn note_property_of_import_meta(&mut self, loc: bun_ast::Loc, name: &'a [u8]) {
        if matches!(name, b"main" | b"hot") {
            self.forget_import_meta(loc);
        } else if let Some(it) = self.import_metas.iter_mut().rfind(|it| it.0 == loc) {
            it.1 = name;
            if is_inlined_in_commonjs(name) {
                self.ignore_usage(self.import_meta_ref);
            }
        }
    }

    pub(crate) fn forget_import_meta(&mut self, loc: bun_ast::Loc) {
        if let Some(index) = self.import_metas.iter().rposition(|it| it.0 == loc) {
            self.import_metas.remove(index);
            self.ignore_usage(self.import_meta_ref);
        }
    }

    pub(crate) fn warn_about_import_metas(&self) {
        if !js_ast::Kind::Warn.should_print(self.log().level.get()) {
            return;
        }
        for &(loc, name) in &self.import_metas {
            let (dot, value) = match name {
                b"" => ("", "an empty object"),
                _ if is_inlined_in_commonjs(name) => (".", "its value on this machine"),
                _ => (".", "undefined"),
            };
            let note = b"Use the \"esm\" output format to keep \"import.meta\"";
            self.log().add_range_warning_fmt_with_notes(
                Some(self.source),
                js_ast::Range { loc, len: 0 },
                Box::new([js_ast::range_data(None, js_ast::Range::NONE, note)]),
                format_args!(
                    "The \"cjs\" output format replaces \"import.meta{dot}{}\" with {value}",
                    bstr::BStr::new(name)
                ),
            );
        }
    }

    // EDot nodes represent a property access. This function may return an
    // expression to replace the property access with. It assumes that the
    // target of the EDot expression has already been visited.
    pub(crate) fn maybe_rewrite_property_access(
        &mut self,
        loc: bun_ast::Loc,
        target: js_ast::Expr,
        name: &'a [u8],
        name_loc: bun_ast::Loc,
        used_as: UsedAs,
    ) -> Option<Expr> {
        let p = self;
        let name_static = E::Str::new(name);

        let can_track_dynamic_import_member = !used_as.is_assigned_or_deleted();

        // Loop + match with mutable scrutinee (a restartable switch).
        let mut sw_data = target.data;
        'sw: loop {
            match sw_data {
                js_ast::ExprData::EAwait(aw) => {
                    // `(await import("str")).foo` — record the alias; the
                    // expression is left as written.
                    if let js_ast::ExprData::EImport(im) = aw.value.data {
                        if im.namespace_ref.is_valid() && can_track_dynamic_import_member {
                            p.import_items_for_namespace
                                .get_mut(&im.namespace_ref)
                                .unwrap()
                                .put(
                                    name,
                                    LocRef {
                                        loc: name_loc,
                                        ref_: bun_ast::Ref::NONE,
                                    },
                                )
                                .expect("oom");
                            p.note_tracked_namespace_use(im.namespace_ref);
                        }
                    }
                }
                js_ast::ExprData::ERequireString(req) => {
                    // `require("str").foo` — record the alias; the expression is left as-is.
                    if can_track_dynamic_import_member {
                        if let Some(ns) = p.require_namespace_ref(req) {
                            p.import_items_for_namespace
                                .get_mut(&ns)
                                .unwrap()
                                .put(
                                    name,
                                    LocRef {
                                        loc: name_loc,
                                        ref_: bun_ast::Ref::NONE,
                                    },
                                )
                                .expect("oom");
                        }
                    }
                }
                js_ast::ExprData::EIdentifier(id) => {
                    // A local holding one module's namespace (`const ns = await
                    // import(…)`) reads its exports as `import * as ns` does:
                    // `ns.a` becomes an import item of that record, below.
                    let mut dynamic_record = None;
                    if p.dynamic_import_namespace_locals.contains_key(&id.ref_) {
                        if can_track_dynamic_import_member {
                            dynamic_record = p.dynamic_import_item_record(id.ref_, name);
                        }
                        // Otherwise record the alias so the importee can drop
                        // unreferenced exports, and leave the access intact. An
                        // assign/delete target leaves the use counted (namespace
                        // escapes).
                        if dynamic_record.is_none() {
                            if can_track_dynamic_import_member {
                                if let Some(map) = p.import_items_for_namespace.get_mut(&id.ref_) {
                                    map.put(
                                        name,
                                        LocRef {
                                            loc: name_loc,
                                            ref_: bun_ast::Ref::NONE,
                                        },
                                    )
                                    .expect("oom");
                                    p.note_tracked_namespace_use(id.ref_);
                                }
                            }
                            break 'sw;
                        }
                    }
                    // Rewrite property accesses on explicit namespace imports as an identifier.
                    // This lets us replace them easily in the printer to rebind them to
                    // something else without paying the cost of a whole-tree traversal during
                    // module linking just to rewrite these EDot expressions.
                    if p.options.bundle {
                        if p.import_items_for_namespace.contains_key(&id.ref_) {
                            // Note: split into lookup → (maybe new_symbol) → re-borrow for borrowck.
                            let existing = p
                                .import_items_for_namespace
                                .get(&id.ref_)
                                .unwrap()
                                .get(name)
                                .copied();
                            let ref_ = match existing {
                                Some(loc_ref) => loc_ref.ref_,
                                None => {
                                    // Generate a new import item symbol in the module scope
                                    let new_ref = p.new_symbol(js_ast::symbol::Kind::Import, name);
                                    let new_item = LocRef {
                                        loc: name_loc,
                                        ref_: new_ref,
                                    };
                                    VecExt::append(&mut p.module_scope_mut().generated, new_ref);

                                    p.import_items_for_namespace
                                        .get_mut(&id.ref_)
                                        .unwrap()
                                        .put(name, new_item)
                                        .expect("unreachable");
                                    p.is_import_item.insert(new_ref, ());

                                    let symbol = &mut p.symbols[new_ref.inner_index() as usize];

                                    // Mark this as generated in case it's missing. We don't want to
                                    // generate errors for missing import items that are automatically
                                    // generated.
                                    symbol.import_item_status =
                                        bun_ast::ImportItemStatus::Generated;
                                    // Not bound to an export, it reads `ns.a`.
                                    if let Some(import_record_index) = dynamic_record {
                                        symbol.namespace_alias =
                                            Some(bun_alloc::ast_box(G::NamespaceAlias {
                                                namespace_ref: id.ref_,
                                                alias: js_ast::StoreStr::new(name),
                                                import_record_index,
                                                was_originally_property_access: true,
                                            }));
                                    }

                                    new_ref
                                }
                            };

                            // Undo the usage count for the namespace itself. This is used later
                            // to detect whether the namespace symbol has ever been "captured"
                            // or whether it has just been used to read properties off of.
                            //
                            // The benefit of doing this is that if both this module and the
                            // imported module end up in the same module group and the namespace
                            // symbol has never been captured, then we don't need to generate
                            // any code for the namespace at all.
                            //
                            // A local holding an `import()` / `require()` namespace is a
                            // declaration, and an item the linker does not bind prints
                            // `ns.a`. Its use stays counted, as an accounted-for read, so
                            // single-use substitution never drops the declaration from
                            // under it.
                            if dynamic_record.is_some() {
                                p.note_tracked_namespace_use(id.ref_);
                            } else {
                                p.ignore_usage(id.ref_);
                            }

                            // Track how many times we've referenced this symbol
                            p.record_usage(ref_);
                            if used_as.is_callee() {
                                p.symbols[ref_.inner_index() as usize].set_called_as_method(true);
                            }

                            return Some(p.handle_identifier(
                                name_loc,
                                E::Identifier {
                                    ref_,
                                    ..Default::default()
                                },
                                Some(name),
                                used_as,
                                false,
                            ));
                        }
                    }

                    if !p.is_control_flow_dead && id.ref_.eql(p.module_ref) {
                        // Rewrite "module.require()" to "require()" for Webpack compatibility.
                        // See https://github.com/webpack/webpack/pull/7750 for more info.
                        // This also makes correctness a little easier.
                        if used_as == UsedAs::CallTarget && name == b"require" {
                            p.ignore_usage(p.module_ref);
                            return Some(p.value_for_require(name_loc));
                        } else if !p.commonjs_named_exports_deoptimized && name == b"exports" {
                            if used_as.is_assigned() {
                                p.commonjs_module_exports_assigned_deoptimized = true;
                            }

                            // Detect if we are doing
                            //
                            //  module.exports = {
                            //    foo: "bar"
                            //  }
                            //
                            //  Note that it cannot be any of these:
                            //
                            //  module.exports += { };
                            //  delete module.exports = {};
                            //  module.exports()
                            if used_as == UsedAs::AssignTarget
                                && matches!(p.stmt_expr_value, js_ast::ExprData::EBinary(_))
                                && p.stmt_expr_value
                                    .e_binary()
                                    .expect("infallible: variant checked")
                                    .op
                                    == js_ast::OpCode::BinAssign
                            {
                                let stmt_bin = p
                                    .stmt_expr_value
                                    .e_binary()
                                    .expect("infallible: variant checked");
                                let deopt =
                                    // if it's not top-level, don't do this
                                    !p.is_in_module_scope()
                                    // if you do
                                    //
                                    // exports.foo = 123;
                                    // module.exports = {};
                                    //
                                    // that's a de-opt.
                                    || p.commonjs_named_exports.count() > 0
                                    // anything which is not module.exports = {} is a de-opt.
                                    || !matches!(stmt_bin.right.data, js_ast::ExprData::EObject(_))
                                    || !matches!(stmt_bin.left.data, js_ast::ExprData::EDot(_))
                                    || stmt_bin.left.data.e_dot().expect("infallible: variant checked").name != b"exports"
                                    || !matches!(
                                        stmt_bin.left.data.e_dot().expect("infallible: variant checked").target.data,
                                        js_ast::ExprData::EIdentifier(_)
                                    )
                                    || !stmt_bin
                                        .left
                                        .data
                                        .e_dot()
                                        .unwrap()
                                        .target
                                        .data
                                        .e_identifier()
                                        .unwrap()
                                        .ref_
                                        .eql(p.module_ref);
                                if deopt {
                                    p.deoptimize_common_js_named_exports();
                                    return None;
                                }

                                let right_obj = stmt_bin
                                    .right
                                    .data
                                    .e_object()
                                    .expect("infallible: variant checked");
                                let props: &[G::Property] = right_obj.properties.slice();
                                for prop in props {
                                    // if it's not a trivial object literal, de-opt
                                    if prop.kind != G::PropertyKind::Normal
                                        || prop.key.is_none()
                                        || !matches!(prop.key.expect("infallible: prop has key").data, js_ast::ExprData::EString(_))
                                        || prop.flags.contains(Flags::Property::IsMethod)
                                        || prop.flags.contains(Flags::Property::IsComputed)
                                        || prop.flags.contains(Flags::Property::IsSpread)
                                        || prop.flags.contains(Flags::Property::IsStatic)
                                        // If it creates a new scope, we can't do this optimization right now
                                        // Our scope order verification stuff will get mad
                                        // But we should let you do module.exports = { bar: foo(), baz: 123 }
                                        // just not module.exports = { bar: function() {}  }
                                        // just not module.exports = { bar() {}  }
                                        || match prop.value.expect("infallible: prop has value").data {
                                            js_ast::ExprData::ECommonjsExportIdentifier(_)
                                            | js_ast::ExprData::EImportIdentifier(_)
                                            | js_ast::ExprData::EIdentifier(_) => false,
                                            js_ast::ExprData::ECall(call) => match call.target.data {
                                                js_ast::ExprData::ECommonjsExportIdentifier(_)
                                                | js_ast::ExprData::EImportIdentifier(_)
                                                | js_ast::ExprData::EIdentifier(_) => false,
                                                call_target => {
                                                    !js_ast::expr::Tag::is_primitive_literal(
                                                        call_target.tag(),
                                                    )
                                                }
                                            },
                                            _ => !Expr::is_primitive_literal(&prop.value.expect("infallible: prop has value")),
                                        }
                                    {
                                        p.deoptimize_common_js_named_exports();
                                        return None;
                                    }
                                }
                                // The loop above always runs to completion (no `break`), so
                                // this block runs on every normal completion (including empty
                                // `props`).
                                {
                                    // empty object de-opts because otherwise the statement becomes
                                    // <empty space> = {};
                                    p.deoptimize_common_js_named_exports();
                                    return None;
                                }
                            }

                            // Deoptimizations:
                            //      delete module.exports
                            //      module.exports();
                            if used_as == UsedAs::CallTarget || used_as.is_assigned_or_deleted() {
                                p.deoptimize_common_js_named_exports();
                                return None;
                            }

                            // rewrite `module.exports` to `exports`
                            p.module_exports_rewrite_count += 1;
                            return Some(Expr {
                                data: js_ast::ExprData::ESpecial(E::Special::ModuleExports),
                                loc: name_loc,
                            });
                        } else if p.options.bundle && name == b"id" && !used_as.is_assigned() {
                            // inline module.id
                            p.ignore_usage(p.module_ref);
                            return Some(p.new_expr(e_string_init(p.source.path.pretty), name_loc));
                        } else if p.options.bundle && name == b"filename" && !used_as.is_assigned()
                        {
                            // inline module.filename
                            p.ignore_usage(p.module_ref);
                            return Some(
                                p.new_expr(e_string_init(p.source.path.name().filename), name_loc),
                            );
                        } else if p.options.bundle && name == b"path" && !used_as.is_assigned() {
                            // inline module.path
                            p.ignore_usage(p.module_ref);
                            return Some(p.new_expr(e_string_init(p.source.path.pretty), name_loc));
                        }
                    }

                    if p.should_unwrap_common_js_to_esm() {
                        if !p.is_control_flow_dead && id.ref_.eql(p.exports_ref) {
                            if !p.commonjs_named_exports_deoptimized {
                                if used_as == UsedAs::DeleteTarget {
                                    p.deoptimize_common_js_named_exports();
                                    return None;
                                }

                                // Note: lookup is split from insertion for borrowck.
                                let ref_ = if let Some(existing) =
                                    p.commonjs_named_exports.get(name)
                                {
                                    existing.loc_ref.ref_
                                } else {
                                    let sym_name: &'a [u8] = p.arena.alloc_slice_copy(
                                        format!("${}", bun_core::fmt::fmt_identifier(name))
                                            .as_bytes(),
                                    );
                                    let new_ref =
                                        p.new_symbol(js_ast::symbol::Kind::Other, sym_name);
                                    VecExt::append(&mut p.module_scope_mut().generated, new_ref);
                                    p.commonjs_named_exports
                                        .put(
                                            name,
                                            CommonJSNamedExport {
                                                loc_ref: LocRef {
                                                    loc: name_loc,
                                                    ref_: new_ref,
                                                },
                                                needs_decl: true,
                                                assign_count: 0,
                                                decl_value: Default::default(),
                                            },
                                        )
                                        .expect("unreachable");
                                    if p.commonjs_named_exports_needs_conversion == u32::MAX {
                                        p.commonjs_named_exports_needs_conversion =
                                            (p.commonjs_named_exports.count() - 1) as u32;
                                    }
                                    new_ref
                                };
                                p.note_commonjs_export_use(name, ref_, used_as);

                                p.ignore_usage(id.ref_);
                                p.record_usage(ref_);

                                return Some(p.new_expr(
                                    E::CommonJSExportIdentifier {
                                        ref_,
                                        ..Default::default()
                                    },
                                    name_loc,
                                ));
                            } else if p.options.features.commonjs_at_runtime
                                && used_as.is_assigned()
                            {
                                p.has_commonjs_export_names = true;
                            }
                        }
                    }

                    // Handle references to namespaces or namespace members
                    if matches!(p.ts_namespace.expr, js_ast::ExprData::EIdentifier(e) if id.ref_.eql(e.ref_))
                        && !used_as.is_assigned_or_deleted()
                    {
                        return Self::maybe_rewrite_property_access_for_namespace(
                            p, name, &target, loc, name_loc,
                        );
                    }
                }
                js_ast::ExprData::EString(str_) => {
                    if p.options.features.minify_syntax {
                        // minify "long-string".length to 11
                        if name == b"length" {
                            if let Some(len) = e_string_javascript_length(&str_) {
                                return Some(p.new_expr(E::Number::new(len as f64), loc));
                            }
                        }
                    }
                }
                js_ast::ExprData::EInlinedEnum(ie) => {
                    sw_data = ie.value.data;
                    continue 'sw;
                }
                js_ast::ExprData::EObject(obj) => {
                    if FeatureFlags::INLINE_PROPERTIES_IN_TRANSPILER {
                        if p.options.features.minify_syntax {
                            // Rewrite a property access like this:
                            //   { f: () => {} }.f
                            // To:
                            //   () => {}
                            //
                            // To avoid thinking too much about edgecases, only do this for:
                            //   1) Objects with a single property
                            //   2) Not a method, not a computed property
                            if obj.properties.len_u32() == 1
                                && !used_as.is_assigned_or_deleted()
                                && used_as != UsedAs::CallTarget
                            {
                                let prop: &G::Property = &obj.properties.slice()[0];
                                if let (Some(value), Some(key)) = (prop.value, prop.key) {
                                    if prop.flags.len() == 0
                                        && matches!(key.data, js_ast::ExprData::EString(_))
                                        && e_string_eql_bytes(
                                            &key.data
                                                .e_string()
                                                .expect("infallible: variant checked"),
                                            name,
                                        )
                                        && name != b"__proto__"
                                        && value.can_be_inlined_from_property_access()
                                    {
                                        return Some(value);
                                    }
                                }
                            }
                        }
                    }
                }
                js_ast::ExprData::EImportMeta(_) => {
                    p.note_property_of_import_meta(target.loc, name);

                    if name == b"main" {
                        return Some(p.value_for_import_meta_main(false, target.loc));
                    }

                    if name == b"hot" {
                        return Some(Expr {
                            data: js_ast::ExprData::ESpecial(
                                if p.options.features.hot_module_reloading {
                                    E::Special::HotEnabled
                                } else {
                                    E::Special::HotDisabled
                                },
                            ),
                            loc,
                        });
                    }

                    // Inline import.meta properties for Bake
                    if p.options.framework.is_some()
                        || (p.options.bundle
                            && p.options.output_format == js_parser::options::Format::Cjs)
                    {
                        if name == b"dir" || name == b"dirname" {
                            // Inline import.meta.dir
                            return Some(
                                p.new_expr(e_string_init(p.source.path.name().dir), name_loc),
                            );
                        } else if name == b"file" {
                            // Inline import.meta.file (filename only)
                            return Some(
                                p.new_expr(e_string_init(p.source.path.name().filename), name_loc),
                            );
                        } else if name == b"path" {
                            // Inline import.meta.path (full path)
                            return Some(p.new_expr(e_string_init(p.source.path.text), name_loc));
                        } else if name == b"url" {
                            // Inline import.meta.url as file:// URL
                            let bunstr = bun_core::StringView::from_bytes(p.source.path.text);
                            let url = p.arena.alloc_slice_copy(
                                format!("{}", bun_url::file_url_from_string(&bunstr)).as_bytes(),
                            );
                            return Some(p.new_expr(e_string_init(url), name_loc));
                        }
                    }

                    // Make all property accesses on `import.meta.url` side effect free.
                    return Some(p.new_expr(
                        E::Dot {
                            target,
                            name: name_static,
                            name_loc,
                            can_be_removed_if_unused: true,
                            ..Default::default()
                        },
                        target.loc,
                    ));
                }
                js_ast::ExprData::ERequireCallTarget => {
                    if name == b"main" {
                        return Some(Expr {
                            loc,
                            data: js_ast::ExprData::ERequireMain,
                        });
                    }
                }
                // EDot and EIndex are handled with structurally identical arms.
                js_ast::ExprData::EDot(data) => {
                    if matches!(p.ts_namespace.expr, js_ast::ExprData::EDot(ns_data) if data.as_ptr() == ns_data.as_ptr())
                        && !used_as.is_assigned_or_deleted()
                    {
                        return Self::maybe_rewrite_property_access_for_namespace(
                            p, name, &target, loc, name_loc,
                        );
                    }
                }
                js_ast::ExprData::EIndex(data) => {
                    if matches!(p.ts_namespace.expr, js_ast::ExprData::EIndex(ns_data) if data.as_ptr() == ns_data.as_ptr())
                        && !used_as.is_assigned_or_deleted()
                    {
                        return Self::maybe_rewrite_property_access_for_namespace(
                            p, name, &target, loc, name_loc,
                        );
                    }
                }
                js_ast::ExprData::ESpecial(special) => match special {
                    E::Special::ModuleExports => {
                        if p.should_unwrap_common_js_to_esm() {
                            if !p.is_control_flow_dead {
                                if !p.commonjs_named_exports_deoptimized {
                                    if used_as == UsedAs::DeleteTarget {
                                        p.deoptimize_common_js_named_exports();
                                        return None;
                                    }

                                    // Note: reshaped for borrowck — see exports_ref arm above.
                                    let ref_ = if let Some(existing) =
                                        p.commonjs_named_exports.get(name)
                                    {
                                        existing.loc_ref.ref_
                                    } else {
                                        let sym_name: &'a [u8] = p.arena.alloc_slice_copy(
                                            format!("${}", bun_core::fmt::fmt_identifier(name))
                                                .as_bytes(),
                                        );
                                        let new_ref =
                                            p.new_symbol(js_ast::symbol::Kind::Other, sym_name);
                                        VecExt::append(
                                            &mut p.module_scope_mut().generated,
                                            new_ref,
                                        );
                                        p.commonjs_named_exports
                                            .put(
                                                name,
                                                CommonJSNamedExport {
                                                    loc_ref: LocRef {
                                                        loc: name_loc,
                                                        ref_: new_ref,
                                                    },
                                                    needs_decl: true,
                                                    assign_count: 0,
                                                    decl_value: Default::default(),
                                                },
                                            )
                                            .expect("unreachable");
                                        if p.commonjs_named_exports_needs_conversion == u32::MAX {
                                            p.commonjs_named_exports_needs_conversion =
                                                (p.commonjs_named_exports.count() - 1) as u32;
                                        }
                                        new_ref
                                    };
                                    p.note_commonjs_export_use(name, ref_, used_as);

                                    p.record_usage(ref_);

                                    return Some(p.new_expr(
                                        // Record this as from module.exports
                                        E::CommonJSExportIdentifier::new(
                                            ref_,
                                            E::CommonJSExportIdentifierBase::ModuleDotExports,
                                        ),
                                        name_loc,
                                    ));
                                } else if p.options.features.commonjs_at_runtime
                                    && used_as.is_assigned()
                                {
                                    p.has_commonjs_export_names = true;
                                }
                            }
                        }
                    }
                    E::Special::HotEnabled | E::Special::HotDisabled => {
                        let enabled = p.options.features.hot_module_reloading;
                        if name == b"data" {
                            return Some(if enabled {
                                Expr {
                                    data: js_ast::ExprData::ESpecial(E::Special::HotData),
                                    loc,
                                }
                            } else {
                                Expr::init(E::Object::default(), loc)
                            });
                        }
                        if name == b"accept" {
                            if !enabled {
                                p.method_call_must_be_replaced_with_undefined = true;
                                return Some(Expr {
                                    data: js_ast::ExprData::EUndefined(E::Undefined),
                                    loc,
                                });
                            }
                            return Some(Expr {
                                data: js_ast::ExprData::ESpecial(E::Special::HotAccept),
                                loc,
                            });
                        }
                        // Membership check over 7 fixed keys.
                        let in_lookup_table = matches!(
                            name,
                            b"decline"
                                | b"dispose"
                                | b"prune"
                                | b"invalidate"
                                | b"on"
                                | b"off"
                                | b"send"
                        );
                        if in_lookup_table {
                            if enabled {
                                return Some(Expr::init(
                                    E::Dot {
                                        target: Expr::init_identifier(p.hmr_api_ref, target.loc),
                                        name: name_static,
                                        name_loc,
                                        ..Default::default()
                                    },
                                    loc,
                                ));
                            } else {
                                p.method_call_must_be_replaced_with_undefined = true;
                                return Some(Expr {
                                    data: js_ast::ExprData::EUndefined(E::Undefined),
                                    loc,
                                });
                            }
                        } else {
                            // This error is a bit out of place since the HMR
                            // API is validated in the parser instead of at
                            // runtime. When the API is not validated in this
                            // way, the developer may unintentionally read or
                            // write internal fields of HMRModule.
                            p.log().add_error_fmt(
                                Some(p.source),
                                loc,
                                format_args!(
                                    "import.meta.hot.{} does not exist",
                                    bstr::BStr::new(name)
                                ),
                            );
                            return Some(Expr {
                                data: js_ast::ExprData::EUndefined(E::Undefined),
                                loc,
                            });
                        }
                    }
                    _ => {}
                },
                _ => {}
            }
            break 'sw;
        }

        None
    }

    fn maybe_rewrite_property_access_for_namespace(
        &mut self,
        name: &'a [u8],
        target: &Expr,
        loc: bun_ast::Loc,
        name_loc: bun_ast::Loc,
    ) -> Option<Expr> {
        let p = self;
        let map: &js_ast::TSNamespaceMemberMap = &p.ts_namespace.map.unwrap();
        if let Some(value) = map.get(name) {
            match value.data {
                js_ast::ts::Data::EnumNumber(num) => {
                    p.ignore_usage_of_identifier_in_dot_chain(*target);
                    return Some(p.wrap_inlined_enum(
                        Expr {
                            loc,
                            data: js_ast::ExprData::ENumber(E::Number::new(num)),
                        },
                        name,
                    ));
                }

                js_ast::ts::Data::EnumString(str_ptr) => {
                    p.ignore_usage_of_identifier_in_dot_chain(*target);
                    let value = p.new_expr(&*str_ptr, loc);
                    return Some(p.wrap_inlined_enum(value, name));
                }

                js_ast::ts::Data::Namespace(namespace) => {
                    // If this isn't a constant, return a clone of this property access
                    // but with the namespace member data associated with it so that
                    // more property accesses off of this property access are recognized.
                    let name_static = E::Str::new(name);
                    let expr = p.new_expr(
                        E::Dot {
                            target: *target,
                            name: name_static,
                            name_loc,
                            ..Default::default()
                        },
                        loc,
                    );

                    p.ts_namespace = crate::p::RecentlyVisitedTSNamespace {
                        expr: expr.data,
                        map: Some(namespace),
                    };

                    return Some(expr);
                }

                _ => {}
            }
        }

        None
    }

    pub(crate) fn check_if_defined_helper(&mut self, expr: Expr) -> Result<Expr, crate::Error> {
        let p = self;
        let flags = if matches!(expr.data, js_ast::ExprData::EIdentifier(_)) {
            E::UnaryFlags::WAS_ORIGINALLY_TYPEOF_IDENTIFIER
        } else {
            E::UnaryFlags::empty()
        };
        let left = p.new_expr(
            E::Unary {
                op: js_ast::OpCode::UnTypeof,
                value: expr,
                flags,
            },
            bun_ast::Loc::EMPTY,
        );
        let right = p.new_expr(E::EString::from_static(b"undefined"), bun_ast::Loc::EMPTY);
        Ok(p.new_expr(
            E::Binary {
                op: js_ast::OpCode::BinStrictEq,
                left,
                right,
            },
            bun_ast::Loc::EMPTY,
        ))
    }

    pub(crate) fn maybe_defined_helper(
        &mut self,
        identifier_expr: Expr,
    ) -> Result<Expr, crate::Error> {
        let p = self;
        let test = Self::check_if_defined_helper(p, identifier_expr)?;
        let object_ref = p
            .find_symbol(bun_ast::Loc::EMPTY, b"Object")
            .expect("unreachable")
            .r#ref;
        let yes = p.new_expr(E::Identifier::init(object_ref), bun_ast::Loc::EMPTY);
        Ok(p.new_expr(
            E::If {
                test,
                yes,
                no: identifier_expr,
            },
            bun_ast::Loc::EMPTY,
        ))
    }

    pub(crate) fn maybe_comma_spread_error(&mut self, comma_after_spread: bun_ast::Loc) {
        let p = self;
        if comma_after_spread.is_empty() {
            return;
        }

        p.log().add_range_error(
            Some(p.source),
            bun_ast::Range {
                loc: comma_after_spread,
                len: 1,
            },
            b"Unexpected \",\" after rest pattern",
        );
    }
}

fn is_inlined_in_commonjs(property_of_import_meta: &[u8]) -> bool {
    matches!(
        property_of_import_meta,
        b"dir" | b"dirname" | b"file" | b"path" | b"url"
    )
}
