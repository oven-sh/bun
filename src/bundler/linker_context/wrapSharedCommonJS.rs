//! Makes a lifted CommonJS file in a shared chunk run where it is imported. See README.md.

use crate::mal_prelude::*;
use bun_ast::{ImportKind, ImportRecord, ImportRecordFlags};
use bun_hash::{FxHashMap, FxHashSet};

use crate::bundled_ast::Flags as AstFlags;
use crate::linker_context::find_all_imported_parts_in_js_order::LoadEffect;
use crate::linker_context::merge_small_chunks::part_has_no_side_effects;
use crate::{Index, IndexInt, LinkerContext, WrapKind};

/// Which entry points import a file. Tree shaking has not run, so `Several` can still end up in the chunk of one.
#[derive(Clone, Copy, PartialEq, Eq)]
enum LoadedBy {
    Nobody,
    One(IndexInt),
    Several,
}

enum Step {
    Enter {
        file: IndexInt,
        importer: IndexInt,
    },
    /// Code that runs in the chunk of the entry point.
    Own,
    /// Code that runs ahead of that chunk.
    Shared,
    /// A top-level await. The imports below it do not wait for it, but the call of a wrapper would.
    Await,
}

pub(crate) fn wrap_shared_commonjs(c: &mut LinkerContext) {
    for file in files_to_wrap(c) {
        c.graph.meta.items_flags_mut()[file as usize].wrap = WrapKind::Esm;
    }
}

fn files_to_wrap(c: &LinkerContext) -> FxHashSet<IndexInt> {
    let all_records = c.graph.ast.items_import_records();
    let all_parts = c.graph.ast.items_parts();
    let is_wrapped =
        |file: IndexInt| c.graph.meta.items_flags()[file as usize].wrap != WrapKind::None;
    let is_bundled = |record: &&ImportRecord| {
        record.source_index.is_valid() && record.source_index != Index::RUNTIME
    };
    let has_side_effects = |file: IndexInt| {
        !c.file_has_no_side_effects(file)
            && !all_parts[file as usize]
                .iter()
                .all(part_has_no_side_effects)
    };
    let reachable = || c.graph.reachable_files.iter().map(|it| it.get());

    let mut candidates: FxHashSet<IndexInt> = reachable()
        .filter(|&file| {
            c.graph.ast.items_flags()[file as usize].contains(AstFlags::COMMONJS_LIFTED_TO_ESM)
                && !is_wrapped(file)
                && !c.graph.files.items_entry_point_kind()[file as usize].is_entry_point()
                && has_side_effects(file)
                // A wrapped file only imports wrapped files.
                && (all_records[file as usize].iter().filter(is_bundled)).all(|it| is_wrapped(it.source_index.get()))
        })
        .collect();
    if candidates.is_empty() {
        return candidates;
    }

    let imports_of = |file: IndexInt| {
        (all_records[file as usize].iter().filter(is_bundled))
            .filter(move |it| !c.is_external_dynamic_import(it, file))
            .map(|it| it.source_index.get())
    };
    let mut loaded_by = vec![LoadedBy::Nobody; all_records.len()];
    for &entry_point in c.graph.entry_points.items_source_index() {
        let mut pending = vec![entry_point];
        while let Some(file) = pending.pop() {
            loaded_by[file as usize] = match loaded_by[file as usize] {
                LoadedBy::Nobody => LoadedBy::One(entry_point),
                LoadedBy::One(other) if other != entry_point => LoadedBy::Several,
                _ => continue,
            };
            pending.extend(imports_of(file));
        }
    }
    let is_shared = |file: IndexInt| loaded_by[file as usize] == LoadedBy::Several;
    candidates.retain(|&file| is_shared(file));
    // A shared importer would call the wrapper from a shared chunk.
    for file in reachable()
        .filter(|&file| is_shared(file))
        .flat_map(imports_of)
    {
        candidates.remove(&file);
    }
    let entry_points: FxHashSet<IndexInt> = reachable()
        .filter_map(|file| match loaded_by[file as usize] {
            LoadedBy::One(entry_point) if imports_of(file).any(|it| candidates.contains(&it)) => {
                Some(entry_point)
            }
            _ => None,
        })
        .collect();

    // The candidates behind own code and those that a wrapper would run too late, and the neighbors of each in some entry point.
    let (mut too_early, mut must_stay) = (Vec::new(), Vec::new());
    let (mut next, mut previous) = (Neighbors::default(), Neighbors::default());
    for entry_point in entry_points {
        let (mut own_code_ran, mut has_awaited, mut last) = (false, false, None);
        let mut visited: FxHashSet<IndexInt> = FxHashSet::default();
        let mut stack = vec![Step::Enter {
            file: entry_point,
            importer: entry_point,
        }];
        while let Some(step) = stack.pop() {
            let (file, importer) = match step {
                Step::Enter { file, importer } => (file, importer),
                Step::Own => {
                    own_code_ran = true;
                    continue;
                }
                Step::Await => {
                    has_awaited = true;
                    continue;
                }
                Step::Shared => {
                    must_stay.extend(last.take());
                    continue;
                }
            };
            // A wrapped file runs in the chunk of its importer.
            if is_wrapped(file) && !is_wrapped(importer) {
                stack.push(if is_shared(importer) {
                    Step::Shared
                } else {
                    Step::Own
                });
            }
            if !visited.insert(file) {
                continue;
            }
            if candidates.contains(&file) {
                too_early.extend(own_code_ran.then_some(file));
                must_stay.extend(has_awaited.then_some(file));
                if let Some(last) = last.replace(file) {
                    next.entry(last).or_default().push(file);
                    previous.entry(file).or_default().push(last);
                }
                continue;
            }

            if c.graph.meta.items_flags()[file as usize].is_async_or_has_async_dependency {
                stack.push(Step::Await);
            }
            let parts = &all_parts[file as usize];
            // JSON, CSS and the like run no code.
            let is_data =
                c.graph.ast.items_flags()[file as usize].contains(AstFlags::HAS_LAZY_EXPORT);
            if !is_wrapped(file) && !is_data {
                if !is_shared(file) {
                    stack.extend(has_side_effects(file).then_some(Step::Own));
                } else if parts
                    .iter()
                    .any(|it| LoadEffect::of(it) == LoadEffect::Evaluates)
                {
                    stack.push(Step::Shared);
                }
            }
            for &index in parts
                .iter()
                .flat_map(|it| it.import_record_indices.iter())
                .rev()
            {
                let record = &all_records[file as usize][index as usize];
                if is_bundled(&record) {
                    if !c.is_external_dynamic_import(record, file) {
                        stack.push(Step::Enter {
                            file: record.source_index.get(),
                            importer: file,
                        });
                    }
                } else if record.kind == ImportKind::Stmt
                    && !record.source_index.is_valid()
                    && !record.flags.intersects(
                        ImportRecordFlags::IS_UNUSED
                            | ImportRecordFlags::IS_EXTERNAL_WITHOUT_SIDE_EFFECTS,
                    )
                {
                    // An external module runs after the shared chunks, and ahead of every call of a wrapper.
                    stack.extend([Step::Own, Step::Shared]);
                }
            }
        }
    }

    let must_stay = with_neighbors(must_stay, &previous);
    too_early.retain(|file| !must_stay.contains(file));
    with_neighbors(too_early, &next)
}

type Neighbors = FxHashMap<IndexInt, Vec<IndexInt>>;

fn with_neighbors(mut pending: Vec<IndexInt>, neighbors: &Neighbors) -> FxHashSet<IndexInt> {
    let mut files = FxHashSet::default();
    while let Some(file) = pending.pop() {
        if files.insert(file) {
            pending.extend(neighbors.get(&file).into_iter().flatten());
        }
    }
    files
}
