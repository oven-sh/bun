use bun_sort::SortByNumber;
use core::sync::atomic::{AtomicUsize, Ordering};

use crate::mal_prelude::*;
use bun_ast::{
    DependencyTarget, ImportKind, ImportRecord, ImportRecordFlags, NAMESPACE_EXPORT_PART_INDEX,
    Ref, RefTag, StmtData, StmtOrExpr,
};
use bun_collections::{AutoBitSet, HashMap, StringHashMap, VecExt};
use bun_hash::{FxHashMap, FxHashSet};
use bun_sema::components::strongly_connected_components;
use bun_threading::Guarded;

use crate::bundled_ast::Flags as AstFlags;
use crate::linker_context::merge_small_chunks::part_has_no_side_effects;
use crate::options::Loader;
use crate::{Chunk, EntryPoint, Index, IndexInt, LinkerContext, PartRange, chunk, js_meta::Wrap};
use bun_core::perf;

pub(crate) fn find_all_imported_parts_in_js_order<'a>(
    this: &LinkerContext<'_, 'a>,
    chunks: &mut [Chunk<'a>],
) {
    let _trace = perf::trace("Bundler.findAllImportedPartsInJSOrder");
    if chunks.is_empty() {
        return;
    }

    // With code splitting a live JS file belongs to at most one chunk. A copied
    // CSS stub belongs to none, and prints in each chunk that reads it. The walk
    // below orders each chunk's cross-chunk imports by where it reaches the
    // files that run something when loaded; the rest (and every file without
    // code splitting) map to `u32::MAX`.
    let mut chunk_of_file: Vec<u32> = vec![u32::MAX; this.graph.files.len()];
    if this.graph.code_splitting {
        for (chunk_index, chunk) in chunks.iter().enumerate() {
            if !matches!(chunk.content, chunk::Content::Javascript(_)) {
                continue;
            }
            for &source_index in chunk.files_with_parts_in_chunk.keys() {
                if !this.loading_file_has_no_side_effects(source_index) {
                    chunk_of_file[source_index as usize] = chunk_index as u32;
                }
            }
        }
    }

    let mut plan = WalkPlan::new(this, chunks);
    let mut walks = plan.create_walks(this);
    run_walks(this, &plan, chunks, &mut walks);
    let safe_walks = find_safe_walks(this, &plan, chunks, &walks);
    walks.extend(safe_walks);
    let order = WalkOrder::collect(this, chunks.len(), walks);

    struct Ctx<'a, 'f> {
        c: &'f LinkerContext<'f, 'a>,
        chunk_of_file: &'f [u32],
        order: &'f WalkOrder,
        edges: Option<&'f FileEdges>,
    }

    // One chunk per task. Each task writes only its own `Chunk` and, for
    // server-component files, that file's `entry_point_chunk_index` slot
    // (atomically: a file can print in several chunks), and reads the graph columns.
    let ctx = Ctx {
        c: this,
        chunk_of_file: &chunk_of_file,
        order: &order,
        edges: plan.edges.as_ref(),
    };
    let chunks_len = chunks.len();
    this.worker_pool().each_ptr(
        ctx,
        |ctx: &Ctx, chunk: &mut Chunk, index: usize| {
            if !matches!(chunk.content, chunk::Content::Javascript(_)) {
                return; // CSS: `find_imported_css_files_in_js_order`; HTML: nothing
            }
            bun_core::handle_oom(find_imported_parts_in_js_order(
                ctx.c,
                chunk,
                u32::try_from(index).expect("int cast"),
                ctx.chunk_of_file,
                ctx.order,
                ctx.edges,
                chunks_len,
            ));
        },
        chunks,
    );
}

fn run_walks<'a>(
    this: &LinkerContext<'_, 'a>,
    plan: &WalkPlan,
    chunks: &[Chunk<'a>],
    walks: &mut [EntryWalk],
) {
    struct WalkCtx<'a, 'f> {
        c: &'f LinkerContext<'f, 'a>,
        plan: &'f WalkPlan,
        chunks: &'f [Chunk<'a>],
    }
    let walk_ctx = WalkCtx {
        c: this,
        plan,
        chunks,
    };
    this.worker_pool().each_ptr(
        walk_ctx,
        |ctx: &WalkCtx, walk: &mut EntryWalk, _: usize| {
            walk.run(ctx.c, ctx.plan, ctx.chunks, None);
        },
        walks,
    );
}

/// Each part range is printed as one task, so a range stops growing once it
/// spans this many source bytes and a large unwrapped file prints on several
/// threads. A constant, not derived from the thread count: range boundaries
/// reach the output (blank lines between ranges) and the chunk hash.
const RANGE_SOURCE_BYTES_MAX: i32 = 128 * 1024;

/// Lays out the chunk's files in the order its owner's `EntryWalk` placed them.
pub(crate) fn find_imported_parts_in_js_order(
    this: &LinkerContext,
    chunk: &mut Chunk,
    chunk_index: u32,
    chunk_of_file: &[u32],
    order: &WalkOrder,
    edges: Option<&FileEdges>,
    chunks_len: usize,
) -> Result<(), bun_alloc::AllocError> {
    let runs: &[PartRun] = &order.runs_of_chunk[chunk_index as usize];

    let mut layout = ChunkLayout {
        c: this,
        files: Vec::with_capacity(chunk.files_with_parts_in_chunk.count()),
        part_ranges: Vec::new(),
        parts_prefix: Vec::new(),
        namespace_objects: Vec::new(),
        chunk_index,
    };

    // The runtime goes first: every helper a file calls is declared above it.
    let runtime = Index::RUNTIME.value();
    if chunk.files_with_parts_in_chunk.contains(&runtime) {
        layout.place(PartRun {
            source_index: runtime,
            begin: 0,
            end: u32::MAX,
        });
    }
    for source_index in this.css_stubs_copied_into(chunk) {
        layout.place(PartRun {
            source_index,
            begin: 0,
            end: u32::MAX,
        });
    }
    for &run in runs {
        if run.source_index != runtime {
            layout.place(run);
        }
    }

    let ChunkLayout {
        files,
        part_ranges,
        parts_prefix,
        namespace_objects,
        ..
    } = layout;
    let mut parts_in_chunk_order: Vec<PartRange> =
        Vec::with_capacity(parts_prefix.len() + namespace_objects.len() + part_ranges.len());
    parts_in_chunk_order.extend_from_slice(&parts_prefix);
    parts_in_chunk_order.extend_from_slice(&namespace_objects);
    parts_in_chunk_order.extend_from_slice(&part_ranges);

    let reached_chunks = if let Some(edges) = edges {
        reached_chunks_in_order(
            this,
            chunk,
            chunk_index,
            chunk_of_file,
            order,
            edges,
            chunks_len,
        )?
    } else {
        Vec::new()
    };

    match &mut chunk.content {
        chunk::Content::Javascript(js) => {
            js.files_in_chunk_order = files.into_boxed_slice();
            js.parts_in_chunk_in_order = parts_in_chunk_order.into_boxed_slice();
            js.reached_chunks_in_order = reached_chunks.into_boxed_slice();
        }
        // Caller only invokes this for `.javascript` chunks (see
        // `find_all_imported_parts_in_js_order`).
        _ => unreachable!("findImportedPartsInJSOrder called on non-JS chunk"),
    }
    Ok(())
}

/// Parts `begin..end` of a file. They print together, ahead of the files that part `end` imports.
#[derive(Clone, Copy)]
struct PartRun {
    source_index: IndexInt,
    begin: u32,
    /// `u32::MAX`: the rest of the file. The walk leaves the file here.
    end: u32,
}

/// What the walks recorded.
pub(crate) struct WalkOrder {
    runs_of_chunk: Vec<Vec<PartRun>>,
    /// With code splitting, per file: when its walk entered it (`u32::MAX`: never).
    entered: Vec<u32>,
}

impl WalkOrder {
    fn collect(c: &LinkerContext, chunks_len: usize, walks: Vec<EntryWalk>) -> WalkOrder {
        let mut order = WalkOrder {
            runs_of_chunk: vec![Vec::new(); chunks_len],
            entered: vec![u32::MAX; c.graph.files.len()],
        };
        // A walk of `find_safe_walks` comes after the owner's, and replaces it.
        for walk in walks {
            for owned in walk.owned {
                order.runs_of_chunk[owned.chunk_index as usize] = owned.runs;
            }
            for (tick, &source_index) in walk.entered.iter().enumerate() {
                order.entered[source_index as usize] = tick as u32;
            }
        }
        order
    }
}

/// Which walk lays out which chunk. A chunk has one owner, so the walks share nothing they write.
struct WalkPlan {
    /// With code splitting, per file: the JS chunk that holds it (`u32::MAX`: none).
    chunk_of_file: Vec<u32>,
    /// With code splitting, per chunk: how many files it holds, without the runtime.
    files_to_place: Vec<u32>,
    /// Per chunk: the entry point id of the walk that lays it out (`u32::MAX`: not a JS chunk).
    owner_of_chunk: Vec<u32>,
    /// Per chunk: its index in `EntryWalk::owned` of its owner.
    slot_of_chunk: Vec<u32>,
    /// With code splitting: the entry point id of each entry point's file, `u32::MAX` for the others.
    entry_id_of_file: Vec<u32>,
    /// With code splitting: `load_rank`.
    rank: Vec<u32>,
    edges: Option<FileEdges>,
}

impl WalkPlan {
    fn new(c: &LinkerContext, chunks: &[Chunk]) -> WalkPlan {
        let files_len = c.graph.files.len();
        let entry_points = c.graph.entry_points.items_source_index();
        let code_splitting = c.graph.code_splitting;
        let mut plan = WalkPlan {
            chunk_of_file: Vec::new(),
            files_to_place: vec![0; chunks.len()],
            owner_of_chunk: vec![u32::MAX; chunks.len()],
            slot_of_chunk: vec![0; chunks.len()],
            entry_id_of_file: Vec::new(),
            rank: Vec::new(),
            edges: code_splitting.then(|| FileEdges::new(c)),
        };

        if code_splitting {
            // A file is in the chunk that has its entry bits as key, also when it prints nothing there.
            // A copied CSS stub is not: see `css_stubs_copied_into`.
            let file_entry_bits = c.graph.files.items_entry_bits();
            let css = &c.parse_graph().css_asts;
            let mut chunk_of_key: StringHashMap<u32> = StringHashMap::default();
            for (chunk_index, chunk) in chunks.iter().enumerate() {
                if matches!(chunk.content, chunk::Content::Javascript(_)) {
                    chunk_of_key.put(
                        chunk.entry_bits().bytes(entry_points.len()),
                        chunk_index as u32,
                    );
                }
            }
            plan.chunk_of_file = vec![u32::MAX; files_len];
            for source_index in c.graph.reachable_files.iter() {
                let file = source_index.get() as usize;
                if c.graph.files_live.is_set(file)
                    && css[file].is_none()
                    && !c.is_copied_css_stub(source_index.get())
                    && let Some(&chunk_index) =
                        chunk_of_key.get(file_entry_bits[file].bytes(entry_points.len()))
                {
                    plan.chunk_of_file[file] = chunk_index;
                    if *source_index != Index::RUNTIME {
                        plan.files_to_place[chunk_index as usize] += 1;
                    }
                }
            }
        }

        // The entry point that loads first among the chunk's entry points owns the chunk.
        if let Some(edges) = &plan.edges {
            plan.entry_id_of_file = vec![u32::MAX; files_len];
            for (entry_id, &source_index) in entry_points.iter().enumerate() {
                let slot = &mut plan.entry_id_of_file[source_index as usize];
                if *slot == u32::MAX {
                    *slot = entry_id as u32;
                }
            }
            plan.rank = load_rank(c, edges, &plan.entry_id_of_file);
        }
        for (chunk_index, chunk) in chunks.iter().enumerate() {
            if !matches!(chunk.content, chunk::Content::Javascript(_)) {
                continue;
            }
            plan.owner_of_chunk[chunk_index] = if code_splitting {
                let mut bits = chunk.entry_bits().iterator::<true, true>();
                let mut owner = u32::MAX;
                while let Some(entry_id) = bits.next() {
                    if owner == u32::MAX || plan.rank[entry_id] < plan.rank[owner as usize] {
                        owner = entry_id as u32;
                    }
                }
                owner
            } else {
                chunk.entry_point.entry_point_id()
            };
        }
        plan
    }

    /// One walk per entry point that owns a chunk.
    fn create_walks(&mut self, c: &LinkerContext) -> Vec<EntryWalk> {
        let mut walk_of_entry = vec![u32::MAX; c.graph.entry_points.len()];
        let mut walks: Vec<EntryWalk> = Vec::new();
        for chunk_index in 0..self.owner_of_chunk.len() {
            let owner = self.owner_of_chunk[chunk_index];
            if owner == u32::MAX {
                continue;
            }
            let walk_index = &mut walk_of_entry[owner as usize];
            if *walk_index == u32::MAX {
                *walk_index = walks.len() as u32;
                walks.push(EntryWalk::new(owner));
            }
            let walk = &mut walks[*walk_index as usize];
            let slot = walk.owned.len() as u32;
            walk.own(self, chunk_index as u32);
            self.slot_of_chunk[chunk_index] = slot;
        }
        walks
    }
}

/// A chunk prints its files in the order of its owner. On an import cycle, that order can put a part that runs at load
/// ahead of a binding that it reads, where the order of another entry point of the chunk does not. Returns, for each
/// such chunk, the walk of the first such entry point by rank.
fn find_safe_walks<'a>(
    c: &LinkerContext<'_, 'a>,
    plan: &WalkPlan,
    chunks: &[Chunk<'a>],
    walks: &[EntryWalk],
) -> Vec<EntryWalk> {
    let Some(edges) = &plan.edges else {
        return Vec::new();
    };
    let mut reads: Option<(LoadTimeReads, ReadsScratch)> = None;
    let mut broken: Vec<&OwnedChunk> = Vec::new();
    for owned in walks.iter().flat_map(|walk| &walk.owned) {
        let entry_bits = chunks[owned.chunk_index as usize].entry_bits();
        if !owned.has_cycle || entry_bits.count() < 2 {
            continue;
        }
        let (reads, scratch) = reads.get_or_insert_with(|| {
            let reads = LoadTimeReads::new(c);
            let scratch = ReadsScratch::new(&reads);
            (reads, scratch)
        });
        if reads.is_broken_by(c, &owned.runs, ReadsOf::All, scratch) {
            broken.push(owned);
        }
    }
    let Some((reads, scratch)) = &mut reads else {
        return Vec::new();
    };
    let mut safe = Vec::new();
    let mut find = |broken, of| {
        let (walks, broken) = find_safe_walks_for(c, plan, chunks, edges, reads, broken, of);
        safe.extend(walks);
        broken
    };
    // No order serves every read: the first that serves the likely ones is next, or else one that serves the bindings,
    // if the owner's serves neither kind.
    broken = find(broken, ReadsOf::All);
    broken.retain(|owned| reads.is_broken_by(c, &owned.runs, ReadsOf::Likely, scratch));
    broken = find(broken, ReadsOf::Likely);
    broken.retain(|owned| {
        [ReadsOf::LikelyRunTimeNames, ReadsOf::Bindings]
            .into_iter()
            .all(|of| reads.is_broken_by(c, &owned.runs, of, scratch))
    });
    find(broken, ReadsOf::Bindings);
    safe
}

/// The second list has the chunks of `broken` without a safe walk.
fn find_safe_walks_for<'a, 'w>(
    c: &LinkerContext<'_, 'a>,
    plan: &WalkPlan,
    chunks: &[Chunk<'a>],
    edges: &FileEdges,
    reads: &LoadTimeReads,
    broken: Vec<&'w OwnedChunk>,
    of: ReadsOf,
) -> (Vec<EntryWalk>, Vec<&'w OwnedChunk>) {
    struct UnsafeChunk<'w> {
        owned: &'w OwnedChunk,
        read_order: ReadOrder,
        /// The first of `trials` that is known to be safe.
        safe: Guarded<Option<(usize, EntryWalk)>>,
    }

    let mut without_safe_walk: Vec<&OwnedChunk> = Vec::new();
    let mut unsafe_chunks: Vec<UnsafeChunk> = Vec::new();
    // The rank and id of an entry point, and an index in `unsafe_chunks`.
    let mut trials: Vec<(u32, u32, u32)> = Vec::new();
    for owned in broken {
        let Some(read_order) = ReadOrder::new(c, plan, edges, reads, owned, of) else {
            without_safe_walk.push(owned);
            continue;
        };
        let entry_bits = chunks[owned.chunk_index as usize].entry_bits();
        let mut bits = entry_bits.iterator::<true, true>();
        while let Some(entry_id) = bits.next() {
            if entry_id as u32 != plan.owner_of_chunk[owned.chunk_index as usize] {
                let at = unsafe_chunks.len() as u32;
                trials.push((plan.rank[entry_id], entry_id as u32, at));
            }
        }
        unsafe_chunks.push(UnsafeChunk {
            owned,
            read_order,
            safe: Guarded::new(None),
        });
    }
    if trials.is_empty() {
        return (Vec::new(), without_safe_walk);
    }
    trials.sort_numbers();

    let next_trial = AtomicUsize::new(0);
    let threads = c.worker_pool().allowed_threads().min(trials.len());
    c.worker_pool().each_iter(
        (),
        |(), _| {
            let mut scratch: Option<ReadsScratch> = None;
            loop {
                let index = next_trial.fetch_add(1, Ordering::SeqCst);
                let Some(&(_, entry_id, at)) = trials.get(index) else {
                    return;
                };
                let UnsafeChunk {
                    read_order, safe, ..
                } = &unsafe_chunks[at as usize];
                let is_first =
                    |safe: &Option<_>| safe.as_ref().is_none_or(|&(first, _)| index < first);
                if !is_first(&safe.lock()) {
                    continue;
                }
                let mut walk = EntryWalk::new(entry_id);
                walk.own(plan, read_order.chunk_index);
                let mut trial = Trial::new(read_order);
                walk.run(c, plan, chunks, Some(&mut trial));
                if trial.is_broken {
                    continue;
                }
                let scratch = scratch.get_or_insert_with(|| ReadsScratch::new(reads));
                if reads.is_broken_by(c, &walk.owned[0].runs, of, scratch) {
                    continue;
                }
                let mut safe = safe.lock();
                if is_first(&safe) {
                    *safe = Some((index, walk));
                }
            }
        },
        threads,
        0..threads,
    );
    let mut safe_walks = Vec::new();
    for chunk in &unsafe_chunks {
        match chunk.safe.lock().take() {
            Some((_, walk)) => safe_walks.push(walk),
            None => without_safe_walk.push(chunk.owned),
        }
    }
    (safe_walks, without_safe_walk)
}

/// Which files of a chunk read which at load. It leaves out a file whose parts a walk can print apart, so an order that
/// breaks it is one that `is_broken_by` refuses, but not the other way round.
struct ReadOrder {
    chunk_index: u32,
    /// The node of a file, and the index of its first part that is not hoisted.
    node_of_file: HashMap<IndexInt, (u32, u32)>,
    /// A node is a file, or parts that evaluate nothing and hand a read on to what they name.
    is_file: Vec<bool>,
    /// Per node: the nodes that read it.
    readers: Vec<Vec<u32>>,
    /// Per node: how many times it is in `readers`.
    waits_for: Vec<u32>,
}

impl ReadOrder {
    /// `None`: some files read each other, so every order breaks a read.
    fn new(
        c: &LinkerContext,
        plan: &WalkPlan,
        file_edges: &FileEdges,
        reads: &LoadTimeReads,
        owned: &OwnedChunk,
        of: ReadsOf,
    ) -> Option<ReadOrder> {
        let mut node_of_file: HashMap<IndexInt, (u32, u32)> = HashMap::default();
        // A node, and a part whose dependents read the node.
        let mut pending: Vec<(u32, u32)> = Vec::new();
        for run in owned.runs.iter().filter(|run| run.end == u32::MAX) {
            let file = run.source_index;
            let first_id = reads.first_part_id[file as usize];
            let parts_len = c.graph.ast.items_parts()[file as usize].len() as u32;
            let not_hoisted = (0..parts_len)
                .filter(|&index| reads.effects[(first_id + index) as usize] != LoadEffect::Hoisted);
            let (Some(first), Some(last)) =
                (not_hoisted.clone().next(), not_hoisted.clone().next_back())
            else {
                continue;
            };
            let splits = |edge: &FileEdge| match edge.edge {
                Edge::Import(other) | Edge::LoadNow(other) => {
                    other != Index::RUNTIME.value()
                        && first < edge.part_index
                        && edge.part_index <= last
                }
                Edge::LoadLater(_) => false,
            };
            if file_edges.edges_of(file).iter().any(splits) {
                continue;
            }
            let node = node_of_file.len() as u32;
            node_of_file.put(file, (node, first));
            pending.extend(not_hoisted.map(|index| (node, first_id + index)));
        }
        let files_len = node_of_file.len();

        let mut edges: Vec<Vec<u32>> = vec![Vec::new(); files_len];
        let mut node_of_part: HashMap<u32, u32> = HashMap::default();
        while let Some((node, id)) = pending.pop() {
            for &(dependent, names) in reads.dependents_of(id) {
                if !names.count_for(of, false) {
                    continue;
                }
                let file = reads.file_of_part[dependent as usize];
                if plan.chunk_of_file[file as usize] != owned.chunk_index {
                    continue;
                }
                if reads.effects[dependent as usize] == LoadEffect::Evaluates {
                    if let Some(&(reader, _)) = node_of_file.get(&file) {
                        edges[node as usize].push(reader);
                    }
                    continue;
                }
                let reader = *node_of_part.entry(dependent).or_insert_with(|| {
                    let reader = edges.len() as u32;
                    pending.push((reader, dependent));
                    edges.push(Vec::new());
                    reader
                });
                edges[node as usize].push(reader);
            }
        }

        // Functions that call each other and a file that reads itself are cycles too, and ask for no order.
        let (component_of, components) = strongly_connected_components(&edges);
        let is_file = |node: Option<&usize>| node.is_some_and(|&node| node < files_len);
        if components.iter().any(|nodes| is_file(nodes.get(1))) {
            return None;
        }
        let mut readers: Vec<Vec<u32>> = vec![Vec::new(); components.len()];
        let mut waits_for: Vec<u32> = vec![0; components.len()];
        for (node, edges) in edges.iter().enumerate() {
            for &reader in edges {
                let (node, reader) = (component_of[node], component_of[reader as usize]);
                if node != reader {
                    readers[node as usize].push(reader);
                    waits_for[reader as usize] += 1;
                }
            }
        }
        for (node, _) in node_of_file.values_mut() {
            *node = component_of[*node as usize];
        }
        Some(ReadOrder {
            chunk_index: owned.chunk_index,
            node_of_file,
            is_file: components
                .iter()
                .map(|nodes| is_file(nodes.first()))
                .collect(),
            readers,
            waits_for,
        })
    }
}

/// A walk that lays out one chunk in place of its owner. It stops at the first file that comes ahead of what it reads.
struct Trial<'a> {
    read_order: &'a ReadOrder,
    waits_for: Vec<u32>,
    released: Vec<u32>,
    is_broken: bool,
}

impl<'a> Trial<'a> {
    fn new(read_order: &'a ReadOrder) -> Trial<'a> {
        Trial {
            read_order,
            waits_for: read_order.waits_for.clone(),
            released: Vec::new(),
            is_broken: false,
        }
    }

    fn place(&mut self, run: PartRun) {
        let Some(&(node, first)) = self.read_order.node_of_file.get(&run.source_index) else {
            return;
        };
        if !(run.begin..run.end).contains(&first) {
            return;
        }
        if self.waits_for[node as usize] != 0 {
            self.is_broken = true;
            return;
        }
        self.released.push(node);
        while let Some(node) = self.released.pop() {
            for &reader in &self.read_order.readers[node as usize] {
                self.waits_for[reader as usize] -= 1;
                if self.waits_for[reader as usize] == 0 && !self.read_order.is_file[reader as usize]
                {
                    self.released.push(reader);
                }
            }
        }
    }
}

/// Which reads a check is about.
#[derive(Clone, Copy, PartialEq, Eq)]
enum ReadsOf {
    All,
    /// All but those of `Names::RunTimeUnlikely`.
    Likely,
    LikelyRunTimeNames,
    Bindings,
}

/// What a dependent names of a part. `exports.x = 1` in an ES module and `__reExport(exports_barrel, ...)` give names to
/// a namespace object at run time.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Names {
    Bindings,
    RunTime,
    /// A use of the whole object, what a part other than the first gives to it, or a copy that no `import` reads.
    RunTimeUnlikely,
}

impl Names {
    /// `is_given`: the search starts here.
    fn count_for(self, of: ReadsOf, is_given: bool) -> bool {
        match of {
            ReadsOf::All => true,
            ReadsOf::LikelyRunTimeNames if is_given => self == Names::RunTime,
            ReadsOf::Likely | ReadsOf::LikelyRunTimeNames => self != Names::RunTimeUnlikely,
            ReadsOf::Bindings => self == Names::Bindings,
        }
    }
}

/// What the live parts do at load, and which parts name a binding of which.
struct LoadTimeReads {
    /// Per file: the id of its part 0. The id of a part is that plus its index.
    first_part_id: Vec<u32>,
    /// From this id on, each stands for a `DependencyTarget::Symbol`, a hoisted part that names its declarations, or for
    /// the `DependencyTarget::RunTimeNames` of a file, one that names each part of the file that gives such names.
    first_symbol_id: u32,
    file_of_part: Vec<IndexInt>,
    /// `Hoisted` also for a part that does not run where it prints.
    effects: Vec<LoadEffect>,
    /// `dependents[dependents_start[id]..dependents_start[id + 1]]`: the parts that name a binding of part `id`.
    dependents_start: Vec<u32>,
    dependents: Vec<(u32, Names)>,
}

/// The part `export_star` gives the names `from` to the file of the names `to`.
struct CopiedNames {
    from: u32,
    to: u32,
    export_star: u32,
    is_first: bool,
}

struct ReadsScratch {
    /// Per part of the chunk that is not hoisted: the index of its run.
    position: Vec<u32>,
    visited: Vec<bool>,
    /// Per symbol: the file of the first search that came to it.
    first_file: Vec<IndexInt>,
}

impl ReadsScratch {
    fn new(reads: &LoadTimeReads) -> ReadsScratch {
        ReadsScratch {
            position: vec![u32::MAX; reads.effects.len()],
            visited: vec![false; reads.effects.len()],
            first_file: vec![u32::MAX; reads.effects.len() - reads.first_symbol_id as usize],
        }
    }
}

impl LoadTimeReads {
    fn new(c: &LinkerContext) -> LoadTimeReads {
        let all_parts = c.graph.ast.items_parts();
        let flags = c.graph.meta.items_flags();
        let css = &c.parse_graph().css_asts;
        let mut first_part_id: Vec<u32> = Vec::with_capacity(all_parts.len());
        let mut file_of_part: Vec<IndexInt> = Vec::new();
        for (file, parts) in all_parts.iter().enumerate() {
            first_part_id.push(file_of_part.len() as u32);
            file_of_part.resize(file_of_part.len() + parts.len(), file as IndexInt);
        }
        let first_symbol_id = file_of_part.len() as u32;

        let mut effects = vec![LoadEffect::Hoisted; file_of_part.len()];
        // An id, and one of its dependents.
        let mut edges: Vec<(u32, u32, Names)> = Vec::new();
        // For a `DependencyTarget` that gets an id of its own.
        let mut id_of_target: FxHashMap<(IndexInt, DependencyTarget), u32> = FxHashMap::default();
        let mut first_giver_of_names: FxHashMap<u32, u32> = FxHashMap::default();
        // The ids of the names that an `import` reads, or a `__reExport()` whose names one reads.
        let mut read_names: FxHashSet<u32> = FxHashSet::default();
        let mut copies: Vec<CopiedNames> = Vec::new();
        let exports_kind = c.graph.ast.items_exports_kind();
        let ast_flags = c.graph.ast.items_flags();
        let mut seen = FxHashSet::default();
        let mut id_of = |other: IndexInt, target: DependencyTarget| {
            *id_of_target.entry((other, target)).or_insert_with(|| {
                file_of_part.push(other);
                file_of_part.len() as u32 - 1
            })
        };
        for source_index in c.graph.reachable_files.iter() {
            let file = source_index.get() as usize;
            if !c.graph.files_live.is_set(file) || css[file].is_some() {
                continue;
            }
            let uses_own_object = match ast_flags[file].contains(AstFlags::STORES_ON_OWN_NAMESPACE)
            {
                true => parts_that_use_own_object(c, file as IndexInt),
                false => FxHashSet::default(),
            };
            for (part_index, part) in all_parts[file].as_slice().iter().enumerate() {
                if !c.graph.parts_live[file].is_set(part_index) {
                    continue;
                }
                let id = first_part_id[file] + part_index as u32;
                // A wrapped file runs when it is called, and a namespace object prints ahead of every file.
                if flags[file].wrap == Wrap::None
                    && file as u32 != Index::RUNTIME.value()
                    && part_index as u32 != NAMESPACE_EXPORT_PART_INDEX
                {
                    effects[id as usize] = LoadEffect::of(part);
                }
                // Without the namespace object, `__reExport()` is left out.
                if flags[file].wrap == Wrap::None
                    && exports_kind[file].is_esm_with_dynamic_fallback()
                    && c.graph.parts_live[file].is_set(NAMESPACE_EXPORT_PART_INDEX as usize)
                {
                    let mut stars = run_time_export_stars_of(c, file, part).peekable();
                    let object = first_part_id[file] + NAMESPACE_EXPORT_PART_INDEX;
                    if stars.peek().is_some() {
                        effects[id as usize] = LoadEffect::Evaluates;
                    }
                    let stores = effects[id as usize] == LoadEffect::Evaluates
                        && uses_own_object.contains(&(part_index as u32));
                    if stars.peek().is_some() || stores {
                        let names = id_of(file as IndexInt, DependencyTarget::RunTimeNames);
                        let is_first = *first_giver_of_names.entry(names).or_insert(id) == id;
                        let kind = if is_first {
                            Names::RunTime
                        } else {
                            Names::RunTimeUnlikely
                        };
                        edges.push((id, names, kind));
                        edges.push((names, object, Names::RunTimeUnlikely));
                        // "__reExport(exports_this, exports_other)" copies the names that `exports_other` has by then.
                        for star in stars {
                            let other = star.source_index;
                            if other.is_valid()
                                && exports_kind[other.get() as usize].is_esm_with_dynamic_fallback()
                            {
                                copies.push(CopiedNames {
                                    from: id_of(other.get(), DependencyTarget::RunTimeNames),
                                    to: names,
                                    export_star: id,
                                    is_first,
                                });
                            }
                        }
                    }
                }
                for dependency in part.dependencies.iter() {
                    let other = dependency.source_index.get();
                    let mut dependent = id;
                    if dependency.target == DependencyTarget::RunTimeNames {
                        // With an `export *`, each part of the file has the dependencies of `__reExport()`.
                        let records = c.graph.ast.items_import_records()[file].as_slice();
                        let is_import = |stmt: &bun_ast::Stmt| {
                            let record = match &stmt.data {
                                StmtData::SImport(import) => import.import_record_index,
                                StmtData::SExportFrom(export) => export.import_record_index,
                                _ => return false,
                            };
                            records[record as usize].source_index.get() == other
                        };
                        if part.stmts.slice().iter().any(is_import) {
                            let names = id_of(other, dependency.target);
                            read_names.insert(names);
                            edges.push((names, id, Names::RunTime));
                        }
                        continue;
                    }
                    if let DependencyTarget::Symbol(_) = dependency.target {
                        dependent = id_of(other, dependency.target);
                        edges.push((dependent, id, Names::Bindings));
                    }
                    let parts = c.graph.unseen_parts_of(dependency, &mut seen).iter();
                    let first_id = first_part_id[other as usize];
                    edges.extend(parts.map(|it| (first_id + it, dependent, Names::Bindings)));
                }
            }
        }
        effects.resize(file_of_part.len(), LoadEffect::Hoisted);
        let is_read = |copy: &CopiedNames, read_names: &FxHashSet<u32>| {
            copy.is_first && read_names.contains(&copy.to)
        };
        while (copies.iter()).any(|copy| is_read(copy, &read_names) && read_names.insert(copy.from))
        {
        }
        edges.extend(copies.iter().map(|copy| {
            let is_likely = is_read(copy, &read_names);
            let names = if is_likely {
                Names::RunTime
            } else {
                Names::RunTimeUnlikely
            };
            (copy.from, copy.export_star, names)
        }));

        let mut dependents_start: Vec<u32> = vec![0; file_of_part.len() + 2];
        for &(id, _, _) in &edges {
            dependents_start[id as usize + 2] += 1;
        }
        for i in 2..dependents_start.len() {
            dependents_start[i] += dependents_start[i - 1];
        }
        let mut dependents = vec![(0, Names::Bindings); edges.len()];
        for (id, dependent, names) in edges {
            dependents[dependents_start[id as usize + 1] as usize] = (dependent, names);
            dependents_start[id as usize + 1] += 1;
        }

        LoadTimeReads {
            first_part_id,
            first_symbol_id,
            file_of_part,
            effects,
            dependents_start,
            dependents,
        }
    }

    /// Calls `each` with the index of the run and the id of each part of `runs` that is not hoisted, last run first.
    fn for_each_part_backward(
        &self,
        c: &LinkerContext,
        runs: &[PartRun],
        mut each: impl FnMut(u32, u32) -> bool,
    ) -> bool {
        for (run_index, run) in runs.iter().enumerate().rev() {
            let parts_len = c.graph.ast.items_parts()[run.source_index as usize].len() as u32;
            for part_index in run.begin..run.end.min(parts_len) {
                let id = self.first_part_id[run.source_index as usize] + part_index;
                if self.effects[id as usize] != LoadEffect::Hoisted && each(run_index as u32, id) {
                    return true;
                }
            }
        }
        false
    }

    fn dependents_of(&self, id: u32) -> &[(u32, Names)] {
        let (start, end) = (
            self.dependents_start[id as usize] as usize,
            self.dependents_start[id as usize + 1] as usize,
        );
        &self.dependents[start..end]
    }

    /// Some part of `runs` that evaluates code names, itself or through the functions that it names, a binding that a
    /// later part of another file of `runs` gives its value.
    fn is_broken_by(
        &self,
        c: &LinkerContext,
        runs: &[PartRun],
        of: ReadsOf,
        ReadsScratch {
            position,
            visited,
            first_file,
        }: &mut ReadsScratch,
    ) -> bool {
        self.for_each_part_backward(c, runs, |run_index, id| {
            position[id as usize] = run_index;
            false
        });
        // Last run first: the first search that comes to a function is the one from the latest binding that it leads to.
        // `import` statements are hoisted, so a file that a part can name does not print between two parts of its file.
        let mut queue: Vec<u32> = Vec::new();
        let is_broken = self.for_each_part_backward(c, runs, |run_index, written| {
            let file = self.file_of_part[written as usize];
            queue.push(written);
            while let Some(id) = queue.pop() {
                for &(dependent, names) in self.dependents_of(id) {
                    if !names.count_for(of, id == written) {
                        continue;
                    }
                    if self.effects[dependent as usize] == LoadEffect::Evaluates {
                        if position[dependent as usize] < run_index
                            && self.file_of_part[dependent as usize] != file
                        {
                            return true;
                        }
                    } else if !visited[dependent as usize] {
                        // A search passes over the readers in its own file, so a symbol takes one from a second file.
                        if let Some(symbol) = dependent.checked_sub(self.first_symbol_id) {
                            let first = core::mem::replace(&mut first_file[symbol as usize], file);
                            if first == file {
                                continue;
                            }
                            visited[dependent as usize] = first != u32::MAX;
                        } else {
                            visited[dependent as usize] = true;
                        }
                        queue.push(dependent);
                    }
                }
            }
            false
        });
        self.for_each_part_backward(c, runs, |_, id| {
            position[id as usize] = u32::MAX;
            false
        });
        visited.fill(false);
        first_file.fill(u32::MAX);
        is_broken
    }
}

/// The records of the `export *` statements that print as `__reExport(...)`.
fn run_time_export_stars_of<'f>(
    c: &'f LinkerContext,
    file: usize,
    part: &'f bun_ast::Part,
) -> impl Iterator<Item = &'f ImportRecord<'f>> {
    let records = c.graph.ast.items_import_records()[file].as_slice();
    (part.stmts.slice().iter()).filter_map(move |stmt| match &stmt.data {
        StmtData::SExportStar(star) => Some(&records[star.import_record_index as usize])
            .filter(|it| (it.flags).contains(ImportRecordFlags::CALLS_RUNTIME_RE_EXPORT_FN)),
        _ => None,
    })
}

/// The parts of an ES module that name its `exports`, themselves or through the functions of the file that they name.
fn parts_that_use_own_object(c: &LinkerContext, file: IndexInt) -> FxHashSet<u32> {
    let parts = c.graph.ast.items_parts()[file as usize].as_slice();
    let mut users: FxHashSet<u32> = FxHashSet::default();
    loop {
        let before = users.len();
        for (part_index, part) in (0u32..).zip(parts).skip(1) {
            let leads_to_object = |&other: &u32| {
                other == NAMESPACE_EXPORT_PART_INDEX
                    || users.contains(&other)
                        && LoadEffect::of(&parts[other as usize]) != LoadEffect::Evaluates
            };
            let is_user = !users.contains(&part_index)
                && (part.dependencies.iter())
                    .filter(|it| it.source_index.get() == file)
                    .any(|it| match it.target {
                        DependencyTarget::Part(other) => leads_to_object(&other),
                        DependencyTarget::Symbol(symbol) => {
                            let symbol = Ref::new(symbol, file, RefTag::Symbol);
                            (c.graph.top_level_symbol_to_parts(file, symbol).iter())
                                .any(leads_to_object)
                        }
                        DependencyTarget::RunTimeNames => false,
                    });
            if is_user {
                users.insert(part_index);
            }
        }
        if users.len() == before {
            return users;
        }
    }
}

/// What happens where a part prints.
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub(crate) enum LoadEffect {
    /// Nothing: function declarations, imports, re-exports.
    Hoisted,
    /// A binding gets a value that evaluates nothing (`Expr::can_be_moved`): a function, a literal.
    Assigns,
    Evaluates,
}

impl LoadEffect {
    pub(crate) fn of(part: &bun_ast::Part) -> LoadEffect {
        let of_moved = |can_be_moved: bool| {
            if can_be_moved {
                LoadEffect::Assigns
            } else {
                LoadEffect::Evaluates
            }
        };
        let effects = part.stmts.slice().iter().map(|stmt| match &stmt.data {
            StmtData::SImport(_)
            | StmtData::SExportStar(_)
            | StmtData::SExportFrom(_)
            | StmtData::SExportClause(_)
            | StmtData::SFunction(_)
            | StmtData::SComment(_)
            | StmtData::SDirective(_)
            | StmtData::STypeScript(_)
            | StmtData::SEmpty(_) => LoadEffect::Hoisted,
            StmtData::SExportDefault(default) => match &default.value {
                StmtOrExpr::Stmt(stmt) if matches!(stmt.data, StmtData::SFunction(_)) => {
                    LoadEffect::Hoisted
                }
                _ => of_moved(default.can_be_moved()),
            },
            StmtData::SClass(class) => of_moved(class.class.can_be_moved()),
            StmtData::SLocal(local) => of_moved(
                local
                    .decls
                    .slice()
                    .iter()
                    .all(|decl| decl.value.is_none_or(|value| value.can_be_moved())),
            ),
            _ => LoadEffect::Evaluates,
        });
        effects.max().unwrap_or(LoadEffect::Hoisted)
    }
}

#[derive(Clone, Copy)]
enum Edge {
    /// `file` runs here, under the same load.
    Import(IndexInt),
    /// A split `require()` in a part that runs at load: the chunk of `file` runs here.
    LoadNow(IndexInt),
    /// An `import()`, or a split `require()` in a part that only declares.
    LoadLater(IndexInt),
}

#[derive(Clone, Copy)]
struct FileEdge {
    part_index: u32,
    requires_run: bool,
    edge: Edge,
}

pub(crate) struct FileEdges {
    edges_start: Vec<u32>,
    edges: Vec<FileEdge>,
    imports_start: Vec<u32>,
    imports: Vec<(IndexInt, bool)>,
}

impl FileEdges {
    fn new(c: &LinkerContext) -> FileEdges {
        let all_parts = c.graph.ast.items_parts();
        let mut all = FileEdges {
            edges_start: Vec::with_capacity(all_parts.len() + 1),
            edges: Vec::new(),
            imports_start: Vec::with_capacity(all_parts.len() + 1),
            imports: Vec::new(),
        };
        for (file, parts) in all_parts.iter().enumerate() {
            all.edges_start.push(all.edges.len() as u32);
            let edges = &mut all.edges;
            for_each_edge(
                c,
                file as IndexInt,
                true,
                |part_index, requires_run, edge| {
                    edges.push(FileEdge {
                        part_index,
                        requires_run,
                        edge,
                    });
                },
            );
            all.imports_start.push(all.imports.len() as u32);
            let records = c.graph.ast.items_import_records()[file].as_slice();
            let is_file_live = c.graph.files_live.is_set(file);
            for (part_index, part) in parts.as_slice().iter().enumerate() {
                for &record_id in part.import_record_indices.slice() {
                    let record: &ImportRecord = &records[record_id as usize];
                    let requires_run = record.kind != ImportKind::Stmt;
                    if record.source_index.is_valid()
                        && (!requires_run
                            || is_file_live && c.graph.parts_live[file].is_set(part_index))
                        // Don't follow import() dependencies
                        && !c.is_external_dynamic_import(record, file as IndexInt)
                    {
                        all.imports.push((record.source_index.get(), requires_run));
                    }
                }
            }
        }
        all.edges_start.push(all.edges.len() as u32);
        all.imports_start.push(all.imports.len() as u32);
        all
    }

    #[inline]
    fn for_each(&self, source_index: IndexInt, runs: bool, mut each: impl FnMut(u32, Edge)) {
        for file_edge in self.edges_of(source_index) {
            if runs || !file_edge.requires_run {
                each(file_edge.part_index, file_edge.edge);
            }
        }
    }

    fn edges_of(&self, source_index: IndexInt) -> &[FileEdge] {
        let file = source_index as usize;
        let (start, end) = (self.edges_start[file], self.edges_start[file + 1]);
        &self.edges[start as usize..end as usize]
    }

    #[inline]
    fn for_each_import(&self, source_index: IndexInt, runs: bool, mut each: impl FnMut(IndexInt)) {
        let file = source_index as usize;
        let (start, end) = (self.imports_start[file], self.imports_start[file + 1]);
        for &(other, requires_run) in &self.imports[start as usize..end as usize] {
            if runs || !requires_run {
                each(other);
            }
        }
    }
}

/// A file runs where it is imported, not where its bindings are used: `part.dependencies` does not order what runs.
fn for_each_edge(
    c: &LinkerContext,
    source_index: IndexInt,
    runs: bool,
    mut each: impl FnMut(u32, bool, Edge),
) {
    let records = c.graph.ast.items_import_records()[source_index as usize].as_slice();
    let css = &c.parse_graph().css_asts;
    let is_page = c.parse_graph().input_files.items_loader()[source_index as usize] == Loader::Html;
    let calls_wrapper = || {
        records
            .iter()
            .any(|script| c.wrapped_script(script).is_some())
    };
    if is_page && !calls_wrapper() {
        // The parts of a page print nothing but the calls; every record but a stylesheet counts.
        for record in records {
            if record.source_index.is_valid() && css[record.source_index.get() as usize].is_none() {
                each(0, false, Edge::Import(record.source_index.get()));
            }
        }
        return;
    }

    let walk = PartsToWalk::new(c, source_index, runs);
    // The namespace export part (index 0) counts last: what it names goes after what the `import` statements import.
    const _: () = assert!(bun_ast::NAMESPACE_EXPORT_PART_INDEX == 0);
    for part_index in walk.order() {
        let (part, is_live) = walk.part_at(part_index);
        let part_index = part_index as u32;
        for &record_id in part.import_record_indices.slice() {
            let record: &ImportRecord = &records[record_id as usize];
            // Every record of a page counts, except for a stylesheet.
            let is_statement = record.kind == ImportKind::Stmt || is_page;
            if !record.source_index.is_valid()
                || !(is_statement || is_live)
                || (is_page && css[record.source_index.get() as usize].is_some())
            {
                continue;
            }
            each(
                part_index,
                !is_statement,
                edge_of_record(c, source_index, part, record),
            );
        }
    }
}

struct PartsToWalk<'a> {
    parts: &'a [bun_ast::Part],
    parts_live: &'a AutoBitSet,
    runs: bool,
}

impl<'a> PartsToWalk<'a> {
    fn new(c: &'a LinkerContext, source_index: IndexInt, runs: bool) -> PartsToWalk<'a> {
        let file = source_index as usize;
        PartsToWalk {
            parts: c.graph.ast.items_parts()[file].as_slice(),
            parts_live: &c.graph.parts_live[file],
            runs: runs && c.graph.files_live.is_set(file),
        }
    }

    fn order(&self) -> core::ops::RangeInclusive<usize> {
        1..=self.parts.len()
    }

    fn part_at(&self, place: usize) -> (&'a bun_ast::Part, bool) {
        let index = place % self.parts.len();
        (
            &self.parts[index],
            self.runs && self.parts_live.is_set(index),
        )
    }
}

fn edge_of_record(
    c: &LinkerContext,
    source_index: IndexInt,
    part: &bun_ast::Part,
    record: &ImportRecord,
) -> Edge {
    let other = record.source_index.get();
    if !c.is_external_dynamic_import(record, source_index) {
        Edge::Import(other)
    } else if record.kind == ImportKind::Require && !part_has_no_side_effects(part) {
        Edge::LoadNow(other)
    } else {
        Edge::LoadLater(other)
    }
}

#[derive(Clone, Copy)]
enum LoadFrame {
    /// `loader`: the entry point whose load reaches the file.
    Enter {
        source_index: IndexInt,
        loader: u32,
    },
    /// A split `require()` that runs at load: the entry point loads here.
    Load(u32),
    Later(u32),
}

/// Per entry point id: when it loads. The user's first, then the on-demand ones as evaluation meets them, then the rest.
fn load_rank(c: &LinkerContext, edges: &FileEdges, entry_id_of_file: &[u32]) -> Vec<u32> {
    const QUEUED: u32 = u32::MAX - 1;
    let files_len = c.graph.files.len();
    let entry_points = c.graph.entry_points.items_source_index();
    let entry_point_kinds = c.graph.files.items_entry_point_kind();
    let entry_bits = c.graph.files.items_entry_bits();

    // The load of an entry point that loads the file evaluated it.
    let mut visited = bun_core::handle_oom(AutoBitSet::init_empty(files_len));
    // Per file: 1 + the entry point of the last load that went through it and does not load it.
    let mut passed: Vec<u32> = vec![0; files_len];
    let mut rank: Vec<u32> = vec![u32::MAX; entry_points.len()];
    let mut next_rank = 0;
    let mut stack: Vec<LoadFrame> = Vec::new();
    let mut pending: Vec<u32> = (0..entry_points.len() as u32)
        .filter(|&entry_id| {
            entry_point_kinds[entry_points[entry_id as usize] as usize]
                != EntryPoint::Kind::DynamicImport
        })
        .collect();
    let (mut next, mut unmet) = (0, 0);
    loop {
        let entry_id = if let Some(&entry_id) = pending.get(next) {
            next += 1;
            entry_id
        } else {
            while unmet < entry_points.len() && rank[unmet] < QUEUED {
                unmet += 1;
            }
            if unmet == entry_points.len() {
                break;
            }
            unmet as u32
        };
        if rank[entry_id as usize] < QUEUED {
            continue;
        }
        stack.push(LoadFrame::Load(entry_id));
        while let Some(frame) = stack.pop() {
            let (source_index, loader) = match frame {
                LoadFrame::Load(entry_id) => {
                    if rank[entry_id as usize] >= QUEUED {
                        rank[entry_id as usize] = next_rank;
                        next_rank += 1;
                    }
                    (entry_points[entry_id as usize], entry_id)
                }
                LoadFrame::Later(entry_id) => {
                    if rank[entry_id as usize] == u32::MAX {
                        rank[entry_id as usize] = QUEUED;
                        pending.push(entry_id);
                    }
                    continue;
                }
                LoadFrame::Enter {
                    source_index,
                    loader,
                } => (source_index, loader),
            };
            if source_index == Index::RUNTIME.value() || visited.is_set(source_index as usize) {
                continue;
            }
            // A load evaluates the files that its entry point loads. It goes through the others.
            let evaluates = c.graph.files_live.is_set(source_index as usize)
                && entry_bits[source_index as usize].is_set(loader as usize);
            if evaluates {
                visited.set(source_index as usize);
            } else if core::mem::replace(&mut passed[source_index as usize], loader + 1)
                == loader + 1
            {
                continue;
            }

            let mark = stack.len();
            edges.for_each(source_index, evaluates, |_, edge| {
                stack.push(match edge {
                    Edge::Import(source_index) => LoadFrame::Enter {
                        source_index,
                        loader,
                    },
                    Edge::LoadNow(other) => LoadFrame::Load(entry_id_of_file[other as usize]),
                    Edge::LoadLater(other) => LoadFrame::Later(entry_id_of_file[other as usize]),
                });
            });
            stack[mark..].reverse();
        }
    }
    rank
}

#[derive(Clone, Copy)]
enum WalkFrame {
    /// `loader`: the entry point whose load runs the file. A split `require()` that runs at load changes it.
    Enter { source_index: IndexInt, loader: u32 },
    /// The walk is past what `run` waits for: `run` goes at the end of `owned[slot].runs`.
    Place { run: PartRun, slot: u32 },
}

struct OwnedChunk {
    chunk_index: u32,
    /// The runs placed so far.
    runs: Vec<PartRun>,
    /// The walk came back to a file of the chunk that it had not left.
    has_cycle: bool,
}

/// One walk from an entry point. It lays out the chunks that the entry point owns.
struct EntryWalk {
    entry_id: u32,
    owned: Vec<OwnedChunk>,
    /// With code splitting: the files placed, in the order the walk entered them.
    entered: Vec<IndexInt>,
    /// With code splitting: how many files of `owned` the walk has not left, without the runtime. It stops at 0.
    unplaced: u32,
}

impl EntryWalk {
    fn new(entry_id: u32) -> EntryWalk {
        EntryWalk {
            entry_id,
            owned: Vec::new(),
            entered: Vec::new(),
            unplaced: 0,
        }
    }

    fn own(&mut self, plan: &WalkPlan, chunk_index: u32) {
        self.unplaced += plan.files_to_place[chunk_index as usize];
        self.owned.push(OwnedChunk {
            chunk_index,
            runs: Vec::new(),
            has_cycle: false,
        });
    }

    fn run(
        &mut self,
        c: &LinkerContext,
        plan: &WalkPlan,
        chunks: &[Chunk],
        mut trial: Option<&mut Trial>,
    ) {
        let mut seen = bun_core::handle_oom(AutoBitSet::init_empty(c.graph.files.len()));
        let mut left = bun_core::handle_oom(AutoBitSet::init_empty(c.graph.files.len()));
        let mut stack: Vec<WalkFrame> = Vec::new();
        let root = c.graph.entry_points.items_source_index()[self.entry_id as usize];
        self.walk(
            c,
            plan,
            &mut seen,
            &mut left,
            &mut stack,
            trial.as_deref_mut(),
            root,
        );

        // Chunk folding can move a file into a chunk whose entry points do not import it. It goes last there.
        let runtime = Index::RUNTIME.value();
        for slot in 0..self.owned.len() {
            if c.graph.code_splitting && self.unplaced == 0 {
                break;
            }
            let chunk = &chunks[self.owned[slot].chunk_index as usize];
            for &source_index in chunk.files_with_parts_in_chunk.keys() {
                if trial.as_ref().is_some_and(|trial| trial.is_broken) {
                    return;
                }
                if source_index != runtime && !seen.is_set(source_index as usize) {
                    self.walk(
                        c,
                        plan,
                        &mut seen,
                        &mut left,
                        &mut stack,
                        trial.as_deref_mut(),
                        source_index,
                    );
                }
            }
        }
    }

    /// Depth first along every `import` statement, also through dropped files; places the files of the owned chunks.
    fn walk(
        &mut self,
        c: &LinkerContext,
        plan: &WalkPlan,
        seen: &mut AutoBitSet,
        left: &mut AutoBitSet,
        stack: &mut Vec<WalkFrame>,
        mut trial: Option<&mut Trial>,
        root: IndexInt,
    ) {
        let entry_id = self.entry_id;
        let chunk_on_trial = trial.as_ref().map(|trial| trial.read_order.chunk_index);
        let files_live = &c.graph.files_live;
        let entry_bits = c.graph.files.items_entry_bits();
        let flags = c.graph.meta.items_flags();
        let loads = |source_index: IndexInt, loader: u32| {
            files_live.is_set(source_index as usize)
                && entry_bits[source_index as usize].is_set(loader as usize)
        };
        // The slot of the owned chunk that holds the file.
        let slot_of = |source_index: IndexInt| -> Option<u32> {
            if !c.graph.code_splitting {
                return loads(source_index, entry_id).then_some(0);
            }
            if !files_live.is_set(source_index as usize) {
                return None;
            }
            let chunk_index = plan.chunk_of_file[source_index as usize];
            if let Some(chunk_on_trial) = chunk_on_trial {
                return (chunk_index == chunk_on_trial).then_some(0);
            }
            (chunk_index != u32::MAX && plan.owner_of_chunk[chunk_index as usize] == entry_id)
                .then(|| plan.slot_of_chunk[chunk_index as usize])
        };

        debug_assert!(stack.is_empty());
        stack.push(WalkFrame::Enter {
            source_index: root,
            loader: entry_id,
        });
        while let Some(frame) = stack.pop() {
            let (source_index, loader) = match frame {
                WalkFrame::Place { run, slot } => {
                    if let Some(trial) = &mut trial {
                        trial.place(run);
                        if trial.is_broken {
                            stack.clear();
                            return;
                        }
                    }
                    self.owned[slot as usize].runs.push(run);
                    if run.end == u32::MAX {
                        left.set(run.source_index as usize);
                        // `import("bun:wrap")` makes the runtime the root of a walk.
                        if c.graph.code_splitting && run.source_index != Index::RUNTIME.value() {
                            self.unplaced -= 1;
                            if self.unplaced == 0 {
                                stack.clear();
                            }
                        }
                    }
                    continue;
                }
                WalkFrame::Enter {
                    source_index,
                    loader,
                } => (source_index, loader),
            };
            if seen.is_set(source_index as usize) {
                continue;
            }
            seen.set(source_index as usize);

            // The walk places a file of a chunk it owns. It goes through the others.
            let slot = slot_of(source_index);
            if slot.is_some() && c.graph.code_splitting {
                self.entered.push(source_index);
            }
            // The parts of a file run when the walk places it, or when its loader loads it into another chunk.
            let runs = slot.is_some() || loads(source_index, loader);
            // Wrapped files can't be split because they are all inside the wrapper
            let splits = slot.is_some() && flags[source_index as usize].wrap == Wrap::None;
            let mut begin = 0;
            let mark = stack.len();

            let owned = &mut self.owned;
            // The parts ahead of the one that imports `other` print before `other` does.
            let mut import = |part_index: u32, other: IndexInt, loader: u32| {
                if other == Index::RUNTIME.value() {
                    return;
                }
                if seen.is_set(other as usize) {
                    if !left.is_set(other as usize)
                        && let Some(slot) = slot_of(other)
                    {
                        owned[slot as usize].has_cycle = true;
                    }
                    return;
                }
                if let Some(slot) = slot
                    && splits
                    && part_index > begin
                {
                    stack.push(WalkFrame::Place {
                        run: PartRun {
                            source_index,
                            begin,
                            end: part_index,
                        },
                        slot,
                    });
                    begin = part_index;
                }
                stack.push(WalkFrame::Enter {
                    source_index: other,
                    loader,
                });
            };

            let mut lead = |part_index: u32, edge: Edge| match edge {
                Edge::Import(other) => import(part_index, other, loader),
                Edge::LoadNow(other) => {
                    import(part_index, other, plan.entry_id_of_file[other as usize])
                }
                Edge::LoadLater(_) => {}
            };
            match &plan.edges {
                Some(edges) => edges.for_each(source_index, runs, lead),
                None => for_each_edge(c, source_index, runs, |part_index, _, edge| {
                    lead(part_index, edge)
                }),
            }
            if let Some(slot) = slot {
                stack.push(WalkFrame::Place {
                    run: PartRun {
                        source_index,
                        begin,
                        end: u32::MAX,
                    },
                    slot,
                });
            }
            stack[mark..].reverse();
        }
    }
}

struct ChunkLayout<'a, 'ctx> {
    c: &'a LinkerContext<'a, 'ctx>,
    files: Vec<IndexInt>,
    part_ranges: Vec<PartRange>,
    parts_prefix: Vec<PartRange>,
    /// A namespace object exists before any file runs: these print ahead of `part_ranges`.
    namespace_objects: Vec<PartRange>,
    chunk_index: u32,
}

impl ChunkLayout<'_, '_> {
    fn append_or_extend_range(
        &mut self,
        in_prefix: bool,
        source_index: IndexInt,
        part_index: IndexInt,
    ) {
        let parts = self.c.graph.ast.items_parts()[source_index as usize].as_slice();
        let part_start = |part_index: IndexInt| -> i32 {
            match parts[part_index as usize].stmts.slice().first() {
                Some(stmt) => stmt.loc.start,
                None => 0,
            }
        };
        let max = RANGE_SOURCE_BYTES_MAX;
        let ranges = if in_prefix {
            &mut self.parts_prefix
        } else {
            &mut self.part_ranges
        };
        if let Some(last_range) = ranges.last_mut() {
            if last_range.source_index.get() == source_index
                && last_range.part_index_end == part_index
                && part_start(part_index) - part_start(last_range.part_index_begin) < max
            {
                last_range.part_index_end += 1;
                return;
            }
        }

        ranges.push(PartRange {
            source_index: Index::init(source_index),
            part_index_begin: part_index,
            part_index_end: part_index + 1,
        });
    }

    fn place(&mut self, run: PartRun) {
        let source_index = run.source_index;
        let parts = self.c.graph.ast.items_parts()[source_index as usize].as_slice();
        let leaves = run.end == u32::MAX;
        // Wrapped files can't be split because they are all inside the wrapper
        let can_be_split =
            self.c.graph.meta.items_flags()[source_index as usize].wrap == Wrap::None;
        if can_be_split {
            let parts_live = &self.c.graph.parts_live[source_index as usize];
            let end = if leaves { parts.len() as u32 } else { run.end };
            for part_index in run.begin..end {
                let is_namespace_export = part_index == bun_ast::NAMESPACE_EXPORT_PART_INDEX;
                if parts_live.is_set(part_index as usize)
                    && (is_namespace_export
                        || self
                            .c
                            .should_include_part(source_index, &parts[part_index as usize]))
                {
                    let is_runtime = source_index == Index::RUNTIME.value();
                    // The part is empty in the dev server format, which takes one range per file.
                    if is_namespace_export
                        && !is_runtime
                        && !parts[part_index as usize].stmts.slice().is_empty()
                    {
                        self.namespace_objects.push(PartRange {
                            source_index: Index::init(source_index),
                            part_index_begin: part_index,
                            part_index_end: part_index + 1,
                        });
                    } else {
                        self.append_or_extend_range(
                            is_runtime && !is_namespace_export,
                            source_index,
                            part_index,
                        );
                    }
                }
            }
        }
        if !leaves {
            return;
        }

        if self.c.graph.is_scb_bitset.bit_length() > 0
            && self.c.graph.is_scb_bitset.is_set(source_index as usize)
        {
            // Without code splitting several chunks may contain this file: the highest index wins.
            self.c.graph.files.items_entry_point_chunk_index()[source_index as usize]
                .fetch_max(self.chunk_index, Ordering::Relaxed);
        }

        self.files.push(source_index);

        // CommonJS files are all-or-nothing so all parts must be contiguous
        if !can_be_split {
            self.parts_prefix.push(PartRange {
                source_index: Index::init(source_index),
                part_index_begin: 0,
                part_index_end: parts.len() as u32,
            });
        }
    }
}

/// Ranks the other chunks for this chunk's `import` statements; it does not order files.
fn reached_chunks_in_order(
    c: &LinkerContext,
    chunk: &Chunk,
    chunk_index: u32,
    chunk_of_file: &[u32],
    order: &WalkOrder,
    edges: &FileEdges,
    chunks_len: usize,
) -> Result<Vec<u32>, bun_alloc::AllocError> {
    #[derive(Copy, Clone)]
    enum Frame {
        Enter(IndexInt),
        Leave(IndexInt),
    }

    let entry_bits = chunk.entry_bits();
    let file_entry_bits = c.graph.files.items_entry_bits();

    // Start where the load enters this chunk.
    let mut roots: Vec<IndexInt> = chunk.files_with_parts_in_chunk.keys().to_vec();
    roots.sort_by_number(|&source_index| order.entered[source_index as usize]);
    let entry_point = chunk.entry_point.source_index();
    if chunk.is_entry_point() && !chunk.files_with_parts_in_chunk.contains(&entry_point) {
        roots.insert(0, entry_point);
    }

    let mut reached: Vec<u32> = Vec::new();
    let mut reached_set = AutoBitSet::init_empty(chunks_len)?;
    let mut visited = AutoBitSet::init_empty(c.graph.files.len())?;
    let mut stack: Vec<Frame> = Vec::new();

    for &root in core::iter::once(&Index::RUNTIME.value()).chain(&roots) {
        stack.push(Frame::Enter(root));
        while let Some(frame) = stack.pop() {
            let source_index = match frame {
                Frame::Leave(source_index) => {
                    // Post-order: when the unbundled program would have run this file.
                    let other = chunk_of_file[source_index as usize];
                    if other != u32::MAX
                        && other != chunk_index
                        && !reached_set.is_set(other as usize)
                    {
                        reached_set.set(other as usize);
                        reached.push(other);
                    }
                    continue;
                }
                Frame::Enter(source_index) => source_index,
            };
            if source_index == Index::INVALID.value() {
                continue;
            }
            if visited.is_set(source_index as usize) {
                continue;
            }
            visited.set(source_index as usize);

            let is_file_in_chunk = entry_bits.eql(&file_entry_bits[source_index as usize]);
            let mark = stack.len();
            edges.for_each_import(source_index, is_file_in_chunk, |other| {
                stack.push(Frame::Enter(other));
            });
            if !is_file_in_chunk {
                stack.push(Frame::Leave(source_index));
            }
            stack[mark..].reverse();
        }
    }
    Ok(reached)
}
