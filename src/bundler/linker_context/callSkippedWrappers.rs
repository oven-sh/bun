//! Not in esbuild, where this prints `undefined` (0.28.2):
//!
//! ```js
//! export * from "./a";            // pkg/index.js, with "sideEffects": false
//! export const a = new Map();     // pkg/a.js
//!
//! import { a } from "pkg";        // entry.js
//! console.log(a, () => import("pkg/a"));
//! ```
//!
//! The `import()` wraps a.js in `init_a()`, and the `export *` is what calls it. esbuild's
//! `matchImportWithExport` keeps each named re-export on the way to a symbol, but
//! `addExportsForExportStar` points straight at a.js, so index.js is dropped with that call.
//!
//! Keeping index.js would bundle and run its other files. So whoever reads `a` makes the call.

use bun_alloc::AllocError;
use bun_ast::{E, Expr, ImportKind, ImportRecord, Loc, Part, Ref, Stmt};
use bun_collections::AutoBitSet;
use bun_hash::{FxHashMap, FxHashSet};
use bun_sema::components::strongly_connected_components;
use bun_sort::SortByNumber;

use crate::mal_prelude::*;
use crate::{Index, IndexInt, LinkerContext, WrapKind};

struct Call {
    /// The `import` or `export ... from` that leads to `wrapped`.
    part_index: u32,
    wrapped: IndexInt,
}

/// Runs after tree shaking, and makes nothing else live: a live file always has its wrapper.
pub(crate) fn call_skipped_wrappers(c: &mut LinkerContext) -> Result<(), AllocError> {
    let skipped = find_skipped_wrappers(c)?;
    if skipped.is_empty() {
        return Ok(());
    }

    let cycles = find_cycles(c);
    for source_index in 0..c.graph.ast.len() as IndexInt {
        let reads_skipped = || {
            live_parts(c, source_index)
                .flat_map(|(_, part)| part.dependencies.iter())
                .any(|dependency| skipped.contains(&dependency.source_index.get()))
        };
        // A wrapped file only imports wrapped files, and calls the wrapper of a barrel.
        if is_wrapped(c, source_index) || !reads_skipped() {
            continue;
        }

        let mut calls = find_reads_of_wrapped_files(c, source_index);
        calls.retain(|call| skipped.contains(&call.wrapped));
        calls.sort_by_number(|call| (call.part_index, cycles[call.wrapped as usize].order));
        let mut called: FxHashSet<IndexInt> = live_imports(c, source_index).collect();
        calls.retain_mut(|call| {
            call.wrapped = cycles[call.wrapped as usize].entered_at;
            called.insert(call.wrapped)
        });
        for calls in calls.chunk_by(|a, b| a.part_index == b.part_index) {
            prepend_calls(c, source_index, calls);
        }
    }
    Ok(())
}

/// The live files with a wrapper behind an `export *` that some entry point may not run.
fn find_skipped_wrappers(c: &LinkerContext) -> Result<FxHashSet<IndexInt>, AllocError> {
    let stars = c.graph.ast.items_export_star_import_records();
    let mut pending: Vec<IndexInt> = (c.graph.reachable_files.iter())
        .map(|file| file.get())
        .filter(|&file| {
            !stars[file as usize].is_empty()
                && !is_wrapped(c, file)
                && c.file_has_no_side_effects(file)
                && (!c.graph.files_live.is_set(file as usize) || c.graph.entry_points.len() > 1)
        })
        .collect();

    let mut skipped = FxHashSet::default();
    let mut visited = AutoBitSet::init_empty(stars.len())?;
    while let Some(file) = pending.pop() {
        if visited.is_set(file as usize) {
            continue;
        }
        visited.set(file as usize);
        if has_esm_wrapper(c, file) {
            skipped.insert(file);
        }
        let records = &c.graph.ast.items_import_records()[file as usize];
        let stars = stars[file as usize].iter();
        pending.extend(stars.filter_map(|&star| imported_file(&records[star as usize])));
    }
    Ok(skipped)
}

/// Wrappers that call each other. Most files are alone in theirs.
#[derive(Clone, Copy, Default)]
struct Cycle {
    /// Where the unbundled program enters it. From elsewhere a class can run ahead of its base class.
    entered_at: IndexInt,
    order: u32,
}

/// The cycle of each file, by source index.
fn find_cycles(c: &LinkerContext) -> Vec<Cycle> {
    let records = c.graph.ast.items_import_records();
    let mut files: Vec<IndexInt> = Vec::new();
    let mut nodes: Vec<Option<u32>> = vec![None; records.len()];
    let mut pending: Vec<IndexInt> = (0..records.len() as IndexInt).collect();
    pending.extend(c.graph.entry_points.items_source_index().iter().rev());
    while let Some(file) = pending.pop() {
        if let node @ None = &mut nodes[file as usize] {
            *node = Some(files.len() as u32);
            files.push(file);
            let records = records[file as usize].iter();
            pending.extend(records.rev().filter_map(imported_file));
        }
    }

    let calls_of = |&file: &IndexInt| {
        live_imports(c, file)
            .filter(|&other| has_esm_wrapper(c, other))
            .filter_map(|other| nodes[other as usize])
            .collect()
    };
    let edges: Vec<Vec<u32>> = files.iter().map(calls_of).collect();
    let (_, components) = strongly_connected_components(&edges);

    let mut cycles = vec![Cycle::default(); records.len()];
    for (order, component) in (0..).zip(&components) {
        for &node in component {
            let entered_at = files[component[0]];
            cycles[files[node] as usize] = Cycle { entered_at, order };
        }
    }
    cycles
}

/// The wrapped files whose exports the live code of a file reads through files without a wrapper.
fn find_reads_of_wrapped_files(c: &LinkerContext, source_index: IndexInt) -> Vec<Call> {
    let id = source_index as usize;
    let records = &c.graph.ast.items_import_records()[id];
    let mut used: FxHashSet<Ref> = FxHashSet::default();
    let mut part_of_record: FxHashMap<u32, u32> = FxHashMap::default();
    for (part_index, part) in live_parts(c, source_index) {
        used.extend(part.symbol_uses.keys());
        for &record in part.import_record_indices.iter() {
            if imported_file(&records[record as usize]).is_some_and(|it| !is_wrapped(c, it)) {
                part_of_record.insert(record, part_index);
            }
        }
    }

    let mut calls = Vec::new();
    let mut read = |part_index, wrapped: Option<IndexInt>| {
        calls.extend(wrapped.map(|wrapped| Call {
            part_index,
            wrapped,
        }));
    };
    let wrapped_file_of_export = |file: IndexInt, alias: &[u8]| {
        let export = c.graph.meta.items_resolved_exports()[file as usize].get(alias)?;
        first_wrapped_file(c, export.data.source_index.get(), export.data.import_ref)
    };

    let named_imports = &c.graph.ast.items_named_imports()[id];
    for (ref_, import) in named_imports.keys().iter().zip(named_imports.values()) {
        let Some(&part_index) = part_of_record.get(&import.import_record_index) else {
            continue;
        };
        let wrapped = first_wrapped_file(c, source_index, *ref_);
        if used.contains(ref_) {
            read(part_index, wrapped);
        }
        if let Some(members) = c.graph.import_member_bindings.get(ref_)
            && let Some(namespace) = c.graph.meta.items_imports_to_bind()[id].get(ref_)
        {
            let file = namespace.data.source_index.get();
            for (alias, _) in members.iter().filter(|(_, member)| used.contains(member)) {
                read(
                    part_index,
                    wrapped.or_else(|| wrapped_file_of_export(file, alias)),
                );
            }
        }
    }

    if (c.graph.files.items_entry_point_kind()[id].is_entry_point()
        || c.graph.parts_live[id].is_set(bun_ast::NAMESPACE_EXPORT_PART_INDEX as usize))
        && let Some(&part_index) = part_of_record.values().max()
    {
        for alias in c.graph.meta.items_sorted_and_filtered_export_aliases()[id].iter() {
            read(part_index, wrapped_file_of_export(source_index, alias));
        }
    }
    calls
}

/// On the way from a symbol of `file` to its declaration. That wrapper calls the rest.
fn first_wrapped_file(c: &LinkerContext, file: IndexInt, ref_: Ref) -> Option<IndexInt> {
    if is_wrapped(c, file) {
        return Some(file);
    }
    let import = c.graph.meta.items_imports_to_bind()[file as usize].get(&ref_)?;
    (import.re_exports.iter())
        .map(|it| it.source_index.get())
        .chain([import.data.source_index.get()])
        .find(|&it| is_wrapped(c, it))
}

fn prepend_calls(c: &mut LinkerContext, source_index: IndexInt, calls: &[Call]) {
    let &[Call { part_index, .. }, ..] = calls else {
        return;
    };
    let (arena, loc) = (c.graph.arena(), Loc::EMPTY);
    let mut stmts = Vec::new();
    for &Call { wrapped, .. } in calls {
        let wrapper_ref = c.graph.ast.items_wrapper_ref()[wrapped as usize];
        let from = Index::init(wrapped);
        (c.graph).generate_symbol_import_and_use(source_index, part_index, wrapper_ref, 1, from);

        let call = E::Call {
            target: Expr::init_identifier(wrapper_ref, loc),
            ..Default::default()
        };
        let mut value = Expr::allocate(arena, call, loc);
        if c.graph.meta.items_flags()[wrapped as usize].is_async_or_has_async_dependency {
            value = Expr::allocate(arena, E::Await { value }, loc);
        }
        stmts.push(Stmt::allocate_expr(arena, value));
    }

    let part = &mut c.graph.ast.items_parts_mut()[source_index as usize][part_index as usize];
    stmts.extend_from_slice(part.stmts.slice());
    part.stmts = arena.alloc_slice_copy(&stmts).into();
    part.can_be_removed_if_unused = false;
}

fn is_wrapped(c: &LinkerContext, file: IndexInt) -> bool {
    c.graph.meta.items_flags()[file as usize].wrap != WrapKind::None
}

fn has_esm_wrapper(c: &LinkerContext, file: IndexInt) -> bool {
    c.graph.meta.items_flags()[file as usize].wrap == WrapKind::Esm
        && c.graph.ast.items_wrapper_ref()[file as usize].is_valid()
        && c.graph.files_live.is_set(file as usize)
}

fn imported_file(record: &ImportRecord) -> Option<IndexInt> {
    (record.kind == ImportKind::Stmt && record.source_index.is_valid())
        .then(|| record.source_index.get())
}

fn live_parts<'c>(c: &'c LinkerContext, file: IndexInt) -> impl Iterator<Item = (u32, &'c Part)> {
    let is_live = &c.graph.parts_live[file as usize];
    (0..)
        .zip(c.graph.ast.items_parts()[file as usize].iter())
        .filter(|&(part_index, _)| is_live.is_set(part_index as usize))
}

fn live_imports(c: &LinkerContext, file: IndexInt) -> impl Iterator<Item = IndexInt> {
    let records = &c.graph.ast.items_import_records()[file as usize];
    live_parts(c, file)
        .flat_map(|(_, part)| part.import_record_indices.iter())
        .filter_map(|&record| imported_file(&records[record as usize]))
}
