use bun_alloc::AllocError;
use bun_ast::ImportKind;
use bun_collections::{AutoBitSet, StringHashMap, index_sort};
use bun_sema::components::strongly_connected_components;
use bun_sort::SortByNumber;

use super::compute_cross_chunk_dependencies::find_used_symbol;
use crate::mal_prelude::*;
use crate::options::Format;
use crate::{Chunk, IndexInt, LinkerContext, WrapKind, chunk};

/// The chunks of an entry point load side by side, and one does not wait for the top-level `await`
/// of another unless it imports that one. This reduces each `awaited_chunks` to what the chunk has
/// to import so that its files wait for what they depend on, also if they use nothing from it.
///
/// Importing a chunk means waiting for all of it. If that made a file wait for an `await` that it
/// does not depend on, the program could hang, because that `await` can be for something the file
/// does. Then this returns the `LinkerGraph::await_classes` to compute the chunks again with.
pub(crate) fn find_awaited_chunks(
    c: &LinkerContext,
    chunks: &mut [Chunk],
) -> Result<Option<Vec<u32>>, AllocError> {
    let flags = c.graph.meta.items_flags();
    if !c.graph.code_splitting
        || c.options.output_format != Format::Esm
        || !flags.iter().any(|it| it.is_async_or_has_async_dependency)
    {
        return Ok(None);
    }
    let awaits = TopLevelAwaits::new(c)?;
    let awaits_in_chunk: Vec<Vec<u32>> = (chunks.iter())
        .map(|chunk| awaits.find_in_chunk(c, chunk))
        .collect();
    if awaits_in_chunk.iter().all(|it| it.is_empty()) {
        for chunk in chunks {
            if let chunk::Content::Javascript(js) = &mut chunk.content {
                js.awaited_chunks = Box::default();
            }
        }
        return Ok(None);
    }

    let used_chunks = find_used_chunks(c, chunks)?;
    let mut imports = used_chunks.clone();

    // A chunk reaches more chunks than any that it imports, so those come first.
    // An entry point imports all that it loads anyway.
    let mut order: Vec<(usize, u32)> = Vec::with_capacity(chunks.len());
    for (chunk_index, chunk) in chunks.iter().enumerate() {
        if let chunk::Content::Javascript(js) = &chunk.content
            && !chunk.entry_point.is_entry_point()
        {
            order.push((js.reached_chunks_in_order.len(), chunk_index as u32));
        }
    }
    index_sort::sort_slice_unstable_by(&mut order, |a, b| a.cmp(b));

    // A chunk that imports one with an `await` runs all of its files after that.
    let mut starts_late = AutoBitSet::init_empty(chunks.len())?;
    let mut is_awaited = AutoBitSet::init_empty(chunks.len())?;
    let mut loaded = LoadedChunks::new(chunks.len())?;
    let mut has_new_imports = false;
    for &(_, chunk_index) in &order {
        let chunk = &chunks[chunk_index as usize];
        let js = chunk.content.javascript();
        loaded.add_imports_of(chunk_index, &imports);
        for &awaited in &js.awaited_chunks {
            is_awaited.set(awaited as usize);
        }
        // The last one often waits for the others.
        for &other in js.reached_chunks_in_order.iter().rev() {
            let runs_later =
                is_awaited.is_set(other as usize) || starts_late.is_set(other as usize);
            // An import statement that tree shaking dropped can lead to a chunk that is not loaded here.
            if !runs_later
                || loaded.contains(other)
                || !(chunk.entry_bits()).subset_of(chunks[other as usize].entry_bits())
            {
                continue;
            }
            let already_loaded = loaded.list.len();
            loaded.add(other, &imports);
            if loaded.list[already_loaded..].contains(&chunk_index) {
                // It would close a circle of imports.
                loaded.truncate(already_loaded);
                continue;
            }
            imports[chunk_index as usize].push(other);
            has_new_imports = true;
        }
        for &awaited in &js.awaited_chunks {
            is_awaited.unset(awaited as usize);
        }
        if (loaded.list.iter()).any(|&it| !awaits_in_chunk[it as usize].is_empty()) {
            starts_late.set(chunk_index as usize);
        }
        loaded.truncate(0);
    }

    if has_new_imports && c.graph.await_classes.is_empty() {
        for &(_, chunk_index) in &order {
            let mut waits_for = |imports: &[Vec<u32>]| -> Result<AutoBitSet, AllocError> {
                let mut all = AutoBitSet::init_empty(awaits.count)?;
                loaded.add_imports_of(chunk_index, imports);
                for &it in loaded.list.iter().chain([&chunk_index]) {
                    for &number in &awaits_in_chunk[it as usize] {
                        all.set(number as usize);
                    }
                }
                loaded.truncate(0);
                Ok(all)
            };
            let before = waits_for(&used_chunks)?;
            let after = waits_for(&imports)?;
            let files = chunks[chunk_index as usize]
                .files_with_parts_in_chunk
                .keys();
            let mut each = after.iterator::<true, true>();
            while let Some(it) = each.next() {
                if !before.is_set(it)
                    && !(files.iter()).all(|&file| awaits.of_file[file as usize].is_set(it))
                {
                    return Ok(Some(awaits.create_classes(c)));
                }
            }
        }
    }

    for ((chunk, imports), used) in chunks.iter_mut().zip(imports).zip(&used_chunks) {
        if let chunk::Content::Javascript(js) = &mut chunk.content {
            js.awaited_chunks = imports[used.len()..].into();
        }
    }
    Ok(None)
}

struct TopLevelAwaits {
    /// Per file: its number, if it has a top-level `await`.
    number_of_file: Vec<Option<u32>>,
    /// Per file: the numbers of those that it depends on through `import` statements, and its own.
    of_file: Vec<AutoBitSet>,
    count: usize,
}

impl TopLevelAwaits {
    fn new(c: &LinkerContext) -> Result<TopLevelAwaits, AllocError> {
        let flags = c.graph.meta.items_flags();
        let is_async = |file: IndexInt| flags[file as usize].is_async_or_has_async_dependency;
        let keywords = c.graph.ast.items_top_level_await_keyword();
        let imports: Vec<Vec<IndexInt>> = (0..keywords.len() as IndexInt)
            .map(|file| statement_imports(c, file).collect())
            .collect();

        let mut count = 0;
        let mut number_of_file: Vec<Option<u32>> = vec![None; keywords.len()];
        for file in c.graph.reachable_files.iter() {
            let index = file.get() as usize;
            let has_await = !keywords[index].is_empty()
                || is_async(file.get()) && !imports[index].iter().any(|&it| is_async(it));
            if has_await && c.graph.files_live.is_set(index) {
                number_of_file[index] = Some(count);
                count += 1;
            }
        }
        let count = count as usize;

        // A component comes after those that it imports.
        let (_, components) = strongly_connected_components(&imports);
        let mut of_file: Vec<AutoBitSet> = Vec::with_capacity(keywords.len());
        for _ in 0..keywords.len() {
            of_file.push(AutoBitSet::init_empty(count)?);
        }
        for component in &components {
            let mut all = AutoBitSet::init_empty(count)?;
            for &file in component {
                if let Some(number) = number_of_file[file] {
                    all.set(number as usize);
                }
                for &import in &imports[file] {
                    all.set_union(&of_file[import as usize]);
                }
            }
            for &file in component {
                of_file[file] = all.clone()?;
            }
        }
        Ok(TopLevelAwaits {
            number_of_file,
            of_file,
            count,
        })
    }

    /// The numbers of those that `chunk` itself waits for while it runs.
    fn find_in_chunk(&self, c: &LinkerContext, chunk: &Chunk) -> Vec<u32> {
        let flags = c.graph.meta.items_flags();
        let mut all = Vec::new();
        if !matches!(chunk.content, chunk::Content::Javascript(_)) {
            return all;
        }
        for &file in chunk.files_with_parts_in_chunk.keys() {
            if flags[file as usize].wrap != WrapKind::None {
                continue;
            }
            all.extend(self.number_of_file[file as usize]);
            // It prints `await init_foo();` for these.
            for import in statement_imports(c, file) {
                if flags[import as usize].wrap != WrapKind::None {
                    let mut each = self.of_file[import as usize].iterator::<true, true>();
                    while let Some(number) = each.next() {
                        all.push(number as u32);
                    }
                }
            }
        }
        all.sort_numbers();
        all.dedup();
        all
    }

    /// With these, the files of a chunk depend on the same ones, and on all that the chunks it imports wait for.
    /// So no file waits for more than it does in the source, and chunks do not import each other in a circle.
    fn create_classes(&self, c: &LinkerContext) -> Vec<u32> {
        let entry_bits = c.graph.files.items_entry_bits();
        let mut classes = vec![0; self.of_file.len()];
        let mut class_of_awaits: StringHashMap<u32> = StringHashMap::default();
        for file in c.graph.reachable_files.iter() {
            let file = file.get() as usize;
            // The chunk of an entry point waits for all that the entry point loads.
            if entry_bits[file].count() < 2 {
                continue;
            }
            let key = self.of_file[file].bytes(self.count);
            classes[file] = match class_of_awaits.get(key) {
                Some(&class) => class,
                None => {
                    let class = class_of_awaits.len() as u32 + 1;
                    class_of_awaits.put(key, class);
                    class
                }
            };
        }
        classes
    }
}

fn statement_imports(c: &LinkerContext, file: IndexInt) -> impl Iterator<Item = IndexInt> {
    (c.graph.ast.items_import_records()[file as usize].iter())
        .filter(|it| it.kind == ImportKind::Stmt && it.source_index.is_valid())
        .map(|it| it.source_index.get())
}

/// Per chunk: the others that it imports anyway. The list of an entry point is empty, unless a chunk imports it.
fn find_used_chunks(c: &LinkerContext, chunks: &[Chunk]) -> Result<Vec<Vec<u32>>, AllocError> {
    let mut chunk_of_file = vec![u32::MAX; c.graph.files.len()];
    for (chunk_index, chunk) in chunks.iter().enumerate() {
        if matches!(chunk.content, chunk::Content::Javascript(_)) {
            for &file in chunk.files_with_parts_in_chunk.keys() {
                chunk_of_file[file as usize] = chunk_index as u32;
            }
        }
    }
    let flags = c.graph.meta.items_flags();
    let wrapper_refs = c.graph.ast.items_wrapper_ref();
    let imports_to_bind = c.graph.meta.items_imports_to_bind();
    let parts = c.graph.ast.items_parts();
    let mut used_chunks: Vec<Vec<u32>> = vec![Vec::new(); chunks.len()];
    let mut is_used = AutoBitSet::init_empty(chunks.len())?;
    let is_entry_point = |chunk: &u32| chunks[*chunk as usize].entry_point.is_entry_point();
    let mut is_used_entry_point = AutoBitSet::init_empty(chunks.len())?;
    let mut pending: Vec<u32> = (0..chunks.len() as u32)
        .filter(|it| !is_entry_point(it))
        .collect();
    while let Some(chunk_index) = pending.pop() {
        let chunk = &chunks[chunk_index as usize];
        if !matches!(chunk.content, chunk::Content::Javascript(_)) {
            continue;
        }
        let used = &mut used_chunks[chunk_index as usize];
        let mut add = |other: u32| {
            if other != chunk_index && !is_used.is_set(other as usize) {
                is_used.set(other as usize);
                used.push(other);
            }
        };
        if chunk.entry_point.is_entry_point() {
            let entry_point_id = chunk.entry_point.entry_point_id() as usize;
            for (other, it) in chunks.iter().enumerate() {
                if matches!(it.content, chunk::Content::Javascript(_))
                    && it.entry_bits().is_set(entry_point_id)
                {
                    add(other as u32);
                }
            }
        }
        for &file in chunk.files_with_parts_in_chunk.keys() {
            let file = file as usize;
            for (part_index, part) in parts[file].as_slice().iter().enumerate() {
                if !c.graph.parts_live[file].is_set(part_index) {
                    continue;
                }
                for &used_ref in part.symbol_uses.keys() {
                    if let Some(symbol) = find_used_symbol(
                        &c.graph.symbols,
                        &imports_to_bind[file],
                        flags[file].wrap,
                        wrapper_refs[file],
                        used_ref,
                    ) && let Some(&other) = chunk_of_file.get(symbol.source_index() as usize)
                        && other != u32::MAX
                    {
                        add(other);
                    }
                }
            }
        }
        for &other in used.iter() {
            is_used.unset(other as usize);
            if is_entry_point(&other) && !is_used_entry_point.is_set(other as usize) {
                is_used_entry_point.set(other as usize);
                pending.push(other);
            }
        }
        used.sort_numbers();
    }
    Ok(used_chunks)
}

/// The chunks that a chunk imports, also through others.
struct LoadedChunks {
    list: Vec<u32>,
    is_in_list: AutoBitSet,
}

impl LoadedChunks {
    fn new(chunks_len: usize) -> Result<LoadedChunks, AllocError> {
        Ok(LoadedChunks {
            list: Vec::new(),
            is_in_list: AutoBitSet::init_empty(chunks_len)?,
        })
    }

    fn contains(&self, chunk: u32) -> bool {
        self.is_in_list.is_set(chunk as usize)
    }

    fn add_imports_of(&mut self, chunk: u32, imports: &[Vec<u32>]) {
        for &import in &imports[chunk as usize] {
            self.add(import, imports);
        }
    }

    fn add(&mut self, chunk: u32, imports: &[Vec<u32>]) {
        let mut next = self.list.len();
        self.push(chunk);
        while let Some(&chunk) = self.list.get(next) {
            next += 1;
            for &import in &imports[chunk as usize] {
                self.push(import);
            }
        }
    }

    fn push(&mut self, chunk: u32) {
        if !self.contains(chunk) {
            self.is_in_list.set(chunk as usize);
            self.list.push(chunk);
        }
    }

    fn truncate(&mut self, len: usize) {
        for chunk in self.list.drain(len..) {
            self.is_in_list.unset(chunk as usize);
        }
    }
}
