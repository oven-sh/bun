use crate::mal_prelude::*;
use bun_alloc::ArenaVecExt as _;
use bun_collections::{ArrayHashMap, AutoBitSet, VecExt, index_sort};
use bun_sort::SortByNumber;
use core::sync::atomic::Ordering;

use crate::LinkerContext;
use crate::linker_context_mod::{ChunkMeta, ChunkMetaMap, debug};
use crate::{Chunk, CrossChunkImportItem, Index, IndexInt, Ref, StableRef, WrapKind, chunk};

pub(crate) fn compute_cross_chunk_dependencies<'a>(
    c: &mut LinkerContext<'_, 'a>,
    chunks: &mut [Chunk<'a>],
) -> Result<(), bun_alloc::AllocError> {
    if !c.graph.code_splitting {
        // No need to compute cross-chunk dependencies if there can't be any
        return Ok(());
    }

    // these must be global arena
    let mut chunk_metas: Vec<ChunkMeta> = (0..chunks.len())
        .map(|_| ChunkMeta {
            imports: ChunkMetaMap::default(),
            exports: ChunkMetaMap::default(),
            dynamic_imports: ArrayHashMap::<IndexInt, ()>::default(),
            require_imports: ArrayHashMap::<IndexInt, ()>::default(),
        })
        .collect();

    let files_by_chunk = chunks.iter().map(|chunk| match chunk.content {
        chunk::Content::Javascript(_) => chunk.files_with_parts_in_chunk.keys(),
        _ => &[],
    });
    let linker = &*c;
    let mut uses = linker.map_batches_by_chunk(files_by_chunk, |chunk_index, files| {
        walk_files(linker, chunk_index, files)
    });

    // Only now does every symbol have its chunk.
    linker.map_batches(uses.iter_mut().flatten(), |batch, _| {
        batch.keep_symbols_of_other_chunks(linker)
    });

    for (chunk_index, (batches, chunk_meta)) in uses.into_iter().zip(&mut chunk_metas).enumerate() {
        for batch in batches {
            for &ref_ in batch.symbols.keys() {
                chunk_meta.imports.put(ref_, ());
            }

            // Rewrite external dynamic imports to point to the chunk for that entry point
            for (source_index, import_record_id) in batch.imports_of_chunks {
                let import_record = &mut c.graph.ast.items_import_records_mut()
                    [source_index as usize][import_record_id as usize];
                // Several parts can have the record.
                if !import_record.source_index.is_valid() {
                    continue;
                }
                let other_chunk_index = c.graph.files.items_entry_point_chunk_index()
                    [import_record.source_index.get() as usize]
                    .load(Ordering::Relaxed);
                import_record.path.text = chunks[other_chunk_index as usize].unique_key;
                import_record.path.pretty = chunks[other_chunk_index as usize].id_key;
                import_record.source_index = Index::INVALID;
                import_record
                    .flags
                    .insert(bun_ast::ImportRecordFlags::IMPORTS_CHUNK);

                // Track this cross-chunk dynamic import so we make sure to
                // include its hash when we're calculating the hashes of all
                // dependencies of this chunk.
                if other_chunk_index as usize != chunk_index {
                    let deps = if import_record.kind == bun_ast::ImportKind::Require {
                        &mut chunk_meta.require_imports
                    } else {
                        &mut chunk_meta.dynamic_imports
                    };
                    deps.put(other_chunk_index, ());
                }
            }
        }
        add_uses_of_entry_point(c, &chunks[chunk_index], chunk_meta);
    }

    compute_cross_chunk_dependencies_with_chunk_metas(c, chunks, &mut chunk_metas)
}

/// What the live parts of some consecutive files of a chunk refer to.
struct BatchUses {
    chunk_index: usize,
    symbols: ChunkMetaMap,
    /// (source index, import record index)
    imports_of_chunks: Vec<(IndexInt, u32)>,
}

impl BatchUses {
    fn keep_symbols_of_other_chunks(&mut self, c: &LinkerContext) {
        self.symbols.retain(|&ref_, _| {
            c.graph
                .symbol(ref_)
                .chunk_index()
                .is_some_and(|it| it as usize != self.chunk_index)
        });
    }
}

/// Runs in parallel. It only writes the atomic `Symbol.chunk_index` of what `files` declare.
fn walk_files(c: &LinkerContext, chunk_index: usize, files: &[IndexInt]) -> BatchUses {
    let symbols = &c.graph.symbols;
    let mut uses = BatchUses {
        chunk_index,
        symbols: ChunkMetaMap::default(),
        imports_of_chunks: Vec::new(),
    };
    for &source_index in files {
        // Go over each part in this file that's marked for inclusion in this chunk
        let parts = c.graph.ast.items_parts()[source_index as usize].as_slice();
        let parts_live = &c.graph.parts_live[source_index as usize];
        let import_records = c.graph.ast.items_import_records()[source_index as usize].as_slice();
        let imports_to_bind = &c.graph.meta.items_imports_to_bind()[source_index as usize];
        let wrap = c.graph.meta.items_flags()[source_index as usize].wrap;
        let wrapper_ref = c.graph.ast.items_wrapper_ref()[source_index as usize];

        for (part_index, part) in parts.iter().enumerate() {
            if !parts_live.is_set(part_index) {
                continue;
            }

            for &import_record_id in part.import_record_indices.slice() {
                let record = &import_records[import_record_id as usize];
                if record.source_index.is_valid()
                    && c.is_external_dynamic_import(record, source_index)
                {
                    uses.imports_of_chunks
                        .push((source_index, import_record_id));
                }
            }

            // Remember what chunk each top-level symbol is declared in. Symbols
            // with multiple declarations such as repeated "var" statements with
            // the same name should already be marked as all being in a single
            // chunk. In that case this will overwrite the same value below which
            // is fine.
            symbols.assign_chunk_index(&part.declared_symbols, chunk_index as u32);

            let used_refs = part.symbol_uses.keys();

            // Record each symbol used in this part. This will later be matched up
            // with our map of which chunk a given symbol is declared in to
            // determine if the symbol needs to be imported from another chunk.
            'refs: for &ref_ in used_refs {
                let ref_to_use = {
                    let mut ref_to_use = ref_;
                    let mut symbol = symbols.get_const(ref_to_use).unwrap();

                    // Ignore unbound symbols
                    if symbol.kind == bun_ast::symbol::Kind::Unbound {
                        continue 'refs;
                    }

                    // Ignore symbols that are going to be replaced by undefined
                    if symbol.import_item_status == bun_ast::ImportItemStatus::Missing {
                        continue 'refs;
                    }

                    // If this is imported from another file, follow the import
                    // reference and reference the symbol in that file instead
                    if let Some(import_data) = imports_to_bind.get(&ref_to_use) {
                        ref_to_use = import_data.data.import_ref;
                        symbol = symbols.get_const(ref_to_use).unwrap();
                    } else if wrap == WrapKind::Cjs && ref_to_use.eql(wrapper_ref) {
                        // The only internal symbol that wrapped CommonJS files export
                        // is the wrapper itself.
                        continue 'refs;
                    }

                    // If this is an ES6 import from a CommonJS file, it will become a
                    // property access off the namespace symbol instead of a bare
                    // identifier. In that case we want to pull in the namespace symbol
                    // instead. The namespace symbol stores the result of "require()".
                    if let Some(namespace_alias) = &symbol.namespace_alias {
                        // Nothing declares the namespace of a file without exports.
                        if symbol.import_item_status == bun_ast::ImportItemStatus::Missing {
                            continue 'refs;
                        }
                        ref_to_use = namespace_alias.namespace_ref;
                    }
                    ref_to_use
                };

                if cfg!(debug_assertions) {
                    let name = symbols.get_const(ref_to_use).unwrap().original_name;
                    debug!(
                        "Cross-chunk import: {} {:?}",
                        bstr::BStr::new(name),
                        ref_to_use,
                    );
                }

                // We must record this relationship even for symbols that are not
                // imports. Due to code splitting, the definition of a symbol may
                // be moved to a separate chunk than the use of a symbol even if
                // the definition and use of that symbol are originally from the
                // same source file.
                uses.symbols.put(ref_to_use, ());
            }
        }
    }
    uses
}

fn add_uses_of_entry_point(c: &LinkerContext, chunk: &Chunk, chunk_meta: &mut ChunkMeta) {
    let symbols = &c.graph.symbols;

    // Include the exports if this is an entry point chunk
    if matches!(chunk.content, chunk::Content::Javascript(_)) {
        if chunk.entry_point.is_entry_point() {
            let flags = c.graph.meta.items_flags()[chunk.entry_point.source_index() as usize];
            let default_is_namespace = LinkerContext::chunk_default_export_is_namespace(
                flags,
                c.graph.ast.items_flags()[chunk.entry_point.source_index() as usize],
            );
            if flags.wrap != WrapKind::Cjs {
                let resolved_exports = &c.graph.meta.items_resolved_exports()
                    [chunk.entry_point.source_index() as usize];
                let sorted_and_filtered_export_aliases =
                    &c.graph.meta.items_sorted_and_filtered_export_aliases()
                        [chunk.entry_point.source_index() as usize];
                for alias in sorted_and_filtered_export_aliases.iter() {
                    if default_is_namespace && **alias == *b"default" {
                        continue;
                    }
                    let export_ = resolved_exports.get(alias).unwrap();
                    let mut target_ref = export_.data.import_ref;

                    // If this is an import, then target what the import points to
                    if let Some(import_data) = c.graph.meta.items_imports_to_bind()
                        [export_.data.source_index.get() as usize]
                        .get(&target_ref)
                    {
                        target_ref = import_data.data.import_ref;
                    }

                    // If this is an ES6 import from a CommonJS file, it will become a
                    // property access off the namespace symbol instead of a bare
                    // identifier. In that case we want to pull in the namespace symbol
                    // instead. The namespace symbol stores the result of "require()".
                    let symbol = symbols.get_const(target_ref).unwrap();
                    if let Some(namespace_alias) = &symbol.namespace_alias {
                        if symbol.import_item_status == bun_ast::ImportItemStatus::Missing {
                            continue;
                        }
                        target_ref = namespace_alias.namespace_ref;
                    }

                    if cfg!(debug_assertions) {
                        let name = symbols.get_const(target_ref).unwrap().original_name;
                        debug!("Cross-chunk export: {}", bstr::BStr::new(name),);
                    }

                    chunk_meta.imports.put(target_ref, ());
                }
            }

            if c.module_preload()
                && c.preload_entries
                    .is_set(chunk.entry_point.source_index() as usize)
            {
                let chunks_ref = symbols.follow(c.chunks_runtime_ref);
                chunk_meta.imports.put(chunks_ref, ());
            }

            // Ensure "exports" is included if the current output format needs it
            // https://github.com/evanw/esbuild/blob/v0.27.2/internal/linker/linker.go#L1049-L1051
            if flags.force_include_exports_for_entry_point || default_is_namespace {
                chunk_meta.imports.put(
                    c.graph.ast.items_exports_ref()[chunk.entry_point.source_index() as usize],
                    (),
                );
            }

            // Include the wrapper if present
            // https://github.com/evanw/esbuild/blob/v0.27.2/internal/linker/linker.go#L1053-L1056
            if flags.wrap != WrapKind::None {
                chunk_meta.imports.put(
                    c.graph.ast.items_wrapper_ref()[chunk.entry_point.source_index() as usize],
                    (),
                );
            }
        }
    }
}

/// Chunks an entry point need not import when it uses nothing from them:
/// loading one runs nothing, and neither does anything its files statically
/// import (which may live in a chunk the entry would otherwise only have
/// reached, in order, through this one).
fn inert_chunks(c: &LinkerContext, chunks: &[Chunk]) -> Result<AutoBitSet, bun_alloc::AllocError> {
    let mut chunk_of_file = vec![u32::MAX; c.graph.files.len()];
    let mut inert = AutoBitSet::init_empty(chunks.len())?;
    for (chunk_index, chunk) in chunks.iter().enumerate() {
        if !matches!(chunk.content, chunk::Content::Javascript(_)) {
            continue;
        }
        let mut runs_nothing = !chunk.entry_point.is_entry_point();
        for &source_index in chunk.files_with_parts_in_chunk.keys() {
            chunk_of_file[source_index as usize] = chunk_index as u32;
            runs_nothing = runs_nothing && c.loading_file_has_no_side_effects(source_index);
        }
        if runs_nothing {
            inert.set(chunk_index);
        }
    }
    if inert.count() == 0 {
        return Ok(inert);
    }

    // Other chunks each still-inert chunk's files statically import from.
    let import_records = c.graph.ast.items_import_records();
    let parts = c.graph.ast.items_parts();
    let mut imported_chunks: Vec<Vec<u32>> = vec![Vec::new(); chunks.len()];
    for (chunk_index, chunk) in chunks.iter().enumerate() {
        if !inert.is_set(chunk_index) {
            continue;
        }
        let imported = &mut imported_chunks[chunk_index];
        let mut add = |source_index: u32| {
            let other = chunk_of_file[source_index as usize];
            if other != u32::MAX && other != chunk_index as u32 && imported.last() != Some(&other) {
                imported.push(other);
            }
        };
        for &source_index in chunk.files_with_parts_in_chunk.keys() {
            let parts_live = &c.graph.parts_live[source_index as usize];
            let records = import_records[source_index as usize].as_slice();
            for (part_index, part) in parts[source_index as usize].as_slice().iter().enumerate() {
                if !parts_live.is_set(part_index) {
                    continue;
                }
                for &i in part.import_record_indices.iter() {
                    if let Some(other) = c.file_loaded_by_import(&records[i as usize], source_index)
                    {
                        add(other);
                    }
                }
                for dep in part.dependencies.iter() {
                    add(dep.source_index.get());
                }
            }
        }
    }
    for imported in imported_chunks.iter_mut() {
        imported.sort_numbers();
        imported.dedup();
    }
    loop {
        let mut changed = false;
        for chunk_index in 0..chunks.len() {
            if inert.is_set(chunk_index)
                && imported_chunks[chunk_index]
                    .iter()
                    .any(|&other| !inert.is_set(other as usize))
            {
                inert.unset(chunk_index);
                changed = true;
            }
        }
        if !changed {
            return Ok(inert);
        }
    }
}

fn compute_cross_chunk_dependencies_with_chunk_metas(
    c: &mut LinkerContext,
    chunks: &mut [Chunk],
    chunk_metas: &mut [ChunkMeta],
) -> Result<(), bun_alloc::AllocError> {
    let mut inert: Option<AutoBitSet> = None;

    let mut js_chunks_of_entry_point: Vec<Vec<u32>> = vec![Vec::new(); c.graph.entry_points.len()];
    for (chunk_index, chunk) in chunks.iter().enumerate() {
        if matches!(chunk.content, chunk::Content::Javascript(_)) {
            let mut bits = chunk.entry_bits.iterator::<true, true>();
            while let Some(entry_point_id) = bits.next() {
                js_chunks_of_entry_point[entry_point_id].push(chunk_index as u32);
            }
        }
    }

    // Mark imported symbols as exported in the chunk from which they are declared
    // The loop body also indexes chunk_metas[other_chunk_index] /
    // chunks[other_chunk_index], so iterate by index and re-borrow per access.
    debug_assert_eq!(chunks.len(), chunk_metas.len());
    for chunk_index in 0..chunks.len() {
        if !matches!(chunks[chunk_index].content, chunk::Content::Javascript(_)) {
            continue;
        }

        // Find all uses in this chunk of symbols from other chunks
        // reshaped for borrowck — collect keys first to avoid holding a borrow on
        // chunk_metas[chunk_index] while mutating chunk_metas[other_chunk_index].
        let import_refs: Vec<Ref> = chunk_metas[chunk_index].imports.keys().to_vec();
        for import_ref in import_refs {
            let symbol = c.graph.symbols.get_const(import_ref).unwrap();

            // Ignore uses that aren't top-level symbols
            if let Some(other_chunk_index) = symbol.chunk_index() {
                if other_chunk_index as usize != chunk_index {
                    if cfg!(debug_assertions) {
                        let name = symbol.original_name;
                        let path = {
                            &c.parse_graph().input_files.items_source()
                                [import_ref.source_index() as usize]
                                .path
                                .text
                        };
                        debug!(
                            "Import name: {} (in {})",
                            bstr::BStr::new(name),
                            bstr::BStr::new(&**path),
                        );
                    }

                    {
                        let js = chunks[chunk_index].content.javascript_mut();
                        js.imports_from_other_chunks
                            .entry(other_chunk_index)
                            .or_default()
                            .push(CrossChunkImportItem { r#ref: import_ref });
                    }
                    chunk_metas[other_chunk_index as usize]
                        .exports
                        .insert(import_ref, ());
                } else {
                    let name = symbol.original_name;
                    debug!(
                        "{} imports from itself (chunk {})",
                        bstr::BStr::new(name),
                        chunk_index,
                    );
                }
            }
        }

        // If this is an entry point, make sure we import all chunks belonging to
        // this entry point, even if there are no imports. We need to make sure
        // these chunks are evaluated for their side effects too.
        if chunks[chunk_index].entry_point.is_entry_point() {
            let entry_point_id = chunks[chunk_index].entry_point.entry_point_id();
            for &other_chunk_index in &js_chunks_of_entry_point[entry_point_id as usize] {
                let other_chunk_index = other_chunk_index as usize;
                if other_chunk_index == chunk_index
                    || chunks[chunk_index]
                        .content
                        .javascript()
                        .imports_from_other_chunks
                        .contains(&(other_chunk_index as u32))
                {
                    continue;
                }
                // Nothing is used from it; skip it if loading it runs nothing.
                let inert = match &inert {
                    Some(inert) => inert,
                    None => inert.insert(inert_chunks(c, chunks)?),
                };
                if inert.is_set(other_chunk_index) {
                    continue;
                }
                let js = chunks[chunk_index].content.javascript_mut();
                js.imports_from_other_chunks
                    .entry(other_chunk_index as u32)
                    .or_default();
            }
        }

        // Make sure we also track dynamic cross-chunk imports. These need to be
        // tracked so we count them as dependencies of this chunk for the purpose
        // of hash calculation.
        let chunk_meta = &mut chunk_metas[chunk_index];
        for (lazy_imports, import_kind) in [
            (
                &mut chunk_meta.dynamic_imports,
                bun_ast::ImportKind::Dynamic,
            ),
            (
                &mut chunk_meta.require_imports,
                bun_ast::ImportKind::Require,
            ),
        ] {
            if lazy_imports.count() == 0 {
                continue;
            }
            let lazy_chunk_indices = lazy_imports.keys_mut();
            index_sort::sort_slice_unstable_by(lazy_chunk_indices, |a, b| a.cmp(b));

            let chunk = &mut chunks[chunk_index];
            // Pushed, not written into an uninitialised `&mut [T]`: `import_kind` is an enum.
            chunk.cross_chunk_imports.reserve(lazy_chunk_indices.len());
            for &lazy_chunk_index in lazy_chunk_indices.iter() {
                chunk.cross_chunk_imports.push(chunk::ChunkImport {
                    import_kind,
                    chunk_index: lazy_chunk_index,
                });
            }
        }
    }

    // Generate cross-chunk export clauses. Aliases are left empty here and in
    // the import clauses below; `cross_chunk_names` fills both in once every
    // chunk's renamer has run.
    {
        debug_assert!(chunk_metas.len() == chunks.len());
        debug!("Generating cross-chunk exports");

        let mut stable_ref_list: Vec<StableRef> = Vec::new();

        debug_assert_eq!(chunks.len(), chunk_metas.len());
        for (chunk, chunk_meta) in chunks.iter_mut().zip(chunk_metas.iter_mut()) {
            let chunk::Content::Javascript(repr) = &mut chunk.content else {
                continue;
            };

            match c.options.output_format {
                OutputFormat::Esm => {
                    c.sorted_cross_chunk_export_items(&chunk_meta.exports, &mut stable_ref_list);
                    let mut clause_items =
                        bun_alloc::ArenaVec::<bun_ast::ClauseItem>::with_capacity_in(
                            stable_ref_list.len(),
                            c.arena(),
                        );
                    repr.exports_to_other_chunks.reserve(stable_ref_list.len());

                    // The alias is the bundle-wide name `assign_cross_chunk_names`
                    // gives the binding once every chunk's renamer has counted
                    // its uses; until then the clause item carries an empty one.
                    for stable_ref in stable_ref_list.iter() {
                        let ref_ = stable_ref.r#ref;
                        clause_items.push(bun_ast::ClauseItem {
                            name: bun_ast::LocRef {
                                ref_,
                                loc: bun_ast::Loc::EMPTY,
                            },
                            alias: bun_ast::StoreStr::EMPTY,
                            alias_loc: bun_ast::Loc::EMPTY,
                            original_name: bun_ast::StoreStr::EMPTY,
                        });
                        repr.exports_to_other_chunks.put(ref_, ());
                    }

                    if clause_items.len() > 0 {
                        let mut stmts = Vec::<bun_ast::Stmt>::init_capacity(1);
                        let items_ptr =
                            bun_ast::StoreSlice::new_mut(clause_items.into_bump_slice_mut());
                        // Allocated directly from the arena —
                        // bypasses Stmt.Data.Store (not pushed on this thread here).
                        let export_clause = c.arena().alloc(bun_ast::S::ExportClause {
                            items: items_ptr,
                            is_single_line: true,
                        });
                        stmts.push(bun_ast::Stmt::init(
                            bun_ast::StoreRef::from_bump(export_clause),
                            bun_ast::Loc::EMPTY,
                        ));
                        repr.cross_chunk_suffix_stmts = stmts;
                    }
                }
                _ => {}
            }
        }
    }

    // Generate cross-chunk import clauses (needs `exports_to_other_chunks`
    // from the loop above to know which chunk declares each binding).
    {
        debug!("Generating cross-chunk imports");
        let mut order: Vec<u32> = Vec::new();
        let mut evaluation_rank: Vec<u32> = vec![u32::MAX; chunks.len()];
        // We move the per-chunk fields we
        // mutate (`imports_from_other_chunks`, `cross_chunk_imports`) out via `take`, drop
        // the `chunk` borrow, hand the whole `chunks` slice to `sort_cross_chunk_imports`
        // (which only reads `chunks[other].exports_to_other_chunks` — disjoint), then write
        // the fields back at loop end.
        for chunk_index in 0..chunks.len() {
            let chunk::Content::Javascript(js) = &mut chunks[chunk_index].content else {
                continue;
            };
            let mut imports_from_other_chunks = core::mem::take(&mut js.imports_from_other_chunks);
            let mut cross_chunk_imports =
                core::mem::take(&mut chunks[chunk_index].cross_chunk_imports);
            // `take` expresses the move-out/move-in: mutate the Vec, then
            // write it back at loop end.
            let mut cross_chunk_prefix_stmts = Vec::<bun_ast::Stmt>::default();

            let reached = &chunks[chunk_index]
                .content
                .javascript()
                .reached_chunks_in_order;
            for (rank, &other) in reached.iter().enumerate() {
                evaluation_rank[other as usize] = rank as u32;
            }
            Chunk::sort_cross_chunk_imports(
                &mut order,
                chunks,
                &mut imports_from_other_chunks,
                c.graph.stable_source_indices.slice(),
                &evaluation_rank,
            );
            for &other in reached.iter() {
                evaluation_rank[other as usize] = u32::MAX;
            }
            for &index in &order {
                match c.options.output_format {
                    OutputFormat::Esm => {
                        let import_record_index =
                            u32::try_from(cross_chunk_imports.len() as usize).expect("int cast");

                        let sorted_import_items =
                            &imports_from_other_chunks.values()[index as usize];
                        let mut clauses =
                            bun_alloc::ArenaVec::<bun_ast::ClauseItem>::with_capacity_in(
                                sorted_import_items.len(),
                                c.arena(),
                            );
                        for item in sorted_import_items {
                            clauses.push(bun_ast::ClauseItem {
                                name: bun_ast::LocRef {
                                    ref_: item.r#ref,
                                    loc: bun_ast::Loc::EMPTY,
                                },
                                alias: bun_ast::StoreStr::EMPTY,
                                alias_loc: bun_ast::Loc::EMPTY,
                                original_name: bun_ast::StoreStr::new(b"" as &[u8]),
                            });
                        }

                        cross_chunk_imports.push(chunk::ChunkImport {
                            import_kind: bun_ast::ImportKind::Stmt,
                            chunk_index: imports_from_other_chunks.keys()[index as usize],
                        });
                        let items_ptr = bun_ast::StoreSlice::new_mut(clauses.into_bump_slice_mut());
                        // Allocated directly from the arena —
                        // bypasses Stmt.Data.Store (not pushed on this thread here).
                        let import = c.arena().alloc(bun_ast::S::Import {
                            items: items_ptr,
                            import_record_index,
                            namespace_ref: Ref::NONE,
                            ..Default::default()
                        });
                        cross_chunk_prefix_stmts.push(bun_ast::Stmt::init(
                            bun_ast::StoreRef::from_bump(import),
                            bun_ast::Loc::EMPTY,
                        ));
                    }
                    _ => {}
                }
            }

            let repr = chunks[chunk_index].content.javascript_mut();
            repr.cross_chunk_prefix_stmts = cross_chunk_prefix_stmts;
            repr.imports_from_other_chunks = imports_from_other_chunks;
            chunks[chunk_index].cross_chunk_imports = cross_chunk_imports;
        }
    }

    Ok(())
}

// `Format` is the bundler output-format enum (Esm/Cjs/Iife/...);
// aliased so callsites read as `c.options.output_format`.
use crate::options::Format as OutputFormat;
