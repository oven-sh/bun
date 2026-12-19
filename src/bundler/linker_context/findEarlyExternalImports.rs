use crate::mal_prelude::*;
use bun_ast::import_record::ImportPhase;
use bun_ast::{ImportKind, ImportRecord, ImportRecordFlags, ImportRecordTag};
use bun_collections::AutoBitSet;
use bun_hash::FxHashMap;
use bun_sort::SortByNumber;

use crate::options::{Format, Loader};
use crate::{Chunk, IndexInt, LinkerContext, PartRange, WrapKind};

/// The record prints as an `import` statement that runs code outside of the bundle.
fn runs_external_module(record: &ImportRecord) -> bool {
    record.kind == ImportKind::Stmt
        && !record.source_index.is_valid()
        && record.phase == ImportPhase::Evaluation
        && record.tag != ImportRecordTag::Bun
        && record.attributes.entries.is_empty()
        && !record.path.is_disabled
        && !record.flags.intersects(
            ImportRecordFlags::IS_UNUSED | ImportRecordFlags::IS_EXTERNAL_WITHOUT_SIDE_EFFECTS,
        )
}

/// The fewest imports that a chunk has to start with for its external modules to run in source order. See README.md.
pub(crate) fn find_early_external_imports(
    c: &LinkerContext,
    chunk: &Chunk,
    ranges: &[PartRange],
    entered: &[u32],
) -> Result<Box<[(IndexInt, u32)]>, bun_alloc::AllocError> {
    let flags = c.graph.meta.items_flags();
    let is_wrapped =
        |range: &&PartRange| flags[range.source_index.get() as usize].wrap != WrapKind::None;
    let all_parts = c.graph.ast.items_parts();
    let all_records = c.graph.ast.items_import_records();
    let loaders = c.parse_graph().input_files.items_loader();
    if c.options.output_format != Format::Esm
        || !(ranges.iter().filter(is_wrapped))
            .flat_map(|range| all_records[range.source_index.get() as usize].iter())
            .any(runs_external_module)
    {
        return Ok(Box::default());
    }

    // The first import of each module, in the order they print.
    let mut printed: Vec<(IndexInt, u32)> = Vec::new();
    let mut position_of_path: FxHashMap<&[u8], usize> = FxHashMap::default();
    for range in ranges {
        let file = range.source_index.get() as usize;
        for part_index in range.part_index_begin as usize..range.part_index_end as usize {
            if loaders[file] == Loader::Html || !c.graph.parts_live[file].is_set(part_index) {
                continue;
            }
            for &index in all_parts[file][part_index].import_record_indices.iter() {
                let record = &all_records[file][index as usize];
                if runs_external_module(record) {
                    position_of_path.entry(record.path.text).or_insert_with(|| {
                        printed.push((file as IndexInt, index));
                        printed.len() - 1
                    });
                }
            }
        }
    }
    if printed.len() < 2 {
        return Ok(Box::default());
    }

    /// The flag: a `require()` leads here.
    enum Frame {
        File(IndexInt, bool),
        External(usize, bool),
        Lazy(IndexInt),
    }
    let mut roots: Vec<IndexInt> = Vec::new();
    if chunk.is_entry_point() {
        roots.push(chunk.entry_point.source_index());
    } else {
        roots.extend_from_slice(chunk.files_with_parts_in_chunk.keys());
        roots.sort_by_number(|&file| entered[file as usize]);
    }
    roots.reverse();

    // Positions in `printed`, in the order the source runs them.
    let mut order: Vec<usize> = Vec::new();
    let mut is_placed = vec![false; printed.len()];
    let mut visited = AutoBitSet::init_empty(c.graph.files.len())?;
    let mut stack: Vec<Frame> = Vec::new();
    let mut calls: Vec<Frame> = Vec::new();
    let mut lazy: Vec<IndexInt> = Vec::new();
    while let Some(frame) = stack.pop().or_else(|| {
        roots.extend(lazy.drain(..).rev());
        Some(Frame::File(roots.pop()?, false))
    }) {
        match frame {
            Frame::External(position, _) if is_placed[position] => {}
            Frame::External(position, is_required) => {
                // A `require()` can run at load or much later, so it overtakes nothing that prints ahead of it.
                let first = if is_required { 0 } else { position };
                order.extend(
                    (first..=position).filter(|&it| !core::mem::replace(&mut is_placed[it], true)),
                );
            }
            Frame::Lazy(file) => lazy.push(file),
            Frame::File(file, _) if visited.is_set(file as usize) => {}
            Frame::File(file, is_required) => {
                let id = file as usize;
                visited.set(id);
                let mark = stack.len();
                for (part_index, part) in all_parts[id].iter().enumerate() {
                    for &index in part.import_record_indices.iter() {
                        let record = &all_records[id][index as usize];
                        let other = record.source_index;
                        if runs_external_module(record) && loaders[id] != Loader::Html {
                            let position = position_of_path.get(record.path.text);
                            stack.extend(position.map(|&it| Frame::External(it, is_required)));
                        } else if other.is_valid()
                            && !c.is_external_dynamic_import(record, file)
                            && (record.kind == ImportKind::Stmt
                                || c.graph.files_live.is_set(id)
                                    && c.graph.parts_live[id].is_set(part_index))
                        {
                            match record.kind {
                                ImportKind::Stmt => {
                                    stack.push(Frame::File(other.get(), is_required))
                                }
                                ImportKind::Require => calls.push(Frame::File(other.get(), true)),
                                ImportKind::Dynamic => calls.push(Frame::Lazy(other.get())),
                                _ => {}
                            }
                        }
                    }
                }
                stack.append(&mut calls);
                stack[mark..].reverse();
            }
        }
    }
    order.extend((0..printed.len()).filter(|&it| !is_placed[it]));

    // The rest print in the right order.
    let count = (1..order.len()).rfind(|&i| order[i - 1] > order[i]);
    Ok(order[..count.unwrap_or(0)]
        .iter()
        .map(|&position| printed[position])
        .collect())
}
