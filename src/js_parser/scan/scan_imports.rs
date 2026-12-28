#![warn(unused_must_use)]
use crate::lower::lower_esm_exports_hmr::ConvertESMExportsForHmr;
use crate::p::P;
use crate::parser::{ImportItemForNamespaceMap, Ref, StmtList};
use bun_ast::{self as js_ast, Expr, G, LocRef, S, Stmt, Symbol, import_record};
use bun_collections::{HashMap, VecExt};
use bun_core::strings;

// `stmts` is a sub-slice of the input `stmts` argument (in-place compacted),
// so it borrows from the caller.
#[derive(Default)]
pub(crate) struct ImportScanner<'a> {
    pub stmts: &'a mut [Stmt],
    /// The names that were taken out of imports while bundling, in source order.
    pub removed_names: Vec<Ref>,
}

// `StoreStr` literal helper — keeps `Some(raw_str(b"…"))` ergonomic at the
// `NamedImport.alias` construction sites below.
#[inline(always)]
fn raw_str(s: &'static [u8]) -> js_ast::StoreStr {
    js_ast::StoreStr::new(s)
}

/// "a" and "b" in "import a = b.c". `None` for "import a = require()".
fn name_and_root_of_alias(decl: &G::Decl) -> Option<(Ref, Ref)> {
    let js_ast::b::B::BIdentifier(name) = decl.binding.data else {
        return None;
    };
    Some((name.r#ref, decl.value?.root_of_dot_chain()?))
}

fn as_import_equals(stmt: &Stmt) -> Option<js_ast::StoreRef<S::Local>> {
    match stmt.data {
        js_ast::StmtData::SLocal(s) if s.origin.is_ts_import_equals() && !s.is_export => Some(s),
        _ => None,
    }
}

impl<const TYPESCRIPT: bool> P<'_, '_, TYPESCRIPT> {
    /// Removes unused import-equals statements, since those likely correspond to types instead of values.
    /// Unlike in esbuild this goes before the imports are scanned, so a name that only they read is not imported.
    pub(crate) fn scan_for_unused_ts_import_equals(&mut self, parts: &mut [js_ast::Part]) {
        let stmts = parts.iter().flat_map(|part| part.stmts.iter());
        let mut locals: Vec<_> = stmts.filter_map(as_import_equals).collect();
        if locals.is_empty() {
            return;
        }
        self.remove_unused_aliases(&mut locals);

        for part in parts {
            let stmts = part.stmts.slice_mut();
            let mut stmts_end = 0;
            for i in 0..stmts.len() {
                if as_import_equals(&stmts[i]).is_none_or(|local| !local.decls.is_empty()) {
                    stmts.swap(stmts_end, i);
                    stmts_end += 1;
                }
            }
            part.stmts.truncate(stmts_end);
        }

        // The linker can merge the rest with other declarations.
        for mut local in locals {
            local.origin = S::LocalOrigin::Normal;
        }
    }

    /// The same for the visited body of a namespace, which has every use of its aliases.
    pub(crate) fn scan_namespace_for_unused_ts_import_equals(&mut self, stmts: &mut StmtList<'_>) {
        let mut locals: Vec<_> = stmts.iter().filter_map(as_import_equals).collect();
        if locals.is_empty() {
            return;
        }
        self.remove_unused_aliases(&mut locals);
        stmts.retain(|stmt| as_import_equals(stmt).is_none_or(|local| !local.decls.is_empty()));
    }

    fn remove_unused_aliases(&mut self, locals: &mut [js_ast::StoreRef<S::Local>]) {
        // They can come in any order, and removing one can leave another unused.
        let (mut used, mut released) = (HashMap::<Ref, Ref>::default(), Vec::new());
        let decls = locals.iter().flat_map(|local| local.decls.iter());
        for (name, root) in decls.filter_map(name_and_root_of_alias) {
            if self.is_unused_alias(name) {
                released.push(root);
            } else {
                used.insert(name, root);
            }
        }
        while let Some(root) = released.pop() {
            // Its count is compared with `namespace_tracked_uses`, which can have this use.
            if self.dynamic_import_namespace_locals.contains_key(&root) {
                continue;
            }
            // Not `ignore_usage`: the part can have this use among its property uses, and would lose another one.
            let uses = &mut self.symbols[root.inner_index() as usize].use_count_estimate;
            *uses = uses.saturating_sub(1);
            if self.is_unused_alias(root) {
                released.extend(used.remove(&root));
            }
        }
        for local in locals.iter_mut() {
            local.decls.retain(|decl| {
                name_and_root_of_alias(decl).is_none_or(|(name, _)| !self.is_unused_alias(name))
            });
        }
        if !self.metadata_use_counts.is_empty() {
            self.guard_aliases_of_possible_types(locals, &used);
        }
    }

    /// An alias that `emitDecoratorMetadata` reads may name a type, which has no value:
    /// "import a = b.c.d" => "var a = typeof b === 'undefined' ? undefined : b.c?.d"
    #[cold]
    fn guard_aliases_of_possible_types(
        &mut self,
        locals: &mut [js_ast::StoreRef<S::Local>],
        roots: &HashMap<Ref, Ref>,
    ) {
        use js_ast::{E, ExprData, OptionalChain, symbol::Kind};

        // What it starts with can be an alias too, also one of a scope that is scanned later.
        let decls = locals.iter().flat_map(|local| local.decls.iter());
        for (name, mut root) in decls.filter_map(name_and_root_of_alias) {
            while self.metadata_use_counts.contains(&name)
                && self.symbols[root.inner_index() as usize].kind == Kind::Constant
                && self.metadata_use_counts.insert(root, 1).is_none()
                && let Some(&next) = roots.get(&root)
            {
                root = next;
            }
        }

        for local in locals {
            let mut aliases = local.decls.iter().filter_map(name_and_root_of_alias);
            if aliases.any(|(name, _)| self.metadata_use_counts.contains(&name)) {
                // A class above it reads it first.
                local.kind = S::Kind::KVar;
            }
            for decl in local.decls.slice_mut() {
                let (Some((name, root)), Some(no)) = (name_and_root_of_alias(decl), decl.value)
                else {
                    continue;
                };
                if !self.metadata_use_counts.contains(&name) {
                    continue;
                }
                let root_kind = self.symbols[root.inner_index() as usize].kind;
                let mut target = no;
                while let ExprData::EDot(mut dot) = target.data {
                    target = dot.target;
                    if !dot.is_import_property_use
                        && (root_kind == Kind::Constant || matches!(target.data, ExprData::EDot(_)))
                    {
                        dot.optional_chain = Some(OptionalChain::Start);
                    }
                }
                if root_kind == Kind::Unbound {
                    let test = self.check_if_defined_helper(target);
                    let yes = self.new_expr(E::Undefined {}, no.loc);
                    decl.value = Some(self.new_expr(E::If { test, yes, no }, no.loc));
                }
            }
        }
    }

    fn is_unused_alias(&self, name: Ref) -> bool {
        self.symbols[name.inner_index() as usize].use_count_estimate == 0
    }

    /// A name that only `emitDecoratorMetadata` reads may be a type, and importing one does not link:
    /// `import { A } from "a"; typeof A` => `import * as ns from "a"; typeof ns.A`
    #[cold]
    fn read_possible_types_from_namespace(&mut self, import: &mut S::Import) {
        let (namespace_ref, import_record_index) =
            (import.namespace_ref, import.import_record_index);
        // Its names are read from `globalThis.Bun`, which has no `default`.
        if self.import_records.items()[import_record_index as usize]
            .path
            .text
            == b"bun"
        {
            return;
        }
        let mut star_name_loc = None;
        let mut move_to_namespace = |name: LocRef, alias| {
            let index = name.ref_.inner_index() as usize;
            if self.metadata_use_counts.get(&name.ref_) != Some(&self.ts_use_counts[index]) {
                return false;
            }
            let symbol = &mut self.symbols[index];
            symbol.import_item_status = js_ast::ImportItemStatus::MaybeType;
            symbol.namespace_alias = Some(bun_alloc::ast_box(G::NamespaceAlias {
                namespace_ref,
                alias,
                import_record_index,
                was_originally_property_access: false,
            }));
            star_name_loc = Some(name.loc);
            true
        };

        (import.default_name).take_if(|name| move_to_namespace(*name, raw_str(b"default")));
        let items = import.items.slice_mut();
        let mut items_end = 0;
        for i in 0..items.len() {
            if !move_to_namespace(items[i].name, items[i].alias) {
                items.swap(items_end, i);
                items_end += 1;
            }
        }
        import.items.truncate(items_end);

        // The record gets no `CONTAINS_IMPORT_STAR`: the linker still binds these by name.
        if let Some(loc) = star_name_loc {
            import.star_name_loc = loc;
            let name = self.temp_var_name(self.load_name_from_ref(namespace_ref));
            self.symbols[namespace_ref.inner_index() as usize].original_name = name;
        }
    }
}

impl<'a> ImportScanner<'a> {
    // Only the parser P is handled here — the bundler scans imports via its own
    // path and does not go through this function.
    pub(crate) fn scan<'p, const TYPESCRIPT: bool>(
        p: &mut P<'p, '_, TYPESCRIPT>,
        stmts: &'a mut [Stmt],
        will_transform_to_common_js: bool,
        mut hot_module_reloading_context: Option<&mut ConvertESMExportsForHmr>,
    ) -> Result<ImportScanner<'a>, crate::Error> {
        let is_hot_module_reloading = hot_module_reloading_context.is_some();
        let mut scanner = ImportScanner::default();
        let mut stmts_end: usize = 0;
        // `arena` (p.arena) dropped — see §Allocators (AST crate).
        // Arena allocs below go through `p.arena` (a &Bump) where they persist.
        let is_typescript_enabled: bool = TYPESCRIPT;

        for i in 0..stmts.len() {
            // Index directly to allow in-place mutation + reassignment.
            let mut stmt = stmts[i]; // copy
            match stmt.data {
                js_ast::StmtData::SImport(mut import_ptr) => {
                    let st: &mut S::Import = &mut *import_ptr;

                    // Minifying JavaScript drops the unused names and keeps the statement.
                    let minifies_names = !is_typescript_enabled
                        && p.options.bundle
                        && p.should_mangle()
                        // The uses of "$RefreshReg$" and "$RefreshSig$" are not counted
                        && !p.options.features.react_fast_refresh
                        && !p.module_scope().contains_direct_eval;

                    let import_record_index = st.import_record_index;
                    let record = &mut p.import_records.items_mut()[import_record_index as usize];
                    if record.path.namespace == crate::Macro::NAMESPACE {
                        // `Path::isMacro()` inlined (no Rust method yet).
                        record.flags.insert(import_record::Flags::IS_UNUSED);
                        record.path.is_disabled = true;
                        continue;
                    }

                    let mut did_remove_star_loc = false;
                    // Without its binding, `import defer` or `import source` would evaluate the module. So the binding goes only with the statement, when only deleted exports used it.
                    let has_phase = record.phase != js_ast::ImportPhase::Evaluation;
                    let keep_unused_imports =
                        !(p.options.features.trim_unused_imports || minifies_names);
                    // Without trimming (JavaScript), exports deleted on request
                    // (`replace_exports`) still take the imports that only they used: a binding
                    // goes when its only uses were in them. An import that nothing used stays, for
                    // its side effects.
                    let only_deleted_exports_uses =
                        keep_unused_imports && p.options.replace_exports.is_some();
                    macro_rules! removable {
                        ($ref_:expr) => {{
                            let index = $ref_.inner_index();
                            p.symbols[index as usize].use_count_estimate == 0
                                && (!(only_deleted_exports_uses || has_phase)
                                    || p.used_by_deleted_exports.contains(&index))
                        }};
                    }
                    // TypeScript always trims unused imports. This is important for
                    // correctness since some imports might be fake (only in the type
                    // system and used for type-only imports).
                    if !keep_unused_imports || only_deleted_exports_uses {
                        let mut found_imports = false;
                        let mut is_unused_in_typescript = true;

                        if let Some(default_name) = st.default_name {
                            found_imports = true;

                            // TypeScript has a separate definition of unused
                            if is_typescript_enabled
                                && p.ts_use_counts[default_name.ref_.inner_index() as usize] != 0
                            {
                                is_unused_in_typescript = false;
                            }

                            // Remove the symbol if it's never used outside a dead code region
                            if removable!(default_name.ref_) {
                                st.default_name = None;
                                if p.options.bundle {
                                    scanner.removed_names.push(default_name.ref_);
                                }
                            }
                        }

                        // Remove the star import if it's unused
                        if !st.star_name_loc.is_empty() {
                            found_imports = true;

                            // TypeScript has a separate definition of unused
                            if is_typescript_enabled
                                && p.ts_use_counts[st.namespace_ref.inner_index() as usize] != 0
                            {
                                is_unused_in_typescript = false;
                            }

                            // Remove the symbol if it's never used outside a dead code region
                            if removable!(st.namespace_ref) {
                                // Make sure we don't remove this if it was used for a property
                                // access while bundling
                                let mut has_any = false;

                                if let Some(entry) =
                                    p.import_items_for_namespace.get(&st.namespace_ref)
                                {
                                    // The items that only deleted exports read go with them.
                                    has_any = entry.values().iter().any(|item| {
                                        let index = item.ref_.inner_index();
                                        p.symbols[index as usize].use_count_estimate > 0
                                            || !p.used_by_deleted_exports.contains(&index)
                                    });
                                }

                                if !has_any {
                                    st.star_name_loc = bun_ast::Loc::EMPTY;
                                    did_remove_star_loc = true;
                                }
                            }
                        }

                        // Remove items if they are unused
                        let items: &mut [js_ast::ClauseItem] = st.items.slice_mut();
                        if !items.is_empty() {
                            found_imports = true;
                            let mut items_end: usize = 0;
                            let len = items.len();
                            for idx in 0..len {
                                let ref_ = items[idx].name.ref_;

                                // TypeScript has a separate definition of unused
                                if is_typescript_enabled
                                    && p.ts_use_counts[ref_.inner_index() as usize] != 0
                                {
                                    is_unused_in_typescript = false;
                                }

                                // Remove the symbol if it's never used outside a dead code region
                                if !removable!(ref_) {
                                    if items_end < idx {
                                        items[items_end] = items[idx];
                                    }
                                    items_end += 1;
                                } else if p.options.bundle {
                                    scanner.removed_names.push(ref_);
                                }
                            }

                            st.items.truncate(items_end);
                        }

                        // -- Original Comment --
                        // Omit this statement if we're parsing TypeScript and all imports are
                        // unused. Note that this is distinct from the case where there were
                        // no imports at all (e.g. "import 'foo'"). In that case we want to keep
                        // the statement because the user is clearly trying to import the module
                        // for side effects.
                        //
                        // This culling is important for correctness when parsing TypeScript
                        // because a) the TypeScript compiler does this and we want to match it
                        // and b) this may be a fake module that only exists in the type system
                        // and doesn't actually exist in reality.
                        //
                        // We do not want to do this culling in JavaScript though because the
                        // module may have side effects even if all imports are unused.
                        // -- Original Comment --

                        // jarred: I think, in this project, we want this behavior, even in JavaScript.
                        // I think this would be a big performance improvement.
                        // The less you import, the less code you transpile.
                        // Side-effect imports are nearly always done through identifier-less imports
                        // e.g. `import 'fancy-stylesheet-thing/style.css';`
                        // This is a breaking change though. We can make it an option with some guardrail
                        // so maybe if it errors, it shows a suggestion "retry without trimming unused imports"
                        // Exports deleted on request (`replace_exports`) take the imports that only
                        // they used with them.
                        let unused_after_deleted_exports = p.options.replace_exports.is_some()
                            && found_imports
                            && st.star_name_loc.is_empty()
                            // SAFETY: arena-owned slice; see above.
                            && st.items.slice().is_empty()
                            && st.default_name.is_none();
                        if unused_after_deleted_exports
                            || (!keep_unused_imports
                                && is_typescript_enabled
                                && found_imports
                                && is_unused_in_typescript)
                            || (!is_typescript_enabled
                                && p.options.features.trim_unused_imports
                                && found_imports
                                && st.star_name_loc.is_empty()
                                // SAFETY: arena-owned slice; see above.
                                && st.items.slice().is_empty()
                                && st.default_name.is_none())
                        {
                            // internal imports are presumed to be always used
                            // require statements cannot be stripped
                            if !record.flags.contains(import_record::Flags::IS_INTERNAL)
                                && !record
                                    .flags
                                    .contains(import_record::Flags::WAS_ORIGINALLY_REQUIRE)
                            {
                                record.flags.insert(import_record::Flags::IS_UNUSED);
                                continue;
                            }
                        }
                    }

                    let namespace_ref = st.namespace_ref;
                    if did_remove_star_loc && p.options.bundle {
                        let path = p.import_records.items()[import_record_index as usize]
                            .path
                            .text;
                        p.symbols[namespace_ref.inner_index() as usize].original_name =
                            p.import_namespace_name(path);
                    }
                    // `import defer * as ns` must keep its namespace binding
                    // (see the matching guard above): converting it to a
                    // clause import would lose the defer phase entirely.
                    let convert_star_to_clause = !p.options.bundle
                        && !has_phase
                        && (p.symbols[namespace_ref.inner_index() as usize].use_count_estimate
                            == 0);

                    if convert_star_to_clause && !keep_unused_imports {
                        st.star_name_loc = bun_ast::Loc::EMPTY;
                    }

                    if is_typescript_enabled {
                        let default_binding = st.default_name.map(|name| (name.ref_, name.loc));
                        let star_binding = st
                            .star_name_loc
                            .to_nullable()
                            .map(|loc| (st.namespace_ref, loc));
                        let item_bindings = st
                            .items
                            .slice()
                            .iter()
                            .map(|item| (item.name.ref_, item.name.loc));

                        for (name_ref, import_loc) in default_binding
                            .into_iter()
                            .chain(star_binding)
                            .chain(item_bindings)
                        {
                            // Only report source-level re-declarations: `ReplaceWithNew`
                            // links the import to the symbol that took over the scope
                            // member, while generated symbols (e.g. JSX runtime imports)
                            // link the other way.
                            let symbol = &p.symbols[name_ref.inner_index() as usize];
                            if !symbol.has_link() {
                                continue;
                            }
                            // Follow the chain of replacements to the live symbol.
                            let link = js_ast::symbol::follow_symbols(&p.symbols, name_ref);
                            let name = symbol.original_name;
                            let member = p
                                .module_scope()
                                .get_member_with_hash(name, js_ast::Scope::get_member_hash(name));
                            if let Some(member) = member {
                                if member.ref_.eql(link) {
                                    p.log().add_symbol_already_declared_error(
                                        p.source, name, member.loc, import_loc,
                                    );
                                }
                            }
                        }
                    }

                    let record = &mut p.import_records.items_mut()[import_record_index as usize];
                    if record.kind == js_ast::ImportKind::Dynamic {
                        stmts[stmts_end] = p.lower_import_to_dynamic(st, stmt.loc);
                        stmts_end += 1;
                        continue;
                    }

                    if st.default_name.is_some() {
                        record
                            .flags
                            .insert(import_record::Flags::CONTAINS_DEFAULT_ALIAS);
                    }

                    // borrow (not clone) — disjoint-field borrow vs. the
                    // `p.symbols` / `p.named_imports` / `p.declared_symbols` writes
                    // below. `None` stands in for `ImportItemForNamespaceMap.init()`.
                    let existing_items: Option<&ImportItemForNamespaceMap> =
                        p.import_items_for_namespace.get(&namespace_ref);
                    let existing_count = existing_items.map(|m| m.count()).unwrap_or(0);

                    // SAFETY: arena-owned slice; valid for AST arena lifetime.
                    let st_items: &[js_ast::ClauseItem] = st.items.slice();

                    if p.options.bundle {
                        if !st.star_name_loc.is_empty() && existing_count > 0 {
                            let existing = existing_items.unwrap();
                            // Map keys are Box<[u8]> that drop with the parser; copy into the
                            // AST arena so the `StoreStr` stored on NamedImport / NamespaceAlias
                            // stays valid through linking and printing.
                            let arena = p.arena;
                            let mut sorted: Vec<&[u8]> = Vec::with_capacity(existing_count);
                            for alias in existing.keys() {
                                sorted.push(arena.alloc_slice_copy(alias));
                            }
                            strings::sort_desc(&mut sorted);
                            p.named_imports.ensure_unused_capacity(sorted.len());

                            // Create named imports for these property accesses. This will
                            // cause missing imports to generate useful warnings.
                            //
                            // It will also improve bundling efficiency for internal imports
                            // by still converting property accesses off the namespace into
                            // bare identifiers even if the namespace is still needed.
                            for alias in &sorted {
                                let item: LocRef = *existing.get(alias).unwrap();
                                p.named_imports.put(
                                    item.ref_,
                                    js_ast::NamedImport {
                                        alias: Some(js_ast::StoreStr::new(*alias)),
                                        alias_loc: item.loc,
                                        namespace_ref,
                                        import_record_index: st.import_record_index,
                                        local_parts_with_uses: bun_alloc::AstAlloc::vec(),
                                        alias_is_star: false,
                                        is_exported: false,
                                    },
                                );

                                let name: LocRef = item;
                                let name_ref = name.ref_;

                                // Make sure the printer prints this as a property access
                                let symbol: &mut Symbol =
                                    &mut p.symbols[name_ref.inner_index() as usize];
                                let original_name = symbol.original_name;

                                symbol.namespace_alias =
                                    Some(bun_alloc::ast_box(G::NamespaceAlias {
                                        namespace_ref,
                                        alias: js_ast::StoreStr::new(*alias),
                                        import_record_index: st.import_record_index,
                                        was_originally_property_access: !st
                                            .star_name_loc
                                            .is_empty()
                                            && existing.contains(original_name),
                                    }));

                                // Also record these automatically-generated top-level namespace alias symbols
                                p.declared_symbols
                                    .append(js_ast::DeclaredSymbol {
                                        ref_: name_ref,
                                        is_top_level: true,
                                    })
                                    .expect("unreachable");
                            }
                        }

                        p.named_imports.ensure_unused_capacity(
                            st_items.len()
                                + usize::from(st.default_name.is_some())
                                + usize::from(!st.star_name_loc.is_empty()),
                        );

                        if let Some(loc) = st.star_name_loc.to_nullable() {
                            record
                                .flags
                                .insert(import_record::Flags::CONTAINS_IMPORT_STAR);
                            p.named_imports.put_assume_capacity(
                                namespace_ref,
                                js_ast::NamedImport {
                                    alias_is_star: true,
                                    alias: Some(raw_str(b"")),
                                    alias_loc: loc,
                                    namespace_ref: Ref::NONE,
                                    import_record_index: st.import_record_index,
                                    local_parts_with_uses: bun_alloc::AstAlloc::vec(),
                                    is_exported: false,
                                },
                            );
                        }

                        if let Some(default) = st.default_name {
                            record
                                .flags
                                .insert(import_record::Flags::CONTAINS_DEFAULT_ALIAS);
                            p.named_imports.put_assume_capacity(
                                default.ref_,
                                js_ast::NamedImport {
                                    alias: Some(raw_str(b"default")),
                                    alias_loc: default.loc,
                                    namespace_ref,
                                    import_record_index: st.import_record_index,
                                    local_parts_with_uses: bun_alloc::AstAlloc::vec(),
                                    alias_is_star: false,
                                    is_exported: false,
                                },
                            );
                        }

                        for item in st_items.iter() {
                            let name: LocRef = item.name;
                            let name_ref = name.ref_;

                            p.named_imports.put_assume_capacity(
                                name_ref,
                                js_ast::NamedImport {
                                    alias: Some(item.alias),
                                    alias_loc: name.loc,
                                    namespace_ref,
                                    import_record_index: st.import_record_index,
                                    local_parts_with_uses: bun_alloc::AstAlloc::vec(),
                                    alias_is_star: false,
                                    is_exported: false,
                                },
                            );
                        }
                    } else {
                        // ESM requires live bindings
                        // CommonJS does not require live bindings
                        // We load ESM in browsers & in Bun.js
                        // We have to simulate live bindings for cases where the code is bundled
                        // We do not know at this stage whether or not the import statement is bundled
                        // This keeps track of the `namespace_alias` incase, at printing time, we determine that we should print it with the namespace
                        for item in st_items.iter() {
                            // SAFETY: `item.alias` is an arena-owned slice valid for 'p.
                            if strings::eql_comptime(item.alias.slice(), b"default") {
                                record
                                    .flags
                                    .insert(import_record::Flags::CONTAINS_DEFAULT_ALIAS);
                            }

                            let name: LocRef = item.name;
                            let name_ref = name.ref_;

                            p.named_imports.put(
                                name_ref,
                                js_ast::NamedImport {
                                    alias: Some(item.alias),
                                    alias_loc: name.loc,
                                    namespace_ref,
                                    import_record_index: st.import_record_index,
                                    local_parts_with_uses: bun_alloc::AstAlloc::vec(),
                                    alias_is_star: false,
                                    is_exported: false,
                                },
                            );

                            // Make sure the printer prints this as a property access
                            let symbol: &mut Symbol =
                                &mut p.symbols[name_ref.inner_index() as usize];
                            if record
                                .flags
                                .contains(import_record::Flags::CONTAINS_IMPORT_STAR)
                                || !st.star_name_loc.is_empty()
                            {
                                let original_name = symbol.original_name;
                                symbol.namespace_alias =
                                    Some(bun_alloc::ast_box(G::NamespaceAlias {
                                        namespace_ref,
                                        alias: item.alias,
                                        import_record_index: st.import_record_index,
                                        was_originally_property_access: !st
                                            .star_name_loc
                                            .is_empty()
                                            && existing_items
                                                .map(|m| m.contains(original_name))
                                                .unwrap_or(false),
                                    }));
                            }
                        }

                        if record
                            .flags
                            .contains(import_record::Flags::WAS_ORIGINALLY_REQUIRE)
                        {
                            let symbol = &mut p.symbols[namespace_ref.inner_index() as usize];
                            symbol.namespace_alias = Some(bun_alloc::ast_box(G::NamespaceAlias {
                                namespace_ref,
                                alias: js_ast::StoreStr::EMPTY,
                                import_record_index: st.import_record_index,
                                was_originally_property_access: false,
                            }));
                        }
                    }

                    p.import_records_for_current_part
                        .push(st.import_record_index);

                    if !st.star_name_loc.is_empty() {
                        record
                            .flags
                            .insert(import_record::Flags::CONTAINS_IMPORT_STAR);
                    }
                    if st.default_name.is_some() {
                        record
                            .flags
                            .insert(import_record::Flags::CONTAINS_DEFAULT_ALIAS);
                    }

                    for item in st_items.iter() {
                        // SAFETY: arena-owned slice valid for 'p.
                        let alias = item.alias.slice();
                        if strings::eql_comptime(alias, b"default") {
                            record
                                .flags
                                .insert(import_record::Flags::CONTAINS_DEFAULT_ALIAS);
                        }
                        if strings::eql_comptime(alias, b"__esModule") {
                            record
                                .flags
                                .insert(import_record::Flags::CONTAINS_ES_MODULE_ALIAS);
                        }
                    }

                    if is_typescript_enabled
                        && !p.metadata_use_counts.is_empty()
                        && !keep_unused_imports
                        && !has_phase
                        && !is_hot_module_reloading
                        && st.star_name_loc.is_empty()
                        && !p.module_scope().contains_direct_eval
                    {
                        p.read_possible_types_from_namespace(st);
                    }
                }

                js_ast::StmtData::SFunction(st) => {
                    if st.func.flags.contains(bun_ast::flags::Function::IsExport) {
                        if let Some(name) = st.func.name {
                            let original_name =
                                p.symbols[name.ref_.inner_index() as usize].original_name;
                            p.record_export(name.loc, original_name, name.ref_);
                        } else {
                            p.log().add_range_error(
                                Some(p.source),
                                bun_ast::Range {
                                    loc: st.func.open_parens_loc,
                                    len: 2,
                                },
                                b"Exported functions must have a name",
                            );
                        }
                    }
                }
                js_ast::StmtData::SClass(st) => {
                    if st.is_export {
                        if let Some(name) = st.class.class_name {
                            let original_name =
                                p.symbols[name.ref_.inner_index() as usize].original_name;
                            p.record_export(name.loc, original_name, name.ref_);
                        } else {
                            p.log().add_range_error(
                                Some(p.source),
                                bun_ast::Range {
                                    loc: st.class.body_loc,
                                    len: 0,
                                },
                                b"Exported classes must have a name",
                            );
                        }
                    }
                }
                js_ast::StmtData::SLocal(st) => {
                    if st.is_export {
                        for decl in st.decls.slice() {
                            p.record_exported_binding(decl.binding);
                        }
                    }
                }
                js_ast::StmtData::SExportDefault(mut st) => {
                    // Capture default_name now and record the export after the body below.
                    let deferred_default_name = st.default_name;
                    let alias_of_import = match &st.value {
                        js_ast::StmtOrExpr::Expr(expr) if p.options.bundle => {
                            let ref_ = match expr.data {
                                js_ast::ExprData::EIdentifier(id) => id.ref_,
                                js_ast::ExprData::EImportIdentifier(id) => id.ref_,
                                _ => Ref::NONE,
                            };
                            if ref_.is_symbol()
                                && p.symbols[ref_.inner_index() as usize].kind
                                    == js_ast::symbol::Kind::Import
                                && p.symbols[ref_.inner_index() as usize].import_item_status
                                    != js_ast::ImportItemStatus::Generated
                            {
                                ref_
                            } else {
                                Ref::NONE
                            }
                        }
                        _ => Ref::NONE,
                    };

                    // Rewrite this export to be:
                    // exports.default =
                    // But only if it's anonymous
                    // This monomorphization is the parser `P` only (see fn-level TODO).
                    if !is_hot_module_reloading && will_transform_to_common_js {
                        let expr = core::mem::take(&mut st.value).to_expr();
                        // Arena allocation that persists in the AST.
                        let export_default_args = p.arena.alloc_slice_fill_default::<Expr>(2);
                        export_default_args[0] = p.module_exports(expr.loc);
                        export_default_args[1] = expr;
                        let args = js_ast::ExprNodeList::from_arena_slice(export_default_args);
                        let value = p.call_runtime(expr.loc, b"__exportDefault", args);
                        stmt = p.s(
                            S::SExpr {
                                value,
                                does_not_affect_tree_shaking: false,
                            },
                            expr.loc,
                        );
                    }
                    let _ = &mut st;

                    // This is defer'd so that we still record export default for identifiers
                    if let Some(ref_) = deferred_default_name.ref_.to_nullable() {
                        p.record_export(deferred_default_name.loc, b"default", ref_);
                        if alias_of_import.is_valid() {
                            p.export_default_alias_of_import = alias_of_import;
                        }
                    }
                }
                js_ast::StmtData::SExportClause(st) => {
                    // SAFETY: arena-owned slice valid for 'p.
                    for item in st.items.slice().iter() {
                        // SAFETY: arena-owned alias slice valid for 'p.
                        let alias: &'p [u8] = item.alias.slice();
                        p.record_export(item.alias_loc, alias, item.name.ref_);
                    }
                }
                js_ast::StmtData::SExportStar(st) => {
                    p.import_records_for_current_part
                        .push(st.import_record_index);

                    if let Some(alias) = &st.alias {
                        // "export * as ns from 'path'"
                        p.named_imports.put(
                            st.namespace_ref,
                            js_ast::NamedImport {
                                alias: None,
                                alias_is_star: true,
                                alias_loc: alias.loc,
                                namespace_ref: Ref::NONE,
                                import_record_index: st.import_record_index,
                                is_exported: true,
                                local_parts_with_uses: bun_alloc::AstAlloc::vec(),
                            },
                        );
                        let original: &'p [u8] = alias.original_name.slice();
                        p.record_export(alias.loc, original, st.namespace_ref);
                        p.import_records.items_mut()[st.import_record_index as usize]
                            .flags
                            .insert(import_record::Flags::CONTAINS_IMPORT_STAR);
                    } else if !is_hot_module_reloading {
                        // "export * from 'path'"
                        // (HMR lowering may merge the statement: `convert_stmt` lists the record it keeps)
                        p.export_star_import_records.push(st.import_record_index);
                    }
                }
                js_ast::StmtData::SExportFrom(st) => {
                    p.import_records_for_current_part
                        .push(st.import_record_index);
                    // SAFETY: arena-owned slice valid for 'p.
                    let items = st.items.slice();
                    p.named_imports.ensure_unused_capacity(items.len());
                    for item in items.iter() {
                        let ref_ = item.name.ref_;
                        // Note that the imported alias is not item.Alias, which is the
                        // exported alias. This is somewhat confusing because each
                        // SExportFrom statement is basically SImport + SExportClause in one.
                        p.named_imports.put(
                            ref_,
                            js_ast::NamedImport {
                                alias_is_star: false,
                                alias: Some(item.original_name),
                                alias_loc: item.name.loc,
                                namespace_ref: st.namespace_ref,
                                import_record_index: st.import_record_index,
                                is_exported: true,
                                local_parts_with_uses: bun_alloc::AstAlloc::vec(),
                            },
                        );
                        // SAFETY: arena-owned alias slice valid for 'p.
                        let alias: &'p [u8] = item.alias.slice();
                        p.record_export(item.name.loc, alias, ref_);

                        let record =
                            &mut p.import_records.items_mut()[st.import_record_index as usize];
                        // SAFETY: arena-owned slice valid for 'p.
                        let original = item.original_name.slice();
                        if strings::eql_comptime(original, b"default") {
                            record
                                .flags
                                .insert(import_record::Flags::CONTAINS_DEFAULT_ALIAS);
                        } else if strings::eql_comptime(original, b"__esModule") {
                            record
                                .flags
                                .insert(import_record::Flags::CONTAINS_ES_MODULE_ALIAS);
                        }
                    }
                }
                _ => {}
            }

            if let Some(context) = &mut hot_module_reloading_context {
                context.convert_stmt(p, stmt)?;
            } else {
                stmts[stmts_end] = stmt;
                stmts_end += 1;
            }
        }

        if !is_hot_module_reloading {
            scanner.stmts = &mut stmts[0..stmts_end];
        }

        Ok(scanner)
    }
}
