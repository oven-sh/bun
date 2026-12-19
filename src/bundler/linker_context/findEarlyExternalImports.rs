use crate::mal_prelude::*;
use bun_ast::import_record::ImportPhase;
use bun_ast::{ImportKind, ImportRecord, ImportRecordFlags, ImportRecordTag};
use bun_collections::AutoBitSet;
use bun_hash::FxHashMap;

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

/// The fewest imports that an entry chunk has to start with for its external modules to run in source order. README.md has the limits.
pub(crate) fn find_early_external_imports(
    c: &LinkerContext,
    chunk: &Chunk,
    ranges: &[PartRange],
) -> Result<Box<[(IndexInt, u32)]>, bun_alloc::AllocError> {
    let flags = c.graph.meta.items_flags();
    let is_wrapped =
        |range: &&PartRange| flags[range.source_index.get() as usize].wrap != WrapKind::None;
    let all_parts = c.graph.ast.items_parts();
    let all_records = c.graph.ast.items_import_records();
    let loaders = c.parse_graph().input_files.items_loader();
    if c.options.output_format != Format::Esm
        || !chunk.is_entry_point()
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

    #[derive(Clone, Copy)]
    enum Via {
        ImportsOnly,
        Call,
    }
    enum Frame {
        File(IndexInt, Via),
        External(usize, Via),
    }
    let mut stack = vec![Frame::File(
        chunk.entry_point.source_index(),
        Via::ImportsOnly,
    )];

    // Positions in `printed`, in the order the source runs them.
    let mut order: Vec<usize> = Vec::new();
    let mut is_placed = vec![false; printed.len()];
    let mut visited = AutoBitSet::init_empty(c.graph.files.len())?;
    let mut calls: Vec<Frame> = Vec::new();
    let mut lazy: Vec<IndexInt> = Vec::new();
    while let Some(frame) = stack.pop().or_else(|| {
        // Among several `import()` targets, any one can load first, so they stay as they print.
        let mut targets = lazy.drain(..).filter(|&it| !visited.is_set(it as usize));
        let file = targets.next()?;
        targets
            .all(|it| it == file)
            .then_some(Frame::File(file, Via::ImportsOnly))
    }) {
        match frame {
            Frame::External(position, _) if is_placed[position] => {}
            Frame::External(position, via) => {
                // A call can run at load or much later, so it overtakes nothing that prints ahead of it.
                let first = match via {
                    Via::Call => 0,
                    Via::ImportsOnly => position,
                };
                order.extend(
                    (first..=position).filter(|&it| !core::mem::replace(&mut is_placed[it], true)),
                );
            }
            Frame::File(file, _) if visited.is_set(file as usize) => {}
            Frame::File(file, via) => {
                let id = file as usize;
                visited.set(id);
                let mark = stack.len();
                for (part_index, part) in all_parts[id].iter().enumerate() {
                    let is_live =
                        c.graph.files_live.is_set(id) && c.graph.parts_live[id].is_set(part_index);
                    for &index in part.import_record_indices.iter() {
                        let record = &all_records[id][index as usize];
                        let other = record.source_index;
                        let is_call = is_live
                            && matches!(record.kind, ImportKind::Require | ImportKind::Dynamic);
                        if !other.is_valid() {
                            let position = position_of_path.get(record.path.text);
                            if is_call {
                                calls.extend(position.map(|&it| Frame::External(it, Via::Call)));
                            } else if runs_external_module(record) && loaders[id] != Loader::Html {
                                stack.extend(position.map(|&it| Frame::External(it, via)));
                            }
                        } else if record.kind == ImportKind::Stmt {
                            stack.push(Frame::File(other.get(), via));
                        } else if is_call && !c.is_external_dynamic_import(record, file) {
                            if record.kind == ImportKind::Require {
                                calls.push(Frame::File(other.get(), Via::Call));
                            } else if chunk.files_with_parts_in_chunk.contains(&file) {
                                lazy.push(other.get());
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
