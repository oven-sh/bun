use super::interop::ImportPhase;
use super::plan::ModuleRef;
use bun_sema::components::strongly_connected_components;
use bun_sema::program::FileId;
use bun_sema::util::FxHashSet;
use core::ops::Range;

pub(super) type Import = (ModuleRef, ImportPhase);

/// A file is on a chain if its imports come to nothing that those of the chain's end don't come to, and to that in the same order.
/// So no walk has to pass the files of a chain one by one.
pub(super) struct ChainsOfImports {
    ends: Vec<FileId>,
    numbers: Vec<Range<u32>>,
}

impl ChainsOfImports {
    pub(super) fn none(file_count: usize) -> Self {
        ChainsOfImports {
            ends: (0..file_count as u32).map(FileId).collect(),
            numbers: Vec::new(),
        }
    }

    pub(super) fn find(by_importer: &[Vec<Import>], is_entered: &dyn Fn(FileId) -> bool) -> Self {
        let file_count = by_importer.len();
        let mut chains = Self::none(file_count);
        // What a walk has come to below such an import has not run, so it counts when the walk comes to it again.
        if (by_importer.iter().flatten()).any(|&(_, phase)| phase == ImportPhase::Defer) {
            return chains;
        }
        let entered = |&(module, _): &Import| match module {
            ModuleRef::File(file) if is_entered(file) => Some(file.0),
            _ => None,
        };
        let edges: Vec<Vec<u32>> = (by_importer.iter())
            .map(|imports| imports.iter().filter_map(entered).collect())
            .collect();
        let (_, rings_in_order_of_imports) = strongly_connected_components(&edges);
        let mut is_on_ring = vec![true; file_count];
        let mut is_listed = vec![false; file_count];
        let mut listed_imports = FxHashSet::default();
        let mut links = Vec::new();
        for ring in &rings_in_order_of_imports {
            let &[file] = &ring[..] else {
                continue;
            };
            is_on_ring[file] = edges[file].contains(&(file as u32));
            let Some(&next) = edges[file].first() else {
                continue;
            };
            let next = FileId(next);
            if is_on_ring[file] || is_on_ring[next.idx()] {
                continue;
            }
            let mut parts = by_importer[file].splitn(2, |import| entered(import).is_some());
            let (ahead, behind) = (parts.next().unwrap_or(&[]), parts.next().unwrap_or(&[]));
            let end = chains.ends[next.idx()];
            if !by_importer[end.idx()].starts_with(ahead) {
                continue;
            }
            if !behind.is_empty() && !core::mem::replace(&mut is_listed[next.idx()], true) {
                let imports = by_importer[next.idx()].iter();
                listed_imports.extend(imports.map(|&(module, _)| (next, module)));
                listed_imports.insert((next, ModuleRef::File(next)));
            }
            if (behind.iter()).all(|&(module, _)| listed_imports.contains(&(next, module))) {
                chains.ends[file] = end;
                links.push((file, next.idx()));
            }
        }
        let mut sizes = vec![1; file_count];
        for &(file, next) in links.iter().rev() {
            sizes[next] += sizes[file];
        }
        let mut first_free = vec![0; file_count];
        let mut numbers_taken = 0;
        for (file, end) in chains.ends.iter().enumerate() {
            if end.idx() == file {
                first_free[file] = numbers_taken;
                numbers_taken += sizes[file];
            }
        }
        chains.numbers = vec![0..0; file_count];
        for (file, next) in links {
            let number = first_free[next];
            first_free[next] += sizes[file];
            first_free[file] = number + 1;
            chains.numbers[file] = number..number + sizes[file];
        }
        chains
    }

    /// The file itself if it is on no chain.
    pub(super) fn end_of(&self, file: FileId) -> FileId {
        self.ends[file.idx()]
    }

    /// The number of a file of a chain, and then those of the files whose way to the end passes it.
    pub(super) fn numbers_from(&self, file: FileId) -> Range<u32> {
        self.numbers[file.idx()].clone()
    }
}
