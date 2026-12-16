//! Not in esbuild, which has no `ExportData::initialized_by` and prints `undefined` here (0.28.2):
//!
//! ```js
//! export * from "./a";            // pkg/index.js, with "sideEffects": false
//! export const a = new Map();     // pkg/a.js
//!
//! import { a } from "pkg";        // entry.js
//! console.log(a, () => import("pkg/a"));
//! ```
//!
//! The `import()` wraps a.js in `init_a()`, and the `export *` is what calls it, so that statement is
//! live. The rest of index.js is dropped as in esbuild: it would bundle and run every other wrapped file.

use bun_ast::{ImportKind, ImportRecord, ImportRecordFlags, Part, PartTag, StmtData};
use bun_hash::FxHashMap;
use bun_sema::components::strongly_connected_components;

use crate::linker_context_mod::TreeShakeWork;
use crate::mal_prelude::*;
use crate::{IndexInt, LinkerContext, WrapKind};

/// The import record of a part that is just `export * from`.
pub(crate) fn export_star_of(part: &Part) -> Option<u32> {
    if let [stmt] = part.stmts.slice()
        && let StmtData::SExportStar(star) = stmt.data
        && star.alias.is_none()
    {
        return Some(star.import_record_index);
    }
    None
}

/// Ends tree shaking, in which a live `export *` does not make its file live.
pub(crate) fn mark_barrels_live(c: &mut LinkerContext, worklist: &mut Vec<TreeShakeWork>) {
    if c.stars_of_dead_files.is_empty() {
        return;
    }
    let reaches_cycle = find_cycles(c);
    let mut parts_done: FxHashMap<IndexInt, u32> = FxHashMap::default();
    while let Some(star) = c.stars_of_dead_files.pop() {
        let barrel = star.source_index.get();
        let id = barrel as usize;
        let records = &c.graph.ast.items_import_records()[id];
        let wrapped = export_star_of(&c.graph.ast.items_parts()[id][star.part_index as usize])
            .and_then(|record| imported_file(&records[record as usize]));
        let Some(wrapped) = wrapped.filter(|_| !c.graph.files_live.is_set(id)) else {
            continue;
        };

        // The order of its files decides where a cycle is entered, and so whether a base class runs first.
        let is_live_way_into_cycle = |file: IndexInt| {
            reaches_cycle[file as usize]
                && c.graph.files_live.is_set(file as usize)
                && c.graph.meta.items_flags()[file as usize].wrap == WrapKind::None
        };
        let mut imports = records.iter().filter_map(imported_file);
        if reaches_cycle[wrapped as usize]
            || (!parts_done.contains_key(&barrel) && imports.any(is_live_way_into_cycle))
            || c.graph.files.items_entry_point_kind()[id].is_entry_point()
        {
            c.mark_file_live_for_tree_shaking(worklist, barrel);
            continue;
        }

        // A file with side effects may set up what the wrapper reads.
        let done = parts_done.entry(barrel).or_default();
        while *done < star.part_index
            && c.graph.ast.items_wrapper_ref()[wrapped as usize].is_valid()
        {
            keep_import_with_side_effects(c, worklist, id, *done as usize);
            *done += 1;
        }
        c.drain_tree_shake_worklist(worklist);
    }
    for barrel in parts_done.into_keys() {
        c.graph.files_live.set(barrel as usize);
    }
}

/// Not through the worklist, which would make all of the barrel live.
fn keep_import_with_side_effects(
    c: &mut LinkerContext,
    worklist: &mut Vec<TreeShakeWork>,
    id: usize,
    part_index: usize,
) {
    let part = &c.graph.ast.items_parts()[id][part_index];
    for &record in part.import_record_indices.iter() {
        let record = &c.graph.ast.items_import_records()[id][record as usize];
        let file = imported_file(record);
        let is_removable =
            ImportRecordFlags::IS_EXTERNAL_WITHOUT_SIDE_EFFECTS | ImportRecordFlags::IS_UNUSED;
        if record.kind != ImportKind::Stmt
            || record.flags.intersects(is_removable)
            || part.tag == PartTag::JsxImport
            || file.is_some_and(|file| c.file_has_no_side_effects(file))
        {
            continue;
        }
        c.graph.parts_live[id].set(part_index);
        worklist.extend(file.map(TreeShakeWork::File));
        worklist.extend(part.dependencies.iter().map(|it| TreeShakeWork::Part {
            part_index: it.part_index,
            source_index: it.source_index.get(),
        }));
    }
}

/// For each file, whether loading it leads to a cycle that has a wrapped ES module.
fn find_cycles(c: &LinkerContext) -> Vec<bool> {
    let flags = c.graph.meta.items_flags();
    let imports: Vec<Vec<IndexInt>> = (c.graph.ast.items_import_records().iter())
        .map(|records| records.iter().filter_map(imported_file).collect())
        .collect();
    let (_, components) = strongly_connected_components(&imports);
    let mut reaches_cycle = vec![false; imports.len()];
    for component in &components {
        let reaches = component.iter().any(|&file| {
            (component.len() > 1 && flags[file].wrap == WrapKind::Esm)
                || imports[file].iter().any(|&it| reaches_cycle[it as usize])
        });
        for &file in component {
            reaches_cycle[file] = reaches;
        }
    }
    reaches_cycle
}

fn imported_file(record: &ImportRecord) -> Option<IndexInt> {
    (matches!(record.kind, ImportKind::Stmt | ImportKind::Require)
        && record.source_index.is_valid())
    .then(|| record.source_index.get())
}
