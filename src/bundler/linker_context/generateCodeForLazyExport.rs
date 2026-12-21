use crate::Graph::CssAsts;
use crate::mal_prelude::*;
use bun_collections::VecExt as _VecExt;
use std::io::Write as _;

use bun_alloc::AllocError;
use bun_ast::{B, Binding, E, Expr, ExprData, G, S, Stmt, StmtData};
use bun_ast::{ImportRecord, Source};
use bun_js_parser::js_lexer;
use bun_js_printer::keep_names::{PRINTED_GLOBALS, SCRIPT_ONLY_NAMES};

use crate::bun_css::BundlerStyleSheet;
use crate::bun_css::css_modules::{ComposesGraph, ComposesVisitor, ExportedName};
use crate::{Index, IndexInt, LinkerContext};

type SymbolList<'a> = bun_ast::symbol::List<'a>;

pub(crate) fn generate_code_for_lazy_export(
    this: &mut LinkerContext,
    log: &bun_ast::Log,
    source_index: IndexInt,
) -> Result<(), AllocError> {
    let mut exports_kind = this.graph.ast.items_exports_kind()[source_index as usize];
    // The dev server's module format represents lazy-export modules (JSON,
    // TOML, CSS modules, ...) as CommonJS modules evaluated by the HMR
    // runtime, so always generate the `module.exports = ...` form below.
    // The ESM form would synthesize `export` parts that
    // `print_dev_server_module` cannot represent.
    if this.options.output_format == crate::options::OutputFormat::InternalBakeDev
        && exports_kind != bun_ast::ExportsKind::Cjs
    {
        exports_kind = bun_ast::ExportsKind::Cjs;
        this.graph.ast.items_exports_kind_mut()[source_index as usize] = exports_kind;
    }
    let css_source_index = (this.css_source_index(source_index)).map_or(source_index, Index::get);
    let is_css_stub = css_source_index != source_index;
    let part = &mut this.graph.ast.items_parts_mut()[source_index as usize].as_mut_slice()[1];
    let stmts = part.stmts;
    if stmts.is_empty() {
        panic!("Internal error: expected at least one statement in the lazy export");
    }
    if exports_kind != bun_ast::ExportsKind::Cjs {
        part.stmts = bun_ast::StoreSlice::EMPTY;
        // A live part, even an empty one, gives `import "./a.css"` in two chunks a third chunk.
        part.can_be_removed_if_unused = is_css_stub;
        if this.is_css_without_exports(source_index) {
            return Ok(());
        }
    }

    let all_sources = this.parse_graph().input_files.items_source();
    let all_css_asts = &this.parse_graph().css_asts;

    let module_ref = this.graph.ast.items_module_ref()[source_index as usize];

    // Handle css modules
    //
    // --- original comment from esbuild ---
    // If this JavaScript file is a stub from a CSS file, populate the exports of
    // this JavaScript stub with the local names from that CSS file. This is done
    // now instead of earlier because we need the whole bundle to be present.
    if let Some(css_ast) = all_css_asts[css_source_index as usize].as_deref() {
        // The CSS file reports a bad "composes", once, whether it has no stub or several.
        let log = if is_css_stub {
            &bun_ast::Log::init()
        } else {
            log
        };
        let stmt: Stmt = stmts[0];
        let mut exports = E::Object::default();

        let symbols: &SymbolList<'_> = &this.graph.ast.items_symbols()[css_source_index as usize];

        struct Graph<'a, 'bump> {
            all_import_records: &'a [bun_ast::import_record::List<'a>],
            all_css_asts: &'a CssAsts<'bump>,
            all_sources: &'a [Source<'a>],
        }

        impl<'bump> ComposesGraph<'bump> for Graph<'_, 'bump> {
            fn stylesheet(&self, idx: IndexInt) -> Option<&BundlerStyleSheet<'bump>> {
                self.all_css_asts[idx as usize].as_deref()
            }

            fn source(&self, idx: IndexInt) -> &Source<'_> {
                &self.all_sources[idx as usize]
            }

            fn import_record(&self, idx: IndexInt, import_record_idx: u32) -> &ImportRecord<'_> {
                &self.all_import_records[idx as usize][import_record_idx as usize]
            }
        }

        let graph = Graph {
            all_import_records: this.graph.ast.items_import_records(),
            all_css_asts,
            all_sources,
        };
        let mut visitor = ComposesVisitor::new(&graph);
        let arena = this.arena();

        for entry in css_ast.local_scope.values() {
            let ref_ = entry.ref_;
            debug_assert!(ref_.inner_index() < symbols.len() as u32);

            let name_expr = |name: &ExportedName<'_>| match *name {
                ExportedName::Local(ref_) => Expr::init(
                    E::NameOfSymbol {
                        ref_,
                        ..Default::default()
                    },
                    stmt.loc,
                ),
                ExportedName::Global(name) => Expr::init(E::String::init(name), stmt.loc),
            };
            let names = visitor.exported_names(css_ast, ref_, css_source_index, log);
            // The metafile lists the exports of an entry point.
            if !is_css_stub
                && this.options.output_format != crate::options::OutputFormat::InternalBakeDev
                && !this.graph.files.items_entry_point_kind()[source_index as usize]
                    .is_entry_point()
            {
                continue;
            }
            let value = if let [name] = names {
                name_expr(name)
            } else {
                // Move the parts into the linker arena
                // (freed when the linker arena drops).
                let parts_slice = bun_ast::StoreSlice::new_mut(arena.alloc_slice_fill_iter(
                    names.iter().enumerate().map(|(i, name)| {
                        let tail: &[u8] = if i + 1 == names.len() { b"" } else { b" " };
                        E::TemplatePart {
                            value: name_expr(name),
                            tail_loc: stmt.loc,
                            tail: E::TemplateContents::Cooked(E::String::init(tail)),
                        }
                    }),
                ));
                Expr::init(
                    E::Template {
                        tag: None,
                        parts: parts_slice,
                        head: E::TemplateContents::Cooked(E::String::init(b"")),
                    },
                    stmt.loc,
                )
            };

            let key = symbols[ref_.inner_index() as usize].original_name;
            exports.put(arena, key, value);
        }

        if let StmtData::SLazyExport(mut slot) = stmts[0].data {
            // `StoreRef<ExprData>` is a Copy `NonNull` — write through the pointer.
            *slot = Expr::init(exports, stmt.loc).data;
        }
    }

    let stmt: Stmt = stmts[0];
    let StmtData::SLazyExport(lazy) = stmt.data else {
        panic!("Internal error: expected top-level lazy export statement");
    };
    let mut expr = Expr {
        data: *lazy,
        loc: stmt.loc,
    };

    // `require(<asset>)` prints as the runtime's `__require` outside CommonJS
    // output, so the part that holds the call must import it.
    let calls_runtime_require = matches!(expr.data, ExprData::ECall(ref c)
        if matches!(c.target.data, ExprData::ERequireCallTarget))
        && this.options.output_format != crate::options::OutputFormat::Cjs;
    let mut runtime_helper = calls_runtime_require.then_some(b"__require".as_slice());

    if this.parse_graph().input_files.items_loader()[source_index as usize]
        == bun_ast::Loader::Binary
        && matches!(expr.data, ExprData::EString(_))
    {
        let to_binary = this
            .graph
            .runtime_function(runtime_helper.insert(b"__toBinary"));
        expr = Expr::init(
            E::Call {
                target: Expr::init_identifier(to_binary, stmt.loc),
                args: bun_ast::ExprNodeList::from_arena_slice(&[expr]),
                ..Default::default()
            },
            stmt.loc,
        );
    }

    match exports_kind {
        bun_ast::ExportsKind::Cjs => {
            stmts.slice_mut()[0] = Stmt::assign(
                Expr::init(
                    E::Dot {
                        target: Expr::init_identifier(module_ref, stmt.loc),
                        name: b"exports".as_slice().into(),
                        name_loc: stmt.loc,
                        ..Default::default()
                    },
                    stmt.loc,
                ),
                expr,
            );
            this.graph.generate_symbol_import_and_use(
                source_index,
                0,
                module_ref,
                1,
                Index::init(source_index),
            );

            if let Some(helper) = runtime_helper {
                this.graph.generate_runtime_symbol_import_and_use(
                    source_index,
                    Index::part(1u32),
                    helper,
                    1,
                );
            }
        }
        // Unlike in esbuild it has no default export, which code tests for.
        _ if all_sources[source_index as usize].path.namespace
            == crate::resolve_import::DISABLED_NAMESPACE => {}
        _ => {
            // Otherwise, generate ES6 export statements. These are added as additional
            // parts so they can be tree shaken individually.
            if let ExprData::EObject(e_object) = &expr.data {
                // Not every key becomes a part.
                this.graph.ast.items_parts_mut()[source_index as usize]
                    .reserve(e_object.properties.len().min(16) + 1);
                for property in e_object.properties.slice() {
                    let _: &G::Property = property;
                    let Some(key) = property.key else { continue };
                    let ExprData::EString(key_str) = key.data else {
                        continue;
                    };
                    let Some(value) = property.value else {
                        continue;
                    };
                    if key_str.eql_comptime(b"default") || key_str.eql_comptime(b"__esModule") {
                        continue;
                    }

                    let alloc = this.arena();
                    let alias: &[u8] = key_str.flattened(alloc).string(alloc);

                    // Unlike esbuild, not always: a split `import("./en.json")` would have every key twice.
                    let local_name: &[u8] = if js_lexer::is_identifier(alias) {
                        // The renamer does not reserve these.
                        if SCRIPT_ONLY_NAMES.contains(&alias) || PRINTED_GLOBALS.contains(&alias) {
                            alloc.alloc_slice_copy(&[b"_", alias].concat())
                        } else {
                            alias
                        }
                    } else if this.graph.meta.items_flags()[source_index as usize].needs_string_exports
                        // An export name cannot have a lone surrogate.
                        && key_str.eql_bytes(alias)
                        && bun_core::strings::is_valid_utf8(alias)
                    {
                        alloc.alloc_slice_copy(
                            bun_core::fmt::fmt_identifier(alias).to_string().as_bytes(),
                        )
                    } else {
                        continue;
                    };

                    // This initializes the generated variable with a copy of the property
                    // value, which is INCORRECT for values that are objects/arrays because
                    // they will have separate object identity. This is fixed up later in
                    // "generateCodeForFileInChunkJS" by changing the object literal to
                    // reference this generated variable instead.
                    //
                    // Changing the object literal is deferred until that point instead of
                    // doing it now because we only want to do this for top-level variables
                    // that actually end up being used, and we don't know which ones will
                    // end up actually being used at this point (since import binding hasn't
                    // happened yet). So we need to wait until after tree shaking happens.
                    let generated = this.generate_named_export_in_file(
                        source_index,
                        module_ref,
                        local_name,
                        alias,
                    )?;
                    let new_stmts: &mut [Stmt] =
                        alloc.alloc_slice_fill_iter(core::iter::once(Stmt::alloc(
                            S::Local {
                                is_export: true,
                                decls: G::DeclList::from_slice(&[G::Decl {
                                    binding: Binding::alloc(
                                        alloc,
                                        B::Identifier { r#ref: generated.0 },
                                        expr.loc,
                                    ),
                                    value: Some(value),
                                }]),
                                ..Default::default()
                            },
                            key.loc,
                        )));
                    // Re-borrow `parts` here for borrowck.
                    let parts =
                        this.graph.ast.items_parts_mut()[source_index as usize].as_mut_slice();
                    parts[generated.1 as usize].stmts = bun_ast::StoreSlice::new_mut(new_stmts);
                }
            }

            {
                let mut name_buf: Vec<u8> = Vec::new();
                write!(
                    &mut name_buf,
                    "{}_default",
                    all_sources[source_index as usize].fmt_identifier()
                )
                .expect("write to Vec<u8> cannot fail");
                let alloc = this.arena();
                let name = alloc.alloc_slice_copy(&name_buf);

                let generated =
                    this.generate_named_export_in_file(source_index, module_ref, name, b"default")?;
                let new_stmts: &mut [Stmt] =
                    alloc.alloc_slice_fill_iter(core::iter::once(Stmt::alloc(
                        S::ExportDefault {
                            default_name: bun_ast::LocRef {
                                ref_: generated.0,
                                loc: stmt.loc,
                            },
                            value: bun_ast::StmtOrExpr::Expr(expr),
                        },
                        stmt.loc,
                    )));
                let parts = this.graph.ast.items_parts_mut()[source_index as usize].as_mut_slice();
                parts[generated.1 as usize].stmts = bun_ast::StoreSlice::new_mut(new_stmts);

                if let Some(helper) = runtime_helper {
                    this.graph.generate_runtime_symbol_import_and_use(
                        source_index,
                        Index::part(generated.1),
                        helper,
                        1,
                    );
                }
            }
        }
    }

    Ok(())
}
