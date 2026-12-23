//! Which chunks an entry point's chunk need not import bare.
//!
//! An entry point's chunk imports every chunk that has its entry bit and runs something
//! (`compute_cross_chunk_dependencies`). Most of them are also loaded by another import in the
//! same list, so the list of every `import()` target that shares code with the others grows with
//! their number. A bare import is left out here when one load of the entry point still evaluates
//! the same chunks in the same order without it:
//!
//! - an import above it has already evaluated the chunk, or
//! - the next import that stays evaluates it first, then what the list had between the two, in
//!   that order.
//!
//! Both hold whatever was loaded before, as long as each loaded chunk has finished. A chunk is
//! only met half way through its imports where a `require()` loads a file that may be an ES
//! module, which a `.js` file of a package is until Bun has read it: Bun evaluates what that
//! file imports, and each `import()` made while it loads, before the `require()` returns.
//! Any code can make such a `require()`, also code that is not in the bundle, and what it loads
//! can reach an `import()` through a value. So two rules, one for each side:
//!
//! - Whatever starts the load, an entry point's chunk keeps the import of a chunk that a file
//!   of the chunks it loads imports where no chunk prints that import (`bare_importers`).
//!   Every file then has what its own imports name, as in the unbundled program, which is all
//!   that the unbundled program has in such a load. The chunks that it loads say which files
//!   those are, not the entry bits: a fold takes the bit of an entry point off a file that it
//!   still loads. A chunk that runs nothing is not always one of them: what its files import
//!   counts as imported by the files that import them.
//! - Where the linker sees a `require()` that can start one, no list gets shorter: a split
//!   `require()`, or the `require()` of a module that is not bundled. And the file of a user
//!   entry point can be the target of one that it does not see (`LOADED_BY_REQUIRE`).
//!
//! Which of two `import()`s that are pending at the same time gets evaluated first is not kept:
//! a loader that takes one level of imports per turn finishes the shorter list sooner.
//!
//! The list is replayed as the module loader walks it, so the work for one entry point is in
//! the imports of the chunks it reaches. It is given up where that is out of proportion to the
//! bare imports that could go.

use crate::mal_prelude::*;
use bun_ast::{ImportKind, ImportRecord, ImportRecordFlags, Loader};
use bun_collections::AutoBitSet;
use bun_sort::SortByNumber;

use crate::linker_context::compute_cross_chunk_dependencies::for_each_bare_import;
use crate::linker_context_mod::ChunkMeta;
use crate::options::Side;
use crate::{Chunk, LinkerContext, WrapKind, chunk};

bun_core::declare_scope!(BareImports, hidden);
bun_core::define_scoped_log!(debug, BareImports);

/// The deepest that a chunk left to another import may be in the loader's walk, the entry point
/// at 1. Node.js walks a chunk's imports recursively and overflows its stack near 760 levels on
/// the main thread; an entry point's own imports are at level 2.
const MAX_LOAD_DEPTH: usize = 250;

const NOT_EVALUATED: u32 = u32::MAX;

/// How many imports of other chunks the walk of an entry point's list may read: this many for
/// each bare import that can go, and `WALK_VISITS` more.
const WALK_VISITS_PER_IMPORT: u64 = 32;
const WALK_VISITS: u64 = 256;

/// Its own code can be suspended: the importers that wait for it are then not the ones a
/// finished chunk would have had.
const MAY_AWAIT: u8 = 1 << 0;
/// A `require()` of the file of a user entry point can evaluate it before returning, while a
/// chunk that it imports, or that imports it, is at its own imports: the entry point leads to
/// it through `import`, and in Bun through `import()`. That only meets a chunk at its imports
/// if another user entry point leads to the chunk too: one that is loaded runs nothing when it
/// is required again.
const LOADED_BY_REQUIRE: u8 = 1 << 1;
const ENTRY_POINT: u8 = 1 << 2;

/// One list per node: that of `node` is `targets[starts[node]..starts[node + 1]]`.
#[derive(Default)]
struct Lists {
    starts: Vec<u32>,
    targets: Vec<u32>,
}

impl Lists {
    fn from_pairs(count: usize, pairs: &mut Vec<(u32, u32)>) -> Lists {
        pairs.sort_numbers();
        pairs.dedup();
        let mut starts = vec![0u32; count + 1];
        for &(from, _) in pairs.iter() {
            starts[from as usize + 1] += 1;
        }
        for node in 0..count {
            starts[node + 1] += starts[node];
        }
        Lists {
            starts,
            targets: pairs.iter().map(|&(_, to)| to).collect(),
        }
    }

    #[inline]
    fn of(&self, node: usize) -> &[u32] {
        &self.targets[self.starts[node] as usize..self.starts[node + 1] as usize]
    }
}

/// The chunks that one import of an entry point evaluated in `RedundantBareImports::order`,
/// up to `end`.
#[derive(Clone, Copy)]
struct Segment {
    end: u32,
    /// The index of the import in `RedundantBareImports::list`.
    item: u32,
    /// No import below this one may take over a chunk that is before this position in `order`.
    floor: u32,
}

#[derive(Clone, Copy)]
struct ListItem {
    /// The import stays in the list.
    needed: bool,
    /// It may not take over a chunk that is before this position in `order`.
    floor: u32,
}

/// For `BUN_DEBUG_BareImports=1`.
#[derive(Default)]
struct Counts {
    entries: u64,
    candidates: u64,
    already_evaluated: u64,
    evaluated_by_next: u64,
    /// Bare imports kept, by `Kept`.
    kept: [u64; 7],
    visits: u64,
}

#[derive(Clone, Copy)]
enum Kept {
    LoadedByRequire,
    ImportCycle,
    MayAwait,
    OnlyImport,
    NotEvaluatedInOrder,
    TooDeep,
    OutOfBudget,
}

/// Built once per link, when the first entry point has a bare import that may be redundant.
#[derive(Default)]
pub(crate) struct RedundantBareImports {
    /// Per chunk. Empty if no list may get shorter.
    flags: Vec<u8>,
    /// The `import` statements of each chunk that is not an entry point, in order.
    imports: Lists,
    /// Per chunk of an entry point that another chunk imports, where `entry_imports` has every
    /// import that it would have with no bare import removed, in order: what it evaluates is the
    /// same. Filled when a walk first gets there; `(u32::MAX, _)` before.
    entry_imports_at: Vec<(u32, u32)>,
    entry_imports: Vec<u32>,
    /// Per chunk, the chunks with a file that imports one of its files, where the importer's
    /// chunk prints nothing for that import: only an import of an entry point's chunk stands
    /// for it. Also where the import is that of a file between the two that has no chunk, or
    /// whose chunk runs nothing.
    bare_importers: Lists,

    // Scratch for `remove_from`. `seen` and `candidate_of` hold the index of the entry point.
    seen: Vec<u32>,
    position: Vec<u32>,
    candidate_of: Vec<u32>,
    trial_seen: Vec<u32>,
    trial_index: Vec<u32>,
    trial: u32,
    trial_was_too_deep: bool,
    list: Vec<u32>,
    /// Per import in `list`.
    items: Vec<ListItem>,
    order: Vec<u32>,
    segments: Vec<Segment>,
    stack: Vec<(u32, u32)>,

    counts: Counts,
    /// Per entry point that `remove_from` shortened the list of, what it left, in order.
    #[cfg(debug_assertions)]
    decided: Vec<Option<Box<[u32]>>>,
}

/// The module of `record` is not bundled, and not one that the runtime provides: it may have a
/// top-level `await` of its own, and code that calls back into the bundle while it loads. Not
/// one that was not found either: the record of that prints a `throw`, unless it is of a
/// `require` under another name, which looks again at run time.
fn is_of_external_module(record: &ImportRecord) -> bool {
    let looks_at_run_time =
        ImportRecordFlags::WAS_ALIASED_REQUIRE | ImportRecordFlags::WAS_UNRESOLVED;
    !record.source_index.is_valid()
        && (!record.path.is_disabled || record.flags.contains(looks_at_run_time))
        && !record
            .flags
            .intersects(ImportRecordFlags::IS_UNUSED | ImportRecordFlags::IMPORTS_CHUNK)
        && record.tag == bun_ast::ImportRecordTag::None
        && !record.path.text.starts_with(b"bun:")
        && !bun_sema::resolve::is_node_core_module(record.path.text)
        && !matches!(record.loader, Some(Loader::Sqlite | Loader::SqliteEmbedded))
}

impl RedundantBareImports {
    /// Whether the chunk of an entry point may go without some of its bare imports.
    ///
    /// Not one that the user named: its output file has a name that code the linker does not see
    /// can load, such as an external module or a `require()` of a computed path, and that can
    /// be while a chunk that the entry point imports is at its own imports.
    ///
    /// A browser finds the chunks to fetch in the imports. In a standalone executable without
    /// bytecode the chunks are not files, so there is little to gain, and the order of two
    /// pending `import()`s stays what it was. `bun build --app` turns `drop_redundant_imports`
    /// off for the same reason.
    pub(crate) fn applies_to(c: &LinkerContext, chunk: &Chunk) -> bool {
        c.options.drop_redundant_imports
            && c.chunk_side(chunk) == Side::Server
            && (!c.options.compile_mode.is_executable() || c.options.generates_module_info())
            && c.graph.files.items_entry_point_kind()[chunk.entry_point.source_index() as usize]
                != crate::EntryPoint::Kind::UserSpecified
    }

    /// `inert`, `chunk_of_file`: of `inert_chunks`. `evaluation_rank`: scratch, `u32::MAX` for
    /// every chunk.
    pub(crate) fn new(
        c: &LinkerContext,
        chunks: &[Chunk],
        chunk_metas: &[ChunkMeta],
        inert: &AutoBitSet,
        chunk_of_file: &[u32],
        evaluation_rank: &mut [u32],
    ) -> RedundantBareImports {
        // A top-level `await` in `--banner` or `--footer` is in every chunk. And a split
        // `require()` can evaluate any `import()` target while any chunk is at its imports.
        let has_split_require = (chunk_metas.iter()).any(|meta| meta.require_imports.count() > 0);
        if has_split_require || c.options.raw_text_module_syntax().top_level_await {
            return RedundantBareImports::default();
        }
        let targets = c.graph.ast.items_target();
        let count = chunks.len();
        let mut flags = vec![0u8; count];

        let file_flags = c.graph.meta.items_flags();
        let parts = c.graph.ast.items_parts();
        let import_records = c.graph.ast.items_import_records();
        let top_level_awaits = c.graph.ast.items_top_level_await_keyword();
        let mut waits_for_external = vec![false; count];
        let mut any_awaits = false;
        for (chunk_index, chunk) in chunks.iter().enumerate() {
            if !chunk.content.is_javascript() {
                continue;
            }
            let flags = &mut flags[chunk_index];
            if chunk.is_entry_point() {
                *flags |= ENTRY_POINT;
            }
            for &source_index in chunk.files_with_parts_in_chunk.keys() {
                if !top_level_awaits[source_index as usize].is_empty() {
                    *flags |= MAY_AWAIT;
                }
                let parts_live = &c.graph.parts_live[source_index as usize];
                let records = import_records[source_index as usize].as_slice();
                for (part_index, part) in parts[source_index as usize].as_slice().iter().enumerate()
                {
                    if !parts_live.is_set(part_index) {
                        continue;
                    }
                    for &record_index in part.import_record_indices.iter() {
                        let record = &records[record_index as usize];
                        if record.source_index.is_valid() {
                            // `await init_x()`
                            let other = file_flags[record.source_index.get() as usize];
                            if other.wrap != WrapKind::None
                                && other.is_async_or_has_async_dependency
                            {
                                *flags |= MAY_AWAIT;
                            }
                        } else if is_of_external_module(record) {
                            match record.kind {
                                ImportKind::Stmt => waits_for_external[chunk_index] = true,
                                // It can evaluate any `import()` target while any chunk is at
                                // its imports, like a split `require()`. Not in Node.js, which
                                // leaves an `import()` made inside a `require()` for later.
                                ImportKind::Require if targets[source_index as usize].is_bun() => {
                                    return RedundantBareImports::default();
                                }
                                _ => {}
                            }
                        }
                    }
                }
            }
            any_awaits |= *flags & MAY_AWAIT != 0;
        }
        // A chunk that waits for an external module is in line for it like any other importer,
        // unless that module is itself waiting for an `import()` of a chunk that needs it. Bun
        // then evaluates what was imported without the chunks in between. Only bundled code
        // that awaits can pass such an `import()` on. Without any, the external module would
        // have to call into the bundle for it, and Node.js exits on that.
        if any_awaits {
            for (flags, _) in (flags.iter_mut().zip(&waits_for_external)).filter(|it| *it.1) {
                *flags |= MAY_AWAIT;
            }
        }

        Self::find_loaded_by_require(c, chunks, chunk_metas, chunk_of_file, &mut flags);

        // A file that prints nothing has no chunk, and a chunk that runs nothing is not in the
        // list of an entry point that uses nothing of it. What a file of either loads counts as
        // loaded by the files that load it. Each chunk passes such a file once, and what the
        // file loads is read once. The file of an entry point is never one: the linker gives it
        // a part.
        let mut bare_importers: Vec<(u32, u32)> = Vec::new();
        let mut passed_for = vec![u32::MAX; chunk_of_file.len()];
        let mut paired_for = vec![u32::MAX; count];
        let mut printed_by = vec![u32::MAX; count];
        let mut passed: Vec<u32> = Vec::new();
        let mut loaded_at = vec![(u32::MAX, 0u32); chunk_of_file.len()];
        let mut loaded: Vec<u32> = Vec::new();
        for (chunk_index, chunk) in chunks.iter().enumerate() {
            let chunk::Content::Javascript(js) = &chunk.content else {
                continue;
            };
            let importer = chunk_index as u32;
            let printed = &js.imports_from_other_chunks;
            for (&other, bindings) in printed.keys().iter().zip(printed.values()) {
                if !bindings.is_empty() {
                    printed_by[other as usize] = importer;
                }
            }
            let mut passes = |other_file: u32| {
                let other = chunk_of_file[other_file as usize];
                let passes = if other == u32::MAX {
                    true
                } else if other == importer || printed_by[other as usize] == importer {
                    false
                } else {
                    if core::mem::replace(&mut paired_for[other as usize], importer) != importer {
                        bare_importers.push((other, importer));
                    }
                    inert.is_set(other as usize)
                };
                passes
                    && core::mem::replace(&mut passed_for[other_file as usize], importer)
                        != importer
            };
            for &file in chunk.files_with_parts_in_chunk.keys() {
                c.for_each_file_loaded_by(file, |other_file| {
                    if passes(other_file) {
                        passed.push(other_file);
                    }
                });
            }
            while let Some(file) = passed.pop() {
                if loaded_at[file as usize].0 == u32::MAX {
                    let start = loaded.len() as u32;
                    c.for_each_file_loaded_by(file, |other_file| loaded.push(other_file));
                    loaded_at[file as usize] = (start, loaded.len() as u32);
                }
                let (start, end) = loaded_at[file as usize];
                for at in start..end {
                    let other_file = loaded[at as usize];
                    if passes(other_file) {
                        passed.push(other_file);
                    }
                }
            }
        }

        let mut imports = Lists {
            starts: Vec::with_capacity(count + 1),
            targets: Vec::new(),
        };
        for chunk in chunks {
            let start = imports.targets.len();
            imports.starts.push(start as u32);
            let chunk::Content::Javascript(js) = &chunk.content else {
                continue;
            };
            if chunk.is_entry_point() {
                continue;
            }
            imports
                .targets
                .extend_from_slice(js.imports_from_other_chunks.keys());
            if imports.targets.len() - start >= 2 {
                Self::sort_imports(&mut imports.targets[start..], js, evaluation_rank);
            }
        }
        imports.starts.push(imports.targets.len() as u32);

        RedundantBareImports {
            flags,
            imports,
            bare_importers: Lists::from_pairs(count, &mut bare_importers),
            entry_imports_at: vec![(u32::MAX, 0); count],
            seen: vec![u32::MAX; count],
            position: vec![NOT_EVALUATED; count],
            candidate_of: vec![u32::MAX; count],
            trial_seen: vec![0; count],
            trial_index: vec![0; count],
            #[cfg(debug_assertions)]
            decided: vec![None; count],
            ..Default::default()
        }
    }

    /// Sets `LOADED_BY_REQUIRE`.
    fn find_loaded_by_require(
        c: &LinkerContext,
        chunks: &[Chunk],
        chunk_metas: &[ChunkMeta],
        chunk_of_file: &[u32],
        flags: &mut [u8],
    ) {
        const NO_OWNER: u32 = u32::MAX;
        const MANY_OWNERS: u32 = u32::MAX - 1;
        /// On an edge: a `require()` that evaluates its start does not evaluate its end.
        const DEFERRED: u32 = 1 << 31;

        // A user entry point that awaits cannot be `require()`d.
        let targets = c.graph.ast.items_target();
        let file_flags = c.graph.meta.items_flags();
        let entry_point_kinds = c.graph.files.items_entry_point_kind();
        let user_entry_points = chunks
            .iter()
            .enumerate()
            .filter_map(|(chunk_index, chunk)| {
                let entry_point = chunk.entry_point.source_index() as usize;
                let is_one = chunk.content.is_javascript()
                    && chunk.is_entry_point()
                    && entry_point_kinds[entry_point] == crate::EntryPoint::Kind::UserSpecified;
                let can_be_required = !file_flags[entry_point].is_async_or_has_async_dependency;
                is_one.then_some((chunk_index, can_be_required))
            });
        let (mut user_entry_point_count, mut any_can_be_required) = (0, false);
        for (_, can_be_required) in user_entry_points.clone() {
            user_entry_point_count += 1;
            any_can_be_required |= can_be_required;
        }
        if user_entry_point_count < 2 || !any_can_be_required {
            return;
        }

        // A file that prints nothing has no chunk but still loads what it imports, so it is a
        // node of its own, after the chunks.
        let count = chunks.len();
        let node_count = count + chunk_of_file.len();
        let node_of = |file: u32| match chunk_of_file[file as usize] {
            u32::MAX => count as u32 + file,
            chunk_index => chunk_index,
        };
        let mut pairs: Vec<(u32, u32)> = Vec::new();
        let mut stack: Vec<u32> = Vec::new();
        for (chunk_index, (chunk, meta)) in chunks.iter().zip(chunk_metas).enumerate() {
            let chunk::Content::Javascript(js) = &chunk.content else {
                continue;
            };
            let from = chunk_index as u32;
            // Of an entry point's chunk, only the imports that bind something are final.
            // The others follow from its entry bit, below.
            let bound = js.imports_from_other_chunks.keys().iter();
            let bound = bound.zip(js.imports_from_other_chunks.values());
            pairs.extend(bound.filter(|it| !it.1.is_empty()).map(|it| (from, *it.0)));
            if chunk.is_entry_point() {
                pairs.push((from, node_of(chunk.entry_point.source_index())));
            }
            // Node.js leaves an `import()` made inside a `require()` for later.
            let deferred = match targets[chunk.entry_point.source_index() as usize].is_bun() {
                true => 0,
                false => DEFERRED,
            };
            pairs.extend(
                meta.dynamic_imports
                    .keys()
                    .iter()
                    .map(|&to| (from, to | deferred)),
            );
        }
        for source_index in c.graph.reachable_files.iter() {
            let from = node_of(source_index.get());
            c.for_each_file_loaded_by(source_index.get(), |other| {
                pairs.push((from, node_of(other)));
            });
        }
        let edges = Lists::from_pairs(node_count, &mut pairs);
        // An entry point's chunk also leads to every chunk with its entry bit. After a fold
        // that is not always an import of a file, so each chunk asks the entry points that it
        // has the bits of, between rounds of following the edges.
        let mut chunk_of_entry_point = vec![u32::MAX; c.graph.entry_points.len()];
        for (chunk_index, chunk) in chunks.iter().enumerate() {
            if chunk.content.is_javascript() && chunk.is_entry_point() {
                chunk_of_entry_point[chunk.entry_point.entry_point_id() as usize] =
                    chunk_index as u32;
            }
        }
        let entry_points_of = |chunk_index: usize| {
            let chunk = &chunks[chunk_index];
            let mut bits = match chunk.content.is_javascript() {
                true => Some(chunk.entry_bits.iterator::<true, true>()),
                false => None,
            };
            core::iter::from_fn(move || bits.as_mut()?.next())
                .map(|entry_point_id| chunk_of_entry_point[entry_point_id] as usize)
                .filter(move |&entry_point| entry_point != chunk_index && entry_point < count)
        };

        // Per node, the one user entry point that leads to it, and whether a `require()` of one
        // evaluates it before returning.
        let both = |a: (u32, bool), b: (u32, bool)| {
            let owner = match (a.0, b.0) {
                (NO_OWNER, other) | (other, NO_OWNER) => other,
                (one, other) if one == other => one,
                _ => MANY_OWNERS,
            };
            (owner, a.1 || b.1)
        };
        let mut owners = vec![(NO_OWNER, false); node_count];
        for (chunk_index, can_be_required) in user_entry_points {
            owners[chunk_index] = (chunk_index as u32, can_be_required);
            stack.push(chunk_index as u32);
        }
        while !stack.is_empty() {
            while let Some(node) = stack.pop() {
                for &edge in edges.of(node as usize) {
                    let other = edge & !DEFERRED;
                    let (owner, required) = owners[node as usize];
                    let led_to = (owner, required && edge & DEFERRED == 0);
                    let led_to = both(owners[other as usize], led_to);
                    if core::mem::replace(&mut owners[other as usize], led_to) != led_to {
                        stack.push(other);
                    }
                }
            }
            for chunk_index in 0..count {
                let before = owners[chunk_index];
                if before == (MANY_OWNERS, true) {
                    continue;
                }
                let led_to =
                    entry_points_of(chunk_index).fold(before, |all, it| both(all, owners[it]));
                if led_to != before {
                    owners[chunk_index] = led_to;
                    stack.push(chunk_index as u32);
                }
            }
        }
        for (flags, owners) in flags.iter_mut().zip(&owners) {
            if *owners == (MANY_OWNERS, true) {
                *flags |= LOADED_BY_REQUIRE;
            }
        }
    }

    /// Removes from `candidates`, the chunks that the chunk of an entry point (chunk `entry`)
    /// would import bare, the ones that its other imports evaluate at the same point.
    ///
    /// A bare import stays when its chunk may be suspended at an `await`, and when a file of the
    /// entry point imports the chunk and no chunk prints that import. One whose chunk a
    /// `require()` can evaluate (`LOADED_BY_REQUIRE`) stays where a chunk above it has
    /// evaluated that chunk, which may have been while the chunk was not finished, and no
    /// import takes the place of one above it across such a chunk. That keeps every import of
    /// an entry point that a `require()` can evaluate: all that it imports are such chunks. It
    /// also keeps the list right for an entry point that an `import()` inside such a
    /// `require()` evaluates: only such chunks can be at their imports then.
    ///
    /// `inert`: of `inert_chunks`. `evaluation_rank`: scratch, `u32::MAX` for every chunk.
    pub(crate) fn remove_from(
        &mut self,
        c: &LinkerContext,
        chunks: &[Chunk],
        inert: &AutoBitSet,
        entry: usize,
        evaluation_rank: &mut [u32],
        candidates: &mut Vec<u32>,
    ) {
        if self.flags.is_empty() {
            return;
        }
        let chunk = &chunks[entry];
        self.counts.entries += 1;
        self.counts.candidates += candidates.len() as u64;
        if self.flags[entry] & LOADED_BY_REQUIRE != 0 {
            // The walk would find the same.
            self.counts.kept[Kept::LoadedByRequire as usize] += candidates.len() as u64;
            return;
        }

        let epoch = entry as u32;
        let js = chunk.content.javascript();
        self.list.clear();
        self.list
            .extend_from_slice(js.imports_from_other_chunks.keys());
        self.list.extend_from_slice(candidates);
        for &other in candidates.iter() {
            // An entry point's chunk has no entry bit but its own.
            debug_assert!(self.flags[other as usize] & ENTRY_POINT == 0);
            self.candidate_of[other as usize] = epoch;
        }
        Self::sort_imports(&mut self.list, js, evaluation_rank);

        // What the whole list evaluates, in order. Keeping an import is always right, so the
        // work stays in proportion to the imports that can go: what a few of them would save
        // is not worth a walk of thousands of chunks.
        let visits_before = self.counts.visits;
        let walk_budget = WALK_VISITS_PER_IMPORT * candidates.len() as u64 + WALK_VISITS;
        self.order.clear();
        self.segments.clear();
        self.seen[entry] = epoch;
        self.position[entry] = NOT_EVALUATED;
        for item in 0..self.list.len() {
            let root = self.list[item];
            if self.seen[root as usize] == epoch {
                continue;
            }
            let stop_at = visits_before + walk_budget;
            if let Err(reason) = self.evaluate(chunks, inert, evaluation_rank, root, epoch, stop_at)
            {
                self.counts.kept[reason as usize] += candidates.len() as u64;
                return;
            }
            self.segments.push(Segment {
                end: self.order.len() as u32,
                item: item as u32,
                floor: 0,
            });
        }
        // Past this, the rest of the list stays as it is.
        let budget = 4 * (self.counts.visits - visits_before + self.list.len() as u64) + 64;

        self.items.clear();
        let mut floor = 0;
        let mut segments = self.segments.iter().peekable();
        for (item, &other) in self.list.iter().enumerate() {
            let evaluates = segments.next_if(|segment| segment.item == item as u32);
            let flags = self.flags[other as usize];
            let reason = if self.candidate_of[other as usize] != epoch {
                None
            } else if flags & MAY_AWAIT != 0 {
                Some(Kept::MayAwait)
            } else if flags & LOADED_BY_REQUIRE != 0 && evaluates.is_none() {
                Some(Kept::LoadedByRequire)
            } else if (self.bare_importers.of(other as usize).iter())
                .any(|&importer| self.seen[importer as usize] == epoch)
            {
                Some(Kept::OnlyImport)
            } else {
                None
            };
            if let Some(reason) = reason {
                self.counts.kept[reason as usize] += 1;
            }
            let needed = reason.is_some() || self.candidate_of[other as usize] != epoch;
            // An import that stays evaluates what is left of its chunk where it is.
            self.items.push(ListItem { needed, floor });
            if needed {
                floor = floor.max(self.position[other as usize] + 1);
            }
        }
        let mut floor = 0;
        let mut start = 0;
        for segment in self.segments.iter_mut() {
            for at in start..segment.end {
                if self.flags[self.order[at as usize] as usize] & LOADED_BY_REQUIRE != 0 {
                    // A `require()` in a chunk before it would find it being evaluated, not
                    // waiting to be. Its own import is at the end of the segment.
                    floor = floor.max(if at + 1 == segment.end { start } else { at + 1 });
                }
            }
            segment.floor = floor;
            start = segment.end;
        }

        // From the last import up: each one that stays takes the place of the bare imports
        // above it whose chunks it evaluates first, in the order of the list. With bytecode,
        // `chunk_load_order` lays out the lazy chunks by this walk, so every import stays where
        // it is.
        let takes_over = !c.options.generates_module_info();
        let visits_before = self.counts.visits;
        let mut taken_over = 0;
        let mut was_too_deep = false;
        let mut remaining = self.segments.len();
        while remaining > 0 {
            let Segment { end, item, floor } = self.segments[remaining - 1];
            remaining -= 1;
            let out_of_budget = self.counts.visits - visits_before > budget;
            if !core::mem::replace(&mut self.items[item as usize].needed, true) {
                let reason = match (out_of_budget, was_too_deep) {
                    (true, _) => Kept::OutOfBudget,
                    (false, true) => Kept::TooDeep,
                    (false, false) => Kept::NotEvaluatedInOrder,
                };
                self.counts.kept[reason as usize] += 1;
            }
            was_too_deep = false;
            // The first of the imports above whose place this one may take.
            let floor = floor.max(self.items[item as usize].floor);
            let lowest = match floor {
                0 => 0,
                _ => 1 + self.segments[..remaining].partition_point(|above| above.end < floor),
            };
            if !takes_over || out_of_budget || lowest >= remaining {
                continue;
            }
            // Only the start of an import's chunks is a place to stop, and each try walks
            // again what the one before did: twice as many imports each time. A try that reads
            // far more imports than it has chunks to find is reading those of a chunk with many,
            // again each time, so the next one is the last.
            let root = self.list[item as usize];
            let mut reach = 1;
            let from = loop {
                let first = lowest.max(remaining.saturating_sub(reach));
                let limit = self.segment_start(first);
                let visits_before = self.counts.visits;
                let from = self.evaluated_alone(root, limit, end);
                if from > limit || first == lowest {
                    break from;
                }
                let visits = self.counts.visits - visits_before;
                reach = match visits > 8 * u64::from(end - limit) {
                    true => usize::MAX,
                    false => reach * 2,
                };
            };
            while remaining > 0 && self.segment_start(remaining - 1) >= from {
                remaining -= 1;
                taken_over += 1;
            }
            was_too_deep = self.trial_was_too_deep && remaining > lowest;
        }

        let before = candidates.len();
        for (&other, item) in self.list.iter().zip(&self.items) {
            if !item.needed {
                self.candidate_of[other as usize] = u32::MAX;
            }
        }
        candidates.retain(|&other| self.candidate_of[other as usize] == epoch);
        self.counts.evaluated_by_next += taken_over;
        self.counts.already_evaluated += (before - candidates.len()) as u64 - taken_over;
        #[cfg(debug_assertions)]
        {
            let kept = self.list.iter().zip(&self.items);
            let kept = kept.filter(|it| it.1.needed).map(|it| *it.0);
            self.decided[entry] = Some(kept.collect());
        }
    }

    #[inline]
    fn segment_start(&self, segment: usize) -> u32 {
        match segment {
            0 => 0,
            _ => self.segments[segment - 1].end,
        }
    }

    /// Puts `imports` in the order of the `import` statements of the chunk of `js`.
    fn sort_imports(imports: &mut [u32], js: &chunk::JavaScriptChunk, evaluation_rank: &mut [u32]) {
        for (rank, &other) in js.reached_chunks_in_order.iter().enumerate() {
            evaluation_rank[other as usize] = rank as u32;
        }
        imports.sort_by_number(|&other| Chunk::cross_chunk_import_key(evaluation_rank, other));
        for &other in js.reached_chunks_in_order.iter() {
            evaluation_rank[other as usize] = u32::MAX;
        }
    }

    #[inline]
    fn imports_of(&self, chunk_index: u32) -> &[u32] {
        match self.entry_imports_at[chunk_index as usize] {
            (u32::MAX, _) => self.imports.of(chunk_index as usize),
            (start, end) => &self.entry_imports[start as usize..end as usize],
        }
    }

    /// Before a walk enters `chunk_index`: fills `entry_imports` for the chunk of an entry point.
    fn find_entry_imports(
        &mut self,
        chunks: &[Chunk],
        inert: &AutoBitSet,
        evaluation_rank: &mut [u32],
        chunk_index: u32,
    ) {
        if self.flags[chunk_index as usize] & ENTRY_POINT == 0
            || self.entry_imports_at[chunk_index as usize].0 != u32::MAX
        {
            return;
        }
        let start = self.entry_imports.len();
        let js = chunks[chunk_index as usize].content.javascript();
        self.entry_imports
            .extend_from_slice(js.imports_from_other_chunks.keys());
        let _ = for_each_bare_import(chunks, chunk_index as usize, |other| {
            if !inert.is_set(other) {
                self.entry_imports.push(other as u32);
            }
            Ok(())
        });
        Self::sort_imports(&mut self.entry_imports[start..], js, evaluation_rank);
        self.entry_imports_at[chunk_index as usize] =
            (start as u32, self.entry_imports.len() as u32);
    }

    /// Appends to `order` what an import of `root` evaluates. `Err` if a chunk imports one that
    /// is still evaluating, where the order depends on where the load began, and once `visits`
    /// is past `stop_at`.
    fn evaluate(
        &mut self,
        chunks: &[Chunk],
        inert: &AutoBitSet,
        evaluation_rank: &mut [u32],
        root: u32,
        epoch: u32,
        stop_at: u64,
    ) -> Result<(), Kept> {
        self.seen[root as usize] = epoch;
        self.position[root as usize] = NOT_EVALUATED;
        self.find_entry_imports(chunks, inert, evaluation_rank, root);
        self.stack.clear();
        self.stack.push((root, 0));
        while let Some(top) = self.stack.last_mut() {
            let (importer, next) = *top;
            top.1 += 1;
            let Some(&other) = self.imports_of(importer).get(next as usize) else {
                self.position[importer as usize] = self.order.len() as u32;
                self.order.push(importer);
                self.stack.pop();
                continue;
            };
            self.counts.visits += 1;
            if self.seen[other as usize] != epoch {
                self.seen[other as usize] = epoch;
                self.position[other as usize] = NOT_EVALUATED;
                self.find_entry_imports(chunks, inert, evaluation_rank, other);
                self.stack.push((other, 0));
            } else if self.position[other as usize] == NOT_EVALUATED {
                // A fold may put files in the chunk of an entry point, which other chunks
                // then import: nothing here shows that those imports never go round.
                return Err(Kept::ImportCycle);
            }
            if self.counts.visits > stop_at {
                return Err(Kept::OutOfBudget);
            }
        }
        Ok(())
    }

    /// The least `from`, not below `limit`, for which an import of `root` evaluates exactly
    /// `order[from..end]`, in that order, once `order[..from]` has been evaluated; `root` is
    /// `order[end - 1]`. A chunk past `MAX_LOAD_DEPTH` counts as one that the import does not
    /// evaluate.
    fn evaluated_alone(&mut self, root: u32, limit: u32, end: u32) -> u32 {
        self.trial += 1;
        self.trial_was_too_deep = false;
        let trial = self.trial;
        let mut evaluated = 0;
        self.trial_seen[root as usize] = trial;
        self.stack.clear();
        self.stack.push((root, 0));
        while let Some(top) = self.stack.last_mut() {
            let (importer, next) = *top;
            top.1 += 1;
            // Not `imports_of`: no import takes over what the chunk of an entry point evaluates.
            let Some(&other) = self.imports.of(importer as usize).get(next as usize) else {
                self.trial_index[importer as usize] = evaluated;
                evaluated += 1;
                self.stack.pop();
                continue;
            };
            self.counts.visits += 1;
            if self.position[other as usize] < limit || self.trial_seen[other as usize] == trial {
                continue;
            }
            self.trial_seen[other as usize] = trial;
            // The entry point is not on the stack.
            if self.stack.len() + 2 > MAX_LOAD_DEPTH {
                self.trial_index[other as usize] = u32::MAX;
                self.trial_was_too_deep = true;
            } else {
                self.stack.push((other, 0));
            }
        }

        let mut from = end - 1;
        while from > limit {
            let before = self.order[from as usize - 1] as usize;
            let after = self.order[from as usize] as usize;
            if self.trial_seen[before] != trial
                || self.trial_index[before] > self.trial_index[after]
            {
                break;
            }
            from -= 1;
        }
        from
    }

    pub(crate) fn log_counts(&self) {
        let Counts {
            entries,
            candidates,
            already_evaluated,
            evaluated_by_next,
            kept,
            visits,
        } = &self.counts;
        debug!(
            "{} entry points, {} bare imports, {} visits: {} already evaluated, {} evaluated by the next import; kept: {} loaded by require(), {} import cycle, {} may await, {} only import of a file, {} not evaluated in order, {} too deep, {} out of budget",
            entries,
            candidates,
            visits,
            already_evaluated,
            evaluated_by_next,
            kept[Kept::LoadedByRequire as usize],
            kept[Kept::ImportCycle as usize],
            kept[Kept::MayAwait as usize],
            kept[Kept::OnlyImport as usize],
            kept[Kept::NotEvaluatedInOrder as usize],
            kept[Kept::TooDeep as usize],
            kept[Kept::OutOfBudget as usize],
        );
    }

    /// `emitted`: the chunks that `chunk_index` imports, in statement order.
    #[cfg(debug_assertions)]
    pub(crate) fn debug_assert_order(&self, chunks: &[Chunk], chunk_index: usize, emitted: &[u32]) {
        if self.flags.is_empty() {
            return;
        }
        if !chunks[chunk_index].is_entry_point() {
            debug_assert_eq!(
                emitted,
                self.imports.of(chunk_index),
                "the imports of chunk {chunk_index} changed after an entry point was decided by them",
            );
        } else if let Some(decided) = &self.decided[chunk_index] {
            debug_assert_eq!(
                emitted, &**decided,
                "the imports of entry point chunk {chunk_index} are not in the order they were decided in",
            );
        }
    }
}
