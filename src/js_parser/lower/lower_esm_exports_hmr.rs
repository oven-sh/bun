#![warn(unused_must_use)]
use bun_alloc::{AllocError, AstAlloc, AstArena};
use bun_ast::import_record;
use bun_collections::VecExt;
use bun_collections::{HashMap, StringArrayHashMap};

use crate::p::P;
use crate::parser::{ReactRefresh, Ref};
use bun_ast::{self as js_ast, B, Binding, E, Expr, G, S, Stmt};

/// Builds `hmr.namespace = { ... }` for the closure that declares a dev server module (`convertStmtsForChunkForDevServer`).
pub(crate) struct ConvertESMExportsForHmr<'a> {
    pub last_part: &'a mut js_ast::Part,
    pub imports_seen: StringArrayHashMap<ImportRef>,
    pub exports: Vec<HmrExport>,
    pub stmts: Vec<Stmt>,
    /// The local that holds the namespace object for the stores of the body, once one needs it.
    pub namespace_ref: Ref,
}

pub(crate) enum HmrExport {
    Property(G::Property),
    /// A value that the object can hold without its `binding`. In a module with a body, `stmts[at]` initializes it.
    Moved {
        key: Expr,
        value: Expr,
        binding: Option<Binding>,
        at: usize,
        stored: bool,
    },
    /// A local that nothing assigns after its declaration: a property, or a store in the body.
    Local {
        key: Expr,
        ref_: Ref,
        state: LocalExport,
    },
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum LocalExport {
    /// No top-level declaration was found.
    Unknown,
    /// The outer closure initializes it.
    Declared,
    /// The body initializes it, and adds it to the namespace there.
    Stored,
}

#[derive(Default)]
pub(crate) struct ImportRef {
    /// Index into ConvertESMExportsForHmr.stmts
    pub stmt_index: u32,
}

struct DeduplicatedImportResult {
    pub namespace_ref: Ref,
    pub import_record_index: u32,
}

impl<'a> ConvertESMExportsForHmr<'a> {
    // Note: takes the concrete `P<'p, '_, TS>`; `AstBuilder` instead
    // open-codes the equivalent transform (see bundler/AstBuilder.rs).
    pub(crate) fn convert_stmt<'p, const TS: bool>(
        &mut self,
        p: &mut P<'p, '_, TS>,
        stmt: Stmt,
    ) -> Result<(), AllocError> {
        let new_stmt: Stmt = match stmt.data {
            js_ast::StmtData::SLocal(mut st) => 'stmt: {
                if !st.is_export {
                    break 'stmt stmt;
                }

                st.is_export = false;

                let mut new_len: usize = 0;
                // Note: reshaped for borrowck — index loop instead of `|*decl_ptr|`.
                let decls_len = st.decls.len_u32() as usize;
                for i in 0..decls_len {
                    let G::Decl { binding, value } = st.decls[i];
                    let Some(value) = value else {
                        st.decls[new_len] = G::Decl {
                            binding,
                            value: None,
                        };
                        new_len += 1;
                        self.visit_binding_to_export(p, binding);
                        continue;
                    };

                    match binding.data {
                        B::B::BMissing(_) => {}

                        B::B::BIdentifier(id) => {
                            let id_ref = id.r#ref;
                            let symbol = &p.symbols[id_ref.inner_index() as usize];

                            // if the symbol is not used, we don't need to preserve
                            // a binding in this scope. we can move it to the exports object.
                            if is_unused(p, id_ref)
                                && !can_be_assigned(p, id_ref)
                                && value.can_be_moved()
                            {
                                let name = E::EString::init(symbol.original_name);
                                let key = Expr::allocate(p.arena, name, binding.loc);
                                self.move_to_namespace(key, value, Some(binding));
                            } else {
                                st.decls[new_len] = G::Decl {
                                    binding,
                                    value: Some(value),
                                };
                                new_len += 1;
                                self.visit_binding_to_export(p, binding);
                            }
                        }

                        _ => {
                            st.decls[new_len] = G::Decl {
                                binding,
                                value: Some(value),
                            };
                            new_len += 1;
                            self.visit_binding_to_export(p, binding);
                        }
                    }
                }
                if new_len == 0 {
                    return Ok(());
                }
                st.decls.truncate(new_len);

                break 'stmt stmt;
            }
            js_ast::StmtData::SExportDefault(st) => 'stmt: {
                let default_key = Expr::allocate(p.arena, E::EString::init(b"default"), stmt.loc);
                // When React Fast Refresh needs to tag the default export, the statement
                // cannot be moved, since a local reference is required.
                if p.options.features.react_fast_refresh
                    && let js_ast::StmtOrExpr::Stmt(s) = &st.value
                    && let js_ast::StmtData::SFunction(f) = s.data
                    && let Some(symbol) = f.func.name
                    && ReactRefresh::is_componentish_name(
                        p.symbols[symbol.ref_.inner_index() as usize].original_name,
                    )
                {
                    // Lower to a function statement, and reference the function in the export list.
                    self.visit_ref_to_export(p, symbol.ref_, Some(b"default".into()), stmt.loc);
                    break 'stmt *s;
                }

                // Try to move the value into the namespace object.
                let can_be_moved = match &st.value {
                    js_ast::StmtOrExpr::Stmt(s) => match s.data {
                        js_ast::StmtData::SClass(c) => {
                            c.class.can_be_moved()
                                && c.class
                                    .class_name
                                    .is_none_or(|name| is_unused(p, name.ref_))
                        }
                        js_ast::StmtData::SFunction(f) => {
                            f.func.name.is_none_or(|name| is_unused(p, name.ref_))
                        }
                        _ => unreachable!(),
                    },
                    js_ast::StmtOrExpr::Expr(e) => e.can_be_moved(),
                };
                if can_be_moved {
                    let value = st.value.to_expr(p.arena);
                    if matches!(value.data, js_ast::ExprData::EFunction(_)) {
                        // A function declaration: it is there before the body of the module runs.
                        self.exports.push(HmrExport::Property(G::Property {
                            key: Some(default_key),
                            value: Some(value),
                            ..Default::default()
                        }));
                    } else {
                        self.move_to_namespace(default_key, value, None);
                    }
                    return Ok(());
                }

                match &st.value {
                    js_ast::StmtOrExpr::Expr(value) => {
                        if let js_ast::ExprData::EIdentifier(id) = value.data {
                            let symbol = &p.symbols[id.ref_.inner_index() as usize];
                            // The variable of `import * as ns`, which an import cycle binds after the module is declared.
                            if symbol.kind == js_ast::symbol::Kind::Import {
                                let name = Some(b"default".into());
                                self.visit_ref_to_export(p, id.ref_, name, stmt.loc);
                                return Ok(());
                            }
                            if symbol.kind != js_ast::symbol::Kind::Unbound
                                && !can_be_assigned(p, id.ref_)
                            {
                                self.exports.push(HmrExport::Local {
                                    key: default_key,
                                    ref_: id.ref_,
                                    state: LocalExport::Unknown,
                                });
                                return Ok(());
                            }
                        }
                        self.exports
                            .push(HmrExport::Property(stored_later(default_key)));
                        // `namespace.default = value`, where the statement is.
                        let target = self.namespace_property(p, b"default".into())?;
                        break 'stmt p.s(
                            S::SExpr {
                                value: Expr::assign(p.arena, target, *value),
                                ..Default::default()
                            },
                            stmt.loc,
                        );
                    }
                    js_ast::StmtOrExpr::Stmt(s) => {
                        let ref_ = match s.data {
                            js_ast::StmtData::SClass(mut class) => {
                                // The visit pass names an anonymous default function
                                // but leaves an anonymous default class unnamed. A
                                // class statement needs a binding, so use the
                                // statement's default name like convertStmtsForChunk.
                                class.class.class_name.get_or_insert(st.default_name).ref_
                            }
                            js_ast::StmtData::SFunction(func) => func.func.name.unwrap().ref_,
                            _ => unreachable!(),
                        };
                        self.visit_ref_to_export(p, ref_, Some(b"default".into()), stmt.loc);
                        break 'stmt *s;
                    }
                }
            }
            js_ast::StmtData::SClass(mut st) => 'stmt: {
                // Strip the "export" keyword
                if !st.is_export {
                    break 'stmt stmt;
                }

                let class_name_ref = st.class.class_name.unwrap().ref_;
                self.visit_ref_to_export(p, class_name_ref, None, stmt.loc);

                st.is_export = false;

                break 'stmt stmt;
            }
            js_ast::StmtData::SFunction(mut st) => 'stmt: {
                // Strip the "export" keyword
                if !st.func.flags.contains(bun_ast::flags::Function::IsExport) {
                    break 'stmt stmt;
                }

                st.func.flags.remove(bun_ast::flags::Function::IsExport);

                self.visit_ref_to_export(p, st.func.name.unwrap().ref_, None, stmt.loc);

                break 'stmt stmt;
            }
            js_ast::StmtData::SExportClause(st) => {
                for item in st.items.iter() {
                    let ref_ = item.name.ref_;
                    self.visit_ref_to_export(p, ref_, Some(item.alias), item.name.loc);
                }

                return Ok(()); // do not emit a statement here
            }
            js_ast::StmtData::SExportFrom(st) => {
                let deduped = self.deduplicated_import(
                    p,
                    st.import_record_index,
                    st.namespace_ref,
                    st.items,
                    stmt.loc,
                    None,
                    stmt.loc,
                );
                for item in st.items.slice_mut().iter_mut() {
                    let ref_ = item.name.ref_;
                    let symbol = &mut p.symbols[ref_.inner_index() as usize];
                    // Always set the namespace alias using the deduplicated import
                    // record. When two `export { ... } from` statements reference
                    // the same source, the second import record is marked unused
                    // and its items are merged into the first. The symbols may
                    // already have a namespace_alias from ImportScanner pointing at
                    // the now-unused record, so we must update it.
                    symbol.namespace_alias = Some(bun_alloc::ast_box(G::NamespaceAlias {
                        namespace_ref: deduped.namespace_ref,
                        alias: item.original_name,
                        import_record_index: deduped.import_record_index,
                        ..Default::default()
                    }));
                    self.visit_ref_to_export(p, ref_, Some(item.alias), item.name.loc);

                    // imports and export statements have their alias +
                    // original_name swapped. this is likely a design bug in
                    // the parser but since everything uses these
                    // assumptions, this hack is simpler than making it
                    // proper
                    core::mem::swap(&mut item.alias, &mut item.original_name);
                }
                return Ok(());
            }
            js_ast::StmtData::SExportStar(st) => {
                let deduped = self.deduplicated_import(
                    p,
                    st.import_record_index,
                    st.namespace_ref,
                    bun_ast::StoreSlice::EMPTY,
                    // 'export * from' reads no binding of the import.
                    if st.alias.is_some() {
                        stmt.loc
                    } else {
                        bun_ast::Loc::EMPTY
                    },
                    None,
                    stmt.loc,
                );

                if let Some(alias) = &st.alias {
                    // 'export * as ns from' creates one named property.
                    self.exports.push(HmrExport::Property(G::Property {
                        key: Some(Expr::allocate(
                            p.arena,
                            E::EString::init(alias.original_name.slice()),
                            stmt.loc,
                        )),
                        value: Some(import_identifier(deduped.namespace_ref, stmt.loc)),
                        ..Default::default()
                    }));
                } else {
                    // The runtime defines the names of 'export * from'.
                    p.export_star_import_records
                        .push(deduped.import_record_index);
                }
                return Ok(());
            }
            // De-duplicate import statements. It is okay to disregard
            // named/default imports here as we always rewrite them as
            // full qualified property accesses (needed for live-bindings)
            js_ast::StmtData::SImport(st) => {
                // To the HMR runtime the source of a module is another module than the module itself.
                let record = &p.import_records.items()[st.import_record_index as usize];
                if record.phase == bun_ast::ImportPhase::Source {
                    self.stmts.push(stmt);
                    return Ok(());
                }
                let _ = self.deduplicated_import(
                    p,
                    st.import_record_index,
                    st.namespace_ref,
                    st.items,
                    st.star_name_loc,
                    st.default_name,
                    stmt.loc,
                );
                return Ok(());
            }
            _ => stmt,
        };

        self.stmts.push(new_stmt);
        Ok(())
    }

    /// Deduplicates imports, returning a previously used Ref and import record
    /// index if present.
    fn deduplicated_import<'p, const TS: bool>(
        &mut self,
        p: &mut P<'p, '_, TS>,
        import_record_index: u32,
        namespace_ref: Ref,
        items: js_ast::StoreSlice<js_ast::ClauseItem>,
        star_name_loc: bun_ast::Loc,
        default_name: Option<js_ast::LocRef>,
        loc: bun_ast::Loc,
    ) -> DeduplicatedImportResult {
        let path_text = p.import_records.items()[import_record_index as usize]
            .path
            .text;
        let gop = self.imports_seen.get_or_put(path_text);
        if gop.found_existing {
            let stmt_index = gop.value_ptr.stmt_index;
            // Disable this one since an older record is getting used.  It isn't
            // practical to delete this import record entry since an import or
            // require expression can exist.
            p.import_records.items_mut()[import_record_index as usize]
                .flags
                .insert(import_record::Flags::IS_UNUSED);

            let js_ast::StmtData::SImport(mut stmt) = self.stmts[stmt_index as usize].data else {
                unreachable!()
            };
            // The surviving record may have been marked is_unused by barrel
            // optimization (when the first export-from statement's exports
            // were all deferred). Since we are merging new items into it,
            // clear is_unused so the import is actually emitted.
            p.import_records.items_mut()[stmt.import_record_index as usize]
                .flags
                .remove(import_record::Flags::IS_UNUSED);

            let items_len = items.len();
            if items_len > 0 {
                if stmt.items.is_empty() {
                    stmt.items = items;
                } else {
                    // Allocate the concatenated slice in the arena.
                    let prev = stmt.items.slice();
                    let concat = p.arena.alloc_slice_fill_with(prev.len() + items_len, |_| {
                        js_ast::ClauseItem::default()
                    });
                    let (head, tail) = concat.split_at_mut(prev.len());
                    head.copy_from_slice(prev);
                    tail.copy_from_slice(items.slice());
                    stmt.items = bun_ast::StoreSlice::new_mut(concat);
                }
            }
            if namespace_ref.is_valid() {
                if !stmt.namespace_ref.is_valid() {
                    stmt.namespace_ref = namespace_ref;
                    return DeduplicatedImportResult {
                        namespace_ref,
                        import_record_index: stmt.import_record_index,
                    };
                } else {
                    // Erase this namespace ref, but since it may be used in
                    // existing AST trees, a link must be established.
                    let symbol = &mut p.symbols[namespace_ref.inner_index() as usize];
                    symbol.use_count_estimate = 0;
                    symbol.link.set(stmt.namespace_ref);
                    // Note: the concrete `P` always carries `symbol_uses`;
                    // once a `ParserLike` trait is introduced for
                    // AstBuilder, that variant should override this to a no-op.
                    p.forget_part_use(namespace_ref);
                }
            }
            if stmt.star_name_loc.is_empty() {
                if let Some(stl) = star_name_loc.to_nullable() {
                    stmt.star_name_loc = stl;
                }
            }
            if stmt.default_name.is_none() {
                if let Some(dn) = default_name {
                    stmt.default_name = Some(dn);
                }
            }
            return DeduplicatedImportResult {
                namespace_ref: stmt.namespace_ref,
                import_record_index: stmt.import_record_index,
            };
        }

        self.stmts.push(p.s(
            S::Import {
                import_record_index,
                is_single_line: true,
                default_name,
                items,
                namespace_ref,
                star_name_loc,
            },
            loc,
        ));

        *gop.value_ptr = ImportRef {
            stmt_index: u32::try_from(self.stmts.len() - 1).expect("int cast"),
        };
        DeduplicatedImportResult {
            namespace_ref,
            import_record_index,
        }
    }

    fn move_to_namespace(&mut self, key: Expr, value: Expr, binding: Option<Binding>) {
        self.exports.push(HmrExport::Moved {
            key,
            value,
            binding,
            at: self.stmts.len(),
            stored: false,
        });
        self.stmts.push(Stmt::empty());
    }

    fn visit_binding_to_export<'p, const TS: bool>(
        &mut self,
        p: &mut P<'p, '_, TS>,
        binding: Binding,
    ) {
        match binding.data {
            B::B::BMissing(_) => {}
            B::B::BIdentifier(id) => {
                self.visit_ref_to_export(p, id.r#ref, None, binding.loc);
            }
            B::B::BArray(array) => {
                for item in array.items.iter() {
                    self.visit_binding_to_export(p, item.binding);
                }
            }
            B::B::BObject(object) => {
                for item in object.properties.iter() {
                    self.visit_binding_to_export(p, item.value);
                }
            }
        }
    }

    fn visit_ref_to_export<'p, const TS: bool>(
        &mut self,
        p: &mut P<'p, '_, TS>,
        ref_: Ref,
        export_symbol_name: Option<js_ast::StoreStr>,
        loc: bun_ast::Loc,
    ) {
        let symbol = &p.symbols[ref_.inner_index() as usize];
        let is_import = symbol.kind == js_ast::symbol::Kind::Import;
        let key = Expr::allocate(
            p.arena,
            E::EString::init(
                export_symbol_name
                    .as_deref()
                    .unwrap_or(symbol.original_name),
            ),
            loc,
        );
        if !is_import && !can_be_assigned(p, ref_) {
            self.exports.push(local_export(p.arena, key, ref_, loc));
            return;
        }
        self.exports.push(HmrExport::Property(if is_import {
            G::Property {
                key: Some(key),
                value: Some(import_identifier(ref_, loc)),
                ..Default::default()
            }
        } else {
            getter(p.arena, key, Expr::init_identifier(ref_, loc), loc)
        }));
    }

    /// `namespace.name`, to store an export from the body.
    fn namespace_property<'p, const TS: bool>(
        &mut self,
        p: &mut P<'p, '_, TS>,
        name: js_ast::StoreStr,
    ) -> Result<Expr, AllocError> {
        if self.namespace_ref.is_empty() {
            let ref_ = p.generate_temp_ref(Some(b"namespace"));
            self.last_part
                .declared_symbols
                .append(js_ast::DeclaredSymbol {
                    ref_,
                    is_top_level: true,
                })?;
            self.last_part
                .symbol_uses
                .put_no_clobber(ref_, js_ast::symbol::Use::unscoped(1));
            VecExt::append(&mut p.current_scope.generated, ref_);
            self.namespace_ref = ref_;
        }
        Ok(Expr::allocate(
            p.arena,
            E::Dot {
                target: Expr::init_identifier(self.namespace_ref, bun_ast::Loc::EMPTY),
                name,
                name_loc: bun_ast::Loc::EMPTY,
                ..Default::default()
            },
            bun_ast::Loc::EMPTY,
        ))
    }

    /// A module without a body declares each local export. With a body, it declares the functions and the body stores the rest.
    fn resolve_local_exports<'p, const TS: bool>(
        &mut self,
        p: &mut P<'p, '_, TS>,
    ) -> Result<(), AllocError> {
        let has_body = (p.options.features.react_fast_refresh && p.react_refresh.register_used)
            || !self.stmts.iter().all(Stmt::declares_without_running);
        let mut placeholders: Vec<usize> = Vec::new();
        for i in 0..self.exports.len() {
            let HmrExport::Moved {
                key,
                value,
                binding,
                at,
                ..
            } = self.exports[i]
            else {
                if let HmrExport::Local { state, .. } = &mut self.exports[i]
                    && !has_body
                {
                    *state = LocalExport::Declared;
                }
                continue;
            };
            if !has_body || (binding.is_none() && value.is_anonymous_named()) {
                // An anonymous default export takes the name "default" from the object.
                placeholders.push(at);
            } else if let Some(binding) = binding {
                let B::B::BIdentifier(id) = binding.data else {
                    unreachable!()
                };
                self.stmts[at] = p.s(
                    S::Local {
                        decls: G::DeclList::init_one(G::Decl {
                            binding,
                            value: Some(value),
                        }),
                        ..Default::default()
                    },
                    binding.loc,
                );
                self.exports[i] = local_export(p.arena, key, id.r#ref, key.loc);
            } else {
                let target = self.namespace_property(p, b"default".into())?;
                self.stmts[at] = p.s(
                    S::SExpr {
                        value: Expr::assign(p.arena, target, value),
                        ..Default::default()
                    },
                    value.loc,
                );
                if let HmrExport::Moved { stored, .. } = &mut self.exports[i] {
                    *stored = true;
                }
            }
        }
        if !placeholders.is_empty() {
            let mut placeholders = placeholders.into_iter().peekable();
            let mut index = 0;
            self.stmts.retain(|_| {
                index += 1;
                placeholders.next_if_eq(&(index - 1)).is_none()
            });
        }
        if !has_body {
            return Ok(());
        }

        // A second `var` of a name is another symbol, with a link to the first.
        use js_ast::symbol::follow_symbols as root;
        let mut locals: HashMap<Ref, Vec<usize>> = HashMap::default();
        for (i, export) in self.exports.iter().enumerate() {
            if let HmrExport::Local { ref_, .. } = export {
                locals.entry(root(&p.symbols, *ref_)).or_default().push(i);
            }
        }
        if locals.is_empty() {
            return Ok(());
        }

        fn visit_binding(binding: Binding, found: &mut Vec<Ref>) {
            match binding.data {
                B::B::BMissing(_) => {}
                B::B::BIdentifier(id) => found.push(id.r#ref),
                B::B::BArray(array) => {
                    for item in array.items.iter() {
                        visit_binding(item.binding, found);
                    }
                }
                B::B::BObject(object) => {
                    for item in object.properties.iter() {
                        visit_binding(item.value, found);
                    }
                }
            }
        }

        // The names to store after the statement.
        let mut found: Vec<Ref> = Vec::new();
        // A class that a decorator replaces, and the statement that assigns it.
        let mut decorated: Option<(usize, Ref)> = None;
        let stmts = core::mem::take(&mut self.stmts);
        self.stmts.reserve(stmts.len() + locals.len());
        for (i, stmt) in stmts.iter().copied().enumerate() {
            self.stmts.push(stmt);
            found.extend(
                decorated
                    .take_if(|(at, _)| *at == i)
                    .map(|(_, class)| class),
            );
            match stmt.data {
                js_ast::StmtData::SFunction(func) => {
                    if let Some(name) = func.func.name {
                        self.mark_local_exports(
                            &locals,
                            root(&p.symbols, name.ref_),
                            LocalExport::Declared,
                        );
                    }
                }
                js_ast::StmtData::SClass(class) => {
                    if let Some(name) = class.class.class_name {
                        // The lowering puts the static fields and the decorators of the members in between.
                        let expressions = (stmts[i + 1..].iter())
                            .take_while(|stmt| matches!(stmt.data, js_ast::StmtData::SExpr(_)));
                        match expressions
                            .enumerate()
                            .find(|(_, stmt)| assigns(stmt, name.ref_))
                        {
                            Some((offset, _)) => decorated = Some((i + 1 + offset, name.ref_)),
                            None => found.push(name.ref_),
                        }
                    }
                }
                js_ast::StmtData::SLocal(mut local) => {
                    for decl in local.decls.slice_mut() {
                        let Some(value) = decl.value else { continue };
                        let B::B::BIdentifier(id) = decl.binding.data else {
                            visit_binding(decl.binding, &mut found);
                            continue;
                        };
                        let ref_ = root(&p.symbols, id.r#ref);
                        if value.is_anonymous_named() {
                            // `x = namespace.x = class {}` would not name the class `x`.
                            found.push(ref_);
                        } else if let Some(exports) = locals.get(&ref_) {
                            // `x = namespace.x = value`
                            let mut value = value;
                            for &i in exports {
                                let name = self.mark_stored(i);
                                value =
                                    Expr::assign(p.arena, self.namespace_property(p, name)?, value);
                            }
                            decl.value = Some(value);
                        }
                    }
                }
                _ => {}
            }
            // `namespace.x = x`, after a statement that cannot hold the store.
            for ref_ in found.drain(..) {
                let Some(exports) = locals.get(&root(&p.symbols, ref_)) else {
                    continue;
                };
                for &i in exports {
                    let name = self.mark_stored(i);
                    let target = self.namespace_property(p, name)?;
                    self.stmts.push(p.s(
                        S::SExpr {
                            value: Expr::assign(
                                p.arena,
                                target,
                                Expr::init_identifier(ref_, bun_ast::Loc::EMPTY),
                            ),
                            ..Default::default()
                        },
                        bun_ast::Loc::EMPTY,
                    ));
                }
            }
        }
        Ok(())
    }

    fn mark_local_exports(
        &mut self,
        locals: &HashMap<Ref, Vec<usize>>,
        ref_: Ref,
        new_state: LocalExport,
    ) {
        for &i in locals.get(&ref_).map(Vec::as_slice).unwrap_or_default() {
            if let HmrExport::Local { state, .. } = &mut self.exports[i] {
                *state = new_state;
            }
        }
    }

    /// Returns the name of the export.
    fn mark_stored(&mut self, i: usize) -> js_ast::StoreStr {
        let HmrExport::Local { key, state, .. } = &mut self.exports[i] else {
            unreachable!()
        };
        if *state == LocalExport::Unknown {
            *state = LocalExport::Stored;
        }
        let js_ast::ExprData::EString(name) = key.data else {
            unreachable!()
        };
        name.slice8().into()
    }

    pub(crate) fn finalize<'p, const TS: bool>(
        &mut self,
        p: &mut P<'p, '_, TS>,
        // Note: `self.last_part` must not alias into this slice
        // (Stacked Borrows: `&mut [Part]` asserts
        // exclusive access to every element). Caller passes the `[0..len-1]`
        // prefix obtained via `split_last_mut`, disjoint from `self.last_part`.
        head_parts: &mut [js_ast::Part],
    ) -> Result<(), AllocError> {
        if !self.exports.is_empty() {
            self.resolve_local_exports(p)?;
            let exports = core::mem::take(&mut self.exports);
            let mut properties = G::PropertyList::with_capacity_in(exports.len(), p.arena);
            for export in exports {
                let mut property = match export {
                    HmrExport::Property(property) => property,
                    HmrExport::Moved {
                        key, stored: true, ..
                    } => stored_later(key),
                    HmrExport::Moved { key, value, .. } => G::Property {
                        key: Some(key),
                        value: Some(value),
                        ..Default::default()
                    },
                    HmrExport::Local { key, ref_, state } => {
                        let id = Expr::init_identifier(ref_, key.loc);
                        match state {
                            LocalExport::Declared => G::Property {
                                key: Some(key),
                                value: Some(id),
                                ..Default::default()
                            },
                            LocalExport::Stored => stored_later(key),
                            // For example a `var` that the visit pass moved out of a nested statement.
                            LocalExport::Unknown => getter(p.arena, key, id, key.loc),
                        }
                    }
                };
                if property.kind == G::PropertyKind::Normal
                    && let Some(key) = &property.key
                {
                    property.flags |= E::own_key_property_flags(key);
                }
                properties.push(p.arena, property);
            }
            let obj = Expr::allocate(
                p.arena,
                E::Object {
                    properties,
                    ..Default::default()
                },
                bun_ast::Loc::EMPTY,
            );

            // `hmr.namespace = ...`, with `var namespace =` in front if the body stores in it.
            let assign = Expr::assign(
                p.arena,
                Expr::allocate(
                    p.arena,
                    E::Dot {
                        target: Expr::init_identifier(p.hmr_api_ref, bun_ast::Loc::EMPTY),
                        name: b"namespace".into(),
                        name_loc: bun_ast::Loc::EMPTY,
                        ..Default::default()
                    },
                    bun_ast::Loc::EMPTY,
                ),
                obj,
            );
            self.stmts.push(if self.namespace_ref.is_empty() {
                p.s(
                    S::SExpr {
                        value: assign,
                        ..Default::default()
                    },
                    bun_ast::Loc::EMPTY,
                )
            } else {
                let mut decls = AstAlloc::vec();
                VecExt::append(
                    &mut decls,
                    G::Decl {
                        binding: Binding::alloc(
                            p.arena,
                            B::Identifier {
                                r#ref: self.namespace_ref,
                            },
                            bun_ast::Loc::EMPTY,
                        ),
                        value: Some(assign),
                    },
                );
                p.s(
                    S::Local {
                        decls,
                        ..Default::default()
                    },
                    bun_ast::Loc::EMPTY,
                )
            });

            // mark a dependency on module_ref so it is renamed
            self.last_part
                .symbol_uses
                .put(p.module_ref, js_ast::symbol::Use::unscoped(1));
            self.last_part
                .declared_symbols
                .append(js_ast::DeclaredSymbol {
                    ref_: p.module_ref,
                    is_top_level: true,
                })?;
        }

        if p.options.features.react_fast_refresh && p.react_refresh.register_used {
            self.stmts.push(p.s(
                S::SExpr {
                    value: Expr::allocate(
                        p.arena,
                        E::Call {
                            target: Expr::allocate(
                                p.arena,
                                E::Dot {
                                    target: Expr::init_identifier(
                                        p.hmr_api_ref,
                                        bun_ast::Loc::EMPTY,
                                    ),
                                    name: b"reactRefreshAccept".into(),
                                    name_loc: bun_ast::Loc::EMPTY,
                                    ..Default::default()
                                },
                                bun_ast::Loc::EMPTY,
                            ),
                            args: js_ast::ExprNodeList::new(),
                            ..Default::default()
                        },
                        bun_ast::Loc::EMPTY,
                    ),
                    ..Default::default()
                },
                bun_ast::Loc::EMPTY,
            ));
        }

        // Merge all part metadata into the first part.
        let last_idx = head_parts.len();
        for part in head_parts.iter_mut() {
            self.last_part
                .declared_symbols
                .append_list(&core::mem::take(&mut part.declared_symbols))?;
            self.last_part
                .import_record_indices
                .append_slice(part.import_record_indices.slice());
            // Note: reshaped for borrowck — index loop avoids
            // holding two shared borrows of `part.symbol_uses` while &mut-borrowing `last_part`.
            for i in 0..part.symbol_uses.count() {
                let k = part.symbol_uses.keys()[i];
                let v = part.symbol_uses.values()[i];
                let gop = self.last_part.symbol_uses.get_or_put(k);
                if !gop.found_existing {
                    *gop.value_ptr = v;
                } else {
                    gop.value_ptr.merge(v);
                }
            }
            part.stmts = bun_ast::StoreSlice::EMPTY;
            // Note: `declared_symbols` already cleared via `mem::take` above.
            part.tag = bun_ast::PartTag::DeadDueToInlining;
            part.dependencies.clear_retaining_capacity();
            part.dependencies.push(bun_ast::Dependency::on_part(
                p.source.index,
                u32::try_from(last_idx).expect("int cast"),
            ));
        }

        self.last_part
            .import_record_indices
            .append_slice(p.import_records_for_current_part.as_slice());
        self.last_part
            .declared_symbols
            .append_list(&p.declared_symbols)?;

        // Note: `Stmt` is `Copy`;
        // copy into the parser arena so the `StoreSlice<Stmt>` outlives this struct.
        let stmts = core::mem::take(&mut self.stmts);
        self.last_part.stmts = bun_ast::StoreSlice::new_mut(p.arena.alloc_slice_copy(&stmts));
        self.last_part.tag = bun_ast::PartTag::None;
        Ok(())
    }
}

/// Nothing in the module reads the name. A direct `eval` can.
fn is_unused<const TS: bool>(p: &P<'_, '_, TS>, ref_: Ref) -> bool {
    p.symbols[ref_.inner_index() as usize].use_count_estimate == 0
        && !p.module_scope().contains_direct_eval
}

/// `record_assignment` marks the symbol that the links of a second `var` lead to. A direct `eval` can assign too.
fn can_be_assigned<const TS: bool>(p: &P<'_, '_, TS>, ref_: Ref) -> bool {
    let root = js_ast::symbol::follow_symbols(&p.symbols, ref_);
    p.symbols[root.inner_index() as usize].has_been_assigned_to()
        || p.module_scope().contains_direct_eval
}

fn import_identifier(ref_: Ref, loc: bun_ast::Loc) -> Expr {
    Expr::init(
        E::ImportIdentifier {
            ref_,
            ..Default::default()
        },
        loc,
    )
}

/// `name = value;`
fn assigns(stmt: &Stmt, name: Ref) -> bool {
    matches!(stmt.data, js_ast::StmtData::SExpr(st)
        if matches!(st.value.data, js_ast::ExprData::EBinary(bin)
            if bin.op == js_ast::OpCode::BinAssign
                && matches!(bin.left.data, js_ast::ExprData::EIdentifier(id) if id.ref_.eql(name))))
}

fn local_export(arena: &AstArena, key: Expr, ref_: Ref, loc: bun_ast::Loc) -> HmrExport {
    // `namespace.__proto__ = value` would set the prototype of the namespace.
    if matches!(key.data, js_ast::ExprData::EString(name) if name.eql_comptime(b"__proto__")) {
        return HmrExport::Property(getter(arena, key, Expr::init_identifier(ref_, loc), loc));
    }
    HmrExport::Local {
        key,
        ref_,
        state: LocalExport::Unknown,
    }
}

/// `key: undefined`: the body stores the value, and the key keeps its place in the order of the exports.
fn stored_later(key: Expr) -> G::Property {
    G::Property {
        key: Some(key),
        value: Some(Expr::init(E::Undefined {}, key.loc)),
        ..Default::default()
    }
}

/// `get key() { return value }`: a live binding.
fn getter(arena: &AstArena, key: Expr, value: Expr, loc: bun_ast::Loc) -> G::Property {
    let body_stmts =
        arena.alloc_slice_copy(&[Stmt::allocate(arena, S::Return { value: Some(value) }, loc)]);
    G::Property {
        kind: G::PropertyKind::Get,
        key: Some(key),
        value: Some(Expr::allocate(
            arena,
            E::Function {
                func: G::Fn {
                    body: G::FnBody {
                        stmts: bun_ast::StoreSlice::new_mut(body_stmts),
                        loc,
                    },
                    ..Default::default()
                },
            },
            loc,
        )),
        ..Default::default()
    }
}
