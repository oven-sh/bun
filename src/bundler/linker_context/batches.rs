//! Spreads a pass over the files of a bundle across the pool.

use bun_alloc::Arena;
use bun_threading::Guarded;

use crate::linker_graph::FileUses;
use crate::thread_pool::Worker;
use crate::{Index, LinkerContext};

/// Fewer files than this are done sooner than a thread wakes up.
pub(crate) const MIN_BATCH_LEN: usize = 32;
/// Files differ a lot in size, so a thread that is done early has to find more to do.
const BATCHES_PER_THREAD: usize = 8;

/// A list for each file. A serial walk that reads these instead of the ASTs has far fewer cache misses.
pub(crate) struct PerFile<T> {
    batch_len: usize,
    /// Where the list of each file of a batch starts and the last one ends, and those lists.
    batches: Vec<(Vec<u32>, Vec<T>)>,
}

impl<T: Send> PerFile<T> {
    /// `append` adds the items of one file.
    pub(crate) fn new(c: &LinkerContext, append: impl Fn(u32, &mut Vec<T>) + Sync) -> Self {
        let files = c.graph.ast.len();
        let batch_len = c.batch_len(files).next_power_of_two();
        let batches = c.map_batches((0..files).step_by(batch_len), |first, _| {
            let (mut bounds, mut items) = (vec![0], Vec::new());
            for file in first..files.min(first + batch_len) {
                append(file as u32, &mut items);
                bounds.push(items.len() as u32);
            }
            (bounds, items)
        });
        Self { batch_len, batches }
    }

    #[inline]
    pub(crate) fn of(&self, source_index: u32) -> &[T] {
        let (bounds, items) =
            &self.batches[source_index as usize >> self.batch_len.trailing_zeros()];
        let at = source_index as usize & (self.batch_len - 1);
        &items[bounds[at] as usize..bounds[at + 1] as usize]
    }
}

impl<'a> LinkerContext<'_, 'a> {
    /// Depends on the machine, so where a batch ends must not reach the output.
    pub(crate) fn batch_len(&self, files: usize) -> usize {
        let threads = self.worker_pool().allowed_threads().max(1);
        (files / (threads * BATCHES_PER_THREAD)).max(MIN_BATCH_LEN)
    }

    /// `map` of each file, in the order of `files`.
    pub(crate) fn map_files<T: Copy + Sync, R: Send>(
        &self,
        files: &[T],
        map: impl Fn(T) -> R + Sync,
    ) -> core::iter::Flatten<std::vec::IntoIter<Vec<R>>> {
        let batches = files.chunks(self.batch_len(files.len()));
        self.map_batches(batches, |batch, _| {
            batch.iter().map(|&it| map(it)).collect()
        })
        .into_iter()
        .flatten()
    }

    /// Like `map_files`, by batch. `map` must not read a `FileUses` column of the graph, other than `flags`.
    pub(crate) fn map_file_uses<R: Send>(
        &mut self,
        files: &[Index],
        map: impl Fn(&Self, &mut FileUses<'a>, &'a Arena) -> R + Sync,
    ) -> Vec<Vec<R>> {
        let mut rows: Vec<_> = files
            .iter()
            .map(|file| FileUses::take(&mut self.graph, file.get()))
            .collect();
        let c = &*self;
        let results = c.map_batches(rows.chunks_mut(c.batch_len(files.len())), |rows, arena| {
            rows.iter_mut()
                .map(|uses| {
                    uses.grow_in(arena);
                    let result = map(c, uses, arena);
                    uses.grow_in(c.arena());
                    result
                })
                .collect()
        });
        for uses in rows {
            uses.put_back(&mut self.graph);
        }
        results
    }

    /// `map` of each batch of the files of each chunk, with the chunk's index. The results keep both orders.
    pub(crate) fn map_batches_by_chunk<'f, R: Send>(
        &self,
        files_by_chunk: impl Iterator<Item = &'f [u32]> + Clone,
        map: impl Fn(usize, &[u32]) -> R + Sync,
    ) -> Vec<Vec<R>> {
        let len = self.batch_len(files_by_chunk.clone().map(<[u32]>::len).sum());
        let batches = (files_by_chunk.clone().enumerate())
            .flat_map(|(chunk, files)| files.chunks(len).map(move |batch| (chunk, batch)));
        let mut results = self
            .map_batches(batches, |(chunk, batch), _| map(chunk, batch))
            .into_iter();
        files_by_chunk
            .map(|files| results.by_ref().take(files.len().div_ceil(len)).collect())
            .collect()
    }

    /// `map` of each batch, in order. Only for the bundle's thread. The arena lives as long as the bundle.
    pub(crate) fn map_batches<B: Send, R: Send>(
        &self,
        batches: impl Iterator<Item = B>,
        map: impl Fn(B, &'a Arena) -> R + Sync,
    ) -> Vec<R> {
        let batches: Vec<B> = batches.collect();
        let count = batches.len();
        let mut results: Vec<Option<R>> = (0..count).map(|_| None).collect();
        let pending = Guarded::new(batches.into_iter().zip(&mut results));
        let next = || pending.lock().next();
        self.run_on_threads(count, &|arena| {
            let Some((batch, result)) = next() else {
                return false;
            };
            *result = Some(map(batch, arena));
            true
        });
        drop(pending);
        results.into_iter().flatten().collect()
    }

    /// `run_next` returns whether there was a batch left.
    fn run_on_threads(&self, mut batches: usize, run_next: &(dyn Fn(&'a Arena) -> bool + Sync)) {
        let pool = self.worker_pool();
        // `each_while` waits until each task has had its turn, and `Bun.build` shares the pool with other jobs.
        while pool.available_threads() == 0 && run_next(self.arena()) {
            batches -= 1;
        }
        let others = batches.min(pool.allowed_threads()).saturating_sub(1);
        pool.each_while(
            self,
            |c, (), _| {
                let worker = Worker::get(c.bundle);
                while run_next(worker.arena()) {}
            },
            &vec![(); others],
            || while run_next(self.arena()) {},
        );
    }
}
