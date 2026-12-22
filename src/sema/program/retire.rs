use super::{FileId, Files, Module, ModuleTrees, ModuleWithTrees, TreeReaders};
use crate::check::aot::BuiltinTypeSymbols;
use crate::hir::ListBlock;
use crate::session::{ArenaBox, Session};
use crate::util::FxHashMap;
use crate::util::memory::ReplacedBlock;
use bun_threading::Guarded;
use std::cell::{Cell, RefCell};
use std::collections::VecDeque;
use std::ops::Range;
use std::ptr::NonNull;
use std::sync::atomic::Ordering::{Acquire, Relaxed, SeqCst};
use std::sync::atomic::{AtomicBool, AtomicPtr, AtomicU8, AtomicU32, AtomicU64, AtomicUsize};

const WORDS: usize = 4;
type Bit = (usize, u64);
const OUTSIDER: Bit = (0, 0);
const KEEPS_NOTHING: Bit = (1, 0);

const HERE: u8 = 0;
const LEAVING: u8 = 1;
const GONE: u8 = 2;
const KEPT: u8 = 3;

const READ_WITHOUT_REFERENCE: u32 = 1 << 31;

const NO_CELL: u32 = u32::MAX;

pub struct ModuleCell<'s> {
    pub(super) module: ArenaBox<'s, ModuleWithTrees<'s>>,
    unwatched: AtomicPtr<ModuleTrees<'s>>,
    is_ripe: AtomicBool,
    state: AtomicU8,
    awaits_commit: AtomicBool,
    component: AtomicU32,
    next_in_component: AtomicU32,
    awaited: AtomicU32,
    readers: [AtomicU64; WORDS],
    settling: Guarded<()>,
}

// SAFETY: trees are only mutated through `&mut Files`, by its `unsafe` methods, or here while nothing reads them.
unsafe impl Sync for ModuleCell<'_> {}

#[thread_local]
static TASK: Cell<Bit> = Cell::new(OUTSIDER);

#[thread_local]
static PIN: Cell<Pin> = Cell::new(Pin::NONE);

#[derive(Copy, Clone)]
struct Pin {
    began: u64,
    repins_at: u64,
}

impl Pin {
    const NONE: Pin = Pin {
        began: u64::MAX,
        repins_at: u64::MAX,
    };
}

#[cfg(debug_assertions)]
thread_local! {
    /// The files that the task on this thread visits. `None` outside of tasks.
    static VISITED: RefCell<Option<Vec<*const ModuleCell<'static>>>> = const { RefCell::new(None) };
}

thread_local! {
    static READ: RefCell<Vec<*const ModuleCell<'static>>> = const { RefCell::new(Vec::new()) };
}

struct Tasks {
    time: u64,
    running: Vec<u64>,
    taken: [u64; WORDS],
    unripe: Vec<(u64, *const ModuleCell<'static>)>,
    /// In the order of their times.
    unread: VecDeque<UnreadBlock>,
}

/// A block that only the tasks that had begun by `time` may still be reading.
struct UnreadBlock {
    time: u64,
    session: u64,
    block: Unread,
}

enum Unread {
    Allocation(NonNull<u8>),
    /// The addresses of a part of one.
    Part(Range<usize>),
}

// SAFETY: `watch_no_more` takes the cells of a program out before the program ends.
unsafe impl Send for Tasks {}

impl Tasks {
    fn pin(&self) -> Pin {
        Pin {
            began: self.time,
            repins_at: TASKS_ENDED.load(Relaxed) + self.running.len() as u64,
        }
    }
}

static TASKS: Guarded<Tasks> = Guarded::new(Tasks {
    time: 0,
    running: Vec::new(),
    taken: [0; WORDS],
    unripe: Vec::new(),
    unread: VecDeque::new(),
});

static TASKS_ENDED: AtomicU64 = AtomicU64::new(0);

static AWAITED_COMMITS: AtomicUsize = AtomicUsize::new(0);

static RELEASING_RIPE_CELLS: bun_threading::RwLock<()> = bun_threading::RwLock::new(());

impl<'s> std::ops::Deref for ModuleCell<'s> {
    type Target = Module<'s>;
    #[inline(always)]
    fn deref(&self) -> &Module<'s> {
        &self.module
    }
}

impl<'s> std::ops::DerefMut for ModuleCell<'s> {
    #[inline(always)]
    fn deref_mut(&mut self) -> &mut Module<'s> {
        &mut self.module
    }
}

impl<'s> ModuleCell<'s> {
    pub(super) fn new(module: ArenaBox<'s, ModuleWithTrees<'s>>) -> ModuleCell<'s> {
        ModuleCell {
            unwatched: AtomicPtr::new(module.trees.get()),
            module,
            is_ripe: AtomicBool::new(false),
            state: AtomicU8::new(HERE),
            awaits_commit: AtomicBool::new(false),
            component: AtomicU32::new(NO_CELL),
            next_in_component: AtomicU32::new(NO_CELL),
            awaited: AtomicU32::new(0),
            readers: [const { AtomicU64::new(0) }; WORDS],
            settling: Guarded::new(()),
        }
    }

    #[inline(always)]
    pub(crate) fn trees(&self) -> &ModuleTrees<'s> {
        #[cfg(debug_assertions)]
        self.assert_is_visited_if_leaf();
        match self.unwatched_trees() {
            Some(trees) => trees,
            None => self.read_watched(),
        }
    }

    #[cfg(debug_assertions)]
    fn assert_is_visited_if_leaf(&self) {
        let is_visited = || {
            VISITED.with_borrow(|visited| {
                let visited = visited.as_ref();
                visited.is_none_or(|visited| visited.contains(&self.erased()))
            })
        };
        assert!(
            !self.is_leaf() || TASK.get() == KEEPS_NOTHING || is_visited(),
            "a task reads the trees of {}, which it doesn't visit: see `Files::refer_to_files_beside_imports`",
            bstr::BStr::new(self.file_name())
        );
    }

    #[inline(always)]
    pub(crate) fn unwatched_trees(&self) -> Option<&ModuleTrees<'s>> {
        let trees = self.unwatched.load(Acquire);
        // SAFETY: it points into `module`, or to a copy that never changes. `let_go` writes only while it is null, the `unsafe` methods of `Files` only while nothing reads.
        unsafe { trees.as_ref() }
    }

    pub(super) fn read_from_now_on(&self, copy: &'s ModuleTrees<'s>) {
        (self.unwatched).store(std::ptr::from_ref(copy).cast_mut(), SeqCst);
    }

    pub(super) fn trees_mut(&mut self) -> &mut ModuleTrees<'s> {
        debug_assert_ne!(*self.state.get_mut(), GONE);
        self.module.trees.get_mut()
    }

    fn erased(&self) -> *const ModuleCell<'static> {
        std::ptr::from_ref(self).cast()
    }

    fn stop_awaiting_commit(&self) -> bool {
        let did = self.awaits_commit.swap(false, SeqCst);
        if did {
            AWAITED_COMMITS.fetch_sub(1, SeqCst);
        }
        did
    }

    fn decrement_awaited(&self) -> bool {
        self.awaited.fetch_sub(1, SeqCst) == 1
    }

    fn begin_watch(&self) {
        let _settling = self.settling.lock();
        if self.state.load(Relaxed) != HERE {
            return;
        }
        self.unwatched.store(std::ptr::null_mut(), SeqCst);
        let mut tasks = TASKS.lock();
        let time = tasks.time;
        tasks.time += 1;
        tasks.unripe.push((time, self.erased()));
    }

    fn end_watch(&self) {
        // A file that isn't watched may be read through a copy (`read_from_now_on`).
        let (watched, trees) = (std::ptr::null_mut(), self.module.trees.get());
        let _ = (self.unwatched).compare_exchange(watched, trees, SeqCst, SeqCst);
    }

    #[cold]
    #[inline(never)]
    extern "rust-cold" fn read_watched(&self) -> &ModuleTrees<'s> {
        self.begin_reading();
        // SAFETY: as in `trees`.
        unsafe { &*self.module.trees.get() }
    }

    fn begin_reading(&self) {
        let (word, bit) = TASK.get();
        if (word, bit) == KEEPS_NOTHING {
            return;
        }
        if (word, bit) == OUTSIDER {
            self.keep_for_reader();
            return;
        }
        if self.readers[word].load(Relaxed) & bit != 0 {
            return;
        }
        self.readers[word].fetch_or(bit, SeqCst);
        READ.with_borrow_mut(|read| read.push(self.erased()));
        if matches!(self.state.load(SeqCst), LEAVING | GONE) {
            let is_gone = {
                let _settling = self.settling.lock();
                self.state.load(Relaxed) == GONE
            };
            if is_gone {
                self.stop_reader_of_freed_trees();
            }
        }
    }

    #[cold]
    #[inline(never)]
    fn stop_reader_of_freed_trees(&self) -> ! {
        panic!(
            "the trees of {} are read after they were freed",
            bstr::BStr::new(self.file_name())
        );
    }

    fn keep_what_is_here(&self) -> bool {
        let _settling = self.settling.lock();
        let is_here = self.state.load(Relaxed) != GONE;
        if is_here {
            self.state.store(KEPT, SeqCst);
            self.end_watch();
        }
        is_here
    }

    fn keep_for_reader(&self) {
        if self.state.load(SeqCst) == KEPT {
            return;
        }
        if !self.keep_what_is_here() {
            self.stop_reader_of_freed_trees();
        }
    }

    fn let_go(&self) {
        let _settling = self.settling.lock();
        if self.state.load(Relaxed) != HERE {
            return;
        }
        self.state.store(LEAVING, SeqCst);
        if self.readers.iter().any(|word| word.load(SeqCst) != 0) {
            self.state.store(HERE, SeqCst);
            return;
        }
        // SAFETY: no task has a reference, and one that wants one from now on waits for the lock.
        let trees = unsafe { &mut *self.module.trees.get() };
        let mut blocks = trees.list_blocks();
        if blocks.iter_mut().all(|block| block.bytes().is_empty()) {
            self.state.store(KEPT, SeqCst);
            self.end_watch();
            return;
        }
        if cfg!(debug_assertions) {
            for block in blocks {
                block.bytes().fill(0xA5);
            }
        }
        trees.hir.free_long_lists();
        trees.bound.free_long_lists();
        self.state.store(GONE, SeqCst);
    }

    fn is_read_without_reference(&self) -> bool {
        self.tree_readers == TreeReaders::EveryTask
            || !self.is_closed()
            || self.imports_from_unresolved_reexports
            // Not `facts.has_export_stars`, which stays set after `free_tree`.
            || !self.trees().bound.export_stars.is_empty()
            || BuiltinTypeSymbols::can_list_declarations_of(&self.trees().hir)
    }
}

impl<'s> ModuleTrees<'s> {
    fn list_blocks(&mut self) -> [&mut ListBlock<'s>; 2] {
        [&mut self.hir.lazy.block, &mut self.bound.block]
    }
}

fn number_components(starts: &[u32], targets: &[u32]) -> (Vec<u32>, usize) {
    const NONE: u32 = u32::MAX;
    let count = starts.len() - 1;
    let (mut found_at, mut leads_back_to) = (vec![NONE; count], vec![0u32; count]);
    let mut component_of = vec![NONE; count];
    let mut open: Vec<u32> = Vec::new();
    let mut path: Vec<(u32, u32)> = Vec::new();
    let (mut found, mut components) = (0u32, 0u32);
    for root in 0..count {
        if found_at[root] != NONE {
            continue;
        }
        path.push((root as u32, starts[root]));
        while let Some(top) = path.last_mut() {
            let (file, next) = (top.0 as usize, top.1);
            if found_at[file] == NONE {
                (found_at[file], leads_back_to[file]) = (found, found);
                found += 1;
                open.push(file as u32);
            }
            if next < starts[file + 1] {
                top.1 += 1;
                let target = targets[next as usize] as usize;
                if found_at[target] == NONE {
                    path.push((target as u32, starts[target]));
                } else if component_of[target] == NONE {
                    leads_back_to[file] = leads_back_to[file].min(found_at[target]);
                }
                continue;
            }
            path.pop();
            if let Some(&(parent, _)) = path.last() {
                let parent = parent as usize;
                leads_back_to[parent] = leads_back_to[parent].min(leads_back_to[file]);
            }
            if leads_back_to[file] == found_at[file] {
                while let Some(member) = open.pop() {
                    component_of[member as usize] = components;
                    if member as usize == file {
                        break;
                    }
                }
                components += 1;
            }
        }
    }
    (component_of, components as usize)
}

impl Files<'_> {
    fn for_each_file_referred_to(&self, file: usize, each: &mut dyn FnMut(u32)) {
        let module: &Module<'_> = &self.modules[file];
        let targets = module.edges.iter().chain(module.imports.values());
        let beside_imports = (self.files_referred_to_beside_imports.get())
            .and_then(|referred_to| referred_to.get(&FileId(file as u32)));
        let targets = targets.chain(module.code_edges);
        for target in targets.chain(beside_imports.into_iter().flatten()) {
            each(target.0);
        }
    }

    /// `referred_to`: for each file, the files whose trees its task reads although it doesn't import them. They keep
    /// their trees until that task has ended. Call it before the tasks begin.
    pub fn refer_to_files_beside_imports(&self, referred_to: FxHashMap<FileId, Vec<FileId>>) {
        for file in referred_to.values().flatten() {
            let module: &Module<'_> = &self.modules[file.idx()];
            module.is_referred_to_beside_imports.store(true, Relaxed);
        }
        let _ = self.files_referred_to_beside_imports.set(referred_to);
    }

    fn begin_watch_of(&self, file: u32) {
        if file != 0 {
            self.modules[file as usize].begin_watch();
        }
    }

    pub fn let_trees_go_behind(&self, files: &[FileId]) {
        let count = self.modules.len();
        let mut starts: Vec<u32> = Vec::with_capacity(count + 1);
        let mut targets: Vec<u32> = Vec::new();
        for file in 0..count {
            starts.push(targets.len() as u32);
            self.for_each_file_referred_to(file, &mut |target| targets.push(target));
        }
        starts.push(targets.len() as u32);
        let targets_of = |file: usize| &targets[starts[file] as usize..starts[file + 1] as usize];
        let (component_of, component_count) = number_components(&starts, &targets);

        let mut first_of = vec![NO_CELL; component_count];
        for (file, cell) in self.modules.iter().enumerate().rev() {
            let first = &mut first_of[component_of[file] as usize];
            cell.next_in_component.store(*first, Relaxed);
            *first = file as u32;
        }
        let mut awaited = vec![0u32; component_count];
        for (file, cell) in self.modules.iter().enumerate() {
            let component = component_of[file];
            cell.component.store(first_of[component as usize], Relaxed);
            if cell.state.load(Relaxed) != GONE && cell.is_read_without_reference() {
                awaited[component as usize] |= READ_WITHOUT_REFERENCE;
            }
            for &target in targets_of(file) {
                let other = component_of[target as usize];
                awaited[other as usize] += u32::from(other != component);
            }
        }
        for module in self.modules_with_nested_export_collisions {
            awaited[component_of[module.file.idx()] as usize] |= READ_WITHOUT_REFERENCE;
        }
        let mut listed = 0;
        for &file in files {
            if !self.modules[file.idx()].awaits_commit.swap(true, Relaxed) {
                awaited[component_of[file.idx()] as usize] += 1;
                listed += 1;
            }
        }
        AWAITED_COMMITS.fetch_add(listed, SeqCst);
        for component in (0..component_count).rev() {
            let first = first_of[component];
            self.modules[first as usize]
                .awaited
                .store(awaited[component], Relaxed);
            if awaited[component] != 0 {
                continue;
            }
            let mut member = first;
            while member != NO_CELL {
                for &target in targets_of(member as usize) {
                    let other = component_of[target as usize] as usize;
                    awaited[other] -= u32::from(other != component);
                }
                self.begin_watch_of(member);
                member = self.modules[member as usize]
                    .next_in_component
                    .load(Relaxed);
            }
        }
    }

    pub fn note_commit(&self, file: FileId) {
        let cell = &self.modules[file.idx()];
        if !cell.stop_awaiting_commit() {
            return;
        }
        // The task can `repin` before it calls `free_tree`, so it holds the trees as a reader until it ends.
        cell.begin_reading();
        let first = cell.component.load(Relaxed);
        if !self.modules[first as usize].decrement_awaited() {
            return;
        }
        let mut done = vec![first];
        while let Some(first) = done.pop() {
            let mut member = first;
            while member != NO_CELL {
                self.begin_watch_of(member);
                self.for_each_file_referred_to(member as usize, &mut |target| {
                    let other = self.modules[target as usize].component.load(Relaxed);
                    if other != first && self.modules[other as usize].decrement_awaited() {
                        done.push(other);
                    }
                });
                member = self.modules[member as usize]
                    .next_in_component
                    .load(Relaxed);
            }
        }
    }

    /// False once the statements of `file` are freed. Any task may ask, also about a leaf that it doesn't visit.
    #[cfg(any(test, feature = "test_support"))]
    pub fn has_tree(&self, file: FileId) -> bool {
        let trees = self.modules[file.idx()].unwatched_trees();
        trees.is_some_and(|trees| !trees.hir.stmts.is_empty())
    }

    /// The task on this thread visits `file` from now on, so it may read the trees of `file` even if that's a leaf.
    #[inline]
    pub fn note_visit(&self, file: FileId) {
        debug_assert!(file.idx() < self.modules.len());
        #[cfg(debug_assertions)]
        VISITED.with_borrow_mut(|visited| {
            if let Some(visited) = visited {
                visited.push(self.modules[file.idx()].erased());
            }
        });
    }

    pub fn is_tree_gone(&self, file: FileId) -> bool {
        self.modules[file.idx()].state.load(SeqCst) == GONE
    }

    pub fn is_tree_kept(&self, file: FileId) -> bool {
        self.modules[file.idx()].state.load(SeqCst) == KEPT
    }

    pub fn keep_tree(&self, file: FileId) {
        self.modules[file.idx()].keep_for_reader();
    }

    pub fn let_no_more_trees_go(&self) {
        for cell in self.modules.iter() {
            cell.keep_what_is_here();
        }
    }

    pub fn watch_no_more(&self) {
        let cells = self.modules.as_ptr_range();
        let cells = cells.start.cast::<ModuleCell<'static>>()..cells.end.cast();
        {
            let _no_thread_is_releasing = RELEASING_RIPE_CELLS.write();
            TASKS
                .lock()
                .unripe
                .retain(|entry| !cells.contains(&entry.1));
        }
        for cell in self.modules.iter() {
            cell.stop_awaiting_commit();
            cell.awaited.store(0, Relaxed);
            cell.component.store(NO_CELL, Relaxed);
            cell.next_in_component.store(NO_CELL, Relaxed);
            cell.keep_what_is_here();
        }
    }

    pub(super) fn forget_what_went(&self, index: usize) {
        let cell = &self.modules[index];
        cell.state.store(KEPT, SeqCst);
        cell.end_watch();
    }
}

/// Reads what is left of trees, whether or not they are gone, and is no reader that `let_go` waits for.
pub struct ReadingWithoutKeeping(Bit);

impl ReadingWithoutKeeping {
    /// Call only while no task runs.
    pub fn begin() -> ReadingWithoutKeeping {
        ReadingWithoutKeeping(TASK.replace(KEEPS_NOTHING))
    }
}

impl Drop for ReadingWithoutKeeping {
    fn drop(&mut self) {
        TASK.set(self.0);
    }
}

/// Frees `block` after the tasks running now have ended. Returns `block` unless `set_readers_are_tasks` is in effect.
pub(crate) fn free_after_tasks<'a, 's>(
    block: ReplacedBlock<'a, &'s Session>,
) -> Result<(), ReplacedBlock<'a, &'s Session>> {
    let Some(session) = block.allocator().number_if_readers_are_tasks() else {
        return Err(block);
    };
    release_after_tasks(session, [Unread::Allocation(block.into_non_null())]);
    Ok(())
}

/// Gives the whole pages in `parts` back to the system after the tasks running now have ended.
///
/// # Safety
/// They are addresses in allocations of `session` that outlast those tasks, and nothing else reads them.
pub(super) unsafe fn discard_after_tasks(session: &Session, parts: Vec<Range<usize>>) {
    release_after_tasks(session.number(), parts.into_iter().map(Unread::Part));
}

fn release_after_tasks(session: u64, blocks: impl IntoIterator<Item = Unread>) {
    let mut tasks = TASKS.lock();
    let time = tasks.time;
    tasks.time += 1;
    (tasks.unread).extend(blocks.into_iter().map(|block| UnreadBlock {
        time,
        session,
        block,
    }));
    HAS_UNREAD_BLOCKS.store(true, SeqCst);
}

static HAS_UNREAD_BLOCKS: AtomicBool = AtomicBool::new(false);

/// The session with this number ends, and its blocks with it.
pub(crate) fn forget_blocks_of(session: u64) {
    if HAS_UNREAD_BLOCKS.load(SeqCst) {
        // Another program's task may be freeing some of them.
        let _nobody_frees = RELEASING_RIPE_CELLS.write();
        let mut tasks = TASKS.lock();
        tasks.unread.retain(|it| it.session != session);
    }
}

pub struct ReadingTask {
    bit: Bit,
    outer: Bit,
    outer_pin: Pin,
    read_by_outer: Vec<*const ModuleCell<'static>>,
    #[cfg(debug_assertions)]
    visited_by_outer: Option<Vec<*const ModuleCell<'static>>>,
}

impl ReadingTask {
    pub fn begin() -> ReadingTask {
        let mut tasks = TASKS.lock();
        let word = tasks.taken.iter().position(|&word| word != u64::MAX);
        let bit = word.map_or(OUTSIDER, |word| {
            let bit = 1 << tasks.taken[word].trailing_ones();
            tasks.taken[word] |= bit;
            (word, bit)
        });
        let began = tasks.time;
        tasks.running.push(began);
        ReadingTask {
            bit,
            outer: TASK.replace(bit),
            outer_pin: PIN.replace(tasks.pin()),
            read_by_outer: READ.take(),
            #[cfg(debug_assertions)]
            visited_by_outer: VISITED.replace(Some(Vec::new())),
        }
    }

    #[inline]
    pub unsafe fn repin() {
        if TASKS_ENDED.load(Relaxed) >= PIN.get().repins_at {
            Self::repin_now();
        }
    }

    #[cold]
    fn repin_now() {
        let mut tasks = TASKS.lock();
        let began = PIN.get().began;
        let at = tasks.running.iter().position(|&it| it == began);
        tasks.running[at.expect("it began")] = tasks.time;
        PIN.set(tasks.pin());
    }
}

impl Drop for ReadingTask {
    fn drop(&mut self) {
        #[cfg(debug_assertions)]
        VISITED.set(self.visited_by_outer.take());
        let read = READ.replace(std::mem::take(&mut self.read_by_outer));
        TASK.set(self.outer);
        let (word, bit) = self.bit;
        let is_more_to_lower = AWAITED_COMMITS.load(SeqCst) != 0;
        for module in read {
            // SAFETY: the program outlives its tasks.
            let module = unsafe { &*module };
            module.readers[word].fetch_and(!bit, SeqCst);
            if is_more_to_lower && module.is_ripe.load(SeqCst) {
                module.let_go();
            }
        }
        let _releasing = RELEASING_RIPE_CELLS.read();
        let (ripe, unread) = {
            let mut tasks = TASKS.lock();
            tasks.taken[word] &= !bit;
            let began = PIN.replace(self.outer_pin).began;
            let at = tasks.running.iter().position(|&it| it == began);
            tasks.running.swap_remove(at.expect("it began"));
            TASKS_ENDED.fetch_add(1, Relaxed);
            let first = tasks.running.iter().copied().min().unwrap_or(u64::MAX);
            let ripe: Vec<(u64, *const ModuleCell<'static>)> = tasks
                .unripe
                .extract_if(.., |entry| entry.0 < first)
                .collect();
            let count = tasks.unread.partition_point(|entry| entry.time < first);
            let unread: Vec<UnreadBlock> = tasks.unread.drain(..count).collect();
            (ripe, unread)
        };
        for UnreadBlock { block, .. } in unread {
            match block {
                // SAFETY: `block` was owned by a `ReplacedBlock`, and a session allocates with mimalloc. Every task that
                // could read it has ended (`set_readers_are_tasks`), and its session hasn't (`forget_blocks_of`).
                Unread::Allocation(block) => unsafe {
                    bun_alloc::mimalloc::mi_free(block.as_ptr().cast())
                },
                // SAFETY: the contract of `discard_after_tasks`, and `forget_blocks_of` again.
                Unread::Part(addresses) => unsafe { bun_alloc::discard_whole_pages(addresses) },
            }
        }
        for (_, module) in ripe {
            // SAFETY: `watch_no_more` of its program waits for `RELEASING_RIPE_CELLS`.
            let module = unsafe { &*module };
            module.is_ripe.store(true, SeqCst);
            if is_more_to_lower {
                module.let_go();
            }
        }
    }
}

#[cfg(test)]
mod tests;
