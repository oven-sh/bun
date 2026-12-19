//! Makes a shared chunk run its wrapped files in order with its other files. See README.md.

use crate::mal_prelude::*;
use bun_alloc::AllocError;
use bun_ast::{ImportKind, ImportRecord, ImportRecordFlags, Part};
use bun_collections::AutoBitSet;
use bun_hash::{FxHashMap, FxHashSet};

use crate::bundled_ast::Flags as AstFlags;
use crate::chunk::Content;
use crate::linker_context::find_all_imported_parts_in_js_order::LoadEffect;
use crate::{Chunk, EntryPoint, Index, IndexInt, LinkerContext, PartRange, WrapKind};

#[derive(Clone, Copy, PartialEq, Eq, Hash)]
enum Step<'a> {
    /// The top level of an unwrapped file.
    Run(IndexInt),
    /// The wrapper of a file.
    Call(IndexInt),
    External(&'a [u8]),
}

pub(crate) fn find_early_wrapper_calls(
    c: &LinkerContext,
    chunks: &mut [Chunk],
) -> Result<(), AllocError> {
    // A framework also loads chunks that are no entry points.
    if !c.graph.code_splitting || c.framework.is_some() {
        return Ok(());
    }
    let flags = c.graph.meta.items_flags();
    let is_candidate: Vec<bool> = (chunks.iter())
        .map(|chunk| {
            let mut files = ranges_of(chunk).iter().map(|it| it.source_index.get());
            !chunk.is_entry_point()
                && (files.clone()).any(|file| flags[file as usize].wrap != WrapKind::None)
                && files.any(|file| evaluates_code(c, file))
        })
        .collect();
    if !is_candidate.contains(&true) {
        return Ok(());
    }

    let mut chunks_of_step: FxHashMap<Step, Vec<usize>> = FxHashMap::default();
    for (chunk_index, chunk) in chunks.iter().enumerate() {
        for step in ranges_of(chunk).iter().flat_map(|it| steps_of_range(c, it)) {
            let list = chunks_of_step.entry(step).or_default();
            if list.last() != Some(&chunk_index) {
                list.push(chunk_index);
            }
        }
    }

    let loads = Load::of_entry_points(c, chunks)?;
    // With what it imports: a chunk can be unfinished when the next one starts / can load another one while it runs.
    let mut awaits = vec![false; chunks.len()];
    let mut requires = vec![false; chunks.len()];
    let mut is_known = vec![false; chunks.len()];
    for &index in loads.iter().flat_map(|load| &load.order) {
        if core::mem::replace(&mut is_known[index], true) {
            continue;
        }
        let chunk = &chunks[index];
        awaits[index] = imports_of(chunk, ImportKind::Stmt).any(|it| awaits[it])
            || (ranges_of(chunk).iter()).any(|it| may_await(c, it));
        requires[index] = imports_of(chunk, ImportKind::Stmt).any(|it| requires[it])
            || imports_of(chunk, ImportKind::Require).next().is_some();
    }

    // Per chunk: what the source runs next when the chunk starts, as far as its entry points agree.
    let mut next_steps: Vec<Option<Vec<Step>>> = vec![None; chunks.len()];
    for load in &loads {
        let mut finished: Vec<bool> = (0..chunks.len())
            .map(|index| load.loaded_before.is_set(index) && !awaits[index])
            .collect();
        let mut source_order: Option<Vec<Step>> = None;
        for &index in load
            .order
            .iter()
            .filter(|&&it| !load.loaded_before.is_set(it))
        {
            let agreed = &mut next_steps[index];
            if is_candidate[index]
                && !requires[index]
                && !agreed.as_ref().is_some_and(Vec::is_empty)
            {
                let has_run = |step: &Step| {
                    let is_hoisted = matches!(step, Step::External(_));
                    (chunks_of_step.get(step).into_iter().flatten())
                        .any(|&it| finished[it] || (is_hoisted && it == index))
                };
                let steps = source_order
                    .get_or_insert_with(|| steps_in_source_order(c, &chunks[load.entry_chunk]))
                    .iter()
                    .copied()
                    .filter(|step| !has_run(step));
                match agreed {
                    Some(agreed) => {
                        let same = steps.zip(&*agreed).take_while(|(a, b)| a == *b).count();
                        agreed.truncate(same);
                    }
                    None => *agreed = Some(steps.collect()),
                }
            }
            finished[index] = !awaits[index];
        }
    }

    for (chunk, steps) in chunks.iter_mut().zip(&next_steps) {
        if let Some(steps) = steps {
            chunk.content.javascript_mut().early_wrapper_calls = place_calls(c, chunk, steps);
        }
    }
    Ok(())
}

/// Goes through the chunk and `next_steps` side by side, and fills in the calls that the chunk would skip.
fn place_calls(
    c: &LinkerContext,
    chunk: &Chunk,
    next_steps: &[Step],
) -> FxHashMap<(IndexInt, u32), Vec<IndexInt>> {
    let mut calls: FxHashMap<(IndexInt, u32), Vec<IndexInt>> = FxHashMap::default();
    let mut pending: FxHashSet<Step> = next_steps.iter().copied().collect();
    let mut started: FxHashSet<IndexInt> = FxHashSet::default();
    let mut next_steps = next_steps.iter().peekable();
    for range in ranges_of(chunk) {
        let steps = steps_of_range(c, range);
        let first = steps.iter().find(|&it| match *it {
            // A file can print as several ranges, and nothing goes between them.
            Step::Run(file) => !started.contains(&file),
            _ => pending.contains(it),
        });
        while let (Some(first), Some(&next)) = (first, next_steps.peek())
            && next != first
        {
            match *next {
                _ if !pending.contains(next) => {}
                Step::Call(file)
                    if chunk.files_with_parts_in_chunk.contains(&file)
                        && !c.graph.meta.items_flags()[file as usize]
                            .is_async_or_has_async_dependency =>
                {
                    let range_start = (range.source_index.get(), range.part_index_begin);
                    calls.entry(range_start).or_default().push(file);
                    pending.remove(next);
                }
                _ => break,
            }
            next_steps.next();
        }
        for step in &steps {
            pending.remove(step);
            if let Step::Run(file) = *step {
                started.insert(file);
            }
        }
    }
    calls
}

/// What loading the chunk of an entry point loads.
struct Load {
    entry_chunk: usize,
    /// The chunks, in the order they start.
    order: Vec<usize>,
    /// The chunks that are loaded already, whichever `import()` leads here.
    loaded_before: AutoBitSet,
}

impl Load {
    fn of_entry_points(c: &LinkerContext, chunks: &[Chunk]) -> Result<Vec<Load>, AllocError> {
        let mut is_required = vec![false; chunks.len()];
        for index in chunks
            .iter()
            .flat_map(|it| imports_of(it, ImportKind::Require))
        {
            is_required[index] = true;
        }

        let mut loads: Vec<Load> = Vec::new();
        let mut load_of_chunk: Vec<Option<usize>> = vec![None; chunks.len()];
        let mut is_reached: Vec<bool> = Vec::new();
        for (entry_chunk, chunk) in chunks.iter().enumerate() {
            if !chunk.is_entry_point() || !chunk.content.is_javascript() {
                continue;
            }
            let mut order = Vec::new();
            let mut visited = AutoBitSet::init_empty(chunks.len())?;
            visited.set(entry_chunk);
            let mut stack = vec![(entry_chunk, imports_of(chunk, ImportKind::Stmt))];
            while let Some((index, imports)) = stack.last_mut() {
                if let Some(other) = imports.find(|&it| !visited.is_set(it)) {
                    visited.set(other);
                    stack.push((other, imports_of(&chunks[other], ImportKind::Stmt)));
                } else {
                    order.push(*index);
                    stack.pop();
                }
            }
            let kind =
                c.graph.files.items_entry_point_kind()[chunk.entry_point.source_index() as usize];
            is_reached.push(kind != EntryPoint::Kind::DynamicImport || is_required[entry_chunk]);
            load_of_chunk[entry_chunk] = Some(loads.len());
            loads.push(Load {
                entry_chunk,
                order,
                loaded_before: AutoBitSet::init_empty(chunks.len())?,
            });
        }

        let mut changed: Vec<usize> = (0..loads.len()).filter(|&it| is_reached[it]).collect();
        while let Some(importer) = changed.pop() {
            let mut loaded = loads[importer].loaded_before.clone()?;
            let mut targets: Vec<usize> = Vec::new();
            for &index in &loads[importer].order {
                // The `import()` calls of a chunk count for the load that brought it in.
                if !loaded.is_set(index) {
                    loaded.set(index);
                    targets.extend(
                        imports_of(&chunks[index], ImportKind::Dynamic)
                            .filter_map(|it| load_of_chunk[it]),
                    );
                }
            }
            for target in targets {
                let loaded_before = &mut loads[target].loaded_before;
                if !core::mem::replace(&mut is_reached[target], true) {
                    loaded_before.set_union(&loaded);
                } else if loaded_before.subset_of(&loaded) {
                    continue;
                } else {
                    for index in (0..chunks.len()).filter(|&it| !loaded.is_set(it)) {
                        loaded_before.unset(index);
                    }
                }
                changed.push(target);
            }
        }
        Ok(loads)
    }
}

/// What an entry point runs without bundling, up to the first file of its own chunk, which runs after every shared one.
fn steps_in_source_order<'c>(c: &'c LinkerContext, entry_chunk: &Chunk) -> Vec<Step<'c>> {
    enum Frame<'a> {
        Enter(IndexInt),
        Step(Step<'a>),
    }
    let entry_id = entry_chunk.entry_point.entry_point_id() as usize;
    let mut steps = Vec::new();
    let mut visited: FxHashSet<IndexInt> = FxHashSet::default();
    let mut stack = vec![Frame::Enter(entry_chunk.entry_point.source_index())];
    let mut seen: FxHashSet<Step> = FxHashSet::default();
    while let Some(frame) = stack.pop() {
        match frame {
            Frame::Step(Step::Run(file))
                if entry_chunk.files_with_parts_in_chunk.contains(&file) =>
            {
                break;
            }
            Frame::Step(step) => steps.extend(seen.insert(step).then_some(step)),
            Frame::Enter(file) => {
                let id = file as usize;
                if c.graph.meta.items_flags()[id].wrap != WrapKind::None || !visited.insert(file) {
                    continue;
                }
                // The walk goes through a file without side effects that this entry point does not load.
                let is_loaded = c.graph.files_live.is_set(id)
                    && (!c.file_has_no_side_effects(file)
                        || c.graph.files.items_entry_bits()[id].is_set(entry_id));
                let mark = stack.len();
                for (part_index, part) in c.graph.ast.items_parts()[id].iter().enumerate() {
                    for record in import_statements(c, file, part) {
                        if is_loaded && c.graph.parts_live[id].is_set(part_index) {
                            stack.extend(step_of_import(c, record).map(Frame::Step));
                        }
                        if record.source_index.is_valid() {
                            stack.push(Frame::Enter(record.source_index.get()));
                        }
                    }
                }
                if is_loaded && evaluates_code(c, file) {
                    stack.push(Frame::Step(Step::Run(file)));
                }
                stack[mark..].reverse();
            }
        }
    }
    steps
}

/// An external module can have a top-level await too.
fn may_await(c: &LinkerContext, range: &PartRange) -> bool {
    let file = range.source_index.get();
    let indices = range.part_index_begin as usize..range.part_index_end as usize;
    c.graph.meta.items_flags()[file as usize].is_async_or_has_async_dependency
        || (c.graph.ast.items_parts()[file as usize][indices].iter())
            .flat_map(|part| import_statements(c, file, part))
            .any(|it| matches!(step_of_import(c, it), Some(Step::External(_))))
}

/// What runs where the range prints.
fn steps_of_range<'c>(c: &'c LinkerContext, range: &PartRange) -> Vec<Step<'c>> {
    let file = range.source_index.get();
    let mut steps = Vec::new();
    if runs_where_it_prints(c, file) {
        let indices = range.part_index_begin as usize..range.part_index_end as usize;
        for part in &c.graph.ast.items_parts()[file as usize][indices.clone()] {
            steps.extend(import_statements(c, file, part).filter_map(|it| step_of_import(c, it)));
        }
        if indices
            .into_iter()
            .any(|it| part_evaluates_code(c, file, it))
        {
            steps.push(Step::Run(file));
        }
    }
    steps
}

fn step_of_import<'c>(c: &LinkerContext, record: &'c ImportRecord) -> Option<Step<'c>> {
    if !record.source_index.is_valid() {
        let is_pure = (record.flags).contains(ImportRecordFlags::IS_EXTERNAL_WITHOUT_SIDE_EFFECTS);
        return (!is_pure).then_some(Step::External(record.path.text));
    }
    let file = c.wrapped_script(record)?;
    c.graph
        .files_live
        .is_set(file as usize)
        .then_some(Step::Call(file))
}

fn import_statements<'c>(
    c: &'c LinkerContext,
    file: IndexInt,
    part: &'c Part,
) -> impl Iterator<Item = &'c ImportRecord<'c>> + use<'c> {
    let records: &'c [ImportRecord<'c>] =
        c.graph.ast.items_import_records()[file as usize].as_slice();
    (part.import_record_indices.iter())
        .map(|&index| &records[index as usize])
        .filter(|it| {
            it.kind == ImportKind::Stmt && !it.flags.contains(ImportRecordFlags::IS_UNUSED)
        })
}

fn runs_where_it_prints(c: &LinkerContext, file: IndexInt) -> bool {
    file != Index::RUNTIME.get()
        && c.graph.meta.items_flags()[file as usize].wrap == WrapKind::None
        && c.css_source_index(file).is_none()
        && !c.graph.ast.items_flags()[file as usize].contains(AstFlags::HAS_LAZY_EXPORT)
}

fn evaluates_code(c: &LinkerContext, file: IndexInt) -> bool {
    runs_where_it_prints(c, file)
        && (0..c.graph.ast.items_parts()[file as usize].len())
            .any(|it| part_evaluates_code(c, file, it))
}

/// Also without a side effect: `const saved = setTimeout` sees whether a polyfill has run.
fn part_evaluates_code(c: &LinkerContext, file: IndexInt, part_index: usize) -> bool {
    part_index != bun_ast::NAMESPACE_EXPORT_PART_INDEX as usize
        && c.graph.parts_live[file as usize].is_set(part_index)
        && LoadEffect::of(&c.graph.ast.items_parts()[file as usize][part_index])
            == LoadEffect::Evaluates
}

fn ranges_of<'c>(chunk: &'c Chunk) -> &'c [PartRange] {
    match &chunk.content {
        Content::Javascript(js) => &js.parts_in_chunk_in_order,
        _ => &[],
    }
}

fn imports_of(chunk: &Chunk, kind: ImportKind) -> impl Iterator<Item = usize> {
    (chunk.cross_chunk_imports.iter())
        .filter(move |it| it.import_kind == kind)
        .map(|it| it.chunk_index as usize)
}
