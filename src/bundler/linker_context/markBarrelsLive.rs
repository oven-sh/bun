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

use bun_ast::{ImportKind, ImportRecord, ImportRecordFlags, Part, StmtData};
use bun_sema::components::strongly_connected_components;

use crate::linker_context_mod::TreeShakeWork;
use crate::mal_prelude::*;
use crate::{IndexInt, LinkerContext};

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
    let mut reaches_cycle = None;
    loop {
        let stars = c.graph.ast.items_export_star_import_records();
        let (whole, rest): (Vec<usize>, Vec<usize>) = (0..stars.len())
            .filter(|&id| !stars[id].is_empty() && !c.graph.files_live.is_set(id))
            .filter(|&id| c.graph.parts_live[id].count() > 0)
            .partition(|&id| {
                is_needed_whole(c, id, reaches_cycle.get_or_insert_with(|| find_cycles(c)))
            });
        if whole.is_empty() {
            return rest.into_iter().for_each(|id| c.graph.files_live.set(id));
        }
        for id in whole {
            c.mark_file_live_for_tree_shaking(worklist, id as IndexInt);
        }
    }
}

fn is_needed_whole(c: &LinkerContext, id: usize, reaches_cycle: &[bool]) -> bool {
    let records = &c.graph.ast.items_import_records()[id];
    let mut parts = c.graph.ast.items_parts()[id].iter().enumerate();
    c.graph.files.items_entry_point_kind()[id].is_entry_point()
        // It may set up what a wrapper reads.
        || (records.iter()).any(|it| it.flags.contains(ImportRecordFlags::WAS_ORIGINALLY_BARE_IMPORT))
        // The order of its files decides where a cycle is entered, and so whether a base class runs first.
        || parts.any(|(index, part)| {
            c.graph.parts_live[id].is_set(index)
                && export_star_of(part)
                    .and_then(|record| imported_file(&records[record as usize]))
                    .is_some_and(|file| reaches_cycle[file as usize])
        })
}

/// For each file, whether its import statements lead to a cycle.
fn find_cycles(c: &LinkerContext) -> Vec<bool> {
    let imports: Vec<Vec<IndexInt>> = (c.graph.ast.items_import_records().iter())
        .map(|records| records.iter().filter_map(imported_file).collect())
        .collect();
    let (_, components) = strongly_connected_components(&imports);
    let mut reaches_cycle = vec![false; imports.len()];
    for component in &components {
        for &file in component {
            reaches_cycle[file] =
                component.len() > 1 || imports[file].iter().any(|&it| reaches_cycle[it as usize]);
        }
    }
    reaches_cycle
}

fn imported_file(record: &ImportRecord) -> Option<IndexInt> {
    (record.kind == ImportKind::Stmt && record.source_index.is_valid())
        .then(|| record.source_index.get())
}
