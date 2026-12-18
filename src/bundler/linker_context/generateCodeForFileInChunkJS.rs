use crate::bundled_ast::Flags as AstFlags;
use crate::mal_prelude::*;
use bun_alloc::Arena as Bump; // bumpalo::Bump re-export (AST crate: arenas are load-bearing)
use bun_alloc::ArenaVecExt as _;
use bun_collections::{BoundedArray, VecExt};

use bun_js_printer::renamer;
use bun_js_printer::{self as js_printer, PrintResult, PrintResultSuccess};

use crate::analyze_transpiled_module::ModuleInfo;
use crate::generic_path_with_pretty_initialized;
use crate::linker_context_mod::{StmtList, StmtListWhich, function_that_loads};
use crate::options::{Format as OutputFormat, Loader};
use crate::{Chunk, Index, LinkerContext, Part, PartRange, WrapKind};

use bun_ast::StoreRef;
use bun_ast::{B, Binding, E, Expr, G, ImportRecord, Loc, Ref, S, Stmt};

use super::convert_stmts_for_chunk::convert_stmts_for_chunk;
use super::convert_stmts_for_chunk_for_dev_server::{
    NamespaceStmts, convert_stmts_for_chunk_for_dev_server, namespace_assignment,
};
use super::find_all_imported_parts_in_js_order::LoadEffect;

/// `require_foo();`, `init_foo();` or `await init_foo();` for a `wrapped_script`. Nothing else on its page calls it.
fn call_of_wrapped_script(c: &LinkerContext, script: &ImportRecord) -> Option<Stmt> {
    let script = c.wrapped_script(script)?;
    let loc = Loc::EMPTY;
    let mut value = c.call_of_wrapper(script, loc);
    if c.graph.meta.items_flags()[script as usize].is_async_or_has_async_dependency {
        value = Expr::init(E::Await { value }, loc);
    }
    Some(Stmt::alloc(
        S::SExpr {
            value,
            ..Default::default()
        },
        loc,
    ))
}

#[allow(clippy::too_many_arguments)]
pub(crate) fn generate_code_for_file_in_chunk_js(
    c: &LinkerContext,
    writer: &mut js_printer::BufferWriter,
    r: renamer::Renamer,
    chunk: &Chunk,
    part_range: PartRange,
    to_common_js_ref: Ref,
    to_esm_ref: Ref,
    runtime_require_ref: Option<Ref>,
    stmts: &mut StmtList,
    arena: &Bump,
    temp_arena: &Bump,
    module_info: Option<&mut ModuleInfo>,
) -> js_printer::PrintResult {
    let source_index = part_range.source_index.get() as usize;
    let source_ref = &c.parse_graph().input_files.items_source()[source_index];
    let all_parts: &[Part] = c.graph.ast.items_parts()[source_index].as_slice();
    let parts = part_range.part_index_begin as usize..part_range.part_index_end as usize;
    let parts = all_parts.get(parts).unwrap_or_default();
    let flags: crate::js_meta::Flags = c.graph.meta.items_flags()[source_index];
    let wrapper_part_index = if flags.wrap != WrapKind::None {
        c.graph.meta.items_wrapper_part_index()[source_index]
    } else {
        Index::INVALID
    };

    // referencing everything by array makes the code a lot more annoying :(
    //
    // `MultiArrayList::get` returns `ManuallyDrop<BundledAst>` — the
    // storage retains ownership of every Drop field (`parts`, `symbols`,
    // `named_imports`, …). The local `flags` mutation below is intentional and
    // stays scoped to this read view.
    let mut ast = c.graph.ast.get(source_index);

    // See `ChunkLayout::call_of_wrapper`.
    if part_range.part_index_begin == part_range.part_index_end {
        let file = part_range.source_index.get();
        let mut value = c.call_of_wrapper(file, Loc::EMPTY);
        if part_range.part_index_begin as usize > all_parts.len() {
            value = Expr::init(E::Await { value }, Loc::EMPTY);
        } else if flags.is_async_or_has_async_dependency {
            // "__startAsync(init_foo);"
            let start = E::Call {
                target: Expr::init_identifier(c.runtime_function(b"__startAsync"), Loc::EMPTY),
                args: bun_ast::ExprNodeList::from_slice(&[Expr::init_identifier(
                    ast.wrapper_ref,
                    Loc::EMPTY,
                )]),
                ..Default::default()
            };
            value = Expr::init(start, Loc::EMPTY);
        }
        let call = S::SExpr {
            value,
            ..Default::default()
        };
        return c.print_code_for_file_in_chunk_js(
            r,
            arena,
            writer,
            &mut [Stmt::alloc(call, Loc::EMPTY)],
            &ast,
            flags,
            to_esm_ref,
            to_common_js_ref,
            runtime_require_ref,
            part_range.source_index,
            source_ref,
            module_info,
        );
    }

    // For HMR, part generation is entirely special cased.
    // - export wrapping is already done.
    // - imports are split from the main code.
    // - one part range per file
    if c.options.output_format == OutputFormat::InternalBakeDev {
        'brk: {
            if part_range.source_index.is_runtime() {
                debug_assert!(c.dev_server.is_none());
                break 'brk; // this is from `bun build --format=internal_bake_dev`
            }

            let hmr_api_ref = ast.wrapper_ref;

            // The prologue of the module is the prologue of its closure.
            for directive in ast.directives.slice() {
                stmts.inside_wrapper_prefix.append_directive(*directive);
            }

            let mut namespace = NamespaceStmts::default();
            for part in parts {
                let part_stmts: &[Stmt] = part.stmts.slice();
                convert_stmts_for_chunk_for_dev_server(
                    c,
                    stmts,
                    part_stmts,
                    arena,
                    &mut ast,
                    &mut namespace,
                );
            }

            // See `convert_stmts_for_chunk_for_dev_server`. A lazy export prints as a CommonJS module.
            let declares = ast.exports_kind == bun_ast::ExportsKind::Esm
                && !ast.flags.contains(AstFlags::HAS_LAZY_EXPORT);
            debug_assert!(declares || namespace.assign.is_none());

            let mut closure_stmts: Vec<Stmt> = Vec::with_capacity(
                stmts.inside_wrapper_prefix.stmts.len() + stmts.inside_wrapper_suffix.len() + 3,
            );
            closure_stmts.extend_from_slice(stmts.inside_wrapper_prefix.stmts.as_slice());
            let has_body = declares
                && !stmts
                    .inside_wrapper_suffix
                    .iter()
                    .all(Stmt::declares_without_running);
            if has_body {
                let mut hoist = ExportHoist {
                    decls: Vec::new(),
                    arena: temp_arena,
                    symbols: &c.graph.symbols,
                    for_dev_server: true,
                    is_used_early: &|_| true,
                };
                let mut body: Vec<Stmt> = Vec::with_capacity(stmts.inside_wrapper_suffix.len());
                for &stmt in stmts.inside_wrapper_suffix.iter() {
                    let stmt = match stmt.data {
                        StmtData::SLocal(_) => stmt,
                        _ => hoist.hoist_nested_locals(stmt),
                    };
                    match hoist.hoist_stmt(stmt, false) {
                        Hoisted::Inside(stmt) => body.push(stmt),
                        Hoisted::Outside(stmt) => closure_stmts.push(stmt),
                        Hoisted::Removed => {}
                    }
                }
                if !hoist.decls.is_empty() {
                    closure_stmts.push(Stmt::alloc(
                        S::Local {
                            decls: bun_alloc::AstAlloc::vec_from_iter(core::mem::take(
                                &mut hoist.decls,
                            )),
                            ..Default::default()
                        },
                        bun_ast::Loc::EMPTY,
                    ));
                }
                debug_assert!(
                    namespace.assign.is_none_or(|stmt| {
                        only_functions_are_declared(
                            &stmt,
                            hmr_api_ref,
                            &closure_stmts,
                            &c.graph.symbols,
                        )
                    }),
                    "the parser and the linker do not agree on which exports the body initializes"
                );
                closure_stmts.extend(namespace.assign);
                closure_stmts.extend(namespace.reexports);
                if !body.is_empty() {
                    closure_stmts.push(Stmt::alloc(
                        S::Return {
                            value: Some(Expr::init(
                                E::Arrow {
                                    is_async: !ast.top_level_await_keyword.is_empty(),
                                    body: G::FnBody {
                                        stmts: bun_ast::StoreSlice::new_mut(
                                            temp_arena.alloc_slice_copy(&body),
                                        ),
                                        loc: bun_ast::Loc::EMPTY,
                                    },
                                    ..Default::default()
                                },
                                bun_ast::Loc::EMPTY,
                            )),
                        },
                        bun_ast::Loc::EMPTY,
                    ));
                }
            } else {
                closure_stmts.extend_from_slice(stmts.inside_wrapper_suffix.as_slice());
                closure_stmts.extend(namespace.assign);
                closure_stmts.extend(namespace.reexports);
            }
            let inner = bun_ast::StoreSlice::new_mut(temp_arena.alloc_slice_copy(&closure_stmts));

            let mut clousure_args: BoundedArray<G::Arg, 3> = BoundedArray::default();
            clousure_args.append_assume_capacity(G::Arg {
                binding: Binding::alloc(
                    temp_arena,
                    B::Identifier { r#ref: hmr_api_ref },
                    bun_ast::Loc::EMPTY,
                ),
                ..Default::default()
            });

            if ast
                .flags
                .intersects(AstFlags::USES_MODULE_REF | AstFlags::USES_EXPORTS_REF)
            {
                clousure_args.append_assume_capacity(G::Arg {
                    binding: Binding::alloc(
                        temp_arena,
                        B::Identifier {
                            r#ref: ast.module_ref,
                        },
                        bun_ast::Loc::EMPTY,
                    ),
                    ..Default::default()
                });
                clousure_args.append_assume_capacity(G::Arg {
                    binding: Binding::alloc(
                        temp_arena,
                        B::Identifier {
                            r#ref: ast.exports_ref,
                        },
                        bun_ast::Loc::EMPTY,
                    ),
                    ..Default::default()
                });
            }

            let dup_args = temp_arena.alloc_slice_copy(clousure_args.const_slice());

            stmts
                .all_stmts
                .reserve(stmts.outside_wrapper_prefix.len() + 1);
            stmts.all_stmts.push(Stmt::allocate_expr(
                temp_arena,
                Expr::init(
                    E::Function {
                        func: G::Fn {
                            args: bun_ast::StoreSlice::new_mut(dup_args),
                            body: G::FnBody {
                                stmts: inner,
                                loc: bun_ast::Loc::EMPTY,
                            },
                            ..Default::default()
                        },
                    },
                    bun_ast::Loc::EMPTY,
                ),
            ));
            stmts
                .all_stmts
                .extend_from_slice(stmts.outside_wrapper_prefix.as_slice());

            ast.flags.insert(AstFlags::USES_MODULE_REF);

            // TODO: there is a weird edge case where the pretty path is not computed
            // it does not reproduce when debugging.
            // `bun_ast::Source` is not `Clone`
            // (its `Cow` fields would deep-copy `Owned` data); instead, build a
            // borrowed-field shadow only when the path needs fixing.
            let source_storage: bun_ast::Source;
            let source: &bun_ast::Source = if core::ptr::eq(
                source_ref.path.text.as_ptr(),
                source_ref.path.pretty.as_ptr(),
            ) {
                let top_level_dir = bun_resolver::fs::FileSystem::get().top_level_dir();
                let new_path = bun_core::handle_oom(generic_path_with_pretty_initialized(
                    &source_ref.path,
                    c.options.target,
                    top_level_dir,
                    arena,
                ));
                source_storage = bun_ast::Source {
                    path: new_path,
                    contents: std::borrow::Cow::Borrowed(&source_ref.contents),
                    identifier_name: std::borrow::Cow::Borrowed(&source_ref.identifier_name),
                    index: source_ref.index,
                };
                &source_storage
            } else {
                source_ref
            };

            return c.print_code_for_file_in_chunk_js(
                r,
                arena,
                writer,
                &mut stmts.all_stmts[..],
                &ast,
                flags,
                Ref::NONE,
                Ref::NONE,
                None,
                part_range.source_index,
                source,
                module_info,
            );
        }
    }

    let mut needs_wrapper = false;

    let namespace_export_part_index = bun_ast::NAMESPACE_EXPORT_PART_INDEX;

    stmts.reset();

    let part_index_for_lazy_default_export: u32 = 'brk: {
        if ast.flags.contains(AstFlags::HAS_LAZY_EXPORT) {
            if let Some(default) =
                c.graph.meta.items_resolved_exports()[source_index].get(b"default")
            {
                break 'brk c
                    .graph
                    .top_level_symbol_to_parts(source_index as u32, default.data.import_ref)[0];
            }
        }
        u32::MAX
    };

    let output_format = c.options.output_format;

    // The top-level directives must come first (the non-wrapped case is handled
    // by the chunk generation code, although only for the entry point of this
    // chunk). An ES module without a wrapper symbol prints no closure to hold them.
    if flags.wrap != WrapKind::None
        && !chunk.is_entry_point_file(source_index as u32)
        && !ast.wrapper_ref.is_empty()
    {
        for directive in ast.directives.slice() {
            // Every ES module is already in strict mode
            if output_format.is_always_strict_mode()
                && matches!(directive.data, StmtData::SDirective(d) if d.value.slice() == b"use strict")
            {
                continue;
            }
            stmts.inside_wrapper_prefix.append_directive(*directive);
        }
    }

    // "var require = __require;"
    if flags.wrap == WrapKind::Cjs
        && let Some(runtime_require_ref) = runtime_require_ref
        && let Some(require) = c.require_for_direct_eval(source_index as u32)
    {
        let loc = Loc::EMPTY;
        let declaration = G::Decl {
            binding: Binding::alloc(temp_arena, B::Identifier { r#ref: require }, loc),
            value: Some(Expr::init_identifier(runtime_require_ref, loc)),
        };
        let local = S::Local {
            decls: G::DeclList::from_slice(&[declaration]),
            ..Default::default()
        };
        (stmts.inside_wrapper_prefix).append_non_dependency(Stmt::alloc(local, loc));
    }

    let parts_live = &c.graph.parts_live[source_index];
    let is_page = c.parse_graph().input_files.items_loader()[source_index] == Loader::Html;

    if namespace_export_part_index >= part_range.part_index_begin
        && namespace_export_part_index < part_range.part_index_end
        && parts_live.is_set(namespace_export_part_index as usize)
    {
        let mut ns_part_stmts: &[Stmt] = parts[namespace_export_part_index as usize].stmts.slice();
        // Step 5 ends this part of a CommonJS entry point with
        // `module.exports = __toCommonJS(exports)`. Only the chunk of that entry point runs it.
        if output_format == OutputFormat::Cjs
            && flags.force_include_exports_for_entry_point
            && !chunk.is_entry_point_file(source_index as u32)
            && let Some((_module_exports, rest)) = ns_part_stmts.split_last()
        {
            ns_part_stmts = rest;
        }
        convert_stmts_for_chunk(
            c,
            source_index as u32,
            stmts,
            ns_part_stmts,
            chunk,
            temp_arena,
            flags.wrap,
            &ast,
        );

        match flags.wrap {
            WrapKind::Esm => {
                // Borrowck: `append_slice` borrows `stmts` mutably while
                // also reading from a sibling field.
                let suffix = core::mem::take(&mut stmts.inside_wrapper_suffix);
                stmts.append_slice(StmtListWhich::OutsideWrapperPrefix, suffix.as_slice());
                stmts.inside_wrapper_suffix = suffix;
            }
            _ => {
                let suffix = core::mem::take(&mut stmts.inside_wrapper_suffix);
                stmts
                    .inside_wrapper_prefix
                    .append_non_dependency_slice(suffix.as_slice());
                stmts.inside_wrapper_suffix = suffix;
            }
        }

        stmts.inside_wrapper_suffix.clear();
    }

    // Add all other parts in this chunk
    for (index_, part) in parts.iter().enumerate() {
        let index = part_range.part_index_begin + (index_ as u32);
        if !parts_live.is_set(index as usize) {
            // Skip the part if it's not in this chunk
            continue;
        }

        if index == namespace_export_part_index {
            // Skip the namespace export part because we already handled it above
            continue;
        }

        if index == wrapper_part_index.get() {
            // Skip the wrapper part because we already handled it above
            needs_wrapper = true;
            continue;
        }

        if is_page {
            for &record_index in part.import_record_indices.slice() {
                if let Some(call) =
                    call_of_wrapped_script(c, &ast.import_records[record_index as usize])
                {
                    stmts.inside_wrapper_prefix.append_non_dependency(call);
                }
            }
        }

        let mut single_stmts_list: [Stmt; 1] = [Stmt::empty()];
        let mut part_stmts: &[Stmt] = part.stmts.slice();

        // If this could be a JSON or TOML file that exports a top-level object literal, go
        // over the non-default top-level properties that ended up being imported
        // and substitute references to them into the main top-level object literal.
        // So this JSON file:
        //
        //   {
        //     "foo": [1, 2, 3],
        //     "bar": [4, 5, 6],
        //   }
        //
        // is initially compiled into this:
        //
        //   export var foo = [1, 2, 3];
        //   export var bar = [4, 5, 6];
        //   export default {
        //     foo: [1, 2, 3],
        //     bar: [4, 5, 6],
        //   };
        //
        // But we turn it into this if both "foo" and "default" are imported:
        //
        //   export var foo = [1, 2, 3];
        //   export default {
        //     foo,
        //     bar: [4, 5, 6],
        //   };
        //
        if index == part_index_for_lazy_default_export {
            debug_assert!(index != u32::MAX);

            let stmt = part_stmts[0];

            let StmtData::SExportDefault(default_export) = stmt.data else {
                panic!("expected Lazy default export to be an export default statement");
            };

            let mut default_expr = match &default_export.value {
                bun_ast::StmtOrExpr::Expr(e) => *e,
                bun_ast::StmtOrExpr::Stmt(_) => {
                    panic!("expected Lazy default export value to be an expression")
                }
            };

            // Be careful: the top-level value in a JSON file is not necessarily an object
            if let ExprData::EObject(e_object) = default_expr.data {
                let mut new_properties = G::PropertyList::from_arena_slice(&e_object.properties);

                let resolved_exports = &c.graph.meta.items_resolved_exports()[source_index];

                // If any top-level properties ended up being imported directly, change
                // the property to just reference the corresponding variable instead
                for prop in new_properties.slice_mut() {
                    let name: &[u8] = match prop.key.as_ref().map(|key| &key.data) {
                        Some(ExprData::EString(s)) if prop.value.is_some() => {
                            s.flattened(temp_arena).string(temp_arena)
                        }
                        _ => continue,
                    };
                    if name == b"default" || name == b"__esModule" {
                        continue;
                    }

                    if let Some(export_data) = resolved_exports.get(name) {
                        let export_ref = export_data.data.import_ref;
                        let part_idx = c
                            .graph
                            .top_level_symbol_to_parts(source_index as u32, export_ref)[0]
                            as usize;
                        if parts_live.is_set(part_idx) {
                            let value_loc =
                                prop.value.as_ref().expect("infallible: prop has value").loc;
                            prop.value = Some(Expr::init_identifier(export_ref, value_loc));
                        }
                    }
                }

                default_expr = Expr::allocate(
                    temp_arena,
                    E::Object {
                        properties: new_properties,
                        ..Default::default()
                    },
                    default_expr.loc,
                );
            }

            single_stmts_list[0] = Stmt::allocate(
                temp_arena,
                S::ExportDefault {
                    default_name: default_export.default_name,
                    value: bun_ast::StmtOrExpr::Expr(default_expr),
                },
                stmt.loc,
            );
            part_stmts = &single_stmts_list[..];
        }

        convert_stmts_for_chunk(
            c,
            source_index as u32,
            stmts,
            part_stmts,
            chunk,
            temp_arena,
            flags.wrap,
            &ast,
        );
    }

    // The function that loads the imports of an async module isn't async: an error goes through all that wait for it.
    let is_async_module = flags.wrap == WrapKind::Esm && flags.is_async_or_has_async_dependency;
    let mut async_imports = Vec::new();
    let mut loads_end = 0;
    if is_async_module {
        async_imports = core::mem::take(&mut stmts.inside_wrapper_prefix.async_imports);
        loads_end = stmts.inside_wrapper_prefix.sync_dependencies_end;
    } else {
        let is_in_commonjs = flags.wrap == WrapKind::Cjs;
        let prefix = &mut stmts.inside_wrapper_prefix;
        prefix.await_imports(c.async_esm_runtime_ref, is_in_commonjs, temp_arena);
    }

    // Hoist all import statements before any normal statements. ES6 imports
    // are different than CommonJS imports. All modules imported via ES6 import
    // statements are evaluated before the module doing the importing is
    // evaluated (well, except for cyclic import scenarios). We need to preserve
    // these semantics even when modules imported via ES6 import statements end
    // up being CommonJS modules.
    stmts
        .all_stmts
        .reserve(stmts.inside_wrapper_prefix.stmts.len() + stmts.inside_wrapper_suffix.len());
    stmts
        .all_stmts
        .extend_from_slice(stmts.inside_wrapper_prefix.stmts.as_slice());
    stmts
        .all_stmts
        .extend_from_slice(stmts.inside_wrapper_suffix.as_slice());
    stmts.inside_wrapper_prefix.reset();
    stmts.inside_wrapper_suffix.clear();

    if c.options.minify_syntax {
        let mut body = stmts.all_stmts.split_off(loads_end);
        merge_adjacent_local_stmts(&mut stmts.all_stmts, temp_arena);
        merge_adjacent_local_stmts(&mut body, temp_arena);
        loads_end = stmts.all_stmts.len();
        stmts.all_stmts.append(&mut body);
    }

    let mut out_stmts = bun_ast::StoreSlice::new_mut(stmts.all_stmts.as_mut_slice());

    // Optionally wrap all statements in a closure
    if needs_wrapper {
        match flags.wrap {
            WrapKind::Cjs => {
                // Only include the arguments that are actually used
                let mut args: bun_alloc::ArenaVec<'_, G::Arg> =
                    bun_alloc::ArenaVec::with_capacity_in(
                        if ast
                            .flags
                            .intersects(AstFlags::USES_MODULE_REF | AstFlags::USES_EXPORTS_REF)
                        {
                            2
                        } else {
                            0
                        },
                        temp_arena,
                    );

                if ast
                    .flags
                    .intersects(AstFlags::USES_MODULE_REF | AstFlags::USES_EXPORTS_REF)
                {
                    args.push(G::Arg {
                        binding: Binding::alloc(
                            temp_arena,
                            B::Identifier {
                                r#ref: ast.exports_ref,
                            },
                            bun_ast::Loc::EMPTY,
                        ),
                        ..Default::default()
                    });

                    if ast.flags.contains(AstFlags::USES_MODULE_REF) {
                        args.push(G::Arg {
                            binding: Binding::alloc(
                                temp_arena,
                                B::Identifier {
                                    r#ref: ast.module_ref,
                                },
                                bun_ast::Loc::EMPTY,
                            ),
                            ..Default::default()
                        });
                    }
                }

                let body_stmts = bun_ast::StoreSlice::new_mut(stmts.all_stmts.as_mut_slice());
                // The wrapper must be a regular function, not an arrow, so that a
                // top-level `arguments` reference in the CommonJS body binds to the
                // wrapper's own `arguments` object (Node and esbuild both allow it).
                let cjs_args = bun_ast::ExprNodeList::from_slice(&[Expr::init(
                    E::Function {
                        func: G::Fn {
                            args: bun_ast::StoreSlice::new(args.into_bump_slice()),
                            body: G::FnBody {
                                stmts: body_stmts,
                                loc: bun_ast::Loc::EMPTY,
                            },
                            ..Default::default()
                        },
                    },
                    bun_ast::Loc::EMPTY,
                )]);

                let commonjs_wrapper_definition = Expr::init(
                    E::Call {
                        target: Expr::init(
                            E::Identifier {
                                ref_: c.cjs_runtime_ref_for(source_index),
                                ..Default::default()
                            },
                            bun_ast::Loc::EMPTY,
                        ),
                        args: cjs_args,
                        ..Default::default()
                    },
                    bun_ast::Loc::EMPTY,
                );

                // "var require_foo = __commonJS(...);"
                {
                    let decls = G::DeclList::from_slice(&[G::Decl {
                        binding: Binding::alloc(
                            temp_arena,
                            B::Identifier {
                                r#ref: ast.wrapper_ref,
                            },
                            bun_ast::Loc::EMPTY,
                        ),
                        value: Some(commonjs_wrapper_definition),
                    }]);

                    stmts.append(
                        StmtListWhich::OutsideWrapperPrefix,
                        Stmt::alloc(
                            S::Local {
                                decls,
                                ..Default::default()
                            },
                            bun_ast::Loc::EMPTY,
                        ),
                    );
                }
            }
            WrapKind::Esm => {
                // The wrapper only needs to be "async" if there is a transitive async
                // dependency. For correctness, we must not use "async" if the module
                // isn't async because then calling "require()" on that module would
                // swallow any exceptions thrown during module initialization.
                let is_async = flags.is_async_or_has_async_dependency;

                let used_early = core::cell::LazyCell::new(|| parts_used_early(c, source_index));
                let is_used_early = |ref_| {
                    let ref_ = c.graph.symbols.follow(ref_);
                    let symbol = c.graph.symbol(ref_);
                    symbol.is_hoisted()
                        && match *c.top_level_symbols_to_parts(source_index as u32, ref_) {
                            [part] if !flags.is_on_cycle => {
                                symbol.has_been_assigned_to() || used_early[part as usize]
                            }
                            _ => true,
                        }
                };

                let mut hoist = ExportHoist {
                    decls: Vec::new(),
                    arena: temp_arena,
                    symbols: &c.graph.symbols,
                    for_dev_server: false,
                    is_used_early: &is_used_early,
                };

                let mut inner_stmts = bun_ast::StoreSlice::new_mut(stmts.all_stmts.as_mut_slice());

                // Hoist all top-level "var" and "function" declarations out of the closure
                let mut loads_len = 0;
                {
                    let mut end: usize = 0;
                    // Iterate by index since we mutate
                    // `inner_stmts[end]` and call `stmts.append(...)` inside the loop.
                    for i in 0..stmts.all_stmts.len() {
                        match hoist.hoist_stmt(stmts.all_stmts[i], end == 0) {
                            Hoisted::Inside(stmt) => {
                                // `inner_stmts` aliases `stmts.all_stmts`, not resized here; `end <= i < len`.
                                inner_stmts.slice_mut()[end] = stmt;
                                end += 1;
                                loads_len += usize::from(i < loads_end);
                            }
                            Hoisted::Outside(stmt) => {
                                stmts.append(StmtListWhich::OutsideWrapperPrefix, stmt);
                            }
                            Hoisted::Removed => {}
                        }
                    }
                    inner_stmts.truncate(end);
                }

                if !hoist.decls.is_empty() {
                    stmts.append(
                        StmtListWhich::OutsideWrapperPrefix,
                        Stmt::alloc(
                            S::Local {
                                decls: bun_alloc::AstAlloc::vec_from_iter(core::mem::take(
                                    &mut hoist.decls,
                                )),
                                ..Default::default()
                            },
                            bun_ast::Loc::EMPTY,
                        ),
                    );
                    hoist.decls.clear();
                }

                let inner_len = inner_stmts.len();
                if inner_len > 0 || !async_imports.is_empty() {
                    // See the comment in needsWrapperRef for why the symbol
                    // is sometimes not generated.
                    debug_assert!(!ast.wrapper_ref.is_empty()); // js_parser's needsWrapperRef thought wrapper was not needed

                    let arrow = |is_async: bool, stmts: &mut [Stmt]| {
                        let arrow = E::Arrow {
                            is_async,
                            body: G::FnBody {
                                stmts: bun_ast::StoreSlice::new_mut(stmts),
                                loc: bun_ast::Loc::EMPTY,
                            },
                            ..Default::default()
                        };
                        Expr::init(arrow, bun_ast::Loc::EMPTY)
                    };
                    let number = |value| Expr::init(E::Number::new(value), bun_ast::Loc::EMPTY);
                    let (loads, body) = inner_stmts.slice_mut().split_at_mut(loads_len);
                    let has_await = !ast.top_level_await_keyword.is_empty();
                    let esm_args = if !is_async {
                        // "__esm(() => { ... })" or "__esmInCycle(() => { ... }, 1)"
                        let mut args = vec![arrow(false, body)];
                        args.extend(flags.import_cycle.map(|it| number(f64::from(it.get()))));
                        args
                    } else {
                        // "__esmAsync(() => [init_bar], async () => { ... }, 1)"
                        let has_loads = !loads.is_empty() || !async_imports.is_empty();
                        let mut args = vec![match has_loads {
                            true => function_that_loads(loads, &async_imports, temp_arena),
                            false => number(0.0),
                        }];
                        args.push(arrow(has_await, body));
                        args.extend(has_await.then(|| number(1.0)));
                        args
                    };
                    let esm_args = bun_ast::ExprNodeList::from_slice(&esm_args);

                    // "var init_foo = __esm(...);"
                    let value = Expr::init(
                        E::Call {
                            target: Expr::init_identifier(
                                c.esm_runtime_ref_for(source_index),
                                bun_ast::Loc::EMPTY,
                            ),
                            args: esm_args,
                            ..Default::default()
                        },
                        bun_ast::Loc::EMPTY,
                    );

                    let decls = G::DeclList::from_slice(&[G::Decl {
                        binding: Binding::alloc(
                            temp_arena,
                            B::Identifier {
                                r#ref: ast.wrapper_ref,
                            },
                            bun_ast::Loc::EMPTY,
                        ),
                        value: Some(value),
                    }]);

                    stmts.append(
                        StmtListWhich::OutsideWrapperPrefix,
                        Stmt::alloc(
                            S::Local {
                                decls,
                                ..Default::default()
                            },
                            bun_ast::Loc::EMPTY,
                        ),
                    );
                } else {
                    // // If this fails, then there will be places we reference
                    // // `init_foo` without it actually existing.
                    // debug_assert!(ast.wrapper_ref.is_empty());

                    // TODO: the edge case where we are wrong is when there
                    // are references to other ESM modules, but those get
                    // fully hoisted. The look like side effects, but they
                    // are removed.
                    //
                    // It is too late to retroactively delete the
                    // wrapper_ref, since printing has already begun.  The
                    // most we can do to salvage the situation is to print
                    // an empty arrow function.
                    //
                    // This is marked as a TODO, because this can be solved
                    // via a count of external modules, decremented during
                    // linking.
                    if !ast.wrapper_ref.is_empty() {
                        let value = Expr::init(
                            E::Arrow {
                                is_async,
                                body: G::FnBody {
                                    stmts: inner_stmts,
                                    loc: bun_ast::Loc::EMPTY,
                                },
                                ..Default::default()
                            },
                            bun_ast::Loc::EMPTY,
                        );

                        stmts.append(
                            StmtListWhich::OutsideWrapperPrefix,
                            Stmt::alloc(
                                S::Local {
                                    decls: G::DeclList::from_slice(&[G::Decl {
                                        binding: Binding::alloc(
                                            temp_arena,
                                            B::Identifier {
                                                r#ref: ast.wrapper_ref,
                                            },
                                            bun_ast::Loc::EMPTY,
                                        ),
                                        value: Some(value),
                                    }]),
                                    ..Default::default()
                                },
                                bun_ast::Loc::EMPTY,
                            ),
                        );
                    }
                }
            }
            _ => {}
        }

        // On one line, an unmapped wrapper would take the name of the last mapping before it.
        if c.options.minify_whitespace && c.options.full_source_maps && ast.wrapper_ref.is_valid() {
            if let Some(wrapper) = stmts.outside_wrapper_prefix.last_mut() {
                wrapper.loc = Loc { start: 0 };
            }
        }

        out_stmts = bun_ast::StoreSlice::new_mut(stmts.outside_wrapper_prefix.as_mut_slice());
    }

    // `out_stmts` aliases either `stmts.all_stmts` or `stmts.outside_wrapper_prefix`,
    // both of which remain live for the rest of this function.
    let out_stmts: &mut [Stmt] = out_stmts.slice_mut();

    if out_stmts.is_empty() {
        return PrintResult::Result(PrintResultSuccess::default());
    }

    c.print_code_for_file_in_chunk_js(
        r,
        arena,
        writer,
        out_stmts,
        &ast,
        flags,
        to_esm_ref,
        to_common_js_ref,
        runtime_require_ref,
        part_range.source_index,
        source_ref,
        module_info,
    )
}

/// Moves top-level declarations out of the closure that holds the body of an ES module.
struct ExportHoist<'a> {
    /// One `var` statement outside the closure declares these.
    decls: Vec<G::Decl>,
    arena: &'a Bump,
    symbols: &'a bun_ast::symbol::Map<'a>,
    /// No initializer leaves the body: in an import cycle the functions of a module run before its body.
    for_dev_server: bool,
    /// Code in front of such a "var" can read, assign or declare it.
    is_used_early: &'a dyn Fn(Ref) -> bool,
}

enum Hoisted {
    /// The statement that stays in the closure.
    Inside(Stmt),
    /// A declaration that moves out as it is.
    Outside(Stmt),
    Removed,
}

impl ExportHoist<'_> {
    fn wrap_identifier(&mut self, loc: bun_ast::Loc, ref_: Ref) -> Expr {
        self.decls.push(G::Decl {
            binding: Binding::alloc(self.arena, B::Identifier { r#ref: ref_ }, loc),
            value: None,
        });

        Expr::init_identifier(ref_, loc)
    }

    /// The pattern without the locals the linker bound to exports (`const { a } = await import(…)`).
    fn without_bound_items(&self, binding: Binding) -> Binding {
        let symbols = self.symbols;
        let bun_ast::binding::Data::BObject(object) = binding.data else {
            return binding;
        };
        let is_bound = |property: &&B::Property| {
            matches!(property.value.data, bun_ast::binding::Data::BIdentifier(id)
                if symbols.get_const(id.get().r#ref)
                    .is_some_and(|symbol| symbol.is_bound_import_item()))
        };
        let properties = object.get().properties.slice();
        if !properties.iter().any(|property| is_bound(&property)) {
            return binding;
        }
        let mut kept = bun_alloc::ArenaVec::with_capacity_in(properties.len(), self.arena);
        for property in properties.iter().filter(|property| !is_bound(property)) {
            kept.push(B::Property {
                flags: property.flags,
                key: property.key,
                value: property.value,
                default_value: property.default_value,
            });
        }
        Binding::alloc(
            self.arena,
            B::Object {
                properties: bun_ast::StoreSlice::new_mut(kept.into_bump_slice_mut()),
                is_single_line: object.get().is_single_line,
                close_brace_loc: object.get().close_brace_loc,
            },
            binding.loc,
        )
    }

    /// Declares the names of `local` outside the closure, and returns the assignments that stay in it.
    fn hoist_local(&mut self, local: &S::Local, is_first: bool) -> Expr {
        let arena = self.arena;
        let mut value = Expr::EMPTY;
        for decl in local.decls.slice() {
            if let Some(initializer) = decl.value {
                // Keep in sync with `needs_wrapper_ref` in the parser.
                if !self.for_dev_server
                    && initializer.can_be_moved()
                    && let B::B::BIdentifier(id) = decl.binding.data
                    && ((is_first && value.is_empty()) || !(self.is_used_early)(id.r#ref))
                {
                    // ie `const main = class { static main() {} }` => `var main = class { static main() {} }`
                    self.decls.push(G::Decl {
                        binding: decl.binding,
                        value: decl.value,
                    });
                } else {
                    // A pattern stays inside: `var { a } = { a() {} }` => `var a; __esm(() => ({ a } = { a() {} }))`
                    let binding = Binding::to_expr(
                        &self.without_bound_items(decl.binding),
                        arena,
                        self,
                        ExportHoist::wrap_identifier,
                    );
                    value = value.join_with_comma(Expr::assign(binding, initializer));
                }
            } else {
                let _ = Binding::to_expr(
                    &self.without_bound_items(decl.binding),
                    arena,
                    self,
                    ExportHoist::wrap_identifier,
                );
            }
        }
        value
    }

    /// Declares outside the closure each `var` under `stmt`. The `__esm` wrapper needs this too, and does not do it yet.
    fn hoist_nested_locals(&mut self, stmt: Stmt) -> Stmt {
        let arena = self.arena;
        match stmt.data {
            StmtData::SLocal(local) if local.kind == S::Kind::KVar => {
                let value = self.hoist_local(&local, false);
                if value.is_empty() {
                    Stmt::empty()
                } else {
                    Stmt::allocate_expr(arena, value)
                }
            }
            StmtData::SIf(st) => Stmt::allocate(
                arena,
                S::If {
                    test: st.test,
                    yes: self.hoist_nested_locals(st.yes),
                    no: st.no.map(|no| self.hoist_nested_locals(no)),
                    else_loc: st.else_loc,
                },
                stmt.loc,
            ),
            StmtData::SLabel(st) => Stmt::allocate(
                arena,
                S::Label {
                    name: st.name,
                    stmt: self.hoist_nested_locals(st.stmt),
                },
                stmt.loc,
            ),
            StmtData::SWhile(st) => Stmt::allocate(
                arena,
                S::While {
                    test: st.test,
                    body: self.hoist_nested_locals(st.body),
                },
                stmt.loc,
            ),
            StmtData::SDoWhile(st) => Stmt::allocate(
                arena,
                S::DoWhile {
                    body: self.hoist_nested_locals(st.body),
                    test: st.test,
                },
                stmt.loc,
            ),
            StmtData::STry(st) => {
                let mut block = |stmts: bun_ast::StoreSlice<Stmt>| {
                    let hoisted = arena.alloc_slice_copy(stmts.slice());
                    for stmt in hoisted.iter_mut() {
                        *stmt = self.hoist_nested_locals(*stmt);
                    }
                    bun_ast::StoreSlice::new_mut(hoisted)
                };
                Stmt::allocate(
                    arena,
                    S::Try {
                        body_loc: st.body_loc,
                        body: block(st.body),
                        catch: st.catch.as_ref().map(|catch| bun_ast::Catch {
                            loc: catch.loc,
                            binding: catch.binding,
                            body: block(catch.body),
                            body_loc: catch.body_loc,
                        }),
                        finally: st.finally.as_ref().map(|finally| bun_ast::Finally {
                            loc: finally.loc,
                            stmts: block(finally.stmts),
                            body_loc: finally.body_loc,
                        }),
                    },
                    stmt.loc,
                )
            }
            _ => stmt,
        }
    }

    /// `is_first`: no statement in front of it stays in the closure.
    fn hoist_stmt(&mut self, stmt: Stmt, is_first: bool) -> Hoisted {
        match stmt.data {
            StmtData::SLocal(local) => {
                // The disposal of a `using` declaration belongs to its scope, so it stays inside the closure.
                if local.kind.is_using() {
                    return Hoisted::Inside(stmt);
                }

                // Convert the declarations to assignments
                let value = self.hoist_local(&local, is_first);
                if value.is_empty() {
                    return Hoisted::Removed;
                }
                Hoisted::Inside(Stmt::allocate_expr(self.arena, value))
            }
            StmtData::SFunction(_) => Hoisted::Outside(stmt),
            StmtData::SClass(mut class) => {
                // `class` is an arena-owned `StoreRef<S::Class>`, so a StoreRef to its `G::Class` is sound.
                if !self.for_dev_server && class.class.can_be_moved() {
                    return Hoisted::Outside(stmt);
                }

                let class_name_loc = class.class.class_name.unwrap().loc;
                let class_name_ref = class.class.class_name.unwrap().ref_;
                let lhs = self.wrap_identifier(class_name_loc, class_name_ref);
                let class_ref: StoreRef<E::Class> = StoreRef::from_bump(&mut class.class);
                Hoisted::Inside(Stmt::allocate_expr(
                    self.arena,
                    Expr::assign(
                        lhs,
                        Expr {
                            data: ExprData::EClass(class_ref),
                            loc: stmt.loc,
                        },
                    ),
                ))
            }
            _ => Hoisted::Inside(stmt),
        }
    }
}

/// Drift guard for `resolve_local_exports`: in a module with a body, `hmr.namespace = { ... }` reads no local but a function.
fn only_functions_are_declared(
    namespace_stmt: &Stmt,
    hmr_api_ref: Ref,
    declared: &[Stmt],
    symbols: &bun_ast::symbol::Map,
) -> bool {
    let Some(object) = namespace_assignment(namespace_stmt, hmr_api_ref) else {
        return false;
    };
    let is_function = |ref_: Ref| {
        declared.iter().any(|stmt| {
            matches!(stmt.data, StmtData::SFunction(function)
                if function.func.name.is_some_and(|name| symbols.follow(name.ref_) == symbols.follow(ref_)))
        })
    };
    object.properties.iter().all(|property| {
        property.kind != G::PropertyKind::Normal
            || !matches!(property.value, Some(Expr { data: ExprData::EIdentifier(id), .. }) if !is_function(id.ref_))
    })
}

/// For each part, whether the code that runs up to it uses it, directly or through other parts.
fn parts_used_early(c: &LinkerContext, id: usize) -> Vec<bool> {
    let parts = &c.graph.ast.items_parts()[id];
    let (mut used, mut pending) = (vec![false; parts.len()], Vec::new());
    let mut seen = bun_hash::FxHashSet::default();
    let used_early = parts.iter().enumerate().map(|(index, part)| {
        if index != bun_ast::NAMESPACE_EXPORT_PART_INDEX as usize
            && c.graph.parts_live[id].is_set(index)
            && LoadEffect::of(part) == LoadEffect::Evaluates
        {
            pending.push(index);
        }
        while let Some(next) = pending.pop() {
            if !core::mem::replace(&mut used[next], true) {
                let dependencies = parts[next].dependencies.iter();
                let in_file = dependencies.filter(|it| it.source_index.get() as usize == id);
                let unseen = in_file.flat_map(|it| c.graph.unseen_parts_of(it, &mut seen));
                pending.extend(unseen.map(|&it| it as usize));
            }
        }
        used[index]
    });
    used_early.collect()
}

fn merge_adjacent_local_stmts(stmts: &mut Vec<Stmt>, _arena: &Bump) {
    if stmts.is_empty() {
        return;
    }

    let mut did_merge_with_previous_local = false;
    let mut end: usize = 1;

    // Iterate by index because we read `stmts[i]`
    // and write `stmts[end - 1]` / `stmts[end]` in the same loop body.
    for i in 1..stmts.len() {
        let stmt = stmts[i];
        // Try to merge with the previous variable statement
        if let StmtData::SLocal(after) = stmt.data {
            if let StmtData::SLocal(mut before) = stmts[end - 1].data {
                // It must be the same kind of variable statement (i.e. let/var/const)
                if before.can_merge_with(&after) {
                    if did_merge_with_previous_local {
                        // Avoid O(n^2) behavior for repeated variable declarations
                        // Appending to this decls list is safe because did_merge_with_previous_local is true
                        before.decls.append_slice(after.decls.slice());
                    } else {
                        // Append the declarations to the previous variable statement
                        did_merge_with_previous_local = true;

                        let mut clone =
                            G::DeclList::init_capacity(before.decls.len() + after.decls.len());
                        clone.append_slice_assume_capacity(before.decls.slice());
                        clone.append_slice_assume_capacity(after.decls.slice());
                        // we must clone instead of overwrite in-place incase the same S.Local is used across threads
                        // https://github.com/oven-sh/bun/issues/2942
                        let prev_loc = stmts[end - 1].loc;
                        stmts[end - 1] = Stmt::allocate(
                            _arena,
                            S::Local {
                                decls: clone,
                                is_export: before.is_export,
                                origin: before.origin,
                                kind: before.kind,
                            },
                            prev_loc,
                        );
                    }
                    continue;
                }
            }
        }

        did_merge_with_previous_local = false;
        stmts[end] = stmt;
        end += 1;
    }
    stmts.truncate(end);
}

// Type aliases / re-imports for readability of match arms.
use bun_ast::expr::Data as ExprData;
use bun_ast::stmt::Data as StmtData;
