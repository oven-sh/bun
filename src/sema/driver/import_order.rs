//! Puts off the visit of a file until the files that it imports inferred types from have been visited, while there's other work.
//!
//! Where most types are inferred from calls, as with schemas, a visit that begins before those of its imports infers all that they
//! declare on its one thread, and the visits of the other importers wait for it. The visits of the imported files do the same work
//! on many threads. This only decides when a visit begins.

use bun_sema::bind::SymFlags;
use bun_sema::hir::{ExprKind, FileKind, StmtKind};
use bun_sema::program::{FileId, Files};
use bun_sema::resolve::Host;
use bun_sema::util::SharedSort;
use bun_threading::Guarded;
use std::cmp::Reverse;
use std::collections::BinaryHeap;
use std::sync::OnceLock;

/// See `has_many_inferred_calls`.
const MIN_PERCENT_IN_CALLS: usize = 8;
const MIN_BYTES_OF_PROGRAM: usize = 128 << 10;
const SAMPLES: usize = 256;

/// The visit of a file with this many `bytes_of_inferred_calls` is worth waiting for.
const MIN_BYTES_OF_AWAITED_FILE: usize = 500;
/// How many of the files with the most of them begin right away, because they would otherwise be the last to end.
const FILES_BEGUN_AT_ONCE: usize = 8;

/// How much of the text of `file` is in calls that give a top-level variable its type, if another file imports it.
fn bytes_of_inferred_calls(files: &Files<'_>, file: FileId) -> usize {
    let module = files.module(file);
    if module.is_leaf() || matches!(module.facts.kind, FileKind::Declaration | FileKind::Json) {
        return 0;
    }
    let (hir, mut bytes) = (files.hir(file), 0);
    for statement in hir.ids(hir.body) {
        if let StmtKind::Var(variables) = hir[statement].kind {
            for it in variables.iter().map(|it| &hir[it]) {
                if it.ty.is_none()
                    && it.init.is_some()
                    && matches!(hir[it.init].kind, ExprKind::Call(_))
                {
                    bytes += hir[it.init].end.saturating_sub(hir[it.init].pos) as usize;
                }
            }
        }
    }
    bytes
}

/// True if enough of the program is inferred from calls for the order to pay off, judged by the files at `SAMPLES` evenly spaced
/// places in its text.
fn has_many_inferred_calls(files: &Files<'_>, to_check: &[FileId]) -> bool {
    let bytes_of = |file: &FileId| files.module(*file).facts.source_len as usize;
    let between_samples = to_check.iter().map(bytes_of).sum::<usize>() / SAMPLES;
    if between_samples * SAMPLES < MIN_BYTES_OF_PROGRAM {
        return false;
    }
    let (mut bytes, mut samples_in_calls) = (0, 0);
    for file in to_check {
        bytes += bytes_of(file);
        let samples = bytes / between_samples;
        bytes %= between_samples;
        if samples != 0 {
            let in_calls = bytes_of_inferred_calls(files, *file);
            samples_in_calls += 100 * samples * in_calls / bytes_of(file);
        }
    }
    samples_in_calls >= MIN_PERCENT_IN_CALLS * SAMPLES
}

/// Returns the files that declare what `file` imports, whichever files export it again.
fn declaring_files(files: &Files<'_>, file: FileId) -> Vec<FileId> {
    let bound = files.bound(file);
    let Some(scope) = bound.scopes.first() else {
        return Vec::new();
    };
    let locals = bound.table(scope.locals).iter();
    let aliases = locals.filter(|it| bound.symbol_flags(it.1).contains(SymFlags::ALIAS));
    let targets = aliases.filter_map(|it| files.resolve_alias(files.sym(file, it.1)));
    let mut found: Vec<FileId> = targets.map(|it| it.file).collect();
    found.shared_sort_by_key(|it| it.0);
    found.dedup();
    found
}

struct Node {
    /// The later files that import from it.
    importers: Vec<usize>,
    /// How many of the earlier files that it imports from aren't done.
    imports_left: u32,
    /// `bytes_of_inferred_calls`
    bytes: usize,
    /// The most `bytes` in a chain of importers that begins here.
    chain: usize,
    cost: usize,
    is_put_off: bool,
}

impl Node {
    /// Such a file is done when its visit has ended. Any other is done when its imports are.
    fn is_awaited(&self) -> bool {
        self.bytes >= MIN_BYTES_OF_AWAITED_FILE
    }
}

struct State {
    nodes: Vec<Node>,
    /// The files that can begin and are awaited or were put off, by `Node::chain` and `Node::cost`.
    ready: BinaryHeap<(usize, usize, Reverse<usize>)>,
    /// The files that are awaited, then those that were put off, each in program order.
    rest: BinaryHeap<(bool, Reverse<usize>)>,
}

impl State {
    /// The imports of `pending` are done.
    fn release(&mut self, mut pending: Vec<usize>) {
        while let Some(file) = pending.pop() {
            let node = &self.nodes[file];
            if node.is_awaited() {
                self.ready.push((node.chain, node.cost, Reverse(file)));
                continue;
            }
            if node.is_put_off {
                self.ready.push((0, node.cost, Reverse(file)));
            }
            self.note_done(file, &mut pending);
        }
    }

    fn note_done(&mut self, file: usize, pending: &mut Vec<usize>) {
        for importer in std::mem::take(&mut self.nodes[file].importers) {
            self.nodes[importer].imports_left -= 1;
            if self.nodes[importer].imports_left == 0 {
                pending.push(importer);
            }
        }
    }
}

/// A file is an index in `to_check`, which is in program order. A file that it returns may have been taken before.
pub(crate) struct ImportOrder(Guarded<State>);

impl ImportOrder {
    /// `costs` has the `cost_of_file` of each of `to_check`.
    pub(crate) fn new(
        host: &dyn Host,
        files: &Files<'_>,
        to_check: &[FileId],
        costs: &[usize],
    ) -> Option<Self> {
        if !has_many_inferred_calls(files, to_check) {
            return None;
        }
        let found: Vec<OnceLock<_>> = to_check.iter().map(|_| OnceLock::new()).collect();
        let groups = found.len().min(64);
        host.parallel(groups, &|group| {
            for (found, &file) in found.iter().zip(to_check).skip(group).step_by(groups) {
                _ = found.set((
                    bytes_of_inferred_calls(files, file),
                    declaring_files(files, file),
                ));
            }
        });
        let mut indices = vec![usize::MAX; files.modules.len()];
        let mut nodes: Vec<Node> = Vec::with_capacity(found.len());
        for (file, found) in found.into_iter().enumerate() {
            let (bytes, imported) = found.into_inner()?;
            let mut imports_left = 0;
            for it in imported {
                if let Some(earlier) = indices.get(it.idx()).and_then(|&at| nodes.get_mut(at)) {
                    earlier.importers.push(file);
                    imports_left += 1;
                }
            }
            indices[to_check[file].idx()] = file;
            nodes.push(Node {
                importers: Vec::new(),
                imports_left,
                bytes,
                chain: bytes,
                cost: costs[file],
                is_put_off: false,
            });
        }
        let all = 0..nodes.len();
        for file in all.clone().rev() {
            let chains = nodes[file].importers.iter().map(|&it| nodes[it].chain);
            nodes[file].chain += chains.max().unwrap_or(0);
        }
        let mut awaited: Vec<usize> = all.clone().filter(|&it| nodes[it].is_awaited()).collect();
        awaited.shared_sort_by_key(|&it| Reverse(nodes[it].bytes));
        let largest = awaited.iter().take(FILES_BEGUN_AT_ONCE);
        let without_imports = all.filter(|&it| nodes[it].imports_left == 0).collect();
        let mut state = State {
            ready: largest
                .map(|&it| (usize::MAX, nodes[it].bytes, Reverse(it)))
                .collect(),
            rest: awaited.iter().map(|&it| (true, Reverse(it))).collect(),
            nodes,
        };
        state.release(without_imports);
        Some(ImportOrder(Guarded::new(state)))
    }

    /// Call when a visit of `file` has ended, discarded or not.
    pub(crate) fn note_visited(&self, file: usize) {
        let (mut state, mut pending) = (self.0.lock(), Vec::new());
        state.note_done(file, &mut pending);
        state.release(pending);
    }

    /// True if `file` should wait. Then `take_ready` or `take_any` returns it later.
    pub(crate) fn puts_off(&self, file: usize) -> bool {
        let mut state = self.0.lock();
        let waits = state.nodes[file].imports_left != 0;
        if waits {
            state.nodes[file].is_put_off = true;
            state.rest.push((false, Reverse(file)));
        }
        waits
    }

    pub(crate) fn take_ready(&self) -> Option<usize> {
        let (_, _, Reverse(file)) = self.0.lock().ready.pop()?;
        Some(file)
    }

    /// For a thread that has nothing else to do. The imports of the file may not be done.
    pub(crate) fn take_any(&self) -> Option<usize> {
        let (_, Reverse(file)) = self.0.lock().rest.pop()?;
        Some(file)
    }
}
