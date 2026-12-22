//! Type checks a project: finds its configuration and its files, checks them on every core, and reports the errors.
//!
//! `bun check`, `bun build --check` and `bun run --check` all use this, with different roots and different output
//! formatting.

mod compile;
pub mod declaration_imports;
pub mod format;
pub mod host;
mod incremental;
pub mod outline;
pub mod typed_files;

pub use bun_sema::check::explain::MessageChain;
pub use bun_sema::messages::Category;
pub use compile::{
    BuildDiagnostic, CheckedProgram, CompileRequest, Demotion, DemotionCause, EntryPointFailure,
    EntryPoints, FileFinder, FileFinderTables, LoadFailure, LoadedProgram, Locator, PartsOfVisit,
    PassCount, Passes, RoleDecision, TextLocator, check_and_lower, check_and_lower_noting_commits,
    check_whole_files, decide_roles, drop_on_region_thread, drop_thread_caches,
    keep_verified_roles, load_program, log_message, resolve_names_known_in_part,
    run_on_one_thread_while, run_on_region_thread, run_on_threads_while,
    says_that_name_is_not_found, wake_idle_region_threads,
};
pub use incremental::Incremental;

use bstr::ByteSlice;
use bun_core::file_steps::{self, FileStep};
use bun_core::strings;
use bun_paths::path_buffer_pool;
use bun_sema::atom::{Interner, RecentAtoms};
use bun_sema::bind::find_commonjs_indicator;
use bun_sema::check::aot::{DiagnosticClass, DiagnosticSubject};
use bun_sema::check::commit::RefusedInstantiations;
use bun_sema::check::errors::Checked;
use bun_sema::check::explain::Explained;
use bun_sema::check::{Checker, Precedence, Program, Requested, compute_ecma_line_starts};
use bun_sema::config::{self, ConfigError, ConfigErrorKind};
use bun_sema::content_mapper::{Fidelity, OptionDiagnostic, Processes};
use bun_sema::hir::{self, FileKind};
use bun_sema::json::{Json, TsConfigSourceFile};
use bun_sema::messages;
use bun_sema::program::{
    ContentMapped, FileId, Files, GlobalName, Run, declaration_emit_output_file_path,
    has_libraries, own_emit_output_file_path,
};
pub use bun_sema::resolve::ScriptKind;
use bun_sema::resolve::{
    AOT_CONDITION, CaseSensitivity, Host, ModuleDetection, Options, ParseOptions, ProjectFile,
    ProjectFiles, WorkUntil, ancestors, contains_path, displayed_path,
    get_relative_path_from_directory, inside, is_declaration_file_name, is_javascript,
    is_javascript_file, is_relative, is_same_path, join, output_declaration_file_name,
    parent_directory, run_with_current_helpers, to_path, to_path_in, typescript_path,
};
use bun_sema::session::{Arena, Session};
use bun_sema::util::SharedSort;
use bun_sema::util::{FxHashMap, FxHashSet, ShardedMap};
use bun_sema::verify::{content_mapper_option_span, verify_project_references};
use bun_threading::Guarded;
use std::borrow::Cow;
use std::cell::{Cell, RefCell};
use std::cmp::Reverse;
use std::collections::BTreeSet;
use std::collections::hash_map::Entry;
use std::num::NonZeroUsize;
use std::sync::atomic::{AtomicBool, AtomicIsize, AtomicU32, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, OnceLock};
use std::thread::ThreadId;
use std::time::{Duration, Instant};

/// The caches that a check's worker threads reuse from one file to the next. The threads belong to the pool and outlive
/// the check, so the caches are owned here. A thread holds its set for the duration of a parallel region and gets the
/// same set back in the next one. If a set moved from thread to thread, it would be grown and freed by a different
/// thread than the one that allocated it, and the allocator defers such frees.
#[derive(Default)]
pub struct ThreadCaches {
    idle: Guarded<Vec<CachesOfThread>>,
}

type CachesOfThread = (
    ThreadId,
    RecentAtoms,
    bun_sema_parser::ThreadCaches,
    bun_sema::bind::ThreadCaches,
);

impl ThreadCaches {
    /// Lends the calling thread its set until the guard is dropped. A thread that has its set keeps it.
    pub fn lend(&self) -> impl Drop + '_ {
        thread_local! {
            static HAS_ITS_SET: Cell<bool> = const { Cell::new(false) };
        }
        struct Lent<'a>(Option<&'a ThreadCaches>);
        impl Drop for Lent<'_> {
            fn drop(&mut self) {
                let Some(caches) = self.0 else {
                    return;
                };
                HAS_ITS_SET.set(false);
                let set = (
                    std::thread::current().id(),
                    RecentAtoms::take(),
                    bun_sema_parser::ThreadCaches::take(),
                    bun_sema::bind::ThreadCaches::take(),
                );
                caches.idle.lock().push(set);
            }
        }
        if HAS_ITS_SET.replace(true) {
            return Lent(None);
        }
        HAS_FREE_PAGES.set(true);
        let thread = std::thread::current().id();
        let mut idle = self.idle.lock();
        let own = idle.iter().position(|set| set.0 == thread);
        let own = own.map(|at| idle.swap_remove(at));
        drop(idle);
        if let Some((_, atoms, parser, binder)) = own {
            atoms.install();
            parser.install();
            binder.install();
        }
        Lent(Some(self))
    }

    /// Frees the buffers of the parser and the binder, which have the capacity of the largest file a thread has loaded.
    /// Call outside a parallel region.
    pub fn drop_parser_caches(&self) {
        drop(bun_sema_parser::ThreadCaches::take());
        drop(bun_sema::bind::ThreadCaches::take());
        for set in self.idle.lock().iter_mut() {
            (set.2, set.3) = Default::default();
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum PoolKind {
    Io,
    Region,
}

/// The allocator retains a thread's free pages for that thread, and only that thread can release them. Each thread of
/// `pool` does so when it's next idle, like the bundler's `ThreadPool::drop`.
fn release_free_pages_of(pool: &bun_threading::ThreadPool, kind: PoolKind) {
    use bun_threading::work_pool::{Batch, OwnedTask, Task};
    struct Release {
        task: Task,
        kind: PoolKind,
    }
    bun_threading::intrusive_work_task!(Release, task);
    impl OwnedTask for Release {
        fn run(self: Box<Self>) {
            let is_needed = self.kind == PoolKind::Io || HAS_FREE_PAGES.replace(false);
            drop(self);
            if is_needed {
                bun_core::Global::mimalloc_cleanup(true);
            }
        }
    }
    pool.push_idle_task_to_each_thread(|| {
        Batch::from_owned(Box::new(Release {
            task: Task::default(),
            kind,
        }))
    });
}

thread_local! {
    static HAS_FREE_PAGES: Cell<bool> = const { Cell::new(false) };
}

/// The buffers of the parser and the binder
pub fn drop_caches_of_this_thread() {
    drop(bun_sema_parser::ThreadCaches::take());
    drop(bun_sema::bind::ThreadCaches::take());
}

/// Each thread returns to the system what it has allocated: its `caches`, its `values` and its free pages. When the
/// process exits, a single thread unmaps what is left.
pub fn free_before_exit<T: Send>(
    caches: &ThreadCaches,
    threads: usize,
    values: Vec<(ThreadId, T)>,
) {
    bun_sema::session::stop_keeping_free_pages();
    let values = Guarded::new(values);
    for_each_parallel_in_runs(caches, threads, threads, 1, &|_| {
        let thread = std::thread::current().id();
        let own: Vec<_> = (values.lock().extract_if(.., |it| it.0 == thread)).collect();
        drop(own);
        drop_caches_of_this_thread();
        bun_core::Global::mimalloc_cleanup(true);
    });
}

/// Runs `work(i)` for every `i` below `count` on Bun's shared thread pool, on at most `threads` threads at a time.
/// Indices are claimed in order, `run` consecutive ones at a time. Each thread takes the next run when it finishes its
/// previous one.
pub fn for_each_parallel_in_runs(
    caches: &ThreadCaches,
    threads: usize,
    count: usize,
    run: usize,
    work: &(dyn Fn(usize) + Sync),
) {
    if count == 0 {
        return;
    }
    let region = Region::new(caches, count, run, work);
    let runners = threads.clamp(1, count.div_ceil(run));
    if runs_regions_inline() {
        region.work_off();
    } else if borrows_only_idle_threads() {
        region.work_off_with_idle_threads(runners - 1);
    } else {
        region_pool().each((), |(), (), _| region.work_off(), &vec![(); runners]);
    }
    region.panic.resume();
}

/// Like `for_each_parallel_in_runs`, while the calling thread runs `meanwhile`. A thread for which
/// `runs_regions_inline` is true runs `meanwhile` afterwards.
pub(crate) fn for_each_parallel_while(
    caches: &ThreadCaches,
    threads: usize,
    count: usize,
    run: usize,
    work: &(dyn Fn(usize) + Sync),
    meanwhile: &mut dyn FnMut(),
) {
    if count == 0 || runs_regions_inline() || borrows_only_idle_threads() {
        for_each_parallel_in_runs(caches, threads, count, run, work);
        return meanwhile();
    }
    let region = Region::new(caches, count, run, work);
    let runners = vec![(); threads.clamp(1, count.div_ceil(run))];
    region_pool().each_while(
        (),
        |(), (), _| region.work_off(),
        &runners,
        || {
            region.panic.catch(meanwhile);
        },
    );
    region.panic.resume();
}

pub(crate) fn for_each_fitted(
    caches: &ThreadCaches,
    fitted: &Arc<FittedThreads>,
    threads: usize,
    count: usize,
    run: usize,
    work: &(dyn Fn(usize) + Sync),
    meanwhile: &mut dyn FnMut(),
) {
    let most = threads.clamp(1, count.div_ceil(run).max(1));
    let first = fitted.threads().min(most);
    if first == most || runs_regions_inline() || borrows_only_idle_threads() {
        return for_each_parallel_while(caches, first, count, run, work, meanwhile);
    }
    let region = Region::new(caches, count, run, work);
    let joinable = Arc::new(JoinableRegion {
        region: std::ptr::from_ref(&region).cast::<Region<'static>>(),
        state: AtomicU32::new(0),
        helpers: Helpers::Fitted {
            fitted: Arc::clone(fitted),
            began: Instant::now(),
            asked: AtomicUsize::new(first),
            most,
        },
    });
    fitted.regions.lock().push(Arc::clone(&joinable));
    joinable.ask_for_threads(&region, fitted.threads());
    region_pool().each_while(
        (),
        |(), (), _| region.work_off_asking(&|own| joinable.ask(&region, own)),
        &vec![(); first],
        || {
            region.panic.catch(meanwhile);
        },
    );
    fitted
        .regions
        .lock()
        .retain(|it| !Arc::ptr_eq(it, &joinable));
    joinable.close_and_wait_for_helpers();
    region.panic.resume();
}

/// Like `for_each_parallel_in_runs`, on the calling thread and on at most `helpers` pool threads. The calling thread
/// starts immediately, and at the end waits until each of the others has looked for work.
pub(crate) fn for_each_with_helpers(
    caches: &ThreadCaches,
    helpers: usize,
    count: usize,
    run: usize,
    work: &(dyn Fn(usize) + Sync),
) {
    let helpers = match helpers.min(count.div_ceil(run).saturating_sub(1)) {
        0 => 0,
        _ if runs_regions_inline() => 0,
        helpers => helpers,
    };
    let region = Region::new(caches, count, run, work);
    if borrows_only_idle_threads() {
        region.work_off_with_idle_threads(helpers);
    } else {
        region_pool().each_while(
            (),
            |(), (), _| region.work_off(),
            &vec![(); helpers],
            || region.work_off(),
        );
    }
    region.panic.resume();
}

/// Like `for_each_parallel_in_runs`, on the calling thread, which runs a program, and on the other threads of that
/// program's share. Spare threads join whenever there are any, until the work runs out.
pub(crate) fn for_each_with_share(
    caches: &ThreadCaches,
    shares: &Shares,
    count: usize,
    run: usize,
    work: &(dyn Fn(usize) + Sync),
) {
    let region = Region::new(caches, count, run, work);
    if runs_regions_inline() || borrows_only_idle_threads() {
        region.work_off();
        return region.panic.resume();
    }
    let helpers = shares.helpers_of_this_thread();
    region_pool().each_while(
        (),
        |(), (), _| region.work_off(),
        &vec![(); helpers.min(count.div_ceil(run).saturating_sub(1))],
        || {
            let _lent = caches.lend();
            region.work_off_with_spare_threads(shares);
        },
    );
    region.panic.resume();
}

/// `Host::work_with_spare_threads` for a program that has a share. The calling thread runs that program.
pub(crate) fn work_with_share(
    caches: &ThreadCaches,
    shares: &Arc<Shares>,
    needed: &(dyn Fn() -> usize + Sync),
    work: &(dyn Fn(WorkUntil) -> bool + Sync),
) {
    if runs_regions_inline() || borrows_only_idle_threads() {
        work(WorkUntil::Done);
        return;
    }
    let own = shares.helpers_of_this_thread();
    // A run is all that a spare thread does between joining and leaving.
    let run = |_: usize| {
        work(WorkUntil::NothingToDo);
    };
    let region = Region::new(caches, usize::MAX, 1, &run);
    let joinable = Arc::new(JoinableRegion {
        region: std::ptr::from_ref(&region).cast::<Region<'static>>(),
        state: AtomicU32::new(0),
        helpers: Helpers::Spare {
            shares: Arc::clone(shares),
            borrowed: AtomicUsize::new(0),
        },
    });
    let work_here = |until: WorkUntil| {
        let mut is_any_left = false;
        bun_core::current_work::ensure_build_signal_stack();
        let has_returned = region.panic.catch(|| is_any_left = work(until));
        has_returned && is_any_left
    };
    region_pool().each_while(
        (),
        |(), (), _| {
            let _lent = caches.lend();
            work_here(WorkUntil::Done);
        },
        &vec![(); own],
        || {
            let _lent = caches.lend();
            loop {
                if shares.has_spare_threads() {
                    joinable.borrow_up_to(needed().saturating_sub(own + 1));
                }
                if !work_here(WorkUntil::NextStep) {
                    break;
                }
            }
        },
    );
    joinable.close_and_wait_for_helpers();
    region.panic.resume();
}

/// How a request's threads are divided among its programs while several of them run at the same time. Each program runs
/// on its own thread, which loads and checks it, and has a fixed number of other threads to help.
pub(crate) struct Shares {
    state: Guarded<SharesState>,
    has_changed: bun_threading::Condvar,
    /// Threads with nothing to do, which any program may borrow. Taking one back doesn't wait for the borrower, so this
    /// can be negative.
    spare: AtomicIsize,
}

struct SharesState {
    /// The threads that don't belong to any program. Once every program has its share, they're spare.
    free: usize,
    /// Number of programs that have their share. They get it in turn, so that small ones don't keep a large one
    /// waiting.
    served: usize,
    programs: usize,
    /// The thread that runs a program, and the number of helper threads that program has.
    helpers: Vec<(ThreadId, usize)>,
}

impl Shares {
    fn new(threads: usize, programs: usize) -> Shares {
        Shares {
            state: Guarded::new(SharesState {
                free: threads,
                served: 0,
                programs,
                helpers: Vec::new(),
            }),
            has_changed: bun_threading::Condvar::new(),
            spare: AtomicIsize::new(0),
        }
    }

    /// Takes the share of program number `turn`. Waits until the programs before it have their shares and `threads` are
    /// free.
    fn take(&self, turn: usize, threads: usize) {
        let mut state = self.state.lock();
        while state.served != turn || state.free < threads {
            self.has_changed.wait_guarded(&mut state);
        }
        state.free -= threads;
        state.served += 1;
        if state.served == state.programs {
            self.lend(std::mem::take(&mut state.free));
        }
        drop(state);
        self.has_changed.notify_all();
    }

    fn give_back(&self, threads: usize) {
        let mut state = self.state.lock();
        if state.served == state.programs {
            return self.lend(threads);
        }
        state.free += threads;
        drop(state);
        self.has_changed.notify_all();
    }

    fn lend(&self, threads: usize) {
        self.spare.fetch_add(threads as isize, Ordering::Relaxed);
    }

    fn take_back(&self, threads: usize) {
        self.spare.fetch_sub(threads as isize, Ordering::Relaxed);
    }

    fn has_spare_threads(&self) -> bool {
        self.spare.load(Ordering::Relaxed) > 0
    }

    /// Returns how many it got, at most `wanted`. The borrower lends each one again when it's done with it.
    fn borrow(&self, wanted: usize) -> usize {
        if wanted == 0 || !self.has_spare_threads() {
            return 0;
        }
        let mut borrowed = 0;
        let _ = (self.spare).try_update(Ordering::Relaxed, Ordering::Relaxed, |spare| {
            borrowed = spare.clamp(0, wanted as isize);
            Some(spare - borrowed)
        });
        borrowed as usize
    }

    fn helpers_of_this_thread(&self) -> usize {
        let thread = std::thread::current().id();
        let state = self.state.lock();
        let found = state.helpers.iter().find(|it| it.0 == thread);
        found.map_or(0, |it| it.1)
    }
}

/// Until it's dropped, the calling thread runs a program that has `helpers` other threads.
struct RunsHere<'a>(&'a Shares);

impl<'a> RunsHere<'a> {
    fn new(shares: &'a Shares, helpers: usize) -> RunsHere<'a> {
        let thread = std::thread::current().id();
        shares.state.lock().helpers.push((thread, helpers));
        RunsHere(shares)
    }
}

impl Drop for RunsHere<'_> {
    fn drop(&mut self) {
        let thread = std::thread::current().id();
        self.0.state.lock().helpers.retain(|it| it.0 != thread);
    }
}

/// The threads of the pool need the output to be set up.
#[cfg(test)]
fn set_up_output() {
    static OUTPUT: std::sync::Once = std::sync::Once::new();
    OUTPUT.call_once(bun_core::output::stdio::init);
}

#[cfg(test)]
fn wait_until(is_true: impl Fn() -> bool) {
    let began = Instant::now();
    while !is_true() {
        assert!(began.elapsed().as_secs() < 60, "it's still false");
        std::thread::yield_now();
    }
}

#[test]
fn threads_that_become_spare_join_work_that_has_begun() {
    set_up_output();
    let (caches, shares) = (ThreadCaches::default(), Arc::new(Shares::new(2, 2)));
    shares.take(0, 1);
    let steps = AtomicUsize::new(0);
    let has_joined = AtomicBool::new(false);
    work_with_share(&caches, &shares, &|| 2, &|until| {
        match until {
            WorkUntil::NothingToDo => has_joined.store(true, Ordering::SeqCst),
            _ if steps.fetch_add(1, Ordering::SeqCst) == 0 => {
                assert!(!shares.has_spare_threads());
                // The other program gets its share and ends.
                shares.take(1, 1);
                shares.give_back(1);
            }
            _ => wait_until(|| has_joined.load(Ordering::SeqCst)),
        }
        !has_joined.load(Ordering::SeqCst)
    });
    assert!(has_joined.load(Ordering::SeqCst));
    wait_until(|| shares.spare.load(Ordering::SeqCst) == 1);
}

/// The calling thread's stack would overflow if it nested deeper each time.
#[test]
fn spare_threads_join_and_leave_thousands_of_times() {
    const TIMES: usize = 20_000;
    set_up_output();
    let (caches, shares) = (ThreadCaches::default(), Arc::new(Shares::new(4, 1)));
    shares.take(0, 1);
    let times = AtomicUsize::new(0);
    work_with_share(&caches, &shares, &|| 4, &|until| {
        if until == WorkUntil::NothingToDo {
            times.fetch_add(1, Ordering::SeqCst);
        } else {
            std::thread::yield_now();
        }
        times.load(Ordering::SeqCst) < TIMES
    });
    assert!(times.load(Ordering::SeqCst) >= TIMES);
    wait_until(|| shares.spare.load(Ordering::SeqCst) == 3);
}

static DEDICATED_POOL: OnceLock<bun_threading::ThreadPool> = OnceLock::new();
static LOWERING_POOL: OnceLock<bun_threading::ThreadPool> = OnceLock::new();

fn dedicated_pool() -> Option<&'static bun_threading::ThreadPool> {
    LOWERING_POOL.get().or_else(|| DEDICATED_POOL.get())
}

/// The parser nests as deep as on a thread of Bun's pool. The binder, the checker, hundreds of rules and the printers
/// then walk the tree recursively, each with its own frame size, so their threads get eight times that stack. Untouched
/// stack costs no memory.
pub const WORKER_STACK_SIZE: u32 = 8 * bun_threading::thread_pool::DEFAULT_THREAD_STACK_SIZE;

/// Whoever lowers walks the tree too and asks the checker from wherever it stands, so there is as much again for a question.
pub const LOWERING_STACK_SIZE: u32 = 2 * WORKER_STACK_SIZE;

/// For the last round, if a file in it needs more stack than a thread of the pool has. TypeScript's stack grows to 1 GB. A
/// frame of ours is larger, and there is as much again for a question. The second is for a process that can't reserve that.
const LAST_ROUND_STACK_SIZES: [usize; 2] = [2048 << 20, 512 << 20];

/// For each of the last rounds that run now. A ring may use half of this. A process with less memory gets the second size, so
/// that it says that it ran out of stack and isn't killed.
const MEMORY_FOR_FIRST_STACK_SIZE: usize = 2 << 30;

static LAST_ROUNDS_NOW: AtomicUsize = AtomicUsize::new(0);

/// A ring uses half of the stack at most. Where address space is limited, the rest of the stack counts too.
fn memory_for_last_rounds() -> usize {
    use bun_sys::memory_limit::{of_address_space, of_machine_or_container};
    of_machine_or_container().min(of_address_space() / 2)
}

/// True if even the only last round has the second size.
fn has_little_memory() -> bool {
    memory_for_last_rounds() < MEMORY_FOR_FIRST_STACK_SIZE
}

fn last_round_stack_sizes(memory: usize, last_rounds: usize) -> &'static [usize] {
    match memory / last_rounds < MEMORY_FOR_FIRST_STACK_SIZE {
        true => &LAST_ROUND_STACK_SIZES[1..],
        false => &LAST_ROUND_STACK_SIZES,
    }
}

#[test]
fn a_last_round_has_the_smaller_stack_if_there_is_little_memory() {
    assert_eq!(last_round_stack_sizes(1 << 30, 1), [512 << 20]);
    assert_eq!(last_round_stack_sizes((2 << 30) - 1, 1), [512 << 20]);
    assert_eq!(last_round_stack_sizes(2 << 30, 1), LAST_ROUND_STACK_SIZES);
    assert_eq!(last_round_stack_sizes(2 << 30, 2), [512 << 20]);
    assert_eq!(last_round_stack_sizes(8 << 30, 4), LAST_ROUND_STACK_SIZES);
    assert_eq!(last_round_stack_sizes(8 << 30, 5), [512 << 20]);
    assert_eq!(
        last_round_stack_sizes(usize::MAX, 64),
        LAST_ROUND_STACK_SIZES
    );
}

static INLINE_REGION_THREADS: Guarded<Vec<ThreadId>> = Guarded::new(Vec::new());

/// From now on, parallel regions that start on the calling thread run only on that thread, like they do on a pool
/// thread. Call this on a thread outside the pool that pool threads wait for. If it waited for them too, they'd
/// deadlock.
pub fn run_regions_inline_on_this_thread() {
    INLINE_REGION_THREADS
        .lock()
        .push(std::thread::current().id());
}

/// Like `run_regions_inline_on_this_thread`, until `work` returns.
pub(crate) fn run_regions_inline_during(work: &mut dyn FnMut()) {
    struct Reset(ThreadId);
    impl Drop for Reset {
        fn drop(&mut self) {
            let mut threads = INLINE_REGION_THREADS.lock();
            if let Some(at) = threads.iter().rposition(|&it| it == self.0) {
                threads.swap_remove(at);
            }
        }
    }
    let thread = std::thread::current().id();
    INLINE_REGION_THREADS.lock().push(thread);
    let _reset = Reset(thread);
    work();
}

fn runs_regions_inline() -> bool {
    INLINE_REGION_THREADS
        .lock()
        .contains(&std::thread::current().id())
}

/// The place of a last round among the ones that run now, from 1. Nothing waits for a place: what waits may be what the others
/// wait for.
struct PlaceOfThread(usize);

impl PlaceOfThread {
    fn take() -> Self {
        Self(LAST_ROUNDS_NOW.fetch_add(1, Ordering::Relaxed) + 1)
    }
}

impl Drop for PlaceOfThread {
    fn drop(&mut self) {
        LAST_ROUNDS_NOW.fetch_sub(1, Ordering::Relaxed);
    }
}

/// Runs `work` on a thread with one of the `LAST_ROUND_STACK_SIZES`, or on a thread of the pool if there can be no such thread.
fn run_with_stack_of_last_round(host: &dyn Host, work: &(dyn Fn() + Sync)) {
    let place = PlaceOfThread::take();
    let sizes = last_round_stack_sizes(memory_for_last_rounds(), place.0);
    if !sizes.iter().any(|&size| run_on_new_thread(size, work)) {
        host.parallel(1, &|_| work());
    }
}

/// Returns false if there can be no thread with a stack of that `size`.
fn run_on_new_thread(size: usize, work: &(dyn Fn() + Sync)) -> bool {
    std::thread::scope(|scope| {
        let thread = std::thread::Builder::new().stack_size(size);
        let started = thread.spawn_scoped(scope, || {
            bun_core::Output::Source::configure_named_thread(bun_core::zstr!("Bun Check Last"));
            run_regions_inline_during(&mut || work());
        });
        started.is_ok()
    })
}

thread_local! {
    static BORROWS_ONLY_IDLE_THREADS: Cell<bool> = const { Cell::new(false) };
}

/// Until `work` returns, parallel regions that start on the calling thread run on it and on the threads of the pool that
/// are idle, like they do on a pool thread.
pub(crate) fn run_regions_on_idle_threads(work: &mut dyn FnMut()) {
    struct Reset(bool);
    impl Drop for Reset {
        fn drop(&mut self) {
            BORROWS_ONLY_IDLE_THREADS.set(self.0);
        }
    }
    let _reset = Reset(BORROWS_ONLY_IDLE_THREADS.replace(true));
    work();
}

fn is_pool_thread() -> bool {
    !bun_threading::thread_pool::Thread::current().is_null()
}

/// A pool thread that waited until other pool threads have started its tasks could wait forever, because they may all be waiting like it.
fn borrows_only_idle_threads() -> bool {
    is_pool_thread() || BORROWS_ONLY_IDLE_THREADS.get()
}

/// From now on parallel regions run on their own pool. This is for work that blocks its thread on something Bun's pool
/// does. `bun lint` waits for rules in JavaScript, and such a rule can wait for a `Worker`, whose files are read and
/// whose modules are loaded on that pool. `name`: the prefix of the thread names, before their number.
pub fn use_dedicated_pool(name: &'static str) {
    if LOWERING_POOL.get().is_none() {
        make_pool(&DEDICATED_POOL, name, WORKER_STACK_SIZE);
    }
}

/// Like `use_dedicated_pool`, with `LOWERING_STACK_SIZE`, whatever pool the process has made before.
pub fn use_pool_for_lowering(name: &'static str) {
    make_pool(&LOWERING_POOL, name, LOWERING_STACK_SIZE);
}

const THREADS_AT_FIRST: usize = 10;
static STARTS_THREADS_GRADUALLY: AtomicBool = AtomicBool::new(false);

/// For a process that ends after one request, and whose number of threads nobody chose. Each thread that joins touches
/// megabytes of its own, and a short run ends no sooner for it. So the pool gets the others while the first stay busy.
/// `now`: the first are there when the configuration has been read.
pub fn start_threads_gradually(now: bool) {
    STARTS_THREADS_GRADUALLY.store(true, Ordering::Relaxed);
    let pool = region_pool();
    let allowed = THREADS_AT_FIRST.min(pool.max_threads());
    if !now && allowed == pool.max_threads() {
        return;
    }
    pool.limit_threads(allowed);
    let starter = std::thread::Builder::new()
        .name("Bun Starter".into())
        .stack_size(256 << 10)
        .spawn(move || {
            if now {
                pool.warm(allowed as u16);
            }
            while pool.allowed_threads() < pool.max_threads() {
                std::thread::sleep(Duration::from_millis(5));
                if pool.available_threads() == 0 {
                    pool.allow_threads(pool.allowed_threads() + 1);
                }
            }
        });
    if starter.is_err() {
        pool.allow_threads(usize::MAX);
    }
}

/// After `start_threads_gradually`: the check of a program with many root files isn't short, so it doesn't wait for its threads.
fn allow_threads_for_roots(roots: usize) {
    if STARTS_THREADS_GRADUALLY.load(Ordering::Relaxed) {
        // Every thread costs the same, and the nth saves about 1/n² of the work's time.
        region_pool().allow_threads(THREADS_AT_FIRST + (roots / 4).isqrt());
    }
}

fn make_pool(place: &OnceLock<bun_threading::ThreadPool>, name: &'static str, stack_size: u32) {
    place.get_or_init(|| {
        // The tests of this program run at once on the one pool, and some hold a thread of it until another thread comes: as many as the pool can count.
        let max_threads = match cfg!(test) {
            true => 0x3FFF,
            false => u32::from(bun_core::get_thread_count()),
        };
        let pool = bun_threading::ThreadPool::init(bun_threading::thread_pool::Config {
            max_threads,
            stack_size,
            ..Default::default()
        })
        .named(name)
        .without_spare_threads();
        if FITS_THREADS_TO_SOURCES.load(Ordering::Relaxed) {
            pool.limit_threads(threads_for_sources_read());
        } else if let Some(count) = NonZeroUsize::new(*CHOSEN_THREADS.lock()) {
            pool.limit_threads(count.get());
        }
        pool
    });
}

static FITS_THREADS_TO_SOURCES: AtomicBool = AtomicBool::new(false);
static SOURCE_BYTES_READ: AtomicUsize = AtomicUsize::new(0);
/// The sum over the builds that chose and have not ended. 0: nobody chose.
static CHOSEN_THREADS: Guarded<usize> = Guarded::new(0);

/// A thread that joins a build touches megabytes of its own first, which takes about two milliseconds.
const SOURCE_BYTES_PER_THREAD: usize = 32 << 10;
/// The libraries' declarations and Bun's own modules, which are part of every build, keep this many threads busy.
const THREADS_FOR_ANY_PROGRAM: usize = 4;

fn threads_for_sources_read() -> usize {
    THREADS_FOR_ANY_PROGRAM + SOURCE_BYTES_READ.load(Ordering::Relaxed) / SOURCE_BYTES_PER_THREAD
}

static BUILDS_NOW: AtomicUsize = AtomicUsize::new(0);

pub(crate) struct BuildNow;

impl BuildNow {
    pub(crate) fn begin() -> BuildNow {
        BUILDS_NOW.fetch_add(1, Ordering::AcqRel);
        BuildNow
    }
}

impl Drop for BuildNow {
    fn drop(&mut self) {
        BUILDS_NOW.fetch_sub(1, Ordering::AcqRel);
    }
}

/// From now on the dedicated pool starts no more threads than there is source text for: `THREADS_FOR_ANY_PROGRAM`, and one more for every `SOURCE_BYTES_PER_THREAD` reported to `did_read_source` since this call.
pub fn fit_threads_to_sources() -> ChosenThreads {
    let build = BuildNow::begin();
    SOURCE_BYTES_READ.store(0, Ordering::Relaxed);
    FITS_THREADS_TO_SOURCES.store(true, Ordering::Relaxed);
    if let Some(pool) = dedicated_pool() {
        pool.limit_threads(THREADS_FOR_ANY_PROGRAM);
    }
    ChosenThreads {
        count: 0,
        _build: build,
    }
}

/// The threads of a build whose thread count somebody chose, or 0 if nobody did. The builds of a process share the dedicated pool: it starts no more
/// threads than those that have not ended chose together.
pub struct ChosenThreads {
    count: usize,
    _build: BuildNow,
}

impl ChosenThreads {
    /// Undoes `fit_threads_to_sources`.
    pub fn new(count: NonZeroUsize) -> ChosenThreads {
        let build = BuildNow::begin();
        FITS_THREADS_TO_SOURCES.store(false, Ordering::Relaxed);
        let mut chosen = CHOSEN_THREADS.lock();
        *chosen += count.get();
        if let Some(pool) = dedicated_pool() {
            pool.allow_threads(*chosen);
            pool.limit_threads(*chosen);
        }
        ChosenThreads {
            count: count.get(),
            _build: build,
        }
    }
}

impl Drop for ChosenThreads {
    fn drop(&mut self) {
        if self.count == 0 {
            return;
        }
        let mut chosen = CHOSEN_THREADS.lock();
        *chosen -= self.count;
        if let Some(pool) = dedicated_pool()
            && *chosen != 0
        {
            pool.limit_threads(*chosen);
        }
    }
}

/// The dedicated pool may have `count` threads, whatever the source text read so far has allowed.
pub fn allow_threads(count: NonZeroUsize) {
    if let Some(pool) = dedicated_pool() {
        pool.allow_threads(count.get());
    }
}

/// Call this for each of the program's own files, not for those that are part of every build.
pub fn did_read_source(bytes: usize) {
    if !FITS_THREADS_TO_SOURCES.load(Ordering::Relaxed) {
        return;
    }
    let before = SOURCE_BYTES_READ.fetch_add(bytes, Ordering::Relaxed);
    if before / SOURCE_BYTES_PER_THREAD == (before + bytes) / SOURCE_BYTES_PER_THREAD {
        return;
    }
    if let Some(pool) = dedicated_pool() {
        pool.allow_threads(threads_for_sources_read());
    }
}

/// Whose threads the checks run on.
#[derive(Clone, Copy, PartialEq, Eq)]
enum PoolOwner {
    Checks,
    Builds,
}

pub(crate) struct PoolOfChecks {
    pool: &'static bun_threading::ThreadPool,
    allowed: Guarded<usize>,
    owner: PoolOwner,
}

impl PoolOfChecks {
    pub(crate) fn new(pool: &'static bun_threading::ThreadPool) -> PoolOfChecks {
        PoolOfChecks {
            pool,
            allowed: Guarded::new(0),
            owner: PoolOwner::Checks,
        }
    }

    pub(crate) fn of_builds(pool: &'static bun_threading::ThreadPool) -> PoolOfChecks {
        PoolOfChecks {
            owner: PoolOwner::Builds,
            ..PoolOfChecks::new(pool)
        }
    }

    /// While a build runs, its own limit stands, and a check only allows more.
    fn may_limit(&self) -> bool {
        self.owner == PoolOwner::Checks || BUILDS_NOW.load(Ordering::Acquire) == 0
    }

    /// Of the pool that `region_pool` returns now, which is another one after the first build.
    fn get() -> Option<&'static PoolOfChecks> {
        static POOL: OnceLock<Option<PoolOfChecks>> = OnceLock::new();
        static POOL_OF_BUILDS: OnceLock<PoolOfChecks> = OnceLock::new();
        if let Some(pool) = LOWERING_POOL.get().filter(|_| !cfg!(test)) {
            return Some(POOL_OF_BUILDS.get_or_init(|| PoolOfChecks::of_builds(pool)));
        }
        let pool = POOL.get_or_init(|| {
            let is_new = dedicated_pool().is_none();
            use_dedicated_pool("Bun Check");
            let pool = DEDICATED_POOL.get().filter(|_| is_new && !cfg!(test))?;
            Some(PoolOfChecks::new(pool))
        });
        pool.as_ref()
    }
}

pub(crate) struct AllowedThreads {
    pool: Option<&'static PoolOfChecks>,
    threads: AtomicUsize,
}

impl AllowedThreads {
    pub(crate) fn new(pool: Option<&'static PoolOfChecks>, threads: usize) -> AllowedThreads {
        if let Some(pool) = pool {
            let mut allowed = pool.allowed.lock();
            *allowed += threads;
            match *allowed == threads && pool.may_limit() {
                true => pool.pool.limit_threads(threads),
                false => pool.pool.allow_threads(*allowed),
            }
        }
        AllowedThreads {
            pool,
            threads: AtomicUsize::new(threads),
        }
    }

    fn raise_to(&self, threads: usize) {
        let Some(pool) = self.pool else {
            return;
        };
        // `Relaxed`: it only rises, so an old value is too low, and is raised under the lock below.
        if self.threads.load(Ordering::Relaxed) >= threads {
            return;
        }
        let mut allowed = pool.allowed.lock();
        // `Relaxed`: it's written only here, under the lock of `pool.allowed`.
        let before = self.threads.fetch_max(threads, Ordering::Relaxed);
        *allowed += threads.saturating_sub(before);
        pool.pool.allow_threads(*allowed);
    }

    fn release(&self) {
        let Some(pool) = self.pool else {
            return;
        };
        let mut allowed = pool.allowed.lock();
        // `Relaxed`: it's written only under the lock of `pool.allowed`.
        let released = self.threads.swap(0, Ordering::Relaxed);
        if released == 0 {
            return;
        }
        *allowed -= released;
        match *allowed == 0 {
            _ if !pool.may_limit() => {}
            true => pool.pool.allow_threads(usize::MAX),
            false => pool.pool.limit_threads(*allowed),
        }
    }
}

impl Drop for AllowedThreads {
    fn drop(&mut self) {
        self.release();
    }
}

/// A queued helper keeps the `FittedThreads` of a region that has ended, and may wait for a busy pool.
pub(crate) struct ReleaseThreads(pub(crate) Arc<FittedThreads>);

impl Drop for ReleaseThreads {
    fn drop(&mut self) {
        self.0.allowed.release();
    }
}

pub(crate) struct FittedThreads {
    source_bytes: AtomicUsize,
    regions: Guarded<Vec<Arc<JoinableRegion>>>,
    allowed: AllowedThreads,
}

impl FittedThreads {
    pub(crate) const FOR_ANY_CHECK: usize = 8;
    pub(crate) const SOURCE_BYTES_PER_THREAD: usize = 1 << 20;

    pub(crate) fn new(pool: Option<&'static PoolOfChecks>) -> Arc<FittedThreads> {
        Arc::new(FittedThreads {
            source_bytes: AtomicUsize::new(0),
            regions: Guarded::new(Vec::new()),
            allowed: AllowedThreads::new(pool, FittedThreads::FOR_ANY_CHECK),
        })
    }

    fn threads(&self) -> usize {
        // `Relaxed`: `did_read` adds and then locks `regions`, and a region joins them and then reads this: if `did_read` did
        // not see the region, the lock shows the region what was added.
        FittedThreads::FOR_ANY_CHECK
            + self.source_bytes.load(Ordering::Relaxed) / FittedThreads::SOURCE_BYTES_PER_THREAD
    }

    pub(crate) fn did_read(&self, bytes: usize) {
        // `Relaxed`: one thread alone sees that a multiple of `SOURCE_BYTES_PER_THREAD` is passed.
        let before = self.source_bytes.fetch_add(bytes, Ordering::Relaxed);
        let extra = |bytes: usize| bytes / FittedThreads::SOURCE_BYTES_PER_THREAD;
        if extra(before) == extra(before + bytes) {
            return;
        }
        let threads = self.threads();
        self.allowed.raise_to(threads);
        for joinable in self.regions.lock().iter() {
            // SAFETY: a region in the list has not ended, and can't until the lock is released.
            let region = unsafe { &*joinable.region };
            joinable.ask_for_threads(region, threads);
        }
    }
}

#[cfg(test)]
thread_local! {
    static POOL_OF_TEST: Cell<Option<&'static bun_threading::ThreadPool>> =
        const { Cell::new(None) };
}

/// The pool that parallel regions run on.
fn region_pool() -> &'static bun_threading::ThreadPool {
    #[cfg(test)]
    if let Some(pool) = POOL_OF_TEST.get() {
        return pool;
    }
    dedicated_pool().unwrap_or_else(|| bun_threading::WorkPool::get())
}

thread_local! {
    /// The innermost `ask` of `Region::work_off_asking` on this thread.
    static ASK_TO_JOIN: std::cell::Cell<Option<*const (dyn Fn(usize) + 'static)>> =
        const { std::cell::Cell::new(None) };
}

/// Call between two steps of a run. Threads that have become idle since the run began join the region, which they
/// otherwise do only before the next run.
fn ask_idle_threads_to_join() {
    if let Some(ask) = ASK_TO_JOIN.get() {
        // SAFETY: `work_off_asking` on this thread hasn't returned.
        unsafe { (*ask)(0) };
    }
}

/// State shared by the threads of [`for_each_parallel_in_runs`].
struct Region<'a> {
    caches: &'a ThreadCaches,
    next: AtomicUsize,
    count: usize,
    run: usize,
    work: &'a (dyn Fn(usize) + Sync),
    panic: FirstPanic,
}

/// A panic on any thread of a region continues on the thread that started the region, once every thread has left it.
/// This is for test programs. Bun aborts when it panics.
#[derive(Default)]
struct FirstPanic {
    #[cfg(panic = "unwind")]
    payload: Guarded<Option<Box<dyn std::any::Any + Send>>>,
}

impl FirstPanic {
    /// Returns whether `run` returned.
    fn catch(&self, run: impl FnOnce()) -> bool {
        #[cfg(panic = "unwind")]
        if let Err(payload) = std::panic::catch_unwind(std::panic::AssertUnwindSafe(run)) {
            self.payload.lock().get_or_insert(payload);
            return false;
        }
        #[cfg(not(panic = "unwind"))]
        run();
        true
    }

    fn resume(&self) {
        #[cfg(panic = "unwind")]
        {
            let Some(payload) = self.payload.lock().take() else {
                return;
            };
            let text = payload.downcast_ref::<String>().map(String::as_str);
            match text.or_else(|| payload.downcast_ref::<&str>().copied()) {
                // A test harness shows what the calling thread prints.
                Some(text) => panic!("{text}"),
                None => std::panic::resume_unwind(payload),
            }
        }
    }
}

/// A region that pool threads may join until it's closed.
struct JoinableRegion {
    /// Valid while `state` counts a helper: the thread that started the region waits until it counts none.
    region: *const Region<'static>,
    /// `JoinableRegion::IS_CLOSED`, plus `JoinableRegion::ONE_HELPER` for each helper that is at work.
    state: AtomicU32,
    helpers: Helpers,
}

enum Helpers {
    Idle {
        left: AtomicUsize,
    },
    Fitted {
        fitted: Arc<FittedThreads>,
        began: Instant,
        asked: AtomicUsize,
        most: usize,
    },
    /// Each one works on one run, leaves, and is lent to `shares` again.
    Spare {
        shares: Arc<Shares>,
        borrowed: AtomicUsize,
    },
    /// Threads that join by themselves while they wait for something else.
    Waiting,
}

// SAFETY: `region` is only read, by `help`, and a `Region` is shared between threads by design.
unsafe impl Send for JoinableRegion {}
// SAFETY: as above.
unsafe impl Sync for JoinableRegion {}

impl JoinableRegion {
    const IS_CLOSED: u32 = 1;
    const ONE_HELPER: u32 = 2;

    /// Asks for helpers, as far as there is a run for each, and the next `own` for this thread.
    fn ask(self: &Arc<JoinableRegion>, region: &Region<'_>, own: usize) {
        match &self.helpers {
            Helpers::Idle { left } => self.ask_idle_threads(region, left, own),
            Helpers::Spare { .. } | Helpers::Waiting => {}
            Helpers::Fitted { .. } if own != 0 => {}
            Helpers::Fitted { fitted, began, .. } => {
                let for_time = began.elapsed().as_millis() as usize;
                self.ask_for_threads(region, fitted.threads() + for_time);
            }
        }
    }

    fn ask_for_threads(self: &Arc<JoinableRegion>, region: &Region<'_>, threads: usize) {
        let Helpers::Fitted {
            fitted,
            asked,
            most,
            ..
        } = &self.helpers
        else {
            return;
        };
        let runs_left = region.runs_left();
        let missing = |asked: usize| {
            let missing = threads.min(*most).saturating_sub(asked);
            missing.min(runs_left)
        };
        // `Relaxed`: it only counts, so no helper is asked for twice. The queue of the pool publishes the region.
        let before = asked.try_update(Ordering::Relaxed, Ordering::Relaxed, |asked| {
            (missing(asked) != 0).then(|| asked + missing(asked))
        });
        if let Ok(asked) = before {
            fitted.allowed.raise_to(asked + missing(asked));
            self.schedule_helpers(missing(asked));
        }
    }

    fn ask_idle_threads(
        self: &Arc<JoinableRegion>,
        region: &Region<'_>,
        helpers_left: &AtomicUsize,
        own: usize,
    ) {
        if helpers_left.load(Ordering::Relaxed) == 0 {
            return;
        }
        let pool = region_pool();
        let runs_left = region.runs_left();
        let wanted = pool.available_threads().min(runs_left.saturating_sub(own));
        if wanted == 0 {
            return;
        }
        let take = |left: usize| Some(left - wanted.min(left));
        let left = helpers_left
            .try_update(Ordering::Relaxed, Ordering::Relaxed, take)
            .unwrap_or(0);
        self.schedule_helpers(wanted.min(left));
    }

    /// Borrows spare threads until `threads` are borrowed. Only the thread that started the region calls this.
    fn borrow_up_to(self: &Arc<JoinableRegion>, threads: usize) {
        let Helpers::Spare { shares, borrowed } = &self.helpers else {
            return;
        };
        let more = shares.borrow(threads.saturating_sub(borrowed.load(Ordering::Relaxed)));
        borrowed.fetch_add(more, Ordering::Relaxed);
        self.schedule_helpers(more);
    }

    fn schedule_helpers(self: &Arc<JoinableRegion>, helpers: usize) {
        use bun_threading::thread_pool::{Batch, Task};
        #[repr(C)]
        struct Helper {
            task: Task,
            region: Arc<JoinableRegion>,
        }
        bun_threading::intrusive_work_task!(Helper, task);
        impl bun_threading::OwnedTask for Helper {
            fn run(self: Box<Self>) {
                self.region.help();
                if let Helpers::Spare { shares, borrowed } = &self.region.helpers {
                    borrowed.fetch_sub(1, Ordering::Relaxed);
                    shares.lend(1);
                }
            }
        }
        if helpers == 0 {
            return;
        }
        let mut batch = Batch::default();
        for _ in 0..helpers {
            batch.push(Batch::from_owned(Box::new(Helper {
                task: Task::default(),
                region: Arc::clone(self),
            })));
        }
        region_pool().schedule_all_at_once(batch);
    }

    fn help(self: &Arc<JoinableRegion>) {
        let joined = self
            .state
            .try_update(Ordering::Acquire, Ordering::Relaxed, |state| {
                (state & JoinableRegion::IS_CLOSED == 0)
                    .then_some(state + JoinableRegion::ONE_HELPER)
            });
        if joined.is_err() {
            return;
        }
        // SAFETY: `state` counts this thread.
        let region = unsafe { &*self.region };
        if let Helpers::Spare { .. } = self.helpers {
            let _lent = region.caches.lend();
            region.works_on_next_run();
        } else {
            region.work_off_asking(&|own| self.ask(region, own));
            self.state
                .fetch_or(JoinableRegion::IS_CLOSED, Ordering::Relaxed);
        }
        let before = self
            .state
            .fetch_sub(JoinableRegion::ONE_HELPER, Ordering::Release);
        if before == JoinableRegion::IS_CLOSED | JoinableRegion::ONE_HELPER {
            bun_threading::Futex::wake(&self.state, 1);
        }
    }

    fn is_closed(&self) -> bool {
        self.state.load(Ordering::Relaxed) & JoinableRegion::IS_CLOSED != 0
    }

    fn close_and_wait_for_helpers(&self) {
        self.state
            .fetch_or(JoinableRegion::IS_CLOSED, Ordering::Relaxed);
        loop {
            let state = self.state.load(Ordering::Acquire);
            if state == JoinableRegion::IS_CLOSED {
                return;
            }
            bun_threading::Futex::wait_forever(&self.state, state);
        }
    }
}

impl<'a> Region<'a> {
    fn new(
        caches: &'a ThreadCaches,
        count: usize,
        run: usize,
        work: &'a (dyn Fn(usize) + Sync),
    ) -> Region<'a> {
        Region {
            caches,
            next: AtomicUsize::new(0),
            count,
            run,
            work,
            panic: FirstPanic::default(),
        }
    }

    /// `work_off` on the calling thread, which at most `helpers` pool threads with nothing else to do join: those that
    /// are idle now, and those that become idle while there are runs left.
    fn work_off_with_idle_threads(&self, helpers: usize) {
        if helpers == 0 {
            return self.work_off();
        }
        let joinable = std::cell::OnceCell::new();
        self.work_off_asking(&|own| {
            if joinable.get().is_none() && region_pool().available_threads() == 0 {
                return;
            }
            let joinable = joinable.get_or_init(|| {
                Arc::new(JoinableRegion {
                    region: std::ptr::from_ref(self).cast::<Region<'static>>(),
                    state: AtomicU32::new(0),
                    helpers: Helpers::Idle {
                        left: AtomicUsize::new(helpers),
                    },
                })
            });
            joinable.ask(self, own);
        });
        if let Some(joinable) = joinable.get() {
            joinable.close_and_wait_for_helpers();
        }
    }

    fn runs_left(&self) -> usize {
        let claimed = self.next.load(Ordering::Relaxed);
        self.count.saturating_sub(claimed).div_ceil(self.run)
    }

    /// `work_off` that calls `ask(1)` before each run. A run that takes long calls `ask(0)` with `ask_idle_threads_to_join`.
    fn work_off_asking(&self, ask: &dyn Fn(usize)) {
        let _lent = self.caches.lend();
        // SAFETY: only the lifetime changes, and the pointer is gone from `ASK_TO_JOIN` when this returns. A run doesn't unwind.
        let erased: *const (dyn Fn(usize) + 'static) = unsafe { core::mem::transmute(ask) };
        let outer = ASK_TO_JOIN.replace(Some(erased));
        loop {
            ask(1);
            if !self.works_on_next_run() {
                break;
            }
        }
        ASK_TO_JOIN.set(outer);
    }

    /// `work_off`, for a thread that already has its caches. Before each run it looks for spare threads to help.
    fn work_off_with_spare_threads(&self, shares: &Shares) {
        loop {
            let claimed = self.next.load(Ordering::Relaxed);
            let runs_left = self.count.saturating_sub(claimed).div_ceil(self.run);
            let helpers = shares.borrow(runs_left.saturating_sub(1));
            if helpers > 0 {
                return region_pool().each_while(
                    (),
                    |(), (), _| {
                        self.work_off();
                        shares.lend(1);
                    },
                    &vec![(); helpers],
                    || self.work_off_with_spare_threads(shares),
                );
            }
            if !self.works_on_next_run() {
                break;
            }
        }
    }

    fn work_off(&self) {
        let _lent = self.caches.lend();
        while self.works_on_next_run() {}
    }

    /// False: no run is left.
    fn works_on_next_run(&self) -> bool {
        let from = self.next.fetch_add(self.run, Ordering::Relaxed);
        if from >= self.count {
            return false;
        }
        bun_core::current_work::ensure_build_signal_stack();
        let has_returned = self.panic.catch(|| {
            for i in from..(from + self.run).min(self.count) {
                (self.work)(i);
            }
        });
        if !has_returned {
            self.next.store(self.count, Ordering::Relaxed);
        }
        has_returned
    }
}

/// For the log of a round: calls, the candidates that they looked at, and the nanoseconds that the callers spent under
/// their locks and in front of them.
struct TimeUnderLocks<'a> {
    totals: &'a [AtomicU64; 4],
    entered: Instant,
}

impl<'a> TimeUnderLocks<'a> {
    fn begin(totals: &'a [AtomicU64; 4], asked: Instant, candidates: usize) -> TimeUnderLocks<'a> {
        let entered = Instant::now();
        let waited = entered.duration_since(asked).as_nanos() as u64;
        for (total, more) in totals.iter().zip([1, candidates as u64, 0, waited]) {
            total.fetch_add(more, Ordering::Relaxed);
        }
        TimeUnderLocks { totals, entered }
    }
}

impl Drop for TimeUnderLocks<'_> {
    fn drop(&mut self) {
        let held = self.entered.elapsed().as_nanos() as u64;
        self.totals[2].fetch_add(held, Ordering::Relaxed);
    }
}

/// A flag that its maker has raised, and that goes down with this.
struct Raised<'a>(&'a AtomicBool);

impl Drop for Raised<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::Release);
    }
}

/// A checker is replaced after it has checked `1 / MIN_TASKS` of the total cost, because its private tables grow with
/// every file. A file that costs more than that is heavy and starts before the others.
const MIN_TASKS: usize = 128;

/// Cost estimate for checking a file: the number of identifiers in its expressions. Each is a symbol to resolve and
/// a type to compute. The text size is a poor predictor: on storybook, tasks partitioned by it take 1.8 times as
/// long as tasks partitioned by the measured time, whereas tasks partitioned by this estimate take 1.1 times as
/// long.
/// A type node is a type to compute too. A declaration file has no expressions, and next.js checks one of 2.9 MB
/// that takes 23% of the check's instructions.
fn cost_of_file(files: &Files<'_>, file: FileId) -> usize {
    let (identifiers, type_nodes) = files.sizes[file.idx()];
    identifiers as usize + type_nodes as usize + 1
}

/// How many workers take the files in program order while a file waits for its recheck, which waits for all files before it.
const WORKERS_IN_PROGRAM_ORDER: usize = 8;

/// A file of this cost takes tens of milliseconds. In a large program that isn't heavy, but too long to begin at the very end.
const MIN_COST_OF_LARGE_FILE: usize = 4_000;
/// A large file begins while this many times its cost is left for each worker: its time grows faster than its cost.
const LEAD_OF_LARGE_FILE: usize = 4;

/// See `is_jammed`. With less left for each worker, the files behind the jam would be the last to end.
const MIN_COST_LEFT_TO_AVOID_JAM: usize = 50_000;
const MIN_FILES_OF_JAM: usize = 4;

/// Returns the indices in `to_check` of the first few files that import a declaration file that costs `heavy_cost` with all
/// that it brings along. However small they are, one of them is the first to resolve and to compare its types.
///
/// A file only counts for the first few imports that bring it along, or each of a thousand icons would be as large as their framework.
fn first_users_of_large_libraries(
    files: &Files<'_>,
    to_check: &[FileId],
    heavy_cost: usize,
) -> FxHashSet<usize> {
    const USERS_PER_LIBRARY: u8 = 3;
    const MOST_TIMES_COUNTED: u8 = 8;
    const MIN_COST_OF_LIBRARY: usize = 2000;
    /// The file that imports such a library, like the client of a generated API, often just passes it on. So it counts as one too.
    const TIMES_HEAVY_OF_HUGE_LIBRARY: usize = 32;
    let is_library = |file: &&FileId| files.module(**file).facts.kind == FileKind::Declaration;
    let mut users_left: Vec<Option<u8>> = vec![None; files.modules.len()];
    let mut times_counted = vec![0; files.modules.len()];
    let mut seen_from = vec![None; files.modules.len()];
    let mut times_heavy = |library: FileId| {
        let (mut cost, mut pending) = (0, vec![library]);
        while let Some(it) = pending.pop() {
            if times_counted[it.idx()] < MOST_TIMES_COUNTED
                && seen_from[it.idx()].replace(library) != Some(library)
            {
                times_counted[it.idx()] += 1;
                cost += cost_of_file(files, it);
                pending.extend(files.module(it).edges.iter().filter(is_library));
            }
        }
        cost / heavy_cost.max(MIN_COST_OF_LIBRARY)
    };
    let mut is_huge = vec![false; files.modules.len()];
    let mut users = FxHashSet::default();
    for (index, &file) in to_check.iter().enumerate() {
        for library in files.module(file).edges {
            if users_left[library.idx()].is_none() && is_library(&library) {
                let times = times_heavy(*library);
                users_left[library.idx()] = Some(if times == 0 { 0 } else { USERS_PER_LIBRARY });
                is_huge[library.idx()] = times >= TIMES_HEAVY_OF_HUGE_LIBRARY;
            }
            if let Some(left @ 1..) = &mut users_left[library.idx()] {
                *left -= 1;
                users.insert(index);
                if is_huge[library.idx()] && !is_library(&&file) {
                    users_left[file.idx()] = Some(USERS_PER_LIBRARY);
                }
            }
        }
    }
    users
}

/// See `TaskSize::ByCostAndThreads`. What lowering has found out about a type goes with the task, and the next task finds it out
/// again: a program of 30,000 files takes 226 G instructions to lower on 16 threads with 16 tasks for each, 220 G with 8 and
/// 215 G with 4, and holds 95 MB and 170 MB more.
const TASKS_PER_THREAD: usize = 8;
/// A thread takes a run of consecutive files from the queue at a time. The run's cost is the remaining cost divided by
/// the number of threads and by this.
const RUNS_PER_THREAD: usize = 4;
/// `RUNS_PER_THREAD` where the files are lowered. A task ends with its run where the next run lies behind it.
const RUNS_PER_THREAD_OF_A_BUILD: usize = 2;

/// From this many root files on, a plain check holds as few trees as it can. A smaller program would only get slower.
const MIN_ROOTS_TO_SPARE_TREES: usize = 2000;

/// A task parses the leaves among this much source in one go. One by one, the parser and the checker evict each other
/// from the processor's caches.
const BYTES_PARSED_TOGETHER: usize = 1 << 20;

/// A thread calls this after each file it has checked. No thread has finished `files_left` of the `files`.
///
/// What a thread frees after a file lies between blocks that stay until the end of the check, so the pages stay
/// resident, and no other thread can use them. On 157 MB of TypeScript that's 22 MB for each thread. Giving it back
/// takes a system call for each gap, and each call interrupts every running thread to flush its TLB.
fn give_back_free_memory(
    files_left: usize,
    files: usize,
    is_time_to_give_back: fn(usize, usize, usize) -> bool,
) {
    thread_local! {
        /// `files_left` after the thread's previous file.
        static LEFT_BEFORE: Cell<usize> = const { Cell::new(0) };
    }
    if is_time_to_give_back(LEFT_BEFORE.replace(files_left), files_left, files) {
        bun_sema::session::give_back_free_memory();
    }
}

/// After each quarter of the files, and after each eighth of the last quarter, when memory use is highest.
fn is_time_to_give_back(before: usize, files_left: usize, files: usize) -> bool {
    let stage = |left: usize| match left * 32 / files {
        part @ ..8 => part,
        part => part / 8 * 8,
    };
    // Otherwise `before` is from another check.
    before < files && stage(files_left) < stage(before)
}

/// After half of the files and after seven eighths. Its tasks free little, and the next one touches most of that again.
fn is_time_to_give_back_in_plain_check(before: usize, files_left: usize, files: usize) -> bool {
    let is_passed = |left: usize| (files_left..before).contains(&left);
    before < files && (is_passed(files / 2) || is_passed(files / 8))
}

/// How many files a task checks. See `PlanOptions::task_size`.
#[derive(Clone, Copy, Default, PartialEq, Eq)]
pub enum TaskSize {
    /// `1 / MIN_TASKS` of the total cost. In a program with fewer files than that, no two files share a task.
    #[default]
    ByCost,
    /// As `ByCost`, with at least `TASKS_PER_THREAD` tasks for each thread. The tasks that run hold their private tables,
    /// and a build also the trees that they have read and those of the files that were lowered since they began. So all
    /// of them together get a small share of the program, however large it is.
    ByCostAndThreads,
    OneFile,
    /// Every file that its thread takes from the queue, for as long as they're in program order. With one thread and
    /// `Request::order` 1, one task checks the whole program.
    Unlimited,
}

/// How a request is run.
#[derive(Clone, Copy, Default)]
pub struct PlanOptions {
    /// Which files share a task normally depends on their cost and on which thread is free. The output doesn't depend
    /// on it, and tests use this and `discards_first_visits` to verify that.
    pub task_size: TaskSize,
    /// The first visit of every file is discarded like one that ends with an invalid commit, so the file is rechecked.
    /// Trees are parsed late and trimmed too, however small the program or the file.
    pub discards_first_visits: bool,
    /// `iterateBaseline`: `Request::after_file` is called at the end for every declaration file and JSON file that isn't
    /// checked. Otherwise only the project's own declaration files are visited, with the files that are checked.
    pub visits_unchecked_files: bool,
    /// Only the files of a program that are in `Request::paths` are checked, not what they import. The types of their
    /// imports are computed on demand, as in an editor.
    pub checks_only_requested_paths: bool,
    /// `--no-follow-imports`: like `checks_only_requested_paths`, and each file gets the errors that a check of its whole
    /// project reports in it. So every root file is loaded, a page leads nowhere, and a file that the project doesn't have
    /// isn't added to it but is an error, like a directory.
    pub reports_only_requested_paths: bool,
    /// Only for a request that `stops_like_tsc`, has no `after_file`, and provides no files.
    pub incremental: Incremental,
    /// `Report::times_of_files`
    pub times_files: bool,
    /// Without a configuration file the defaults are `tsc`'s where `bun init` writes otherwise: the library is the default
    /// for the target, which has the DOM, in place of `ESNext` alone, and Bun's types aren't named though they're installed.
    pub takes_defaults_of_tsc: bool,
    /// A program whose project hasn't installed `@types/bun` is checked as if it had, with the packages below this directory
    /// (`Options::type_root_of_last_resort`). The caller provides their files (`Provided::already_read`).
    pub type_root_of_last_resort: Option<&'static [u8]>,
    /// `Options::declarations_of_last_resort`. The caller provides the file (`Provided::already_read`).
    pub declarations_of_last_resort: Option<&'static [u8]>,
    /// `Options::takes_aot_sources_last`, unless the project itself names the condition "aot".
    pub takes_aot_sources_last: bool,
    /// `useSourceOfProjectReferenceRedirect`, as in an editor: an import that leads into a referenced project reads its
    /// source, even if it specifies a declaration file that the project would emit. No referenced project is checked
    /// for the sake of another, and nothing is emitted.
    pub reads_sources_of_references: bool,
    /// `GetCurrentDirectory` of a program is its configuration file's directory, like that of a tsserver
    /// `ConfiguredProject`. Without a configuration file it's `Request::cwd`, which is also what it is when this is
    /// off.
    pub uses_project_directory_as_cwd: bool,
    /// The caller ignores what's reported about the checked files. So no `Diagnostic` is built for it, because each one
    /// copies the lines around it, which in a one-line bundle is a copy of the file. And the files aren't checked:
    /// `Request::after_file` requests the types it needs. See `Requested::Types`.
    pub skips_file_diagnostics: bool,
    /// The configuration file of a path is looked for no further up than the directory that has its `package.json`
    /// (`config::find_config_of_package`), and not from the working directory.
    pub stays_inside_package: bool,
    /// A file of `Request::paths` is only checked in a project that includes it: the project of the nearest
    /// configuration file or one that it references, or else the same for the configuration files further up
    /// (`findOrCreateDefaultConfiguredProjectWorker`). A file that no project includes isn't checked.
    pub requires_including_project: bool,
    /// With `requires_including_project`: `Request::project` isn't the project of every file. It's the project of
    /// the files that no project includes, which are checked after all. It's never rejected, and shares no parsed file
    /// with the others. Only applies if the request has more programs than threads. Otherwise those files stay
    /// unchecked, because a separate request after this one has all the threads for them, and this request's memory is
    /// free by then.
    pub project_is_fallback: bool,
    /// `CreateProgram` of tsgolint: there's no program for a configuration file that has an error, either in itself or
    /// in what the program reports about its options and files (`GetProgramDiagnostics`). No file is checked in it. See
    /// `Report::rejected_programs`.
    pub rejects_broken_configurations: bool,
    /// A program's `lib.*.d.ts` files come from the `typescript` installed for it: the first `node_modules/typescript`
    /// from the configuration file's directory upwards, if it has the files that `lib` and `target` require. Otherwise
    /// they're `Request::libs`. That way this reads the same declaration of `Element` as the project's own compiler.
    /// The configuration file is also interpreted the way that compiler does. See `resolve::INSTALLED_VERSION`.
    pub prefers_project_typescript_libs: bool,
    /// `a + b as T * c`, `a ** b as T ** c` and `-a as T ** b` are no syntax errors, and `<#a />` is an element named
    /// `#a`. `bun lint` reads the trees of the programs, and typescript-eslint's parser accepts all four. oxlint accepts
    /// the second and the third.
    pub parses_as_before_typescript_7_1: bool,
    /// Selects what a request's programs share, parsed once and kept until the end (`program::Run`). Off (`bun check`):
    /// the declaration files. On (`bun lint`): every file, including sources, because a typed run over a monorepo loads
    /// the same sources for a hundred programs.
    pub shares_every_file: bool,
    /// Nothing is checked. The caller only wants `Report::globals`. Of a project's root files, only those that can
    /// declare a global are loaded, judged by `may_declare_a_global`, plus the libraries and the
    /// `types` as always. Of their imports, only what declaration files import is loaded. A file of `Request::paths`
    /// with no configuration file above it isn't in any program, and nothing is reported for a program for which
    /// `Files::global_names` returns `None` or whose packages aren't installed.
    pub only_globals: bool,
    /// The memory of the machine, or of the container the process runs in. A request's programs run at the same time as
    /// long as they fit in a quarter of it. 0 means unknown, and they run one after the other.
    pub memory: usize,
}

/// The progress of a check. Read from another thread.
#[derive(Default)]
pub struct Progress {
    /// The number of files to check. 0 while the program is still loading.
    pub to_check: AtomicUsize,
    pub checked: AtomicUsize,
    /// The same in bytes of source, which predicts the remaining time better, because the largest files are checked
    /// first.
    pub bytes_to_check: AtomicUsize,
    pub bytes_checked: AtomicUsize,
    /// The number of errors found so far.
    pub errors: AtomicUsize,
}

/// A command-line compiler option and its value. `null` unsets the option.
#[derive(Clone)]
pub struct CompilerOption(Vec<u8>, Json);

/// The `Tristate` of the boolean command-line option `name`.
pub fn tristate(compiler_options: &[CompilerOption], name: &[u8]) -> Option<bool> {
    let option = compiler_options.iter().rfind(|option| option.0 == name)?;
    option.1.as_bool()
}

pub enum FlagError {
    /// No compiler option has this name.
    Unknown,
    /// The option requires a value and none was given, or it can't be given on a command line.
    NeedsValue,
    /// The option doesn't accept the value. Holds an enum's allowed values.
    BadValue(Vec<&'static [u8]>),
}

/// True if the compiler option `name`, matched case-insensitively, is a boolean, so its value may be omitted.
fn is_boolean_compiler_option(name: &[u8]) -> bool {
    bun_sema::config_options::choices(name) == Some(&[b"true".as_slice(), b"false"][..])
}

/// Parses `--name value` like `tsc`. `name` is matched case-insensitively. A boolean without a value is `true`.
fn compiler_option_from_flag(
    name: &[u8],
    value: Option<&[u8]>,
) -> Result<CompilerOption, FlagError> {
    use bun_sema::config_options::{choices, from_text, invalid_enum_type, possible_option};
    // These make `tsc` do something other than compile. A configuration file may contain them, with no effect.
    if [&b"all"[..], b"init", b"version"]
        .iter()
        .any(|it| name.eq_ignore_ascii_case(it))
    {
        return Err(FlagError::Unknown);
    }
    if let Some(b"null") = value {
        let name = possible_option(name).ok_or(FlagError::Unknown)?;
        return Ok(CompilerOption(name.to_vec(), Json::Null));
    }
    let (allowed, is_boolean) = (choices(name), is_boolean_compiler_option(name));
    let value = match value {
        Some(value) => value,
        None if is_boolean => b"true",
        // `from_text` with an arbitrary text distinguishes an unknown option from one that needs a value.
        None if allowed.is_some() || from_text(name, b"0").is_some() => {
            return Err(FlagError::NeedsValue);
        }
        None => return Err(FlagError::Unknown),
    };
    match from_text(name, value) {
        Some((name, value)) => match invalid_enum_type(name, &value) {
            Some(allowed) => Err(FlagError::BadValue(allowed)),
            None => Ok(CompilerOption(name.to_vec(), value)),
        },
        None if allowed.is_some() || from_text(name, b"0").is_some() => {
            Err(FlagError::BadValue(Vec::new()))
        }
        None => Err(FlagError::Unknown),
    }
}

/// A command-line flag that was rejected.
pub struct RejectedFlag {
    /// As written, up to `=`.
    pub flag: Vec<u8>,
    pub value: Option<Vec<u8>>,
    pub error: FlagError,
}

/// The result of `parseCommandLineWorker` for a command line's arguments.
#[derive(Default)]
pub struct CommandLine {
    /// `fileNames`
    pub paths: Vec<Vec<u8>>,
    /// `--project`
    pub project: Option<Vec<u8>>,
    /// `--build`, which need not be the first argument.
    pub build: bool,
    /// `--runExternalCode`, if it's among the arguments themselves. In a response file it's an error, because only
    /// the person who runs the command may allow a project to run programs.
    pub runs_external_code: bool,
    /// The other `options`.
    pub compiler_options: Vec<CompilerOption>,
    /// The `errors` about response files. See `Request::errors`.
    pub errors: Vec<Diagnostic>,
    /// The other `errors`. A caller may know more flags, and it words these errors itself.
    pub rejected: Vec<RejectedFlag>,
}

/// `shortOptionNames` of the options that are known here. Both names include their dashes.
pub const SHORT_OPTION_NAMES: &[(&[u8], &[u8])] = &[
    (b"-b", b"--build"),
    (b"-d", b"--declaration"),
    (b"-i", b"--incremental"),
    (b"-m", b"--module"),
    (b"-p", b"--project"),
    (b"-q", b"--quiet"),
    (b"-t", b"--target"),
];

/// `getInputOptionName`, and the first half of `GetOptionDeclarationFromName`.
fn get_input_option_name(flag: &[u8]) -> &[u8] {
    let name = flag.strip_prefix(b"-").unwrap_or(flag);
    let name = name.strip_prefix(b"-").unwrap_or(name);
    let mut short_option_names = SHORT_OPTION_NAMES.iter();
    let long = short_option_names.find(|(short, _)| short[1..].eq_ignore_ascii_case(name));
    long.map_or(name, |(_, long)| &long[2..])
}

/// True if the argument `s` is `--runExternalCode`, with or without a value after `=`.
pub fn is_run_external_code_flag(s: &[u8]) -> bool {
    let flag = strings::split_once_char(s, b'=').map_or(s, |it| it.0);
    flag.starts_with(b"-") && get_input_option_name(flag).eq_ignore_ascii_case(b"runExternalCode")
}

/// `commandLineParser`
struct CommandLineParser<'a> {
    /// `currentDirectory`, in the checker's path format.
    cwd: &'a [u8],
    /// The response files being read, outermost first.
    response_files: Vec<Vec<u8>>,
    parsed: CommandLine,
}

/// `parseCommandLineWorker`. `cwd` is a native path.
pub fn parse_command_line(args: &[&[u8]], cwd: &[u8]) -> CommandLine {
    let cwd = host::from_native(cwd);
    let mut parser = CommandLineParser {
        cwd: &cwd,
        response_files: Vec::new(),
        parsed: CommandLine::default(),
    };
    parser.parse_strings(args);
    parser.parsed
}

impl CommandLineParser<'_> {
    /// `parseStrings`
    fn parse_strings(&mut self, args: &[&[u8]]) {
        let mut i = 0;
        while let Some(&s) = args.get(i) {
            i += 1;
            match s {
                [] => {}
                [b'@', file_name @ ..] => self.parse_response_file(file_name),
                [b'-', ..] => i = self.parse_option_value(args, i, s),
                _ => self.parsed.paths.push(s.to_vec()),
            }
        }
    }

    /// `parseResponseFile`
    fn parse_response_file(&mut self, file_name: &[u8]) {
        let file_name = join(self.cwd, file_name);
        if self.response_files.contains(&file_name) {
            return;
        }
        // `tryReadFile`. The original's stack grows with a long chain of files.
        let text = match bun_core::StackCheck::init().is_safe_to_recurse() {
            true => host::read_at(&file_name, false),
            false => None,
        };
        let Some(text) = text else {
            let cannot_read = global(5083, &[displayed_path(&file_name)]);
            return self.parsed.errors.push(cannot_read);
        };
        let (mut args, mut pos) = (Vec::new(), 0);
        while pos < text.len() {
            while pos < text.len() && text[pos] <= b' ' {
                pos += 1;
            }
            if pos >= text.len() {
                break;
            }
            let start = pos;
            if text[pos] == b'"' {
                pos += 1;
                while pos < text.len() && text[pos] != b'"' {
                    pos += 1;
                }
                if pos < text.len() {
                    args.push(&text[start + 1..pos]);
                    pos += 1;
                } else {
                    let unterminated = global(6045, &[displayed_path(&file_name)]);
                    self.parsed.errors.push(unterminated);
                }
            } else {
                while pos < text.len() && text[pos] > b' ' {
                    pos += 1;
                }
                args.push(&text[start..pos]);
            }
        }
        self.response_files.push(file_name);
        self.parse_strings(&args);
        self.response_files.pop();
    }

    /// `parseOptionValue` for the flag `s`, which precedes `args[i]`. Returns the index of the next argument. Unlike
    /// the original, this also accepts the value after `=`.
    fn parse_option_value(&mut self, args: &[&[u8]], i: usize, s: &[u8]) -> usize {
        let (flag, inline_value) = match strings::index_of_char_usize(s, b'=') {
            Some(at) => (&s[..at], Some(&s[at + 1..])),
            None => (s, None),
        };
        let name = get_input_option_name(flag);
        if name.eq_ignore_ascii_case(b"build") {
            self.parsed.build = true;
            return i;
        }
        if is_run_external_code_flag(s) {
            let is_value = |next: &&[u8]| matches!(*next, b"true" | b"false" | b"null");
            let next = args.get(i).copied().filter(is_value);
            let next = next.filter(|_| inline_value.is_none());
            if self.response_files.is_empty() {
                self.parsed.runs_external_code =
                    matches!(inline_value.or(next), None | Some(b"true"));
            } else {
                self.parsed.errors.push(global(6266, &["runExternalCode"]));
            }
            return i + usize::from(next.is_some());
        }
        // A boolean only consumes the next argument if that's one of its values.
        let is_value = |next: &&[u8]| {
            !is_boolean_compiler_option(name) || matches!(*next, b"true" | b"false" | b"null")
        };
        let next = match inline_value {
            Some(_) => None,
            None => args.get(i).copied().filter(is_value),
        };
        let consumes_next = match compiler_option_from_flag(name, inline_value.or(next)) {
            Ok(CompilerOption(name, value))
                if bun_sema::config_options::is_file_path(&name)
                    && (value.as_str())
                        .is_some_and(|path| config::is_network_path_value(path, self.cwd)) =>
            {
                let path = value.as_str().unwrap_or_default();
                self.parsed.errors.push(global(5116, &[path]));
                true
            }
            Ok(CompilerOption(name, value)) => {
                // An empty list means `ParseListTypeOption` saw a flag, which isn't consumed and stays the next
                // argument.
                let consumes_next = value != Json::Array(Vec::new());
                if name == b"project" {
                    self.parsed.project = value.as_str().map(<[u8]>::to_vec);
                } else {
                    let options = &mut self.parsed.compiler_options;
                    options.retain(|option| option.0 != name);
                    options.push(CompilerOption(name, value));
                }
                consumes_next
            }
            Err(error) => {
                let is_known = !matches!(error, FlagError::Unknown);
                self.parsed.rejected.push(RejectedFlag {
                    flag: flag.to_vec(),
                    value: inline_value.or(next).map(<[u8]>::to_vec),
                    error,
                });
                is_known
            }
        };
        i + usize::from(next.is_some() && consumes_next)
    }
}

/// Returns the command-line options, followed by `noEmit`, since nothing is ever emitted.
fn overriding_options(request: &Request, is_build: bool) -> Vec<(Vec<u8>, Json)> {
    // `convertToOptionsWithAbsolutePaths`: a path on the command line is relative to the working directory, not to the
    // configuration file it overrides.
    let cwd = host::from_native(request.cwd);
    let absolute = |value: &Json| match value {
        Json::String(path) => Json::String(host::from_argument(&cwd, path)),
        other => other.clone(),
    };
    request
        .compiler_options
        .iter()
        .map(|CompilerOption(name, value)| {
            let value = match value {
                _ if !bun_sema::config_options::is_file_path(name) => value.clone(),
                Json::Array(paths) => Json::Array(paths.iter().map(absolute).collect()),
                path => absolute(path),
            };
            (name.clone(), value)
        })
        // A caller that rejects broken configurations wants what `tsc -p` reports about them, including output paths
        // (5011, 5055).
        .chain(
            (!is_build && !request.build && !request.plan_options.rejects_broken_configurations)
                .then(|| (b"noEmit".to_vec(), Json::Bool(true))),
        )
        .collect()
}

/// Returns the `node_modules/typescript` nearest to the configuration file at `config`.
fn installed_typescript(host: &dyn Host, config: &[u8]) -> Option<Vec<u8>> {
    ancestors(parent_directory(config))
        .map(|directory| inside(directory, b"node_modules/typescript"))
        .find(|package| host.is_dir(package))
}

/// `resolve::INSTALLED_VERSION` for the configuration file at `config`. See
/// `PlanOptions::prefers_project_typescript_libs`.
fn installed_typescript_defaults(
    host: &dyn Host,
    request: &Request,
    config: &[u8],
) -> Option<(Vec<u8>, Json)> {
    if !request.plan_options.prefers_project_typescript_libs {
        return None;
    }
    installed_version(host, config)
}

/// `resolve::INSTALLED_VERSION`
fn installed_version(host: &dyn Host, config: &[u8]) -> Option<(Vec<u8>, Json)> {
    version_of_typescript_at(host, &installed_typescript(host, config)?)
}

fn version_of_typescript_at(host: &dyn Host, package: &[u8]) -> Option<(Vec<u8>, Json)> {
    let text = host.read(&inside(package, b"package.json"))?;
    let fields = host.parse_package_json(Session::new().arena(), &text)?;
    let version = fields.get(b"version")?.as_str()?;
    let minor = strings::index_of_char_usize(version, b'.')? + 1;
    let end = minor + strings::index_of_char_usize(&version[minor..], b'.')?;
    let version: f64 = std::str::from_utf8(&version[..end]).ok()?.parse().ok()?;
    let name = bun_sema::resolve::INSTALLED_VERSION.to_vec();
    Some((name, Json::Number(version)))
}

/// The TypeScript version that the type checker is a port of.
pub use bun_sema::resolve::VERSION_C as TYPESCRIPT_VERSION;

/// The location of TypeScript's `lib.*.d.ts` files.
#[derive(Copy, Clone)]
pub enum Libs<'a> {
    /// In the executable.
    Bundled(host::BundledLibs),
    /// In a directory, as a native path.
    Directory(&'a [u8]),
}

/// `Request::listed_projects`
pub trait ListedProjects: Sync {
    /// Returns the configuration files for the file at `path`, as absolute paths in the checker's format.
    fn of(&self, path: &[u8], case_sensitivity: CaseSensitivity) -> &[Vec<u8>];
}

#[derive(Clone, Copy)]
pub struct Request<'a> {
    /// The working directory, as a native path.
    pub cwd: &'a [u8],
    /// `--project`: a configuration file, or a directory with a `tsconfig.json` in it.
    pub project: Option<&'a [u8]>,
    /// `parserOptions.project` of typescript-eslint, without `project`: a file of `paths` is checked in the first of
    /// these projects that has it among its root files (`getWatchProgramsForProjects`). The projects they reference
    /// aren't searched. A file that none of them has is checked as if there were no list.
    pub listed_projects: Option<&'a dyn ListedProjects>,
    /// `-b`: `tscBuildCompilation`, even for a project without `references`. Without `project`, the single entry of
    /// `paths` is the project, or else the working directory.
    pub build: bool,
    /// `commandLine.Errors`. If there are any, they are the report.
    pub errors: &'a [Diagnostic],
    /// Files and directories to check instead of all the project's files. The options are still the project's.
    pub paths: &'a [Vec<u8>],
    /// `paths` are the entry points of what is then run or bundled. JavaScript among them is loaded for what it
    /// imports, whatever `allowJs` is set to. Its own errors are those of `checkJs`.
    pub are_entry_points: bool,
    /// `Host::script_kind` of the `paths` whose names don't tell what they're run as.
    pub script_kinds: &'a [(Vec<u8>, ScriptKind)],
    /// `--loader .js:ts`: `Host::extra_file_extensions`, which is also `Host::script_kind` of the project's files that
    /// have these extensions.
    pub script_kinds_by_extension: &'a [(Vec<u8>, ScriptKind)],
    /// `--conditions` of what is run or bundled, besides `customConditions`.
    pub conditions: &'a [Box<[u8]>],
    /// Compiler options given on the command line. They override the configuration file, including those of referenced
    /// projects.
    pub compiler_options: &'a [CompilerOption],
    /// `0`: the number of cores.
    pub threads: usize,
    pub libs: Libs<'a>,
    /// Updated during the check, for a caller that displays progress.
    pub progress: Option<&'a Progress>,
    /// The order in which the files are queued. 1: the largest first. Any other odd number: by index * `order` (mod
    /// 2^32), a fixed permutation. The output doesn't depend on it, and tests use this to verify that.
    pub order: u32,
    pub plan_options: PlanOptions,
    /// Like `tsc`: if there are parse errors, only those are reported. Otherwise, if the options are inconsistent, only
    /// that is reported. Type errors come only after that.
    pub stops_like_tsc: bool,
    /// Uses TypeScript's wording verbatim where Bun would rephrase it (`bun add -d` for `npm i --save-dev`). For
    /// comparison with TypeScript.
    pub uses_typescript_wording: bool,
    /// Called for each file right after it's checked, on the thread that checked it, while the file-local types are
    /// still alive. This is how to read the type of every expression. A discarded task's files are rechecked, so this
    /// can be called more than once for a file, and the last call counts.
    pub after_file: Option<&'a (dyn Fn(&mut bun_sema::check::Checker<'_, '_>, FileId) + Sync)>,
    /// Called with the loaded program, before any of it is checked.
    #[cfg(test)]
    pub loaded: Option<&'a (dyn Fn(&Program) + Sync)>,
}

/// One pass over the queue of files, as it ran.
#[cfg(test)]
#[derive(Clone)]
pub struct RoundReport {
    pub tasks: usize,
    pub files: usize,
}

/// A diagnostic, ready to be formatted.
#[derive(Clone, Debug)]
pub struct Diagnostic {
    /// The file, in the checker's path format. Empty for a configuration error.
    pub path: Vec<u8>,
    /// Byte offsets.
    pub start: u32,
    /// Before `start` for a missing value in a JSON file, which decides the order.
    pub end: u32,
    /// `Loc` is `UndefinedTextRange`, which comes before offset 0: `NewCompilerDiagnostic`.
    pub has_undefined_range: bool,
    /// 1-based. Columns count UTF-16 code units, like TypeScript's.
    pub line: u32,
    pub column: u32,
    pub end_line: u32,
    pub end_column: u32,
    pub code: u32,
    pub category: Category,
    /// The message. Lines after the first are the elaboration, indented by two spaces per level.
    pub text: Vec<u8>,
    /// `MessageArgs` and `MessageChain`, which `text` is built from.
    pub args: Box<[Box<[u8]>]>,
    pub message_chain: Vec<MessageChain>,
    /// Lines of the file from `source_line` on, without their line terminators: a few before the error, the lines it
    /// spans, a few after.
    pub source: Vec<Vec<u8>>,
    pub source_line: u32,
    /// Related information: `'x' is declared here.` These entries have no related information themselves.
    pub related: Vec<Diagnostic>,
    /// The project of a build that reported it, in build order. A file that two projects include counts as a file of
    /// each, just as it's a `SourceFile` of each program.
    pub project: u32,
    /// `Source()`: what precedes the code instead of `TS`, for an error that a content mapper wrote. Empty otherwise.
    pub external_source: Box<[u8]>,
    /// Set for an error in a file that a content mapper produced, if it's displayed somewhere else than where the
    /// checker found it.
    pub found_at: Option<Box<FoundAt>>,
    pub class: DiagnosticClass,
    pub subject: DiagnosticSubject,
    pub file: Option<FileId>,
}

/// `File().FileName()` and `Loc()` of a diagnostic, which `CompareDiagnostics` orders by.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FoundAt {
    pub path: Vec<u8>,
    pub start: u32,
    pub end: u32,
}

impl Diagnostic {
    /// Returns the code as it's printed: `TS2322`. `None` for one of Bun's own diagnostics, which have no code.
    pub fn code_label(&self) -> Option<Vec<u8>> {
        let source: &[u8] = match (&self.external_source[..], self.code) {
            (b"", 0) => return None,
            (b"", _) => b"TS",
            (source, _) => source,
        };
        Some([source, (self.code as i32).to_string().as_bytes()].concat())
    }

    /// `getDiagnosticPath`
    pub fn found_in(&self) -> &[u8] {
        self.found_at.as_ref().map_or(&self.path, |it| &it.path)
    }
}

/// `taskResult.builder`: how much of a `Report` one task of a build printed.
#[derive(Clone, Copy)]
pub struct TaskOutput {
    pub resolution_trace: usize,
    pub diagnostics: usize,
    pub listed_files: usize,
}

/// A file that isn't fully checked.
#[derive(Clone, PartialEq, Eq, PartialOrd, Ord)]
pub struct Incomplete {
    pub path: Vec<u8>,
    pub because: IncompleteBecause,
}

#[derive(Copy, Clone, PartialEq, Eq, PartialOrd, Ord)]
pub enum IncompleteBecause {
    /// The stack was too small for a checker query, which was abandoned.
    OutOfStack {
        /// `hir::File::deepest_nesting`
        deepest_nesting: u32,
    },
    /// `hir::File::ran_out_of_stack`: the stack was too small for the tree.
    NestedTooDeeply { at: Option<(u32, u32)> },
}

impl Incomplete {
    /// Returns the message about the file, which is displayed as `path`.
    pub fn message(&self, path: &[u8]) -> Vec<u8> {
        let (before, after): (&[u8], &[u8]) = match self.because {
            IncompleteBecause::NestedTooDeeply { .. } => (
                b"the code in ",
                b" is nested too deeply: errors in this file may be missing.",
            ),
            IncompleteBecause::OutOfStack { .. } => (
                b"ran out of stack in ",
                b". This is a bug in Bun: errors in this file may be missing.",
            ),
        };
        [before, path, after].concat()
    }
}

/// A program that wasn't created, because its configuration file can't be read or because of
/// `PlanOptions::rejects_broken_configurations`.
pub struct RejectedProgram {
    pub config_path: Vec<u8>,
    /// The errors from reading the configuration file, or else the program's errors about its options and files.
    pub diagnostics: Vec<Diagnostic>,
    /// The files of `Request::paths` that would have been checked in it, each a `tspath.Path`.
    pub files: Vec<Vec<u8>>,
}

/// A program in which only some files were requested, and whose configuration file has neither `include` nor `files`,
/// and doesn't extend one that has. So it includes every file below it.
pub struct WithoutInclude {
    pub config_path: Vec<u8>,
    /// Number of files it includes.
    pub included: usize,
    /// Number of files of `Request::paths` that were checked in it.
    pub requested_files: usize,
    /// The first of them, a `tspath.Path`.
    pub example: Vec<u8>,
    pub load_time: Duration,
}

/// `PlanOptions::only_globals`
pub struct GlobalsOf {
    /// The files of `Request::paths` that are in the program, each a `tspath.Path`. Sorted.
    pub files: Vec<Vec<u8>>,
    pub names: Vec<GlobalName>,
    /// `checkJs`
    pub checks_javascript: bool,
}

#[derive(Default)]
pub struct Report {
    /// Sorted like TypeScript sorts them: diagnostics without a file first, then by path and position.
    pub diagnostics: Vec<Diagnostic>,
    /// Files whose errors may be incomplete.
    pub incomplete: Vec<Incomplete>,
    /// `Host::take_unreadable`: the source files that couldn't be read. Each was checked as an empty file.
    pub unreadable: Vec<Vec<u8>>,
    pub rejected_programs: Vec<RejectedProgram>,
    pub without_include: Vec<WithoutInclude>,
    pub globals: Vec<GlobalsOf>,
    /// True if `@types/bun` is installed where a checked project would resolve it.
    pub has_bun_types_installed: bool,
    /// By `package.json`.
    pub not_installed: Vec<NotInstalled>,
    /// The scripts of pages that checked files import, which aren't in those files' program.
    scripts_elsewhere: Vec<Vec<u8>>,
    /// `UseCaseSensitiveFileNames`
    pub case_sensitivity: CaseSensitivity,
    /// `--quiet`, which only a command line can set. No diagnostic is printed.
    pub is_quiet: bool,
    /// `listFiles`: the lines. Under `explainFiles` they're what `ExplainFiles` prints. Otherwise, under `listFiles` or
    /// `listFilesOnly`, they're the program's files in program order.
    pub listed_files: Vec<Vec<u8>>,
    /// `traceResolution`: the lines, in order.
    pub resolution_trace: Vec<Vec<u8>>,
    /// The tasks of a build, in build order. Their output is at the end of `resolution_trace`, `diagnostics` and
    /// `listed_files`, and each task's output is printed together.
    pub tasks: Vec<TaskOutput>,
    pub files_loaded: usize,
    /// With several projects: the number of parses they share. A file that two of them load counts twice in
    /// `files_loaded`, and once here if both parse it the same way.
    pub shared_parses: usize,
    pub files_checked: usize,
    /// The files among `files_checked` whose results are those of an earlier run. See `PlanOptions::incremental`.
    pub files_reused: usize,
    /// The files that would have been checked in a program with an error in its syntax, its options or its global
    /// types. As in `tsc`, nothing else is reported for such a program.
    pub files_not_checked: usize,
    /// The files among `files_checked` whose types aren't checked, because `noCheck` is on.
    pub files_with_no_check: usize,
    /// The number of tasks that checked them. See `PlanOptions::task_size`.
    pub tasks_run: usize,
    #[cfg(test)]
    pub rounds: Vec<RoundReport>,
    /// Number of projects reported, if `references` are followed. Otherwise 0.
    pub projects_checked: usize,
    /// The configuration file has `references` and no files of its own, and `--build` wasn't given. `tsc` checks
    /// nothing in that case.
    pub follows_references: bool,
    /// `Options::writes_declaration_files`: each source file that a declaration file is emitted for, and the emitted
    /// text.
    pub declaration_files: Vec<(Vec<u8>, Vec<u8>)>,
    pub load_time: Duration,
    pub check_time: Duration,
    /// `PlanOptions::times_files`: how long each checked file took, in no order. What one file is the first to ask about another
    /// counts for the one that asks. A file that is checked again, or in several projects, has an entry for each.
    pub times_of_files: Vec<(Vec<u8>, Duration)>,
    /// The maximum stack usage of any file, in bytes.
    pub deepest_stack: usize,
    /// `Checker::work` of all the checkers together.
    pub queries: usize,
}

impl Report {
    /// True if the exit code is 0: there are no errors, and nothing was left unchecked.
    pub fn is_ok(&self) -> bool {
        self.error_count() == 0 && self.incomplete.is_empty()
    }

    pub fn error_count(&self) -> usize {
        self.diagnostics
            .iter()
            .filter(|d| d.category == Category::Error)
            .count()
    }

    /// Adds the result of checking another project. The diagnostics are left unsorted.
    fn merge(&mut self, other: Report) {
        self.diagnostics.extend(other.diagnostics);
        self.incomplete.extend(other.incomplete);
        self.unreadable.extend(other.unreadable);
        self.rejected_programs.extend(other.rejected_programs);
        self.without_include.extend(other.without_include);
        self.globals.extend(other.globals);
        self.listed_files.extend(other.listed_files);
        self.scripts_elsewhere.extend(other.scripts_elsewhere);
        self.resolution_trace.extend(other.resolution_trace);
        self.tasks.extend(other.tasks);
        self.has_bun_types_installed |= other.has_bun_types_installed;
        self.files_loaded += other.files_loaded;
        self.shared_parses += other.shared_parses;
        self.files_checked += other.files_checked;
        self.files_reused += other.files_reused;
        self.files_not_checked += other.files_not_checked;
        self.files_with_no_check += other.files_with_no_check;
        self.tasks_run += other.tasks_run;
        #[cfg(test)]
        self.rounds.extend(other.rounds);
        self.check_time += other.check_time;
        self.times_of_files.extend(other.times_of_files);
        self.deepest_stack = self.deepest_stack.max(other.deepest_stack);
        self.queries += other.queries;
    }

    /// `BuildTask.report`
    fn report_task(&mut self, task: Report) {
        self.tasks.push(TaskOutput {
            resolution_trace: task.resolution_trace.len(),
            diagnostics: task.diagnostics.len(),
            listed_files: task.listed_files.len(),
        });
        self.merge(task);
    }
}

/// The number of lines before and after an error that are stored with it. The layout decides how many of them are
/// shown.
const LINES_BEFORE: u32 = 3;
const LINES_AFTER: u32 = 2;
/// A longer line isn't hand-written. No layout shows it, and only one character more than this is stored
/// (`Diagnostic::source`), because a one-line bundle can have thousands of errors.
pub const MAX_SHOWN_LINE: usize = 1000;

/// The options used when there's no configuration file: the ones `bun init` writes, without the purely stylistic rules.
fn default_compiler_options() -> Json {
    let text = |value: &[u8]| Json::String(value.to_vec());
    let options: [(&[u8], Json); 12] = [
        (b"lib", Json::Array(vec![text(b"ESNext")])),
        (b"target", text(b"ESNext")),
        (b"module", text(b"Preserve")),
        (b"moduleDetection", text(b"force")),
        (b"jsx", text(b"react-jsx")),
        (b"allowJs", Json::Bool(true)),
        (b"moduleResolution", text(b"bundler")),
        (b"allowImportingTsExtensions", Json::Bool(true)),
        (b"verbatimModuleSyntax", Json::Bool(true)),
        (b"noEmit", Json::Bool(true)),
        (b"strict", Json::Bool(true)),
        (b"skipLibCheck", Json::Bool(true)),
    ];
    Json::Object(options.map(|(name, value)| (name.to_vec(), value)).into())
}

fn global(code: u32, args: &[impl AsRef<[u8]>]) -> Diagnostic {
    new_compiler_diagnostic(code, args.iter().map(|arg| arg.as_ref().into()).collect())
}

/// An error of Bun's own, which has no number and no file. The text is an argument too, because two diagnostics with equal
/// arguments are one.
fn without_code(text: &[&[u8]]) -> Diagnostic {
    let text = text.concat();
    Diagnostic {
        code: 0,
        args: Box::new([text.as_slice().into()]),
        text,
        ..global(18003, &[""; 0])
    }
}

/// `NewCompilerDiagnostic`
fn new_compiler_diagnostic(code: u32, args: Box<[Box<[u8]>]>) -> Diagnostic {
    let (category, template) =
        messages::message(code).unwrap_or((Category::Error, "Unknown error."));
    let mut text = Vec::new();
    messages::format(&mut text, template, &args);
    Diagnostic {
        path: Vec::new(),
        start: 0,
        end: 0,
        has_undefined_range: true,
        line: 0,
        column: 0,
        end_line: 0,
        end_column: 0,
        code,
        category,
        text,
        args,
        message_chain: Vec::new(),
        source: Vec::new(),
        source_line: 0,
        related: Vec::new(),
        project: 0,
        external_source: Box::default(),
        found_at: None,
        class: DiagnosticClass::of_code(code),
        subject: DiagnosticSubject::None,
        file: None,
    }
}

/// Converts `ConfigError::chain` to a `MessageChain`. Each element goes under the last element of the level above.
fn message_chain_of(lines: &[(u32, u32, Vec<Vec<u8>>)]) -> Vec<MessageChain> {
    let mut chain: Vec<MessageChain> = Vec::new();
    for (level, code, args) in lines {
        let mut under = &mut chain;
        for _ in 1..*level {
            if under.is_empty() {
                break;
            }
            under = &mut under.last_mut().unwrap().message_chain;
        }
        under.push(MessageChain {
            code: *code,
            args: args.iter().map(|arg| arg.as_slice().into()).collect(),
            message_chain: Vec::new(),
        });
    }
    chain
}

/// TypeScript's messages tell how to install types with npm. This rewrites them for Bun.
fn with_bun_commands(text: Vec<u8>) -> Vec<u8> {
    const NPM: &[u8] = b"npm i --save-dev ";
    if strings::contains(&text, NPM) {
        strings::replace_owned(&text, NPM, b"bun add -d ")
    } else {
        text
    }
}

/// Returns `reported`, located at the bytes `start..end` of the file at `path`, whose text is `text` and whose line
/// starts are `starts`.
fn located(
    path: &[u8],
    text: &[u8],
    starts: &[u32],
    start: u32,
    end: u32,
    reported: Diagnostic,
) -> Diagnostic {
    located_after(
        &Counted::default(),
        path,
        text,
        starts,
        start,
        end,
        reported,
    )
}

/// `counted`: see `line_and_character`.
fn located_after(
    counted: &Counted,
    path: &[u8],
    text: &[u8],
    starts: &[u32],
    start: u32,
    end: u32,
    reported: Diagnostic,
) -> Diagnostic {
    let (line, character) = line_and_character(text, starts, start, counted);
    let (end_line, end_character) = line_and_character(text, starts, end.max(start), counted);
    let source_line = line.saturating_sub(LINES_BEFORE);
    let last_line = (end_line + LINES_AFTER).min(starts.len() as u32 - 1);
    Diagnostic {
        path: path.to_vec(),
        start,
        end,
        has_undefined_range: false,
        line: line + 1,
        column: character + 1,
        end_line: end_line + 1,
        end_column: end_character + 1,
        source: (source_line..=last_line)
            .map(|l| line_text(text, starts, l))
            .collect(),
        source_line: source_line + 1,
        ..reported
    }
}

/// A file that a content mapper produced, and what's needed to display an error in it.
struct MappedFile<'a> {
    mapped: &'a ContentMapped,
    /// `FileName()`
    path: &'a [u8],
    /// `OriginalFileName()`: the file on disk.
    original_path: &'a [u8],
    original: &'a [u8],
    original_starts: Vec<u32>,
    generated: &'a [u8],
    generated_starts: Vec<u32>,
    /// `ContentMapper()`
    identity: Vec<u8>,
    uses_bun_commands: bool,
}

impl<'a> MappedFile<'a> {
    /// Returns `None` unless a content mapper produced `file`.
    fn new(files: &'a Files<'a>, file: FileId, uses_bun_commands: bool) -> Option<MappedFile<'a>> {
        let module = files.module(file);
        let mapped = module.content_mapped?;
        let canonical = mapped.canonical_file_name.as_ref();
        let canonical = canonical.and_then(|name| files.by_path.get(name));
        let canonical = canonical.map_or(module, |file| files.module(file));
        let original = &canonical.content_mapped?.original_text[..];
        let generated = &files.hir(file).text[..];
        Some(MappedFile {
            mapped,
            path: module.file_name(),
            original_path: canonical.file_name(),
            original,
            original_starts: compute_ecma_line_starts(original),
            generated,
            generated_starts: compute_ecma_line_starts(generated),
            identity: files.options.content_mappers[mapped.mapper].identity(),
            uses_bun_commands,
        })
    }

    /// `ASTDiagnostic`: returns `reported`, which the checker found at `start..end`, located where it's displayed.
    fn located(&self, start: u32, end: u32, mut reported: Diagnostic) -> Diagnostic {
        let in_original = |start: u32, end: u32, reported: Diagnostic| {
            let (text, starts) = (self.original, &self.original_starts);
            located(self.original_path, text, starts, start, end, reported)
        };
        reported.found_at = Some(Box::new(FoundAt {
            path: self.path.to_vec(),
            start,
            end,
        }));
        // A mapper's own errors are already in the original text.
        if !reported.external_source.is_empty() {
            return in_original(start, end, reported);
        }
        let span = (self.mapped.transform.span_map())
            .map(|span_map| span_map.virtual_to_original_span(start, end));
        match span {
            Some(span) if span.fidelity != Fidelity::None => {
                self.show_original_name(start, end, &mut reported);
                return in_original(span.start, span.end, reported);
            }
            Some(_) => {
                let note = MessageChain {
                    code: 18074,
                    args: Box::new([self.identity.as_slice().into()]),
                    message_chain: Vec::new(),
                };
                note.flatten(&mut reported.text, 1);
                reported.message_chain.push(note);
            }
            None => {}
        }
        let (text, starts) = (self.generated, &self.generated_starts);
        located(self.original_path, text, starts, start, end, reported)
    }

    /// `displayMessageArgs`: if `start..end` is exactly an alias segment, the message shows the original name wherever
    /// an argument is the generated name.
    fn show_original_name(&self, start: u32, end: u32, reported: &mut Diagnostic) {
        let span_map = self.mapped.transform.span_map();
        let Some(alias) = span_map.and_then(|it| it.alias_for_virtual_span(start, end)) else {
            return;
        };
        let generated_name = self.generated.get(start as usize..end as usize);
        let original_name =
            (self.original).get(alias.original_start as usize..alias.original_end as usize);
        let (Some(generated_name), Some(original_name)) = (generated_name, original_name) else {
            return;
        };
        let Some((_, template)) = messages::message(reported.code) else {
            return;
        };
        let args = reported
            .args
            .iter()
            .map(|arg| match **arg == *generated_name {
                true => original_name,
                false => &arg[..],
            });
        let args: Vec<&[u8]> = args.collect();
        let mut text = Vec::new();
        messages::format(&mut text, template, &args);
        for chain in &reported.message_chain {
            chain.flatten(&mut text, 1);
        }
        reported.text = match self.uses_bun_commands {
            true => with_bun_commands(text),
            false => text,
        };
    }
}

/// `GetECMALineAndUTF16CharacterOfPosition`: returns the 0-based line that contains `offset`, and the number of UTF-16
/// code units before it on that line. If one of the offsets in `counted` precedes it on the same line, counting starts
/// there instead of at the start of the line.
fn line_and_character(text: &[u8], starts: &[u32], offset: u32, counted: &Counted) -> (u32, u32) {
    let offset = offset.min(text.len() as u32);
    let line = starts.partition_point(|&s| s <= offset) - 1;
    let mut counted_offsets = counted.counted_offsets.get();
    let nearest = (0..counted_offsets.len())
        .filter(|&i| (starts[line]..=offset).contains(&counted_offsets[i].0))
        .max_by_key(|&i| counted_offsets[i].0);
    let (from, units) = nearest.map_or((starts[line], 0), |i| counted_offsets[i]);
    let character = units + strings::utf8_lossy_len_utf16(&text[from as usize..offset as usize]);
    let updated_index = nearest.unwrap_or_else(|| counted.older.get());
    counted_offsets[updated_index] = (offset, character);
    counted.counted_offsets.set(counted_offsets);
    counted.older.set(1 - updated_index);
    (line as u32, character)
}

/// Two offsets in a text that `line_and_character` was called with, each with its result. There are two because errors
/// that start at the same offset and end further and further on, like those of a chain of operators, alternate between
/// start and end.
#[derive(Default)]
struct Counted {
    counted_offsets: std::cell::Cell<[(u32, u32); 2]>,
    /// The index of the one that was written first.
    older: std::cell::Cell<usize>,
}

fn line_text(text: &[u8], starts: &[u32], line: u32) -> Vec<u8> {
    let from = starts[line as usize] as usize;
    let to = starts
        .get(line as usize + 1)
        .map_or(text.len(), |&s| s as usize);
    let line = text[from..to].trim_end_with(|c| matches!(c, '\n' | '\r' | '\u{2028}' | '\u{2029}'));
    let is_inside_a_character = |&at: &usize| line.get(at).is_some_and(|it| it & 0xC0 == 0x80);
    let end = (MAX_SHOWN_LINE + 1..).find(|at| !is_inside_a_character(at));
    line[..line.len().min(end.unwrap_or(line.len()))].to_vec()
}

pub(crate) struct ChecksNow {
    count: usize,
    /// Whether one of them, or one that has ended since the count was last 0, reads files on the I/O threads.
    uses_io_pool: bool,
}

impl ChecksNow {
    pub(crate) const fn none() -> Guarded<ChecksNow> {
        Guarded::new(ChecksNow {
            count: 0,
            uses_io_pool: false,
        })
    }
}

static CHECKS_NOW: Guarded<ChecksNow> = ChecksNow::none();

pub(crate) struct RunsNow<'a>(&'a Guarded<ChecksNow>);

impl<'a> RunsNow<'a> {
    pub(crate) fn begin(checks: &'a Guarded<ChecksNow>, uses_io_pool: bool) -> RunsNow<'a> {
        let mut now = checks.lock();
        now.count += 1;
        now.uses_io_pool |= uses_io_pool;
        RunsNow(checks)
    }

    /// `Some` if it's the last, with whether the I/O threads have free pages to return.
    pub(crate) fn end(self) -> Option<bool> {
        let checks = std::mem::ManuallyDrop::new(self).0;
        let mut now = checks.lock();
        now.count -= 1;
        (now.count == 0).then(|| std::mem::take(&mut now.uses_io_pool))
    }
}

impl Drop for RunsNow<'_> {
    fn drop(&mut self) {
        self.0.lock().count -= 1;
    }
}

/// Runs the check that `request` describes. Each program is freed with its `Session` as soon as it has been checked.
/// After `then` returns, the threads' caches are dropped too, and the free memory is returned to the system.
pub fn check_then<R>(request: &Request, then: impl FnOnce(Report) -> R) -> R {
    check_provided_then(request, host::Provided::default(), then)
}

/// `check_then`, for a caller that has read some of the files, or that watches them. With `Provided::ends_the_process`,
/// the other threads free the last program while `then` runs, and nothing else is freed, except under leak detection.
pub fn check_provided_then<R>(
    request: &Request,
    provided: host::Provided,
    then: impl FnOnce(Report) -> R,
) -> R {
    let (mut then, mut result) = (Some(then), None);
    check_provided(request, provided, &mut |report| {
        result = then.take().map(|then| then(report));
    });
    result.expect("`check_provided` calls `then`")
}

/// `check_provided_then`. Calls `then` once.
fn check_provided(request: &Request, provided: host::Provided, then: &mut dyn FnMut(Report)) {
    // It's somebody else's if `bun lint` or `bun fmt` already created a pool.
    let pool = PoolOfChecks::get();
    let threads = match request.threads {
        0 => usize::from(bun_core::get_thread_count()),
        n => n,
    };
    if provided.ends_the_process && request.threads == 0 && threads > 1 {
        start_threads_gradually(true);
    }
    let cwd = host::from_native(request.cwd);
    let applies_to_every_file = !request.plan_options.project_is_fallback;
    let named = (request.project.filter(|_| applies_to_every_file))
        .or_else(|| request.paths.first().map(Vec::as_slice));
    let project = named.map_or_else(|| cwd.clone(), |it| host::from_argument(&cwd, it));
    let mut disk =
        host::Disk::with_already_read(threads, provided.already_read, &project).started_in(&cwd);
    disk.before_read = provided.before_read;
    disk.scripts_of_page = provided.scripts_of_page;
    disk.keeps_byte_order_marks = provided.keeps_byte_order_marks;
    disk.ends_the_process = provided.ends_the_process;
    disk.registers_content_mappers =
        !matches!(provided.content_mappers, host::ContentMappers::Unsupported);
    if let host::ContentMappers::Allowed(transport) = provided.content_mappers {
        disk.content_mapper_processes = Some(Processes::new(transport));
    }
    disk.build_files = provided.build_files;
    let mut _fitted = None;
    let _allowed = match (provided.ends_the_process, request.threads) {
        (true, _) => None,
        (false, 0) => {
            let fitted = FittedThreads::new(pool);
            _fitted = Some(ReleaseThreads(Arc::clone(&fitted)));
            disk.fitted = Some(fitted);
            None
        }
        (false, _) => {
            // A build that asks for a check passes its own number of threads.
            let pool = pool.filter(|pool| pool.may_limit());
            Some(AllowedThreads::new(pool, threads))
        }
    };
    let runs_now = RunsNow::begin(&CHECKS_NOW, disk.io_pool().is_some());
    if let Libs::Bundled(libs) = request.libs {
        disk.bundled_libs = Some(libs);
    }
    let script_kinds = request.script_kinds.iter().map(|(path, kind)| {
        let path = disk.with_on_disk_casing(&host::from_argument(&cwd, path));
        (to_path(&path, disk.case_sensitivity()).into_owned(), *kind)
    });
    disk.script_kinds = script_kinds.collect();
    disk.script_kinds_by_extension = request.script_kinds_by_extension.to_vec();
    disk.parses_as_before_typescript_7_1 = request.plan_options.parses_as_before_typescript_7_1;
    // Work outside a parallel region runs on this thread.
    let lent = disk.caches.lend();
    let report = check_request(&disk, request);
    // The disk isn't always dropped.
    if let Some(processes) = &disk.content_mapper_processes {
        processes.close();
    }
    let mut then = |mut report: Report| {
        report.case_sensitivity = disk.case_sensitivity();
        report.is_quiet = tristate(request.compiler_options, b"quiet") == Some(true);
        report.not_installed =
            dependencies_not_installed(&disk, &cwd, &project, &report.diagnostics);
        then(report);
    };
    if disk.ends_the_process {
        let mut sessions = std::mem::take(&mut *disk.to_drop_before_the_process_ends.lock());
        let mut report = Some(report);
        // The system unmaps a small program faster than threads wake up to free it.
        let size: usize = sessions.iter().map(Session::allocated_bytes).sum();
        if size < 64 << 20 && !bun_core::feature_flags::HELP_CATCH_MEMORY_ISSUES {
            let _not_dropped = std::mem::ManuallyDrop::new(std::mem::take(&mut sessions));
        }
        Session::drop_before_the_process_ends(sessions, |count, work| {
            let threads = disk.threads().min(16);
            for_each_parallel_while(&disk.caches, threads, count, 1, work, &mut || {
                report.take().into_iter().for_each(&mut then);
            });
        });
        assert!(report.is_none(), "`parallel_while` calls `meanwhile`");
        if !bun_core::feature_flags::HELP_CATCH_MEMORY_ISSUES {
            let _not_dropped = std::mem::ManuallyDrop::new(lent);
            let _not_dropped = std::mem::ManuallyDrop::new(disk);
        }
        return;
    }
    then(report);
    drop(lent);
    disk.caches.idle.lock().clear();
    // The process continues, so the free pages are returned to the system.
    if let Some(uses_io_pool) = runs_now.end() {
        release_free_pages_of(region_pool(), PoolKind::Region);
        if uses_io_pool {
            release_free_pages_of(bun_threading::io_thread_pool::get(), PoolKind::Io);
        }
    }
    bun_core::Global::mimalloc_cleanup(true);
}

/// The dependencies of a `package.json` that an error mentions and that aren't in any `node_modules`.
pub struct NotInstalled {
    /// The path of the `package.json`.
    pub manifest: Vec<u8>,
    pub names: Vec<Vec<u8>>,
    /// True if it's the one that `bun install` in the working directory reads.
    pub is_cwd_manifest: bool,
}

/// `Report::not_installed`. An error without a file is about the project in `project`.
fn dependencies_not_installed(
    host: &dyn Host,
    cwd: &[u8],
    project: &[u8],
    diagnostics: &[Diagnostic],
) -> Vec<NotInstalled> {
    // The package name in each message, and the package that has its types.
    let mut missing: Vec<(&[u8], Vec<u8>)> = Vec::new();
    let mut seen = FxHashSet::default();
    for reported in diagnostics {
        // `bun install` here can't install what a package in `node_modules` is missing.
        if strings::contains(&reported.path, b"/node_modules/") {
            continue;
        }
        let before: &[u8] = match reported.code {
            2307 => b"Cannot find module '",
            2688 => b"Cannot find type definition file for '",
            2882 => b"Cannot find module or type declarations for side-effect import of '",
            _ => b"",
        };
        let specifier = match reported.text.strip_prefix(before) {
            // `console`, `Bun`, `bun:test`
            _ if format::is_about_bun_types(reported) => b"bun'",
            Some(specifier) if !before.is_empty() => specifier,
            _ => continue,
        };
        let specifier = &specifier[..strings::index_of_char_usize(specifier, b'\'').unwrap_or(0)];
        if specifier.is_empty()
            || bun_sema::resolve::is_relative(specifier)
            || strings::contains_char(specifier, b':')
        {
            continue;
        }
        // `@scope/name/path` and `name/path`
        let names = if specifier.starts_with(b"@") { 2 } else { 1 };
        let package: Vec<&[u8]> = strings::split(specifier, b"/").take(names).collect();
        let package = package.join(&b'/');
        let from = match &reported.path[..] {
            b"" => project,
            path => parent_directory(path),
        };
        if seen.insert((from, package.clone())) {
            missing.push((from, package));
        }
    }
    let arena = Arena::new();
    let nearest = |from| {
        let mut manifests = ancestors(from).map(|dir| join(dir, b"package.json"));
        manifests.find(|path| host.is_file(path))
    };
    let cwd_manifest = nearest(cwd);
    let mut found: Vec<NotInstalled> = Vec::new();
    let mut manifests: FxHashMap<Vec<u8>, Option<Json>> = FxHashMap::default();
    // Most of `missing` share their directory or its ancestors, and a query can be a system call.
    let mut manifest_of: FxHashMap<&[u8], Option<Vec<u8>>> = FxHashMap::default();
    let mut has_pnp: FxHashMap<&[u8], bool> = FxHashMap::default();
    let mut has_package: FxHashMap<(&[u8], Vec<u8>), bool> = FxHashMap::default();
    for (from, package) in missing {
        let manifest = manifest_of.entry(from).or_insert_with(|| nearest(from));
        let Some(manifest) = manifest.clone() else {
            continue;
        };
        // Yarn Plug'n'Play doesn't create a `node_modules`. Before Yarn 3 the file is `.pnp.js`.
        let has_file = |dir, name: &[u8]| host.is_file(&join(dir, name));
        let is_pnp = |dir| has_file(dir, b".pnp.cjs") || has_file(dir, b".pnp.js");
        if ancestors(from).any(|dir| *has_pnp.entry(dir).or_insert_with(|| is_pnp(dir))) {
            continue;
        }
        let parse = || host.parse_package_json(&arena, &host.read(&manifest)?);
        let Some(json) = &*manifests.entry(manifest.clone()).or_insert_with(parse) else {
            continue;
        };
        // The types of `@scope/name` are in `@types/scope__name`.
        let mangled = strings::replace_owned(package.trim_start_with(|c| c == '@'), b"/", b"__");
        for name in [[b"@types/", &mangled[..]].concat(), package] {
            let kinds: [&[u8]; 4] = [
                b"dependencies",
                b"devDependencies",
                b"peerDependencies",
                b"optionalDependencies",
            ];
            let is_listed =
                (kinds.iter()).any(|kind| json.get(kind).is_some_and(|it| it.get(&name).is_some()));
            let in_modules = |dir| {
                let is_dir = || host.is_dir(&join(&join(dir, b"node_modules"), &name));
                *(has_package.entry((dir, name.clone()))).or_insert_with(is_dir)
            };
            if !is_listed || ancestors(from).any(in_modules) {
                continue;
            }
            match found.iter_mut().find(|it| it.manifest == manifest) {
                Some(it) if it.names.contains(&name) => {}
                Some(it) => it.names.push(name),
                None => found.push(NotInstalled {
                    is_cwd_manifest: cwd_manifest.as_ref() == Some(&manifest),
                    manifest: manifest.clone(),
                    names: vec![name],
                }),
            }
        }
    }
    found
}

/// The configuration files that a request has loaded, by path. Finding a path's project loads some of them, and each is
/// loaded once.
#[derive(Default)]
struct Projects {
    loaded: FxHashMap<Vec<u8>, Result<config::Project, Vec<ConfigError>>>,
    /// `Project::files`, as a set for lookups.
    files: FxHashMap<Vec<u8>, FxHashSet<Vec<u8>>>,
    /// An entry point is JavaScript (`Request::are_entry_points`). It belongs to the project that would include it
    /// under `allowJs`.
    includes_javascript: bool,
}

impl Projects {
    /// Returns `None` if `config` can't be read.
    fn load(
        &mut self,
        disk: &host::Disk,
        request: &Request,
        config: &[u8],
    ) -> Option<&config::Project> {
        let loaded = (self.loaded.entry(config.to_vec()))
            .or_insert_with(|| Self::load_from_disk(disk, request, config));
        loaded.as_ref().ok()
    }

    /// Like `load`, but hands over ownership of the project.
    fn take(
        &mut self,
        disk: &host::Disk,
        request: &Request,
        config: &[u8],
    ) -> Result<config::Project, Vec<ConfigError>> {
        let loaded = self.loaded.remove(config);
        loaded.unwrap_or_else(|| Self::load_from_disk(disk, request, config))
    }

    fn load_from_disk(
        disk: &host::Disk,
        request: &Request,
        config: &[u8],
    ) -> Result<config::Project, Vec<ConfigError>> {
        // `bun check` never emits. It's `tsc --noEmit`, which doesn't report errors about output paths. `tsc -b` has no
        // such option.
        config::load_overriding(disk, &Session::new(), config, &|_| {
            let mut options = overriding_options(request, false);
            options.extend(installed_typescript_defaults(disk, request, config));
            options
        })
    }

    /// Returns the first of `config` and the projects it references, directly or indirectly, that has `file` among its
    /// files. If a project that this one references has it too, the file is checked there: in the one that refers to it
    /// it's the source of a project reference (`IsSourceFromProjectReference`).
    fn find_project_with(
        &mut self,
        disk: &host::Disk,
        request: &Request,
        config: &[u8],
        file: &[u8],
        follows_references: bool,
    ) -> Option<Vec<u8>> {
        let case_sensitivity = disk.case_sensitivity();
        let mut seen: Vec<Vec<u8>> = Vec::new();
        // The configuration files still to visit, next one last. It's a loop because a chain of references can be
        // arbitrarily long.
        let mut pending = vec![config.to_vec()];
        let mut owner = None;
        while let Some(config) = pending.pop() {
            let is_seen = |it: &Vec<u8>| is_same_path(it, &config, case_sensitivity);
            if seen.iter().any(is_seen) || !disk.is_file(&config) {
                continue;
            }
            seen.push(config.clone());
            let is_new = !self.files.contains_key(&config);
            let includes_javascript = self.includes_javascript;
            let Some(project) = self.load(disk, request, &config) else {
                continue;
            };
            let references = project.references.iter().rev();
            let references: Vec<Vec<u8>> = references
                .filter(|_| follows_references)
                .map(|it| config::resolve_config_file_name_of_project_reference(&it.path))
                .collect();
            if is_new {
                let files = match includes_javascript {
                    false => project.files.clone(),
                    true => {
                        let with_javascript = |has_references: bool| {
                            let mut options = overriding_options(request, has_references);
                            options.push((b"allowJs".to_vec(), Json::Bool(true)));
                            options
                        };
                        config::load_overriding(disk, &Session::new(), &config, &with_javascript)
                            .map(|it| it.files)
                            .unwrap_or_default()
                    }
                };
                let paths = files.iter().map(|it| to_path(it, case_sensitivity));
                let paths = paths.map(Cow::into_owned).collect();
                (self.files).insert(config.clone(), paths);
            }
            if self.files[&config].contains(&*to_path(file, case_sensitivity)) {
                pending.clear();
                owner = Some(config);
            }
            pending.extend(references);
        }
        owner
    }

    /// Adds the configuration file and the files of `config` and of the projects it references, directly or indirectly.
    /// `seen`: the configuration files.
    fn files_of_graph(
        &mut self,
        disk: &host::Disk,
        request: &Request,
        config: &[u8],
        seen: &mut Vec<Vec<u8>>,
        files: &mut Vec<Vec<u8>>,
    ) {
        // The configuration files still to add, next one last.
        let mut pending = vec![config.to_vec()];
        while let Some(config) = pending.pop() {
            let is_seen = |it: &Vec<u8>| is_same_path(it, &config, disk.case_sensitivity());
            if seen.iter().any(is_seen) || !disk.is_file(&config) {
                continue;
            }
            seen.push(config.clone());
            let Some(project) = self.load(disk, request, &config) else {
                continue;
            };
            files.extend(project.files.iter().cloned());
            let references = project.references.iter().rev();
            pending.extend(
                references
                    .map(|it| config::resolve_config_file_name_of_project_reference(&it.path)),
            );
        }
    }

    /// Returns the project in which the file at `path` is checked, chosen like the language service does for an open
    /// file (`findDefaultConfiguredProject`): the project of the nearest configuration file, or else the first of the
    /// projects it references that has the file, as under a solution. Returns `Err` if none of them has it. Then the
    /// nearest configuration file is the best candidate, unless it's a solution, which has no files of its own and no
    /// options for them.
    fn owner_of(
        &mut self,
        disk: &host::Disk,
        request: &Request,
        nearest: Option<Vec<u8>>,
        path: &[u8],
    ) -> Result<Option<Vec<u8>>, Option<Vec<u8>>> {
        let must_include = request.plan_options.requires_including_project;
        let Some(nearest) = nearest else {
            return if must_include { Err(None) } else { Ok(None) };
        };
        if let Some(owner) = self.find_project_with(disk, request, &nearest, path, true) {
            return Ok(Some(owner));
        }
        // `getAncestorConfigFileName`
        let mut below = nearest.clone();
        loop {
            // With `--project`, no other configuration file is tried.
            let is_only_candidate =
                request.project.is_some() && !request.plan_options.project_is_fallback;
            if !must_include || is_only_candidate {
                break;
            }
            // Up to the root. The parent of `/C:` is `/`, which isn't a directory on Windows.
            let parent = ancestors(parent_directory(&below)).nth(1);
            let Some(above) = parent.and_then(|it| config::find_config(disk, it)) else {
                break;
            };
            if let Some(owner) = self.find_project_with(disk, request, &above, path, true) {
                return Ok(Some(owner));
            }
            below = above;
        }
        let project = self.load(disk, request, &nearest);
        let is_solution =
            project.is_some_and(|it| it.files.is_empty() && !it.references.is_empty());
        Err((!is_solution).then_some(nearest))
    }
}

/// Returns the project that's checked when there's no configuration file: `files` and what they import, as in `tsc
/// a.ts`. Without `files`, everything below `cwd`.
fn project_without_config(
    disk: &host::Disk,
    request: &Request,
    cwd: &[u8],
    files: &[Vec<u8>],
) -> config::Project {
    let mut options = default_compiler_options();
    if let Json::Object(options) = &mut options {
        if request.plan_options.takes_defaults_of_tsc {
            options.retain(|(name, _)| name != b"lib");
        }
        let specified = request.compiler_options.iter().cloned();
        let specified = specified.map(|CompilerOption(name, value)| (name, value));
        config::merge_compiler_options(options, specified.collect(), &[]);
    }
    config::without_config(disk, cwd, options, files.to_vec())
}

/// Returns the paths of the configuration files in directories below `top`.
fn nested_configs(disk: &host::Disk, top: &[u8]) -> Vec<Vec<u8>> {
    let (mut found, mut pending) = (Vec::new(), vec![top.to_vec()]);
    // By real path, because a link can lead back up.
    let mut visited = FxHashSet::default();
    while let Some(dir) = pending.pop() {
        if !visited.insert(disk.realpath(&dir)) {
            continue;
        }
        if dir != top {
            let configs = [b"tsconfig.json", b"jsconfig.json"].map(|name| inside(&dir, name));
            found.extend(configs.into_iter().find(|config| disk.is_file(config)));
        }
        for name in disk.entries(&dir).1 {
            // Directories that no project includes by default.
            let is_skipped = name.starts_with(b".")
                || matches!(
                    &name[..],
                    b"node_modules" | b"bower_components" | b"jspm_packages"
                );
            if !is_skipped {
                pending.push(inside(&dir, &name));
            }
        }
    }
    found.shared_sort_unstable();
    found
}

/// The error for a directory that has no configuration file at or above it, but has the ones in `below` under it.
fn no_project_here(cwd: &[u8], below: &[Vec<u8>]) -> Diagnostic {
    const MAX_LISTED: usize = 8;
    let relative = |config: &'_ [u8]| -> Vec<u8> {
        get_relative_path_from_directory(cwd, config, CaseSensitivity::Sensitive)
    };
    let mut text = [
        b"No tsconfig.json in '",
        &*displayed_path(cwd),
        b"' or above it. Below it:",
    ]
    .concat();
    for config in below.iter().take(MAX_LISTED) {
        text.extend_from_slice(b"\n  ");
        text.extend_from_slice(&relative(config));
    }
    if below.len() > MAX_LISTED {
        let more = below.len() - MAX_LISTED;
        let _ = std::io::Write::write_fmt(&mut text, format_args!("\n  and {more} more"));
    }
    text.extend_from_slice(b"\nTo check one: bun check -p ");
    text.extend_from_slice(&relative(&below[0]));
    text.extend_from_slice(b"\nTo check everything below this directory: bun check .");
    without_code(&[&text])
}

/// `PlanOptions::reports_only_requested_paths`
fn not_in_project(path: &[u8], config_path: &[u8]) -> Diagnostic {
    without_code(&[
        b"'",
        &displayed_path(path)[..],
        b"' is not in the project '",
        &displayed_path(config_path)[..],
        b"'. --no-follow-imports adds no file to it",
    ])
}

fn check_request(disk: &host::Disk, request: &Request) -> Report {
    // `ParseBuildCommandLine`: `Projects` is `fileNames`, or else `.`.
    let request = &match (request.build, request.project, request.paths) {
        (true, None, []) => Request {
            project: Some(b"."),
            ..*request
        },
        (true, None, [project]) => Request {
            project: Some(project),
            paths: &[],
            ..*request
        },
        _ => *request,
    };
    let mut report = check_paths(disk, request);
    // Each script is checked once, in its own project, like a file passed as a path.
    let mut seen: FxHashSet<Vec<u8>> = FxHashSet::default();
    loop {
        let mut scripts = std::mem::take(&mut report.scripts_elsewhere);
        scripts.retain(|script| seen.insert(script.clone()));
        if scripts.is_empty() {
            return report;
        }
        // They get run no matter how they were found. See `Request::are_entry_points`.
        let page_scripts_request = Request {
            paths: &scripts,
            are_entry_points: true,
            ..*request
        };
        report.merge(check_paths(disk, &page_scripts_request));
        sort_as_one_project(&mut report);
    }
}

fn check_paths(disk: &host::Disk, request: &Request) -> Report {
    let started = Instant::now();
    let cwd = host::from_native(request.cwd);
    let mut report = Report::default();
    // `tscCompilation`, `tscBuildCompilation`
    if !request.errors.is_empty() {
        report.diagnostics.extend_from_slice(request.errors);
        return report;
    }

    // Report missing paths (TS6053) before loading the config file or any source file.
    let case_sensitivity = disk.case_sensitivity();
    let is_same = |a: &[u8], b: &[u8]| is_same_path(a, b, case_sensitivity);
    let (mut paths, missing): (Vec<_>, Vec<_>) = (request.paths.iter())
        .map(|path| disk.with_on_disk_casing(&host::file_from_argument(disk, &cwd, path)))
        .partition(|path| disk.is_dir(path) || disk.is_file(path));
    let not_found = (missing.iter()).map(|path| global(6053, &[displayed_path(path)]));
    report.diagnostics.extend(not_found);
    if request.plan_options.reports_only_requested_paths {
        let directories = paths.extract_if(.., |path| disk.is_dir(path));
        let rejected = directories.map(|path| {
            let path = displayed_path(&path);
            without_code(&[
                b"'",
                &path[..],
                b"' is a directory. --no-follow-imports takes files",
            ])
        });
        report.diagnostics.extend(rejected);
    }
    if paths.is_empty() && !request.paths.is_empty() {
        return report;
    }
    let project = request.project;
    let explicit = match project
        .map(|project| disk.with_on_disk_casing(&host::from_argument(&cwd, project)))
    {
        // `ResolvedProjectPaths`, and `upToDateStatusTypeConfigFileNotFound`.
        Some(path) if request.build => {
            let config = config::resolve_config_file_name_of_project_reference(&path);
            if !disk.is_file(&config) {
                let not_found = global(6053, &[displayed_path(&config)]);
                report.diagnostics.push(not_found);
                return report;
            }
            Some(config)
        }
        Some(path) => {
            if disk.is_dir(&path) {
                let inside = join(&path, b"tsconfig.json");
                if !disk.is_file(&inside) {
                    let not_found = global(5081, &[displayed_path(&inside)]);
                    report.diagnostics.push(not_found);
                    return report;
                }
                Some(inside)
            } else if disk.is_file(&path) {
                Some(path)
            } else {
                report
                    .diagnostics
                    .push(global(5058, &[displayed_path(&path)]));
                return report;
            }
        }
        None => None,
    };
    let (explicit, fallback_project) = match request.plan_options.project_is_fallback {
        true => (None, explicit),
        false => (explicit, None),
    };
    // `--project`, or else the configuration file nearest to a directory, or else nearest to the working directory.
    // Cached by directory, because a linter run passes every file of a repository.
    let nearest_to: std::cell::RefCell<FxHashMap<Vec<u8>, Option<Vec<u8>>>> = Default::default();
    let config_in = |dir: &[u8]| {
        if explicit.is_some() {
            return explicit.clone();
        }
        if let Some(known) = nearest_to.borrow().get(dir) {
            return known.clone();
        }
        let nearest = match request.plan_options.stays_inside_package {
            true => config::find_config_of_package(disk, dir),
            false => config::find_config(disk, dir).or_else(|| config::find_config(disk, &cwd)),
        };
        nearest_to
            .borrow_mut()
            .insert(dir.to_vec(), nearest.clone());
        nearest
    };
    // The project that `tsc` compiles in a directory. If it finds none, the nearest one there is.
    let project_in = |dir: &[u8]| {
        let found = || config::find_config_file(disk, dir).or_else(|| config_in(dir));
        explicit.clone().or_else(found)
    };
    let mut projects = Projects {
        // Judged by name, the way `include` matches files.
        includes_javascript: request.are_entry_points && paths.iter().any(|it| is_javascript(it)),
        ..Default::default()
    };
    if paths.is_empty() {
        match project_in(&cwd) {
            Some(config) => {
                let target = ProjectToCheck {
                    config: Some(&config),
                    named: None,
                    checked_elsewhere: None,
                    run: None,
                    room_slot: None,
                };
                let projects = Guarded::new(projects);
                return check_project_of(disk, request, &projects, target, report, started);
            }
            None => {
                // `tsc` prints its help here. This doesn't guess which nested project is meant, because they're
                // fixtures and examples as often as packages. Before a run (`--check`), a list of commands that don't
                // run anything is useless, so it's skipped.
                let below = match request.are_entry_points {
                    true => Vec::new(),
                    false => nested_configs(disk, &cwd),
                };
                if !below.is_empty() {
                    report.diagnostics.push(no_project_here(&cwd, &below));
                    return report;
                }
                // Checks whatever is here, with the default options.
                paths.push(cwd.clone())
            }
        }
    }

    // Each file is checked in its own project, once.
    let mut by_project: Vec<(Option<Vec<u8>>, Extent, Vec<Vec<u8>>)> = Vec::new();
    // Searches from the end, because most files are in the same project as the previous one.
    let mut add = |owner: Option<Vec<u8>>, extent: Extent, file: Vec<u8>| match by_project
        .iter_mut()
        .rev()
        .find(|it| {
            it.1 == extent
                && match (&it.0, &owner) {
                    (Some(a), Some(b)) => is_same(a, b),
                    (a, b) => a.is_none() && b.is_none(),
                }
        }) {
        Some(project) => project.2.push(file),
        None => by_project.push((owner, extent, vec![file])),
    };
    for path in &paths {
        if !disk.is_dir(path) {
            let listed = (request.listed_projects.filter(|_| explicit.is_none()))
                .map_or(&[][..], |it| it.of(path, case_sensitivity));
            let first = (listed.iter())
                .find_map(|it| projects.find_project_with(disk, request, it, path, false));
            if first.is_some() {
                add(first, Extent::Project, path.clone());
                continue;
            }
            let nearest = config_in(parent_directory(path));
            match projects.owner_of(disk, request, nearest.clone(), path) {
                // A solution has no files of its own.
                Err(None)
                    if request.plan_options.reports_only_requested_paths
                        && let Some(nearest) = &nearest =>
                {
                    report.diagnostics.push(not_in_project(path, nearest));
                }
                Err(_) if request.plan_options.requires_including_project => {
                    if fallback_project.is_some() {
                        add(fallback_project.clone(), Extent::Project, path.clone());
                    }
                }
                Ok(owner) | Err(owner) => add(owner, Extent::Project, path.clone()),
            }
            continue;
        }
        // A directory means the part of the project that's inside it. The project is the one that would be checked from
        // there without an argument, so that `bun check .` equals `bun check`. The projects list their own files. A
        // configuration file in the directory is checked too.
        let is_in_directory = |file: &Vec<u8>| contains_path(path, file, case_sensitivity);
        if let Some(config) = project_in(path) {
            let (mut configs, mut files) = (Vec::new(), Vec::new());
            projects.files_of_graph(disk, request, &config, &mut configs, &mut files);
            files.retain(is_in_directory);
            if !files.is_empty() {
                files.extend(configs.into_iter().filter(is_in_directory));
                files.shared_sort_by_cached_key(|it| to_path(it, case_sensitivity).into_owned());
                files.dedup_by(|a, b| is_same(a, b));
                (files.into_iter()).for_each(|file| add(Some(config.clone()), Extent::Graph, file));
                continue;
            }
        }
        // The project has nothing there, as in `bun check scripts`, or there's no project. Each configuration file at,
        // above or below the directory decides about the files nearest to it.
        let below = match explicit {
            Some(_) => Vec::new(),
            None => nested_configs(disk, path),
        };
        for config in std::iter::once(config_in(path)).chain(below.into_iter().map(Some)) {
            let is_below =
                |dir: &&[u8]| !is_same(dir, path) && contains_path(path, dir, case_sensitivity);
            let top = (config.as_deref().map(parent_directory))
                .filter(is_below)
                .unwrap_or(path);
            // A configuration file that can't be read excludes nothing. `check_project_of` reports it.
            let project = (config.as_ref()).and_then(|it| projects.load(disk, request, it));
            let files = match project {
                Some(project) => project.files_under(disk, top),
                None => project_without_config(disk, request, &cwd, &[]).files_under(disk, top),
            };
            let (mut included, mut others) = (Vec::new(), Vec::new());
            for file in files {
                if config_in(parent_directory(&file)) == config {
                    match projects.owner_of(disk, request, config.clone(), &file) {
                        Ok(owner) => included.push((owner, file)),
                        Err(nearest) => others.push((nearest, file)),
                    }
                }
            }
            // A directory means the files the project has in it. If the project has none there, as in `bun check
            // scripts`, it means every file the project doesn't exclude.
            let files = if included.is_empty() {
                others
            } else {
                included
            };
            (files.into_iter()).for_each(|(owner, file)| add(owner, Extent::Project, file));
        }
    }
    // Drops a file that was passed in addition to a directory that contains it.
    let in_directories: FxHashSet<Vec<u8>> = (by_project.iter())
        .filter(|it| it.1 == Extent::Graph)
        .flat_map(|it| it.2.iter())
        .map(|file| to_path(file, case_sensitivity).into_owned())
        .collect();
    for (_, extent, files) in &mut by_project {
        if *extent == Extent::Project {
            files.retain(|it| !in_directories.contains(&*to_path(it, case_sensitivity)));
        }
    }
    let runs_concurrently = request.plan_options.memory != 0 && disk.threads() > 1;
    if !(runs_concurrently && by_project.len() > disk.threads()) {
        by_project.retain(|it| fallback_project.is_none() || it.0 != fallback_project);
    }
    let only_globals = request.plan_options.only_globals;
    by_project.retain(|it| !it.2.is_empty() && !(only_globals && it.0.is_none()));
    let is_rejected =
        request.plan_options.reports_only_requested_paths && !report.diagnostics.is_empty();
    if by_project.is_empty() && (only_globals || is_rejected) {
        return report;
    }
    if by_project.is_empty() {
        report.diagnostics.push(without_code(&[
            b"Nothing to check: no TypeScript files in '",
            &displayed_path(&paths[0])[..],
            b"'",
        ]));
        return report;
    }
    let is_single_project = by_project.len() == 1;
    let paths_of = |files: &'_ [Vec<u8>]| -> Vec<Vec<u8>> {
        let paths = files.iter().map(|it| to_path(it, case_sensitivity));
        paths.map(Cow::into_owned).collect()
    };
    let paths_by_project: Vec<Vec<Vec<u8>>> = by_project.iter().map(|it| paths_of(&it.2)).collect();
    let all: FxHashSet<&[u8]> = (paths_by_project.iter().flatten())
        .map(Vec::as_slice)
        .collect();
    // Declared before any program's session, so it's dropped after them.
    let run_session = Session::new();
    let max_concurrent = match request.plan_options.memory {
        0 => 1,
        _ => disk.threads().min(by_project.len()),
    };
    // Programs with the most files go first, so that no thread starts a large one when the others are nearly done.
    let mut in_order: Vec<usize> = (0..by_project.len()).collect();
    if max_concurrent > 1 {
        in_order.shared_sort_by_key(|&it| Reverse(by_project[it].2.len()));
    }
    let run = (!is_single_project).then(|| {
        let run = Run::new(&run_session, disk.provided_paths().cloned().collect());
        match request.plan_options.shares_every_file {
            true => run,
            false => run.sharing_only_declaration_files(),
        }
    });
    let projects = Guarded::new(projects);
    let shared_bytes = || run.as_ref().map_or(0, Run::bytes);
    let shares =
        (max_concurrent > 1).then(|| Arc::new(Shares::new(disk.threads(), by_project.len())));
    if let (Some(fitted), true) = (&disk.fitted, shares.is_some()) {
        fitted.allowed.raise_to(disk.threads());
    }
    (*disk.shares.lock()).clone_from(&shares);
    let room = Room {
        bytes: (request.plan_options.memory / 4).max(1 << 30),
        shared_bytes: &shared_bytes,
        threads: disk.threads(),
        shares: shares.as_deref(),
        usage: Guarded::new(RoomUsage::default()),
        has_changed: bun_threading::Condvar::new(),
    };
    let next = AtomicUsize::new(0);
    let reports: Vec<Guarded<Option<Report>>> =
        by_project.iter().map(|_| Guarded::new(None)).collect();
    // Each program starts once there are threads and memory for it.
    let check_next_programs = || {
        loop {
            let turn = next.fetch_add(1, Ordering::Relaxed);
            let Some(&index) = in_order.get(turn) else {
                break;
            };
            let (config, extent, files) = &by_project[index];
            let own: FxHashSet<&[u8]> = (paths_by_project[index].iter())
                .map(Vec::as_slice)
                .collect();
            let checked_elsewhere: FxHashSet<&[u8]> = all.difference(&own).copied().collect();
            let room_slot = room.enter(turn, files.len(), all.len());
            let target = ProjectToCheck {
                config: config.as_deref(),
                named: Some((*extent, files.as_slice())),
                checked_elsewhere: (!is_single_project).then_some(&checked_elsewhere),
                run: (run.as_ref())
                    .filter(|_| fallback_project.is_none() || *config != fallback_project),
                room_slot: (max_concurrent > 1).then_some(&room_slot),
            };
            let (so_far, began) = (Report::default(), Instant::now());
            let checked = check_project_of(disk, request, &projects, target, so_far, began);
            *reports[index].lock() = Some(checked);
        }
    };
    // A thread that loads and checks a program needs a worker's stack. The calling thread only has the stack it was
    // given, so in that case it just waits.
    std::thread::scope(|scope| {
        let (threads, mut started) = (
            if max_concurrent > 1 {
                max_concurrent
            } else {
                0
            },
            0,
        );
        for _ in 0..threads {
            // If the thread can't be spawned, the others check its share.
            let thread = std::thread::Builder::new()
                .stack_size(WORKER_STACK_SIZE as usize)
                .spawn_scoped(scope, || {
                    // Same as a pool thread does when it starts, because the parsers check the stack.
                    bun_core::Output::Source::configure_named_thread(bun_core::zstr!("Check"));
                    check_next_programs();
                });
            started += usize::from(thread.is_ok());
        }
        if started == 0 {
            check_next_programs();
        }
    });
    *disk.shares.lock() = None;
    for mut checked in reports {
        let Some(checked) = checked.get_mut().take() else {
            continue;
        };
        report.projects_checked += checked
            .projects_checked
            .max(usize::from(!is_single_project));
        report.merge(checked);
    }
    report.load_time = started.elapsed().saturating_sub(report.check_time);
    if request.plan_options.shares_every_file {
        report.shared_parses += run.as_ref().map_or(0, Run::parses);
    }
    if !is_single_project {
        sort_as_one_project(&mut report);
    }
    report
}

/// The scope of the files that a check is limited to.
#[derive(Clone, Copy, PartialEq)]
enum Extent {
    /// They're in the project, or get added to it. The projects it references are built in full.
    Project,
    /// They're in the project or in the projects it references, directly or indirectly, as files or configuration
    /// files. Among these projects, one without such a file is skipped unless a project with such a file references it,
    /// and one that consists only of such files is checked in full.
    Graph,
}

/// The input of `check_project_of`.
#[derive(Clone, Copy)]
struct ProjectToCheck<'a, 'u> {
    /// `None`: there is no configuration file.
    config: Option<&'a [u8]>,
    /// `None`: all of its files.
    named: Option<(Extent, &'a [Vec<u8>])>,
    /// The files that are checked in another project, by `tspath.Path`. This one may import them.
    checked_elsewhere: Option<&'a FxHashSet<&'a [u8]>>,
    /// The request's `Run`, if it has more than one project.
    run: Option<&'a Run<'u>>,
    /// Its slot among the programs that run at the same time.
    room_slot: Option<&'a RoomSlot<'a>>,
}

/// Limits how many programs of a request run at the same time: as many as there are threads and memory for. A program's
/// memory use isn't known before its files are found. Until then it's estimated as the average of the programs that
/// have ended. From then on it's estimated as its current size plus what a check has added on average. A program that
/// turns out larger than the available room continues once others have ended.
struct Room<'a> {
    /// The memory budget of the process.
    bytes: usize,
    /// The size in bytes of what the programs share, which grows.
    shared_bytes: &'a (dyn Fn() -> usize + Sync),
    threads: usize,
    /// `None`: the programs run one after the other, with all threads.
    shares: Option<&'a Shares>,
    usage: Guarded<RoomUsage>,
    has_changed: bun_threading::Condvar,
}

#[derive(Default)]
struct RoomUsage {
    bytes: usize,
    programs: usize,
    /// Programs whose files are found and that are continuing.
    continuing_programs: usize,
    /// Programs waiting for room.
    waiting: usize,
    /// The largest size of a program so far.
    largest: usize,
    ended: usize,
    /// The total size of the programs that have ended.
    ended_bytes: usize,
    /// The part of it that they allocated after their files were found.
    added: usize,
}

/// A program's slot in a `Room`, held until it's dropped.
struct RoomSlot<'a> {
    room: &'a Room<'a>,
    bytes: AtomicUsize,
    /// Its size when its files were found.
    found: AtomicUsize,
    is_continuing: std::sync::atomic::AtomicBool,
    /// Its share of the threads.
    threads: usize,
    /// Its share of the files is no more than one thread's share of the work, so one thread checks it.
    fits_one_thread: bool,
}

impl Room<'_> {
    /// There's always room for a program of this size on each thread, unless `bytes` is too small.
    const SMALL: usize = 64 << 20;

    /// True if the programs' estimates may add up to `bytes`. Then the request uses at most half as much again as when
    /// it runs one program after the other, which takes the shared part plus the largest program, and the process uses
    /// at most `self.bytes`. Part of what the estimates cover is already resident, so this errs on the safe side.
    fn has_room_for(&self, usage: &RoomUsage, bytes: usize) -> bool {
        let shared_bytes = (self.shared_bytes)();
        let resident = bun_sys::self_process_memory_usage().unwrap_or(shared_bytes);
        let one_after_the_other = shared_bytes + usage.largest;
        bytes <= (usage.largest + one_after_the_other / 2).max(self.threads * Room::SMALL)
            && resident + bytes <= self.bytes
    }

    /// Waits, for a program that has `threads`. They're lent out in the meantime.
    fn wait(
        &self,
        usage: &mut bun_threading::guarded::GuardedLock<'_, RoomUsage, bun_threading::Mutex>,
        threads: usize,
    ) {
        if let Some(shares) = self.shares {
            shares.lend(threads);
        }
        usage.waiting += 1;
        self.has_changed.wait_guarded(usage);
        usage.waiting -= 1;
        if let Some(shares) = self.shares {
            shares.take_back(threads);
        }
    }

    /// Enters program number `turn`, which has `files` of `all` files. Waits until it has its threads, and until
    /// there's room for one more program or nothing else runs.
    fn enter(&self, turn: usize, files: usize, all: usize) -> RoomSlot<'_> {
        let threads = (files * self.threads / all.max(1)).clamp(1, self.threads);
        if let Some(shares) = self.shares {
            shares.take(turn, threads);
        }
        let mut usage = self.usage.lock();
        loop {
            let bytes = (usage.ended_bytes / usage.ended.max(1)).max(Room::SMALL);
            if usage.programs == 0 || self.has_room_for(&usage, usage.bytes + bytes) {
                usage.programs += 1;
                usage.bytes += bytes;
                return RoomSlot {
                    room: self,
                    bytes: AtomicUsize::new(bytes),
                    found: AtomicUsize::new(0),
                    is_continuing: std::sync::atomic::AtomicBool::new(false),
                    threads,
                    fits_one_thread: files * self.threads <= all,
                };
            }
            self.wait(&mut usage, threads);
        }
    }
}

impl RoomSlot<'_> {
    fn set_estimate(&self, usage: &mut RoomUsage, bytes: usize) {
        usage.bytes = usage
            .bytes
            .saturating_sub(self.bytes.swap(bytes, Ordering::Relaxed))
            + bytes;
    }

    /// Call once the program's files are found and its size is `bytes`. Waits until there's room for its expected size,
    /// or until no other program is continuing.
    fn files_found(&self, bytes: usize) {
        let mut usage = self.room.usage.lock();
        self.found.store(bytes, Ordering::Relaxed);
        usage.largest = usage.largest.max(bytes);
        let expected = bytes + usage.added / usage.ended.max(1);
        self.set_estimate(&mut usage, expected);
        self.room.has_changed.notify_all();
        while usage.continuing_programs > 0 && !self.room.has_room_for(&usage, usage.bytes) {
            self.room.wait(&mut usage, self.threads);
        }
        usage.continuing_programs += 1;
        self.is_continuing.store(true, Ordering::Relaxed);
    }

    /// Records the program's final size, `bytes`.
    fn record_final_size(&self, bytes: usize) {
        let mut usage = self.room.usage.lock();
        let found = self.found.load(Ordering::Relaxed);
        usage.largest = usage.largest.max(bytes);
        usage.ended += 1;
        usage.ended_bytes += bytes;
        usage.added += bytes.saturating_sub(found);
        self.set_estimate(&mut usage, bytes);
    }
}

impl Drop for RoomSlot<'_> {
    fn drop(&mut self) {
        let mut usage = self.room.usage.lock();
        usage.bytes = usage.bytes.saturating_sub(*self.bytes.get_mut());
        usage.programs -= 1;
        if *self.is_continuing.get_mut() {
            usage.continuing_programs -= 1;
        }
        let has_waiting_program = usage.waiting > 0;
        drop(usage);
        // Memory of this program that the allocator retains for reuse is resident too.
        if has_waiting_program {
            bun_core::Global::mimalloc_cleanup(true);
        }
        self.room.has_changed.notify_all();
        if let Some(shares) = self.room.shares {
            shares.give_back(self.threads);
        }
    }
}

fn check_project_of(
    disk: &host::Disk,
    request: &Request,
    projects: &Guarded<Projects>,
    target: ProjectToCheck<'_, '_>,
    mut report: Report,
    started: Instant,
) -> Report {
    let mut project = match target.config {
        Some(config) => match projects.lock().take(disk, request, config) {
            Ok(project) => project,
            // `tscCompilation`: "these are unrecoverable errors--exit to report them as diagnostics". For a build it's
            // `upToDateStatusTypeConfigFileNotFound`.
            Err(errors) => {
                let case_sensitivity = disk.case_sensitivity();
                let files = target.named.map(|it| it.1).unwrap_or_default().iter();
                let mut last = None;
                let diagnostics: Vec<Diagnostic> = (errors.iter())
                    .map(|it| diagnostic_from_config_error(disk, config, it, &mut last))
                    .collect();
                if !request.plan_options.rejects_broken_configurations {
                    match request.build {
                        true => report
                            .diagnostics
                            .push(global(6053, &[displayed_path(config)])),
                        false => report.diagnostics.extend(diagnostics.iter().cloned()),
                    }
                    report.load_time = started.elapsed();
                }
                report.rejected_programs.push(RejectedProgram {
                    config_path: config.to_vec(),
                    diagnostics,
                    files: files
                        .map(|it| to_path(it, case_sensitivity).into_owned())
                        .collect(),
                });
                return report;
            }
        },
        None => {
            let cwd = host::from_native(request.cwd);
            let files = target.named.map(|it| it.1).unwrap_or_default();
            project_without_config(disk, request, &cwd, files)
        }
    };
    let case_sensitivity = disk.case_sensitivity();
    project.options.build_files.clone_from(&disk.build_files);
    let named = target.named.map(|(extent, named)| {
        let adds_files = !request.plan_options.only_globals
            // Without a configuration file they are the project.
            && !(request.plan_options.reports_only_requested_paths && target.config.is_some());
        if extent == Extent::Project && adds_files {
            // Load the whole project even when only some files are checked. Global declarations and module
            // augmentations from any file affect every other file, so a file must produce the same errors with and
            // without path arguments.
            let files = project.files.iter();
            let mut seen: FxHashSet<Cow<[u8]>> =
                files.map(|it| to_path(it, case_sensitivity)).collect();
            let more: Vec<Vec<u8>> = (named.iter())
                .filter(|root| seen.insert(to_path(root, case_sensitivity)))
                .cloned()
                .collect();
            if !more.is_empty() {
                project.options.own_roots = Some(project.files.len());
            }
            project.files.extend(more);
            project.options.files.clone_from(&project.files);
            // An empty file set in the config file isn't an error when path arguments provide the roots.
            project
                .errors
                .retain(|e| e.code != 18003 && e.code != 18002);
        }
        // From here on they're only used for lookups.
        let named = named.iter().map(|it| to_path(it, case_sensitivity));
        let mut named: Vec<Vec<u8>> = named.map(Cow::into_owned).collect();
        named.shared_sort_unstable();
        (extent, named)
    });
    let named = (named.as_ref()).map(|(extent, files)| (*extent, files.as_slice()));
    // Done after the configuration file is read, so what it includes and whether its options are consistent is judged
    // the same as in a plain `bun check`.
    let names_javascript =
        |it: (Extent, &[Vec<u8>])| it.1.iter().any(|file| is_javascript_file(disk, file));
    if request.are_entry_points && named.is_some_and(names_javascript) {
        project.options.allow_js = true;
    }
    if request.build || !project.references.is_empty() {
        check_with_references(
            disk,
            project,
            request,
            report,
            started,
            named,
            target.checked_elsewhere,
            target.run,
            target.room_slot,
        )
    } else {
        // All target its files were passed, so the whole project is checked, including files that nothing imports.
        let is_whole = |(extent, named): &(Extent, &[Vec<u8>])| {
            let is_named = |it: &Vec<u8>| is_among(named, &to_path(it, case_sensitivity));
            *extent == Extent::Graph && project.files.iter().all(is_named)
        };
        let named = named.filter(|it| !is_whole(it)).map(|it| it.1);
        let is_elsewhere = (target.checked_elsewhere)
            .map(|checked_elsewhere| |path: &[u8]| checked_elsewhere.contains(path));
        // A request that has reported something by now has paths, so it isn't incremental and this runs once.
        let report = Cell::new(report);
        let context = incremental::Context {
            host: disk,
            request,
            stamps: &incremental::Stamps::new(),
            references: &[],
            is_outdated: &|| false,
            started,
            is_reported: true,
            check: &|host, project, pass| {
                check_named_files(
                    host,
                    project,
                    request,
                    report.take(),
                    started,
                    named,
                    (is_elsewhere.as_ref()).map(|it| it as &dyn Fn(&[u8]) -> bool),
                    None,
                    target.run,
                    target.room_slot,
                    pass,
                )
            },
        };
        incremental::check(&context, project)
    }
}

/// `named` is sorted. Its entries and `file` are `tspath.Path`s.
fn is_among(named: &[Vec<u8>], file: &[u8]) -> bool {
    named.binary_search_by(|it| it.as_slice().cmp(file)).is_ok()
}

struct ReferencedProject {
    project: config::Project,
    /// `upStream`, as indices into the list of projects. A reference that closes a cycle isn't included.
    up_stream: Vec<usize>,
}

/// `Orchestrator`, limited to `GenerateGraph`.
struct Graph<'h> {
    host: &'h dyn Host,
    request: &'h Request<'h>,
    overrides: Vec<(Vec<u8>, Json)>,
    /// `tasks`, until `setup_build_task` takes them: `config` and `resolved`, by the `tspath.Path`
    /// of the configuration file.
    tasks: FxHashMap<Vec<u8>, (Vec<u8>, Option<config::Project>)>,
    /// `order`: dependencies first.
    projects: Vec<ReferencedProject>,
    /// Keyed by the `tspath.Path` of a configuration file, each of which is loaded once. `completed` is its index in
    /// `projects`, and `analyzing` is `None`.
    index_of: FxHashMap<Vec<u8>, Option<usize>>,
    circularity_stack: Vec<Vec<u8>>,
    /// `errors`: TS6202. If there's one, nothing is built.
    errors: Vec<Diagnostic>,
    /// `upToDateStatusTypeConfigFileNotFound`, which a task reports when it runs, with the number of `projects` before
    /// it in the order.
    not_found: Vec<(usize, Diagnostic)>,
}

impl Graph<'_> {
    /// `createBuildTasks`: a configuration file is loaded once, under the name used by the task that runs first. The
    /// tasks of a `singleThreadedWorkGroup` run last in, first out.
    fn create_build_tasks(&mut self, root: config::Project) {
        let key = |name: &[u8]| to_path(name, self.host.case_sensitivity()).into_owned();
        let referenced = |project: &config::Project| -> Vec<Vec<u8>> {
            let references = project.references.iter();
            let name = |it: &config::ProjectReference| {
                config::resolve_config_file_name_of_project_reference(&it.path)
            };
            references.map(name).collect()
        };
        let is_only_checked =
            !self.request.build && !self.request.plan_options.rejects_broken_configurations;
        let load = |config: &[u8]| -> Option<config::Project> {
            let over = |_: bool| {
                let mut options = self.overrides.clone();
                let defaults = installed_typescript_defaults(self.host, self.request, config);
                options.extend(defaults);
                options
            };
            if !self.host.is_file(config) {
                return None;
            }
            // The parse result is freed immediately, because there can be tens of thousands.
            let mut project =
                config::load_overriding(self.host, &Session::new(), config, &over).ok()?;
            project.options.is_only_checked = is_only_checked;
            if is_only_checked {
                // "can only be used when one of 'noEmit', [...] is set"
                project.errors.retain(|error| error.code != 5096);
            }
            Some(project)
        };
        // Loads on all threads, by name: what the root references, then what those reference, and so on.
        let mut ahead: FxHashMap<Vec<u8>, Option<config::Project>> = FxHashMap::default();
        let mut names = referenced(&root);
        loop {
            names.shared_sort_unstable();
            names.dedup();
            names.retain(|name| !ahead.contains_key(name));
            let loaded: Vec<Guarded<Option<config::Project>>> =
                names.iter().map(|_| Guarded::new(None)).collect();
            match &names[..] {
                [] => break,
                [name] => *loaded[0].lock() = load(name),
                names => (self.host).parallel(names.len(), &|at| {
                    *loaded[at].lock() = load(&names[at]);
                }),
            }
            let loaded = loaded.into_iter().map(|mut it| it.get_mut().take());
            let before = std::mem::take(&mut names);
            for (name, project) in before.into_iter().zip(loaded) {
                names.extend(project.iter().flat_map(&referenced));
                ahead.insert(name, project);
            }
        }
        let mut queued = referenced(&root);
        let config = root.config_path.clone();
        self.tasks.insert(key(&config), (config, Some(root)));
        while let Some(config) = queued.pop() {
            let path = key(&config);
            let Entry::Vacant(task) = self.tasks.entry(path) else {
                continue;
            };
            let resolved = ahead.remove(&config).flatten();
            if let Some(project) = &resolved {
                queued.extend(referenced(project));
            }
            task.insert((config, resolved));
        }
    }

    /// The start of `setupBuildTask`. Returns `Err` if the task isn't new, with its index in `projects`, or `None` if
    /// nothing has to wait for it.
    fn open_build_task(
        &mut self,
        config_name: &[u8],
        in_circular_context: bool,
    ) -> Result<OpenTask, Option<usize>> {
        let path = to_path(config_name, self.host.case_sensitivity()).into_owned();
        if let Some(&index) = self.index_of.get(&path) {
            // `analyzing`
            if index.is_none() && !in_circular_context {
                let stack = self.circularity_stack.join(&b'\n');
                self.errors.push(global(6202, &[stack]));
            }
            return Err(index);
        }
        // A missing entry means the task is `completed` and its configuration file wasn't found.
        let Some((config, resolved)) = self.tasks.remove(&path) else {
            return Err(None);
        };
        let Some(project) = resolved else {
            let before = self.projects.len();
            let not_found = global(6053, &[displayed_path(&config)]);
            self.not_found.push((before, not_found));
            return Err(None);
        };
        self.index_of.insert(path.clone(), None);
        let displayed = displayed_path(config_name).into_owned();
        self.circularity_stack.push(displayed);
        Ok(OpenTask {
            path,
            project,
            references_done: 0,
            up_stream: Vec::new(),
            in_circular_context,
        })
    }

    /// `setupBuildTask` for the project at `config_name` and everything it references. It's a loop because a chain of
    /// references can be arbitrarily long.
    fn setup_build_tasks(&mut self, config_name: &[u8]) {
        // The tasks whose references are being set up, each referenced by the one before it.
        let in_circular_context = false;
        let root = self.open_build_task(config_name, in_circular_context);
        let mut open: Vec<OpenTask> = root.into_iter().collect();
        while let Some(mut task) = open.pop() {
            let index = match task.project.references.get(task.references_done) {
                Some(reference) => {
                    let name =
                        config::resolve_config_file_name_of_project_reference(&reference.path);
                    let in_circular_context = task.in_circular_context || reference.circular;
                    task.references_done += 1;
                    open.push(task);
                    match self.open_build_task(&name, in_circular_context) {
                        Ok(referenced) => {
                            open.push(referenced);
                            continue;
                        }
                        Err(index) => index,
                    }
                }
                None => {
                    self.circularity_stack.pop();
                    let index = self.projects.len();
                    self.index_of.insert(task.path, Some(index));
                    self.projects.push(ReferencedProject {
                        project: task.project,
                        up_stream: task.up_stream,
                    });
                    Some(index)
                }
            };
            if let Some(waiting) = open.last_mut() {
                waiting.up_stream.extend(index);
            }
        }
    }
}

/// A task of [`Graph`] between the start and the end of `setupBuildTask`.
struct OpenTask {
    path: Vec<u8>,
    project: config::Project,
    /// Number of `project`'s references that have been set up.
    references_done: usize,
    up_stream: Vec<usize>,
    in_circular_context: bool,
}

/// The files that the projects of a `tsc -b` run are going to emit, and the directories that contain them with all
/// their ancestors, each with the projects that emit into it. Keyed by `tspath.Path`.
#[derive(Default)]
struct Expected {
    files: FxHashMap<Vec<u8>, Vec<usize>>,
    directories: FxHashMap<Vec<u8>, Vec<usize>>,
}

impl Expected {
    fn add(&mut self, path: Vec<u8>, project: usize) {
        let mut directory = parent_directory(&path);
        while directory.len() > 1 {
            let projects = self.directories.entry(directory.to_vec()).or_default();
            if projects.last() == Some(&project) {
                break;
            }
            projects.push(project);
            directory = parent_directory(directory);
        }
        self.files.entry(path).or_default().push(project);
    }
}

/// The files that the projects of a `tsc -b` run have emitted so far, and which projects are built. Nothing is written
/// to disk.
struct Emitted {
    /// By `tspath.Path`, like `directories`, because a case-insensitive file system finds a file however its name is
    /// spelled. The projects that emitted the file, each with the text. A JavaScript file is empty, because its text is
    /// never printed.
    files: ShardedMap<Vec<u8>, Guarded<Vec<(usize, Arc<Vec<u8>>)>>>,
    /// The directories that contain the files, and all their ancestors, each with the projects that emitted into it.
    directories: ShardedMap<Vec<u8>, Guarded<Vec<usize>>>,
    has_files: AtomicBool,
    /// By project: the number of projects built before it. `usize::MAX` if it isn't built.
    built_after: Vec<AtomicUsize>,
}

impl Emitted {
    fn new(projects: usize) -> Emitted {
        Emitted {
            files: ShardedMap::default(),
            directories: ShardedMap::default(),
            has_files: AtomicBool::new(false),
            built_after: (0..projects)
                .map(|_| AtomicUsize::new(usize::MAX))
                .collect(),
        }
    }

    /// Call once per project, before it counts as built.
    fn add(&self, project: usize, files: Vec<(Vec<u8>, Arc<Vec<u8>>)>) {
        if !files.is_empty() {
            self.has_files.store(true, Ordering::Relaxed);
        }
        let mut directories: FxHashSet<Vec<u8>> = FxHashSet::default();
        for (path, text) in files {
            let mut directory = parent_directory(&path);
            while directory.len() > 1 && directories.insert(directory.to_vec()) {
                directory = parent_directory(directory);
            }
            let per_project = self.files.insert_ref(path, Guarded::default());
            per_project.lock().push((project, text));
        }
        for directory in directories {
            let per_project = self.directories.insert_ref(directory, Guarded::default());
            per_project.lock().push(project);
        }
    }
}

/// The file system as a `tsc -b` run leaves it for one project. It also contains what the projects before it in the
/// build order have emitted, whether it references them or not.
struct WithOutputs<'h> {
    disk: &'h dyn Host,
    emitted: &'h Emitted,
    expected: &'h Expected,
    /// This project's index in the build order.
    index: usize,
    /// Number of projects that were built when this one began. What the others emit in the meantime is invisible to it.
    built_before: usize,
    /// `Host::origin` of what the first project emits.
    first_origin: usize,
    /// The earlier projects that it can't see and whose output it has requested. The answers it got are wrong.
    awaited: Guarded<Vec<usize>>,
    /// `Host::take_unreadable`, for this project only. Others are read through `disk` at the same time.
    unreadable: Guarded<Vec<Vec<u8>>>,
    /// Number of projects being built now. The thread that builds this one loads and checks it, so it has a worker's
    /// stack, and `helpers` help it. `None`: that thread only waits, and the pool does the work.
    built_now: Option<&'h AtomicUsize>,
    /// See `Host::ends_the_process`.
    is_last_program: bool,
}

impl WithOutputs<'_> {
    /// The threads are divided equally among the projects being built. With a project for every thread, each project is
    /// one thread's work, and that thread waits for no other. Rounded up, because the threads of one project do wait
    /// for each other.
    fn helpers(&self, built_now: &AtomicUsize) -> usize {
        let projects = built_now.load(Ordering::Relaxed).max(1);
        self.disk.threads().max(1).div_ceil(projects) - 1
    }

    /// True if this project can see what `project` has emitted.
    fn sees(&self, project: usize) -> bool {
        let built_after = &self.emitted.built_after[project];
        project < self.index && built_after.load(Ordering::Relaxed) < self.built_before
    }

    /// Returns `path` with symlinks resolved in the longest prefix that exists on disk. A workspace package is reached
    /// through a symlink in a `node_modules`, and its emitted files are keyed by its real path.
    fn resolve_links_in_prefix(&self, path: &[u8]) -> Option<Vec<u8>> {
        if !strings::contains(path, b"/node_modules/")
            || self.expected.files.is_empty() && !self.emitted.has_files.load(Ordering::Relaxed)
        {
            return None;
        }
        let on_disk = ancestors(parent_directory(path))
            .find(|dir| dir.len() <= 1 || self.disk.is_dir(dir))?;
        let real = self.disk.realpath(on_disk);
        (real != on_disk).then(|| [&real[..], &path[on_disk.len()..]].concat())
    }

    /// Records the `projects` that emit the requested path and that this project can't see yet.
    fn wait_for(&self, projects: Option<&Vec<usize>>) {
        let before = projects.into_iter().flatten();
        let before = before.take_while(|&&it| it < self.index);
        let mut pending = before.filter(|&&it| !self.sees(it)).peekable();
        if pending.peek().is_some() {
            self.awaited.lock().extend(pending);
        }
    }

    /// Returns the file with the project that emitted it. If several did, the last in the build order wrote last.
    fn file(&self, name: &[u8]) -> Option<(usize, Arc<Vec<u8>>)> {
        let mut buffer = path_buffer_pool::get();
        let path = to_path_in(name, self.disk.case_sensitivity(), &mut buffer[..]);
        self.wait_for(self.expected.files.get(&*path));
        let per_project = self.emitted.files.get_ref(&*path)?.lock();
        let seen = per_project.iter().filter(|it| self.sees(it.0));
        seen.max_by_key(|it| it.0).cloned()
    }

    fn has_directory(&self, name: &[u8]) -> bool {
        let mut buffer = path_buffer_pool::get();
        let path = to_path_in(name, self.disk.case_sensitivity(), &mut buffer[..]);
        self.wait_for(self.expected.directories.get(&*path));
        let per_project = self.emitted.directories.get_ref(&*path);
        per_project.is_some_and(|per_project| per_project.lock().iter().any(|&it| self.sees(it)))
    }

    fn emitted_file(&self, path: &[u8]) -> Option<(usize, Arc<Vec<u8>>)> {
        let found_directly = self.file(path);
        found_directly.or_else(|| self.file(&self.resolve_links_in_prefix(path)?))
    }
}

impl Host for WithOutputs<'_> {
    fn read(&self, path: &[u8]) -> Option<Cow<'static, [u8]>> {
        match self.emitted_file(path) {
            Some((_, emitted_text)) => Some(Cow::Owned((*emitted_text).clone())),
            None => self.disk.read(path),
        }
    }
    fn read_source(&self, path: &[u8]) -> Cow<'static, [u8]> {
        self.read(path).unwrap_or_else(|| {
            self.unreadable.lock().push(path.to_vec());
            Cow::default()
        })
    }
    fn origin(&self, path: &[u8]) -> usize {
        (self.emitted_file(path)).map_or(0, |(project, _)| self.first_origin + project)
    }
    fn take_unreadable(&self) -> Vec<Vec<u8>> {
        std::mem::take(&mut *self.unreadable.lock())
    }
    fn is_file(&self, path: &[u8]) -> bool {
        self.disk.is_file(path) || self.emitted_file(path).is_some()
    }
    fn is_dir(&self, path: &[u8]) -> bool {
        self.disk.is_dir(path)
            || self.has_directory(path)
            || (self.resolve_links_in_prefix(path)).is_some_and(|real| self.has_directory(&real))
    }
    fn realpath(&self, path: &[u8]) -> Vec<u8> {
        match self.resolve_links_in_prefix(path) {
            Some(real) if self.file(&real).is_some() || self.has_directory(&real) => real,
            _ => self.disk.realpath(path),
        }
    }
    fn list_dir(&self, path: &[u8]) -> Vec<Vec<u8>> {
        self.disk.list_dir(path)
    }
    fn entries(&self, path: &[u8]) -> (Vec<Vec<u8>>, Vec<Vec<u8>>) {
        self.disk.entries(path)
    }
    fn case_sensitivity(&self) -> CaseSensitivity {
        self.disk.case_sensitivity()
    }
    fn script_kind(&self, path: &[u8]) -> Option<ScriptKind> {
        self.disk.script_kind(path)
    }
    fn extra_file_extensions(&self) -> &[(Vec<u8>, ScriptKind)] {
        self.disk.extra_file_extensions()
    }
    fn scripts_of_page(&self, page: &[u8]) -> Vec<Vec<u8>> {
        self.disk.scripts_of_page(page)
    }
    fn parse<'s>(
        &self,
        arena: &'s Arena,
        path: &[u8],
        text: &[u8],
        atoms: &bun_sema::atom::Interner<'s>,
        options: bun_sema::resolve::ParseOptions,
    ) -> bun_sema::hir::File<'s> {
        self.disk.parse(arena, path, text, atoms, options)
    }
    fn parse_head<'s>(
        &self,
        arena: &'s Arena,
        path: &[u8],
        text: &[u8],
        atoms: &bun_sema::atom::Interner<'s>,
        options: bun_sema::resolve::ParseOptions,
    ) -> Option<bun_sema::hir::File<'s>> {
        self.disk.parse_head(arena, path, text, atoms, options)
    }
    fn parse_top_level<'s>(
        &self,
        arena: &'s Arena,
        path: &[u8],
        text: &[u8],
        atoms: &bun_sema::atom::Interner<'s>,
        options: bun_sema::resolve::ParseOptions,
    ) -> Option<bun_sema::hir::File<'s>> {
        self.disk.parse_top_level(arena, path, text, atoms, options)
    }
    fn parse_package_json(&self, arena: &Arena, text: &[u8]) -> Option<Json> {
        self.disk.parse_package_json(arena, text)
    }
    fn parse_json(&self, arena: &Arena, text: &[u8]) -> Option<Json> {
        self.disk.parse_json(arena, text)
    }
    fn content_mapper_processes(&self) -> Option<&Processes> {
        self.disk.content_mapper_processes()
    }
    fn registers_content_mappers(&self) -> bool {
        self.disk.registers_content_mappers()
    }
    fn parallel(&self, count: usize, work: &(dyn Fn(usize) + Sync)) {
        match self.built_now {
            Some(built_now) => (self.disk).with_helpers(self.helpers(built_now), count, work),
            None => self.disk.parallel(count, work),
        }
    }
    fn parallel_while(
        &self,
        count: usize,
        work: &(dyn Fn(usize) + Sync),
        meanwhile: &mut dyn FnMut(),
    ) {
        match self.built_now {
            // The calling thread is one of the workers.
            Some(_) => {
                self.parallel(count, work);
                meanwhile();
            }
            None => self.disk.parallel_while(count, work, meanwhile),
        }
    }
    fn run_regions_on_idle_threads(&self, work: &mut dyn FnMut()) {
        self.disk.run_regions_on_idle_threads(work);
    }
    fn is_single_threaded(&self) -> bool {
        (self.built_now).is_some_and(|built_now| self.helpers(built_now) == 0)
    }
    fn ends_the_process(&self, _: bool) -> bool {
        self.is_last_program
    }
    fn drop_before_the_process_ends(&self, session: Session) {
        self.disk.drop_before_the_process_ends(session);
    }
    fn helpers_now(&self) -> Option<usize> {
        self.built_now.map(|built_now| self.helpers(built_now))
    }
    fn with_helpers(&self, helpers: usize, count: usize, work: &(dyn Fn(usize) + Sync)) {
        self.disk.with_helpers(helpers, count, work);
    }
    fn loaded(&self) {
        // Otherwise the threads continue with the next project's files.
        if (self.built_now).is_none_or(|it| it.load(Ordering::Relaxed) < 2) {
            self.disk.loaded();
        }
    }
    fn threads(&self) -> usize {
        self.disk.threads()
    }
    fn io_pool(&self) -> Option<&bun_threading::ThreadPool> {
        // The I/O threads serve one load at a time.
        match self.built_now.map(|it| it.load(Ordering::Relaxed)) {
            Some(2..) => None,
            _ => self.disk.io_pool(),
        }
    }
}

/// A session that's dropped on all threads, while the report is printed, if the process is about to exit.
struct Dropped<'a> {
    session: Session,
    /// `None` if the process keeps running or the request has more programs.
    before_the_process_ends: Cell<Option<&'a dyn Host>>,
}

impl Drop for Dropped<'_> {
    fn drop(&mut self) {
        if let Some(host) = self.before_the_process_ends.get() {
            host.drop_before_the_process_ends(std::mem::take(&mut self.session));
        }
    }
}

/// Checks what `tsc -b` checks: `root` and every project it references, each with its own options. Nothing is written.
/// A project reads the declaration files of the projects it references from memory. Without `Request::build` only
/// `root` is reported, like `tsc`, which reads the declaration files that an earlier build wrote. If `root` has no
/// files of its own, `tsc` checks nothing, so here all projects are reported (`Report::follows_references`).
/// `named`: see `check_named_files` and `Extent`.
/// `checked_elsewhere`: see `ProjectToCheck`.
fn check_with_references(
    host: &host::Disk,
    root: config::Project,
    request: &Request,
    mut report: Report,
    started: Instant,
    named: Option<(Extent, &[Vec<u8>])>,
    checked_elsewhere: Option<&FxHashSet<&[u8]>>,
    run: Option<&Run<'_>>,
    room_slot: Option<&RoomSlot<'_>>,
) -> Report {
    // Declared before any program's session, so it's dropped after them.
    let build_session = Dropped {
        session: Session::new(),
        before_the_process_ends: Cell::new(None),
    };
    // True if the process exits after this build, unless a program finds scripts that belong to another tsconfig.
    let ends_the_process = host.ends_the_process(run.is_some()) && room_slot.is_none();
    let case_sensitivity = host.case_sensitivity();
    let root_config_path = root.config_path.clone();
    let follows_references = !request.build && root.files.is_empty();
    let reports_references =
        request.build || follows_references || matches!(named, Some((Extent::Graph, _)));
    let configuration = Session::new();
    let mut graph = Graph {
        host,
        request,
        // The command line applies to the projects that are reported. For a plain `tsc` that's only the project it was
        // given.
        overrides: match reports_references {
            true => overriding_options(request, true),
            false => Vec::new(),
        },
        tasks: FxHashMap::default(),
        projects: Vec::new(),
        index_of: FxHashMap::default(),
        circularity_stack: Vec::new(),
        errors: Vec::new(),
        not_found: Vec::new(),
    };
    graph.create_build_tasks(root);
    graph.setup_build_tasks(&root_config_path);
    let Graph {
        projects,
        index_of,
        mut errors,
        not_found,
        ..
    } = graph;
    let reads_sources = request.plan_options.reads_sources_of_references && !request.build;
    // `buildOrClean`: "Circularity errors prevent any project from being built". A program that reads the sources of
    // what it references doesn't wait for a build, like that of `tsc -p`, which doesn't look for cycles.
    if !errors.is_empty() && !reads_sources {
        report.diagnostics.append(&mut errors);
        report.load_time = started.elapsed();
        return report;
    }
    let resolved = |path: &[u8]| {
        let path = to_path(path, case_sensitivity);
        Some(&projects[(*index_of.get(&*path)?)?].project)
    };
    let root_index =
        (index_of.get(&*to_path(&root_config_path, case_sensitivity))).and_then(|it| *it);
    let about_references: Vec<Vec<ConfigError>> = (projects.iter())
        .map(|p| {
            (verify_project_references(&p.project, request.build, &resolved))
                .chunk_by(|a, b| a.0 == b.0)
                .flat_map(|in_one_file| {
                    let problems = in_one_file.iter().map(|it| &it.1);
                    ConfigError::from_problems(host, &configuration, in_one_file[0].0, problems)
                })
                .collect()
        })
        .collect();
    drop(configuration);
    // Nothing is type checked then, so nothing reads what the projects that it references emit.
    let root_stops = !reports_references
        && root_index.is_some_and(|it| {
            stops_at_its_options(request, &projects[it].project, &about_references[it])
        });
    // A file that belongs to a referenced project is checked there, with that project's options.
    let roots: Vec<Vec<Vec<u8>>> = projects.iter().map(|p| p.project.files.clone()).collect();
    let root_paths: Vec<Vec<Vec<u8>>> = (roots.iter())
        .map(|roots| roots.iter().map(|it| to_path(it, case_sensitivity)))
        .map(|paths| paths.map(Cow::into_owned).collect())
        .collect();
    let outputs: Vec<Option<(Vec<u8>, Vec<u8>)>> = projects
        .iter()
        .map(|p| {
            let (output_dir, root_dir) = p.project.declaration_output_dir_and_root_dir()?;
            Some((output_dir.to_vec(), root_dir.to_vec()))
        })
        .collect();
    // In that case there's one program, `root`'s, and it reads what's on disk. Otherwise one program reads what another
    // emits, and several run at the same time.
    let is_single_program = reads_sources && !reports_references;
    // Nothing waits for output that's never emitted.
    let up_stream: Vec<Vec<usize>> = (projects.iter())
        .map(|p| match reads_sources {
            true => Vec::new(),
            false => p.up_stream.clone(),
        })
        .collect();
    // `ResolvedProjectReferencePaths`: what a project's program is built from. It includes a reference that closes a
    // cycle.
    let references: Vec<Vec<usize>> = (projects.iter())
        .map(|p| {
            let names = (p.project.references.iter())
                .map(|it| config::resolve_config_file_name_of_project_reference(&it.path));
            names
                .filter_map(|name| *index_of.get(&*to_path(&name, case_sensitivity))?)
                .collect()
        })
        .collect();
    let options_of_projects: Vec<Options> =
        projects.iter().map(|p| p.project.options.clone()).collect();
    let mut is_read_later = vec![false; projects.len()];
    for &index in references.iter().flatten() {
        is_read_later[index] = true;
    }
    let count = projects.len();
    // See `Extent::Graph`.
    let has_named: Vec<bool> = (projects.iter())
        .map(|it| std::iter::once(&it.project.config_path).chain(&it.project.files))
        .map(|mut files| match named {
            Some((Extent::Graph, named)) => {
                files.any(|file| is_among(named, &to_path(file, case_sensitivity)))
            }
            _ => true,
        })
        .collect();
    let mut is_excluded: Vec<bool> = (has_named.iter().enumerate())
        // A project that's only read is read from its sources, by the program that reads it.
        .map(|(index, has)| {
            let is_only_read = !reports_references && Some(index) != root_index;
            !has || is_only_read && (reads_sources || root_stops)
        })
        .collect();
    let mut pending: Vec<usize> = (0..count)
        .filter(|&index| has_named[index] && !reads_sources && !root_stops)
        .collect();
    while let Some(index) = pending.pop() {
        let referenced = references[index].iter();
        pending.extend(referenced.filter(|&&it| std::mem::replace(&mut is_excluded[it], false)));
    }
    // Same as in `build` below.
    let is_solution =
        |index: usize| roots[index].is_empty() && projects[index].project.has_references;
    let loaded = || (0..count).filter(|&index| !is_excluded[index] && !is_solution(index));
    // The programs read the same declaration files: the libraries, what's in `node_modules`, and what one emits for the
    // others. Each is parsed once and freed at the end.
    let build_run = (run.is_none() && !reads_sources && loaded().count() > 1).then(|| {
        let provided = host.provided_paths().cloned().collect();
        Run::new(&build_session.session, provided).sharing_only_declaration_files()
    });
    let request_run = run.filter(|_| !reads_sources);
    let first_origin = match &build_run {
        Some(run) => run.origins(count),
        None => request_run.map_or(1, |run| run.origins(count)),
    };
    let is_read_by_a_program = |index: usize| {
        (0..count)
            .any(|by| !is_excluded[by] && !roots[by].is_empty() && references[by].contains(&index))
    };
    // Under `noEmit` nothing is emitted, and a `.d.ts` next to a `.js` source would be resolved instead of the source.
    let writes_declaration_files = |index: usize| {
        is_read_later[index] && !options_of_projects[index].no_emit && !reads_sources
    };
    // Not `OutputDts`, for a source outside the common source directory.
    let declaration_file_path = |index: usize, source: &[u8]| {
        let options = &options_of_projects[index];
        let common = outputs[index].as_ref().map(|it| it.1.as_slice());
        declaration_emit_output_file_path(options, source, common, case_sensitivity)
    };
    // `GetOutputPathsFor`: `jsFilePath`. `None`: nothing is written for the file, or the output would overwrite the
    // file itself.
    let js_file_path = |index: usize, source: &[u8]| {
        let options = &options_of_projects[index];
        if options.no_emit
            || options.emit_declaration_only
            || is_declaration_file_name(source)
            || options.is_content_mapped(source)
        {
            return None;
        }
        let common = outputs[index].as_ref().map(|it| it.1.as_slice());
        let output = own_emit_output_file_path(options, source, common, case_sensitivity);
        (!is_same_path(&output, source, case_sensitivity)).then_some(output)
    };
    let path_of = |name: Vec<u8>| match case_sensitivity {
        CaseSensitivity::Sensitive => name,
        CaseSensitivity::Insensitive => to_path(&name, CaseSensitivity::Insensitive).into_owned(),
    };
    let mut expected = Expected::default();
    for (index, sources) in roots.iter().enumerate().filter(|_| !reads_sources) {
        for source in sources {
            if writes_declaration_files(index)
                && (output_declaration_file_name(source, None).is_some()
                    || options_of_projects[index].is_content_mapped(source))
            {
                expected.add(path_of(declaration_file_path(index, source)), index);
            }
            if let Some(output) = js_file_path(index, source) {
                expected.add(path_of(output), index);
            }
        }
    }
    // `ParseInputOutputNames`, `getOutputDeclarationAndSourceFileNames`, for what a program references, directly or
    // indirectly.
    let mut is_reached = vec![false; count];
    let mut pending: Vec<usize> = loaded()
        .flat_map(|index| &references[index])
        .copied()
        .collect();
    while let Some(index) = pending.pop() {
        if !std::mem::replace(&mut is_reached[index], true) {
            pending.extend(&references[index]);
        }
    }
    let mut project_files = ProjectFiles::default();
    for index in (0..count).filter(|&index| is_reached[index]) {
        for source in &roots[index] {
            let output_dts = match reads_sources {
                true => None,
                false => projects[index].project.output_dts(host, source),
            };
            let file = ProjectFile {
                project: index as u32,
                source: source.clone(),
                output_dts: output_dts.unwrap_or_default(),
            };
            project_files.add(file, case_sensitivity);
        }
    }
    let project_files = Arc::new(project_files);
    let inputs: Vec<(config::Project, Vec<ConfigError>)> = (projects.into_iter())
        .zip(about_references)
        .map(|(referenced, about)| (referenced.project, about))
        .collect();
    let fingerprints = Vec::from_iter(inputs.iter().map(|it| incremental::Fingerprint::of(&it.0)));
    let stamps = incremental::Stamps::new();
    let emitted = Emitted::new(count);
    // Each program occupies memory for every declaration file it reaches, however few files the project lists. A
    // program that reads the sources of what it references has all of those files too.
    let max_concurrent = if reads_sources { 4usize } else { 16 };
    let max_concurrent = max_concurrent
        .clamp(1, host.threads().max(1))
        .min(count.max(1));
    let built_now = (!reads_sources).then(|| AtomicUsize::new(0));
    let is_mapper_failure = |it: &Diagnostic| {
        bun_sema::content_mapper::is_failure(it.code)
            && it.external_source.is_empty()
            && host.registers_content_mappers
    };
    // `built_before`: the number of projects built so far. `is_last`: every other project is already built. Returns
    // `Err` with the projects that have to be built first, besides the ones it references.
    let build = |index: usize,
                 built_before: usize,
                 is_last: bool|
     -> Result<Option<Report>, Vec<usize>> {
        let (mut project, mut about_references) = inputs[index].clone();
        if project.files.is_empty() && project.has_references {
            // `upToDateStatusTypeSolution`: there's no program. `buildProject` reports each of
            // `GetConfigFileParsingDiagnostics` as it comes.
            let errors = project
                .errors
                .iter()
                .filter(|e| e.kind != ConfigErrorKind::Options);
            let mut last = None;
            let diagnostics: Vec<Diagnostic> = errors
                .map(|error| {
                    diagnostic_from_config_error(host, &project.config_path, error, &mut last)
                })
                .collect();
            return Ok((!diagnostics.is_empty()).then(|| Report {
                diagnostics,
                ..Default::default()
            }));
        }
        if is_excluded[index] {
            return Ok(None);
        }
        project.errors.append(&mut about_references);
        // `initMapperWorker`: the references in order, each project before its own references. A cycle leads back to
        // the project itself, whose files aren't those of a reference.
        let mut is_referenced: FxHashSet<usize> = FxHashSet::default();
        let mut referenced: Vec<usize> = Vec::new();
        let mut pending: Vec<usize> = references[index].iter().rev().copied().collect();
        while let Some(i) = pending.pop() {
            if is_referenced.insert(i) {
                if i != index {
                    referenced.push(i);
                }
                pending.extend(references[i].iter().rev());
            }
        }
        let host = WithOutputs {
            disk: host,
            emitted: &emitted,
            expected: &expected,
            index,
            built_before,
            first_origin,
            awaited: Guarded::new(Vec::new()),
            unreadable: Guarded::new(Vec::new()),
            built_now: built_now.as_ref(),
            is_last_program: is_last && ends_the_process,
        };
        project.options.referenced_options = referenced
            .iter()
            .map(|&i| options_of_projects[i].clone())
            .collect();
        if !referenced.is_empty() {
            project.options.project_files = Some(Arc::clone(&project_files));
            let numbered = (0..).zip(&referenced).map(|(at, &i)| (i as u32, at));
            project.options.referenced_projects = numbered.collect();
        }
        if reads_sources {
            let outputs = referenced.iter().filter_map(|&i| outputs[i].clone());
            project.options.referenced_outputs = outputs.collect();
        }
        let own: FxHashSet<&[u8]> = root_paths[index].iter().map(Vec::as_slice).collect();
        let is_owned_elsewhere = |path: &[u8]| {
            let mut per_project = project_files.sources.get(path).into_iter().flatten();
            !own.contains(path)
                && (per_project.any(|it| is_referenced.contains(&(it.project as usize)))
                    || checked_elsewhere
                        .is_some_and(|checked_elsewhere| checked_elsewhere.contains(path)))
        };
        let is_root = is_same_path(&project.config_path, &root_config_path, case_sensitivity);
        project.options.is_build = reports_references || !is_root;
        project.options.build_info_file_name = project.get_build_info_file_name();
        project.options.writes_declaration_files = writes_declaration_files(index);
        let no_emit_on_error = project.options.no_emit_on_error;
        let named = match named {
            Some((Extent::Project, files)) if is_root => Some(files),
            // A project that another program reads is built in full. A solution has no program.
            Some((Extent::Graph, files)) if !is_read_by_a_program(index) => {
                let is_named = |file: &Vec<u8>| is_among(files, file);
                (!root_paths[index].iter().all(is_named)).then_some(files)
            }
            _ => None,
        };
        let (started, is_outdated) = (Instant::now(), || !host.awaited.lock().is_empty());
        let context = incremental::Context {
            host: &host,
            request,
            stamps: &stamps,
            references: &Vec::from_iter(referenced.iter().map(|&i| fingerprints[i])),
            is_outdated: &is_outdated,
            started,
            is_reported: reports_references && has_named[index] || is_root,
            check: &|host, project, pass| {
                let check = |run: Option<&Run<'_>>, room_slot: Option<&RoomSlot<'_>>| {
                    check_named_files(
                        host,
                        project,
                        request,
                        Report::default(),
                        started,
                        named,
                        Some(&is_owned_elsewhere),
                        Some(&is_outdated),
                        run,
                        room_slot,
                        pass,
                    )
                };
                match &build_run {
                    _ if is_single_program => check(run, room_slot),
                    Some(run) => check(Some(run), None),
                    None => check(request_run, None),
                }
            },
        };
        let mut checked = incremental::check(&context, project);
        let mut awaited = std::mem::take(&mut *host.awaited.lock());
        if !awaited.is_empty() {
            awaited.shared_sort_unstable();
            awaited.dedup();
            return Err(awaited);
        }
        // Its declarations would have `any` for what comes from a mapped file. So the other projects read what an earlier
        // build wrote, as in `tsc`. If there was none, the failure is reported.
        let lacks_mapped_files =
            !context.is_reported && checked.diagnostics.iter().any(is_mapper_failure);
        if lacks_mapped_files {
            let output_dts = |source: &Vec<u8>| inputs[index].0.output_dts(host.disk, source);
            let mut outputs = roots[index].iter().filter_map(output_dts).peekable();
            if outputs.peek().is_some() && outputs.all(|it| host.disk.is_file(&it)) {
                checked.diagnostics.clear();
            }
        }
        // `HandleNoEmitOptions`
        let is_before_emit = |it: &Diagnostic| it.code != incremental::COULD_NOT_WRITE_FILE;
        if !(no_emit_on_error && checked.diagnostics.iter().any(is_before_emit))
            && !reads_sources
            && !lacks_mapped_files
        {
            let mut files = Vec::new();
            for (source, emitted_text) in std::mem::take(&mut checked.declaration_files) {
                let path = declaration_file_path(index, &source);
                files.push((path_of(path), Arc::new(emitted_text)));
            }
            let no_text = Arc::new(Vec::new());
            for source in &roots[index] {
                if let Some(output) = js_file_path(index, source) {
                    let text = match output.ends_with(b".json") {
                        true => Arc::new(host.disk.read(source).unwrap_or_default().into_owned()),
                        false => Arc::clone(&no_text),
                    };
                    files.push((path_of(output), text));
                }
            }
            emitted.add(index, files);
        }
        Ok(Some(checked))
    };
    // `buildOrClean`: a project is built as soon as the projects it references are.
    struct Builds {
        /// The projects that can be built now.
        ready: BTreeSet<usize>,
        /// By project: the number of projects it waits for that aren't built yet. Besides the ones it references, these
        /// are what `build` returned.
        waits_for: Vec<usize>,
        /// By project: the projects that wait for it.
        waiting: Vec<Vec<usize>>,
        /// Number of projects built.
        built: usize,
        /// Number of projects being built.
        running: usize,
        /// Number of projects that are neither built nor being built.
        left: usize,
    }
    let mut waiting = vec![Vec::new(); count];
    for (index, first) in up_stream.iter().enumerate() {
        for &it in first {
            waiting[it].push(index);
        }
    }
    let builds = Guarded::new(Builds {
        ready: (0..count).filter(|&it| up_stream[it].is_empty()).collect(),
        waits_for: up_stream.iter().map(Vec::len).collect(),
        waiting,
        built: 0,
        running: 0,
        left: count,
    });
    // Projects that a thread is about to start count too.
    let update_built_now = |state: &Builds| {
        if let Some(built_now) = &built_now {
            let projects = (state.running + state.ready.len()).min(max_concurrent);
            built_now.store(projects, Ordering::Relaxed);
        }
    };
    update_built_now(&builds.lock());
    let project_built = bun_threading::Condvar::new();
    let reports: Vec<Guarded<Option<Report>>> = (0..count).map(|_| Guarded::new(None)).collect();
    let build_ready_projects = || {
        let mut state = builds.lock();
        loop {
            // The first in build order.
            let Some(index) = state.ready.pop_first() else {
                if state.left == 0 {
                    return;
                }
                project_built.wait_guarded(&mut state);
                continue;
            };
            state.left -= 1;
            state.running += 1;
            let built_before = state.built;
            let is_last = state.left == 0 && state.running == 1;
            drop(state);
            let has_scripts_elsewhere = |it: &Guarded<Option<Report>>| {
                (it.lock().as_ref()).is_some_and(|it| !it.scripts_elsewhere.is_empty())
            };
            let is_last = is_last && !reports.iter().any(has_scripts_elsewhere);
            let built = build(index, built_before, is_last);
            state = builds.lock();
            let now = &mut *state;
            now.running -= 1;
            match built {
                Ok(report) => {
                    *reports[index].lock() = report;
                    emitted.built_after[index].store(now.built, Ordering::Relaxed);
                    now.built += 1;
                    for it in std::mem::take(&mut now.waiting[index]) {
                        now.waits_for[it] -= 1;
                        if now.waits_for[it] == 0 {
                            now.ready.insert(it);
                        }
                    }
                }
                Err(awaited) => {
                    now.left += 1;
                    let is_built =
                        |it: usize| emitted.built_after[it].load(Ordering::Relaxed) != usize::MAX;
                    for it in awaited.into_iter().filter(|&it| !is_built(it)) {
                        now.waiting[it].push(index);
                        now.waits_for[index] += 1;
                    }
                    if now.waits_for[index] == 0 {
                        now.ready.insert(index);
                    }
                }
            }
            update_built_now(&state);
            project_built.notify_all();
        }
    };
    // A thread that loads and checks what it builds needs a worker's stack. The calling thread only has the stack it
    // was given, so in that case it just waits.
    std::thread::scope(|scope| {
        let mut started = 0;
        for _ in usize::from(built_now.is_none())..max_concurrent {
            // If the thread can't be spawned, the others build its share.
            let builder = std::thread::Builder::new()
                .stack_size(WORKER_STACK_SIZE as usize)
                .spawn_scoped(scope, || {
                    // Same as a pool thread does when it starts, because the parsers check the stack.
                    bun_core::Output::Source::configure_named_thread(bun_core::zstr!("Check"));
                    build_ready_projects();
                });
            started += usize::from(builder.is_ok());
        }
        if built_now.is_none() || started == 0 {
            build_ready_projects();
        }
    });
    // `BuildTask.report`: project by project, in build order. What two projects report about a file that both include
    // appears twice.
    let mut not_found = not_found.into_iter().peekable();
    // A project that's only read, with no file in the directory that was passed, isn't reported.
    let is_reported =
        |index: usize| reports_references && has_named[index] || Some(index) == root_index;
    // Projects that extend the same file have the same errors in it.
    let mut known_mapper_errors: Vec<&ConfigError> = (0..count)
        .filter(|&index| is_reported(index))
        .flat_map(|index| &inputs[index].0.content_mapper_errors)
        .collect();
    for (index, mut checked) in reports.into_iter().enumerate() {
        while let Some((_, d)) = not_found.next_if(|it| it.0 <= index) {
            // This is the build's error. A plain `tsc` only has what the project reports at its reference.
            if reports_references {
                report.report_task(Report {
                    diagnostics: vec![d],
                    ..Default::default()
                });
            }
        }
        let Some(mut checked) = checked.get_mut().take() else {
            continue;
        };
        for d in &mut checked.diagnostics {
            d.project = index as u32;
        }
        if is_reported(index) {
            report.report_task(checked);
            report.projects_checked += usize::from(reports_references);
        } else if host.registers_content_mappers && !is_excluded[index] {
            // Except for why it lacks its mapped files, which would silently be `any`.
            let (project, mut last, mut diagnostics) = (&inputs[index].0, None, Vec::new());
            for error in &project.content_mapper_errors {
                if !known_mapper_errors.contains(&error) {
                    known_mapper_errors.push(error);
                    diagnostics.push(Diagnostic {
                        project: index as u32,
                        ..diagnostic_from_config_error(host, &project.config_path, error, &mut last)
                    });
                }
            }
            diagnostics.extend(checked.diagnostics.into_iter().filter(is_mapper_failure));
            if !diagnostics.is_empty() {
                report.report_task(Report {
                    diagnostics,
                    ..Default::default()
                });
            }
        }
    }
    report.follows_references = follows_references && named.is_none();
    report.load_time = started.elapsed().saturating_sub(report.check_time);
    if ends_the_process && report.scripts_elsewhere.is_empty() {
        build_session.before_the_process_ends.set(Some(host));
    }
    report
}

/// True if `project` has an error about its options or references, so that no file of it is type checked, and nothing
/// lists the files that it would have read. `about_references`: see `check_with_references`.
fn stops_at_its_options(
    request: &Request,
    project: &config::Project,
    about_references: &[ConfigError],
) -> bool {
    let options = &project.options;
    // `emitDeclarationFile` reports in spite of it.
    let emits = options.emits_declarations && !options.no_emit_on_error && !options.is_incremental;
    let lists = [
        &b"explainFiles"[..],
        b"listFiles",
        b"listFilesOnly",
        b"traceResolution",
    ];
    let is_listing = |(name, value): &(Vec<u8>, Json)| {
        lists.contains(&name.as_slice()) && *value == Json::Bool(true)
    };
    let mut errors = project.errors.iter().chain(about_references);
    // `Report::files_not_checked` counts declaration files that would be checked.
    request.stops_like_tsc
        && options.skip_lib_check
        && !emits
        && !project.raw_compiler_options.iter().any(is_listing)
        && errors.any(|it| it.kind == ConfigErrorKind::Options)
}

/// For what `tsc` has no command for: files that are passed as paths or found in a page, and that are checked in
/// unrelated projects.
fn sort_as_one_project(report: &mut Report) {
    report.tasks.clear();
    for d in &mut report.diagnostics {
        d.project = 0;
    }
    sort_and_deduplicate(&mut report.diagnostics);
}

/// `Loc`
fn loc(d: &Diagnostic) -> (i64, i64) {
    match (&d.found_at, d.has_undefined_range) {
        (Some(found_at), _) => (i64::from(found_at.start), i64::from(found_at.end)),
        (None, true) => (-1, -1),
        (None, false) => (i64::from(d.start), i64::from(d.end)),
    }
}

/// `EqualDiagnostics`
fn equal_diagnostics(d1: &Diagnostic, d2: &Diagnostic) -> bool {
    equal_diagnostics_no_related_info(d1, d2)
        && d1.related.len() == d2.related.len()
        && (d1.related.iter().zip(&d2.related)).all(|(r1, r2)| equal_diagnostics(r1, r2))
}

/// `EqualDiagnosticsNoRelatedInfo`
fn equal_diagnostics_no_related_info(d1: &Diagnostic, d2: &Diagnostic) -> bool {
    (d1.found_in(), loc(d1), d1.code, &d1.args) == (d2.found_in(), loc(d2), d2.code, &d2.args)
        && d1.external_source == d2.external_source
        && d1.message_chain == d2.message_chain
}

/// `compareMessageChainSize`
fn compare_message_chain_size(c1: &[MessageChain], c2: &[MessageChain]) -> std::cmp::Ordering {
    let by_length = c2.len().cmp(&c1.len());
    c1.iter().zip(c2).fold(by_length, |c, (c1, c2)| {
        c.then_with(|| compare_message_chain_size(&c1.message_chain, &c2.message_chain))
    })
}

/// `compareMessageChainContent`, for chains of the same size.
fn compare_message_chain_content(c1: &[MessageChain], c2: &[MessageChain]) -> std::cmp::Ordering {
    let equal = std::cmp::Ordering::Equal;
    c1.iter().zip(c2).fold(equal, |c, (c1, c2)| {
        c.then_with(|| c1.args.cmp(&c2.args))
            .then_with(|| compare_message_chain_content(&c1.message_chain, &c2.message_chain))
    })
}

/// `compareRelatedInfo`
fn compare_related_info(r1: &[Diagnostic], r2: &[Diagnostic]) -> std::cmp::Ordering {
    let by_length = r2.len().cmp(&r1.len());
    r1.iter().zip(r2).fold(by_length, |c, (d1, d2)| {
        c.then_with(|| compare_diagnostics(d1, d2))
    })
}

/// `CompareDiagnostics`
fn compare_diagnostics(d1: &Diagnostic, d2: &Diagnostic) -> std::cmp::Ordering {
    let (path1, path2) = (
        typescript_path(d1.found_in()),
        typescript_path(d2.found_in()),
    );
    (path1, loc(d1), d1.code, &d1.external_source, &d1.args)
        .cmp(&(path2, loc(d2), d2.code, &d2.external_source, &d2.args))
        .then_with(|| compare_message_chain_size(&d1.message_chain, &d2.message_chain))
        .then_with(|| compare_message_chain_content(&d1.message_chain, &d2.message_chain))
        .then_with(|| compare_related_info(&d1.related, &d2.related))
}

/// `SortAndDeduplicateDiagnostics`
pub fn sort_and_deduplicate(diagnostics: &mut Vec<Diagnostic>) {
    sort_and_deduplicate_with(diagnostics, Vec::new());
}

/// `sort_and_deduplicate`, for `diagnostics` and `per_file_lists` together. Each list in `per_file_lists` has the
/// diagnostics of one path, at least one, in order.
fn sort_and_deduplicate_with(
    diagnostics: &mut Vec<Diagnostic>,
    per_file_lists: Vec<Vec<Diagnostic>>,
) {
    // The path is compared first. So each file's diagnostics are sorted separately, and the files by path. With tens of
    // thousands of diagnostics, most comparisons would otherwise be between two long paths with a common prefix.
    let mut files: FxHashMap<&[u8], usize> = FxHashMap::default();
    let paths = diagnostics.iter().map(Diagnostic::found_in);
    let paths = paths.chain(per_file_lists.iter().map(|list| list[0].found_in()));
    let file_of = paths.map(|path| {
        let next = files.len();
        *files.entry(typescript_path(path)).or_insert(next)
    });
    let file_of: Vec<usize> = file_of.collect();
    let (file_of, file_of_list) = file_of.split_at(diagnostics.len());
    // Each file's lists, and whether they're a single list that's in order.
    let mut by_file: Vec<(Vec<Diagnostic>, bool)> = Vec::new();
    by_file.resize_with(files.len(), Default::default);
    drop(files);
    for (d, &file) in diagnostics.drain(..).zip(file_of) {
        by_file[file].0.push(d);
    }
    for (mut list, &file) in per_file_lists.into_iter().zip(file_of_list) {
        let (all, is_in_order) = &mut by_file[file];
        match all.is_empty() {
            true => (*all, *is_in_order) = (list, true),
            false => {
                all.append(&mut list);
                *is_in_order = false;
            }
        }
    }
    by_file.shared_sort_by_as_go(|a, b| {
        typescript_path(a.0[0].found_in()).cmp(typescript_path(b.0[0].found_in()))
    });
    diagnostics.reserve_exact(by_file.iter().map(|it| it.0.len()).sum());
    for (mut file_diagnostics, is_in_order) in by_file {
        if !is_in_order {
            file_diagnostics.shared_sort_by_as_go(compare_diagnostics);
        }
        diagnostics.append(&mut file_diagnostics);
    }
    // `compactAndMergeRelatedInfos`
    diagnostics.dedup_by(|next, first| {
        let is_same = equal_diagnostics_no_related_info(first, next);
        if is_same {
            first.class = first.class.stricter(next.class);
            first.subject = first.subject.or(next.subject);
            first.related.append(&mut next.related);
            first.related.shared_sort_by_as_go(compare_diagnostics);
            first
                .related
                .dedup_by(|next, first| equal_diagnostics(first, next));
        }
        is_same
    });
}

/// The path, text and line starts of the file that the last error passed to `diagnostic_from_config_error` was in.
/// Cached because each of thousands of `paths` can have an error.
type LastConfigFile = Option<(Vec<u8>, Cow<'static, [u8]>, Vec<u32>)>;

/// Converts `error`, from the project whose configuration file is at `config_path`.
fn diagnostic_from_config_error(
    host: &dyn Host,
    config_path: &[u8],
    error: &ConfigError,
    last: &mut LastConfigFile,
) -> Diagnostic {
    let mut reported = global(error.code, &error.args);
    reported.message_chain = message_chain_of(&error.chain);
    for chain in &reported.message_chain {
        chain.flatten(&mut reported.text, 1);
    }
    if error.at.is_none() && error.related.is_empty() {
        return reported;
    }
    let path = error.at.as_ref().map_or(config_path, |at| &at.0[..]);
    if last.as_ref().is_none_or(|last| last.0 != path) {
        let Some(text) = host.read(path) else {
            return reported;
        };
        let starts = compute_ecma_line_starts(&text);
        *last = Some((path.to_vec(), text, starts));
    }
    let Some((_, text, starts)) = last else {
        return reported;
    };
    let related = error
        .related
        .iter()
        .map(|(from, to, code, args)| located(path, text, starts, *from, *to, global(*code, args)));
    reported.related = related.collect();
    match error.at {
        Some((_, from, to)) => located(path, text, starts, from, to, reported),
        None => reported,
    }
}

/// `collectContentMapperOptionDiagnostics`: converts the errors that content mappers report about their `options` in the
/// configuration file at `config_path`.
fn content_mapper_option_diagnostics(
    host: &dyn Host,
    session: &Session,
    config_path: &[u8],
    reported: &[OptionDiagnostic],
) -> Vec<Diagnostic> {
    if reported.is_empty() {
        return Vec::new();
    }
    let text = host.read(config_path).unwrap_or_default();
    let starts = compute_ecma_line_starts(&text);
    let file = TsConfigSourceFile::parse(host, session, text.clone());
    let converted = reported.iter().map(|it| {
        let diagnostic = Diagnostic {
            code: it.code as u32,
            text: it.text.clone(),
            external_source: it.source.as_slice().into(),
            ..global(0, &[""; 0])
        };
        let span = file
            .as_ref()
            .and_then(|file| content_mapper_option_span(file, it.mapper, &it.path));
        match span {
            Some((from, to)) => located(config_path, &text, &starts, from, to, diagnostic),
            None => diagnostic,
        }
    });
    converted.collect()
}

/// Checks `project`, which is read through `host`. `report` holds the errors found so far, since `started`.
pub fn check_project(
    host: &dyn Host,
    project: config::Project,
    request: &Request,
    report: Report,
    started: Instant,
) -> Report {
    check_named_files(
        host, project, request, report, started, None, None, None, None, None, None,
    )
}

/// True if the dependencies of the project at `config` aren't installed: its `package.json` lists packages, and none of
/// them is in a `node_modules`. Then the types of Node, of the test runner and so on aren't available.
fn has_no_installed_dependencies(host: &dyn Host, config: &[u8]) -> bool {
    let above = || ancestors(parent_directory(config));
    let mut manifests = above().map(|it| inside(it, b"package.json"));
    let manifest = manifests.find(|it| host.is_file(it));
    let text = manifest.and_then(|it| host.read(&it));
    let fields = text.and_then(|it| host.parse_package_json(Session::new().arena(), &it));
    let packages_in = |field: &[u8]| fields.as_ref()?.get(field)?.as_object();
    let fields = [
        &b"dependencies"[..],
        b"devDependencies",
        b"peerDependencies",
    ];
    let mut names = (fields.into_iter().filter_map(packages_in).flatten()).map(|it| &it.0);
    let all = above().map(|it| inside(it, b"node_modules"));
    let all: Vec<Vec<u8>> = all.filter(|it| host.is_dir(it)).collect();
    let is_installed = |name: &Vec<u8>| all.iter().any(|it| host.is_dir(&inside(it, name)));
    let Some(first) = names.next() else {
        return false;
    };
    !is_installed(first) && !names.any(is_installed)
}

/// True if the root file at `path` can add to its program's globals. That's a declaration file, a script, or a file with
/// `declare global` or a `/// <reference`. A false positive only costs a parse, so the words are looked for in the text.
/// Whether the file is a script is not guessed. `imports` is called with the name of each package the file imports for its
/// side effects, which may include declaring globals.
fn may_declare_a_global(
    host: &dyn Host,
    path: &[u8],
    options: ParseOptions,
    imports: &dyn Fn(&[u8]),
) -> bool {
    if is_declaration_file_name(path) {
        return true;
    }
    if path.ends_with(b".json") {
        return false;
    }
    let Some(text) = host.read(path) else {
        return false;
    };
    text_may_declare_a_global(host, path, &text, options, imports)
}

fn text_may_declare_a_global(
    host: &dyn Host,
    path: &[u8],
    text: &[u8],
    options: ParseOptions,
    imports: &dyn Fn(&[u8]),
) -> bool {
    // `/// <reference lib="webworker" />`
    if may_have_reference(text) {
        return true;
    }
    // `declare global`, and `declare module "x"`, which in a module adds to the module x.
    for word in [&b"global"[..], b"module"] {
        let mut from = 0;
        while let Some(found) = strings::index_of(&text[from..], word) {
            if ends_with_declare(&text[..from + found]) {
                return true;
            }
            from += found + word.len();
        }
    }
    let mut from = 0;
    while let Some(found) = strings::index_of(&text[from..], b"import") {
        from += found + b"import".len();
        if let [quote @ (b'"' | b'\''), name @ ..] = text[from..].trim_ascii_start()
            && let Some(end) = strings::index_of_char_usize(name, *quote)
            && !is_relative(&name[..end])
        {
            imports(&name[..end]);
        }
    }
    options.module_detection != ModuleDetection::Force && is_script(host, path, text, options)
}

/// True if `text` may have a `/// <reference`. Its name is in any case, and any white space follows it.
fn may_have_reference(text: &[u8]) -> bool {
    const NAME: &[u8] = b"<reference";
    let mut rest = text;
    while let Some(at) = strings::index_of(rest, b"///") {
        rest = &rest[at + 3..];
        if let Some((name, [after, ..])) = rest.trim_ascii_start().split_at_checked(NAME.len())
            && name.eq_ignore_ascii_case(NAME)
            && after.is_ascii_whitespace()
        {
            return true;
        }
    }
    false
}

/// True if neither an `import` nor an `export` makes the file a module, nor a `require` if it's JavaScript.
fn is_script(host: &dyn Host, path: &[u8], text: &[u8], options: ParseOptions) -> bool {
    let has = |word: &[u8]| strings::contains(text, word);
    let is_module = |hir: &hir::File| {
        hir.has_module_syntax || hir.is_js() && find_commonjs_indicator(hir).is_some()
    };
    if !has(b"import") && !has(b"export") && !(is_javascript(path) && has(b"require")) {
        return true;
    }
    // Nearly every module is told by its first statement.
    if starts_with_module_statement(text, is_javascript(path)) {
        return false;
    }
    let session = Session::new();
    let (arena, atoms) = (session.arena(), Interner::new_in(&session));
    let top_level = host.parse_top_level(arena, path, text, &atoms, options);
    !is_module(&top_level.unwrap_or_else(|| host.parse(arena, path, text, &atoms, options)))
}

/// True if the first statement behind the directives is certain to make the file a module.
fn starts_with_module_statement(text: &[u8], is_javascript: bool) -> bool {
    let mut rest = text.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(text);
    if rest.starts_with(b"#!") {
        rest = after_line(rest);
    }
    loop {
        rest = skip_trivia(rest);
        if let [quote @ (b'"' | b'\''), directive @ ..] = rest {
            let Some(end) = strings::index_of_any(directive, &[*quote, b'\\', b'\n', b'\r']) else {
                return false;
            };
            if directive[end] != *quote {
                return false;
            }
            rest = skip_trivia(&directive[end + 1..]);
            rest = rest.strip_prefix(b";").unwrap_or(rest);
            continue;
        }
        if let Some(rest) = strip_word(rest, b"export") {
            // `export as namespace N` makes no module.
            return strip_word(skip_trivia(rest), b"as").is_none();
        }
        let Some(rest) = strip_word(rest, b"import") else {
            return is_javascript && starts_with_commonjs(rest);
        };
        // `import a = b.c`, `import(..)` and `import.meta` have one of the others before any quote. In a comment there may be
        // anything.
        let first = strings::index_of_any(rest, b"\"'=(./;");
        return first.is_some_and(|at| matches!(rest[at], b'"' | b'\''));
    }
}

/// True if `text` starts with `require("a")`, `const a = require("a")`, `exports.a =` or `module.exports =`, without a
/// comment in between.
fn starts_with_commonjs(text: &[u8]) -> bool {
    if let Some(rest) = strip_word(text, b"module").and_then(|it| it.strip_prefix(b".")) {
        let rest = strip_word(rest, b"exports").map(<[u8]>::trim_ascii_start);
        return matches!(rest, Some([b'=', after, ..]) if *after != b'=');
    }
    if let Some(rest) = strip_word(text, b"exports").and_then(|it| it.strip_prefix(b".")) {
        let is_name = |byte: &u8| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'$');
        let name = rest.iter().take_while(|it| is_name(it)).count();
        let rest = rest[name..].trim_ascii_start();
        return name > 0 && matches!(rest, [b'=', after, ..] if *after != b'=');
    }
    const DECLARATIONS: [&[u8]; 3] = [b"const", b"let", b"var"];
    let declared = DECLARATIONS.iter().find_map(|it| strip_word(text, it));
    let value = match declared {
        Some(rest) => match strings::index_of_any(rest, b"='\"`/();") {
            Some(at) if rest[at] == b'=' => rest[at + 1..].trim_ascii_start(),
            _ => return false,
        },
        None => text,
    };
    let argument = strip_word(value, b"require")
        .and_then(|it| it.trim_ascii_start().strip_prefix(b"("))
        .map(<[u8]>::trim_ascii_start);
    let Some([quote @ (b'"' | b'\''), name @ ..]) = argument else {
        return false;
    };
    let end = strings::index_of_char_usize(name, *quote);
    end.is_some_and(|end| name[end + 1..].trim_ascii_start().starts_with(b")"))
}

/// What stands behind the whole word `word`, if `text` starts with it.
fn strip_word<'t>(text: &'t [u8], word: &[u8]) -> Option<&'t [u8]> {
    let is_part_of_name = |byte: &u8| {
        byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'$' | b'\\') || !byte.is_ascii()
    };
    let rest = text.strip_prefix(word)?;
    (!rest.first().is_some_and(is_part_of_name)).then_some(rest)
}

fn after_line(text: &[u8]) -> &[u8] {
    let end = strings::index_of_any(text, b"\r\n");
    end.map_or(&[][..], |end| &text[end + 1..])
}

/// `text` without the white space and the comments that it starts with.
fn skip_trivia(text: &[u8]) -> &[u8] {
    let mut rest = text;
    loop {
        rest = match rest.trim_ascii_start() {
            [b'/', b'/', comment @ ..] => after_line(comment),
            [b'/', b'*', comment @ ..] => match strings::index_of(comment, b"*/") {
                Some(end) => &comment[end + 2..],
                None => &[],
            },
            rest => return rest,
        };
    }
}

/// True if `text` ends with `declare`, and white space or comments.
fn ends_with_declare(text: &[u8]) -> bool {
    let mut before = text;
    loop {
        let trimmed = before.trim_ascii_end();
        let is_behind = trimmed.len() < text.len();
        if is_behind && trimmed.ends_with(b"declare") {
            return true;
        }
        let is_behind_line = strings::contains_char(&before[trimmed.len()..], b'\n');
        let comment = match trimmed.strip_suffix(b"*/") {
            Some(comment) => strings::last_index_of(comment, b"/*"),
            None if is_behind_line => {
                let line = strings::last_index_of_char(trimmed, b'\n').map_or(0, |at| at + 1);
                strings::index_of(&trimmed[line..], b"//").map(|at| line + at)
            }
            None => None,
        };
        match comment {
            Some(start) => before = &trimmed[..start],
            None => return false,
        }
    }
}

/// `check_project`. `named`: of all loaded files, only these files (sorted) and the files they refer to are checked.
/// `is_owned_elsewhere`: true for a file of a referenced project, which is loaded but not checked. Both identify a file
/// by its `tspath.Path`.
fn check_named_files(
    host: &dyn Host,
    mut project: config::Project,
    request: &Request,
    mut report: Report,
    started: Instant,
    named: Option<&[Vec<u8>]>,
    is_owned_elsewhere: Option<&dyn Fn(&[u8]) -> bool>,
    // Called once the program is loaded. True if it shouldn't be checked.
    is_outdated: Option<&dyn Fn() -> bool>,
    run: Option<&Run<'_>>,
    in_room: Option<&RoomSlot<'_>>,
    mut pass: Option<incremental::Pass<'_>>,
) -> Report {
    let _runs_here = in_room.and_then(|it| Some(RunsHere::new(it.room.shares?, it.threads - 1)));
    let threads = match request.threads {
        0 => usize::from(bun_core::get_thread_count()),
        n => n,
    };
    project.options.current_directory = match project.config_path.as_slice() {
        config_path
            if request.plan_options.uses_project_directory_as_cwd && !config_path.is_empty() =>
        {
            parent_directory(config_path).to_vec()
        }
        _ => host::from_native(request.cwd),
    };
    project.options.takes_aot_sources_last = request.plan_options.takes_aot_sources_last
        && !(project.options.custom_conditions.iter()).any(|it| it == AOT_CONDITION);
    let conditions = request.conditions.iter().map(|it| it.to_vec());
    project.options.custom_conditions.extend(conditions);
    let config_path = project.config_path.clone();
    let last = RefCell::new(None);
    let config_diagnostic = |error: &ConfigError| {
        diagnostic_from_config_error(host, &config_path, error, &mut last.borrow_mut())
    };
    // `GetDiagnosticsOfAnyProgram`: configuration file parsing errors are reported regardless of any other diagnostics.
    let first_own_diagnostic = report.diagnostics.len();
    report.diagnostics.extend(
        project
            .errors
            .iter()
            .filter(|error| error.kind != ConfigErrorKind::Options)
            .map(config_diagnostic),
    );
    let mut always_reported = report.diagnostics.len();
    let is_fallback_project = request.plan_options.project_is_fallback
        && request.project.is_some_and(|it| {
            let it = host::from_argument(&host::from_native(request.cwd), it);
            is_same_path(&it, &config_path, host.case_sensitivity())
        });
    let rejects_broken = request.plan_options.rejects_broken_configurations && !is_fallback_project;
    let rejected_program = |diagnostics: Vec<Diagnostic>| RejectedProgram {
        config_path: config_path.clone(),
        diagnostics,
        files: named.unwrap_or_default().to_vec(),
    };
    if rejects_broken && always_reported > first_own_diagnostic {
        let diagnostics = report.diagnostics.split_off(first_own_diagnostic);
        report.rejected_programs.push(rejected_program(diagnostics));
        return report;
    }
    let mut about_options: Vec<Diagnostic> = project
        .errors
        .iter()
        .filter(|error| error.kind == ConfigErrorKind::Options)
        .map(config_diagnostic)
        .collect();
    project.options.lib_dir = match request.libs {
        Libs::Bundled(_) => host::BUNDLED_LIBS.to_vec(),
        Libs::Directory(dir) => host::from_native(dir),
    };
    if request.plan_options.prefers_project_typescript_libs && !config_path.is_empty() {
        let installed = installed_typescript(host, &config_path);
        // By its real path, because a workspace's packages link to the same one.
        let own = installed.map(|package| inside(&host.realpath(&package), b"lib"));
        if let Some(own) = own.filter(|own| has_libraries(host, &project.options, own)) {
            project.options.lib_dir = own;
        }
    }
    report.has_bun_types_installed = project
        .options
        .effective_type_roots()
        .iter()
        .any(|root| host.is_file(&[&root[..], b"/bun/package.json"].concat()));
    // `"types": ["bun"]` is among the options `bun init` writes, and so among the defaults used when there's no
    // configuration file. It's omitted from `default_compiler_options` because requesting types that aren't installed
    // is an error (TS2688).
    if report.has_bun_types_installed
        && project.config_path.is_empty()
        && project.options.types.is_none()
        && !request.plan_options.takes_defaults_of_tsc
    {
        project.options.types = Some(vec![b"bun".to_vec()]);
    }
    if let Some(root) = request.plan_options.type_root_of_last_resort
        && !report.has_bun_types_installed
    {
        let is_file = |path: &[u8]| host.is_file(path);
        compile::take_bun_types_below(root.to_vec(), &is_file, &mut project.options);
    }
    let (skip_lib_check, skip_default_lib_check) = (
        project.options.skip_lib_check,
        project.options.skip_default_lib_check,
    );

    if request.plan_options.only_globals {
        if has_no_installed_dependencies(host, &config_path) {
            return report;
        }
        project.options.imports_of_sources_add_no_file = true;
        let options = project.options.for_parsing();
        let roots = &project.files;
        let is_kept: Vec<AtomicBool> = roots.iter().map(|_| AtomicBool::new(false)).collect();
        // `import "mocha";`: the name and the file.
        let side_effect_imports: Guarded<Vec<(Vec<u8>, usize)>> = Guarded::new(Vec::new());
        host.parallel(roots.len(), &|at| {
            let imports = |name: &[u8]| side_effect_imports.lock().push((name.to_vec(), at));
            let may = may_declare_a_global(host, &roots[at], options, &imports);
            is_kept[at].store(may, Ordering::Relaxed);
        });
        // One file per name is enough to bring the package in, so the first is kept.
        let mut side_effect_imports = std::mem::take(&mut *side_effect_imports.lock());
        side_effect_imports.shared_sort_unstable();
        side_effect_imports.dedup_by(|a, b| a.0 == b.0);
        for (_, at) in side_effect_imports {
            is_kept[at].store(true, Ordering::Relaxed);
        }
        // A program without a root file has no libraries and no `types`.
        if let Some(first) = is_kept.first()
            && !is_kept.iter().any(|it| it.load(Ordering::Relaxed))
        {
            first.store(true, Ordering::Relaxed);
        }
        let mut is_kept = is_kept.iter();
        (project.files).retain(|_| is_kept.next().is_some_and(|it| it.load(Ordering::Relaxed)));
    }
    if let Some(path) = request.plan_options.declarations_of_last_resort {
        project.options.declarations_of_last_resort = path.to_vec();
        project.files.push(path.to_vec());
    }
    let includes_everything = !config_path.is_empty()
        && project.written.include.is_none()
        && project.written.files.is_none();
    let included = project.files.len();
    if request.threads == 0 {
        allow_threads_for_roots(included);
    }
    let raw_options = std::mem::take(&mut project.raw_compiler_options);
    let is_true = |name: &[u8]| raw_options.contains(&(name.to_vec(), Json::Bool(true)));
    project.options.keeps_comments = request.after_file.is_some();
    let spares_trees = request.after_file.is_none()
        && (included >= MIN_ROOTS_TO_SPARE_TREES || request.plan_options.discards_first_visits);
    // After a syntax error, declaration emit and `explainFiles` still read the leaves, so none may be checked by then.
    project.options.parses_leaves_when_checked = spares_trees
        && !request.plan_options.only_globals
        && !project.options.no_check
        && !project.options.emits_declarations
        && !is_true(b"explainFiles");
    // Declared before everything that's allocated in it, so it's dropped last.
    let dropped = Dropped {
        session: Session::new(),
        before_the_process_ends: Cell::new(host.ends_the_process(run.is_some()).then_some(host)),
    };
    let session = &dropped.session;
    let files_are_found = |until_it_is_loaded: usize| {
        if let Some(room_slot) = in_room {
            room_slot.files_found(session.allocated_bytes() + until_it_is_loaded);
        }
    };
    let records = bun_sema::types::EmptyRecords::new_in(session);
    let files = Files::load(
        session,
        run,
        host,
        project.options,
        &project.files,
        &files_are_found,
    );
    host.loaded();
    if is_outdated.is_some_and(|is_outdated| is_outdated()) {
        return report;
    }
    if request.plan_options.only_globals {
        let files_of = |names| GlobalsOf {
            files: named.unwrap_or_default().to_vec(),
            names,
            checks_javascript: files.options.check_js == Some(true),
        };
        report.globals.extend(files.global_names().map(files_of));
        return report;
    }
    if rejects_broken {
        let problems = files.program_problems();
        let problems = ConfigError::from_problems(host, session, &config_path, problems.iter());
        about_options.extend(problems.iter().map(config_diagnostic));
        if !about_options.is_empty() {
            report
                .rejected_programs
                .push(rejected_program(about_options));
            return report;
        }
    }
    // In an arena, so that no destructor runs for them. The session frees everything they refer to in one go.
    // `Program::release` frees the little that's on the regular heap.
    let files = session.arena().alloc(files);
    let root = session.arena().alloc(Program::new(session, files, records));
    let program: &Program = root;
    report.files_loaded = program.files.modules.len();
    report.load_time = started.elapsed();
    if includes_everything
        && let Some(named) = named
        && let Some(example) = named.first()
    {
        report.without_include.push(WithoutInclude {
            config_path: config_path.clone(),
            included,
            requested_files: named.len(),
            example: example.clone(),
            load_time: report.load_time,
        });
    }
    #[cfg(test)]
    {
        if let Some(loaded) = request.loaded {
            loaded(program);
        }
    }
    let explains_files = is_true(b"explainFiles");
    let explain_files = |has_made_diagnostics: bool| {
        let cwd = host::from_native(request.cwd);
        let to_relative_file_name = |file_name: &[u8]| {
            get_relative_path_from_directory(&cwd, file_name, host.case_sensitivity())
        };
        program
            .files
            .explain_files(host, has_made_diagnostics, &to_relative_file_name)
    };
    if !explains_files && (is_true(b"listFiles") || is_true(b"listFilesOnly")) {
        let file_name = |&file: &FileId| program.files.module(file).file_name();
        let file_names = program.files.order.iter().map(file_name);
        report.listed_files = file_names
            .map(|it| displayed_path(it).into_owned())
            .collect();
    }
    let trace = program.files.resolution_trace.iter();
    report.resolution_trace = trace.map(|it| global(it.code, &it.args).text).collect();
    let problems = program.files.program_problems();
    let problems = ConfigError::from_problems(host, session, &config_path, problems.iter());
    about_options.extend(problems.iter().map(config_diagnostic));
    // `contentMapperDiagnostics`
    let about_content_mappers = &program.files.content_mapper_errors.diagnostics;
    let about_content_mappers =
        ConfigError::from_problems(host, session, &config_path, about_content_mappers);
    let about_content_mappers: Vec<Diagnostic> = about_content_mappers
        .iter()
        .map(config_diagnostic)
        .collect();
    about_options.extend(about_content_mappers.iter().cloned());
    about_options.extend(content_mapper_option_diagnostics(
        host,
        session,
        &config_path,
        &program.files.content_mapper_errors.option_diagnostics,
    ));

    let checking = Instant::now();
    let mut to_check: Vec<FileId> = (0..program.files.modules.len())
        .filter(|&i| {
            let module = &program.files.modules[i];
            match module.facts.kind {
                // Only parse errors are reported for JSON files.
                FileKind::Json => program.files.hir(FileId(i as u32)).has_parse_diagnostics,
                // `SkipTypeChecking`, and nothing is emitted for a declaration file.
                FileKind::Declaration => {
                    !skip_lib_check && !(skip_default_lib_check && module.is_lib())
                        || request.after_file.is_some()
                            && !request.plan_options.visits_unchecked_files
                            && !module.is_lib()
                            && !module.is_from_external_library
                }
                FileKind::Code(_) => true,
            }
        })
        .map(|i| FileId(i as u32))
        .collect();
    let mut scripts_elsewhere = Vec::new();
    let mut is_reached = named.map(|named| {
        let modules = &program.files.modules;
        let mut is_reached = vec![false; modules.len()];
        let mut to_follow: Vec<usize> = (0..modules.len())
            .filter(|&i| is_among(named, modules[i].path.text))
            .collect();
        for &i in &to_follow {
            is_reached[i] = true;
        }
        while let Some(i) = to_follow.pop() {
            // A page represents its scripts.
            let specifiers = program.files.bound(FileId(i as u32)).specifiers.iter();
            let specifiers = specifiers.map(|&it| program.files.atoms.bytes(it));
            let pages = specifiers.filter(|it| {
                !request.plan_options.reports_only_requested_paths
                    && it.ends_with(b".html")
                    && is_relative(it)
            });
            let directory = parent_directory(modules[i].file_name());
            let scripts = pages.flat_map(|page| host.scripts_of_page(&join(directory, page)));
            let scripts = scripts.filter_map(|script| {
                let here = program.files.by_path.get(&script);
                if here.is_none() {
                    scripts_elsewhere.push(script);
                }
                here
            });
            let follows = !request.plan_options.checks_only_requested_paths
                && !request.plan_options.reports_only_requested_paths;
            let edges = if follows { modules[i].edges } else { &[] };
            for edge in edges.iter().copied().chain(scripts) {
                if !std::mem::replace(&mut is_reached[edge.idx()], true) {
                    to_follow.push(edge.idx());
                }
            }
        }
        is_reached
    });
    if request.plan_options.reports_only_requested_paths
        && let Some(named) = named
        && !config_path.is_empty()
    {
        let cwd = host::from_native(request.cwd);
        let is_missing = |path: &[u8]| {
            is_among(named, &to_path(path, host.case_sensitivity()))
                && !program.files.by_path.contains(path)
        };
        let paths = request.paths.iter();
        let paths = paths.map(|it| host::file_from_argument(host, &cwd, it));
        let missing = paths.filter(|it| is_missing(it));
        (report.diagnostics).extend(missing.map(|it| not_in_project(&it, &config_path)));
        always_reported = report.diagnostics.len();
    }
    // `check_request` checks those scripts in another program afterwards.
    if !scripts_elsewhere.is_empty() {
        dropped.before_the_process_ends.set(None);
    }
    report.scripts_elsewhere = scripts_elsewhere;
    if let Some(is_owned_elsewhere) = is_owned_elsewhere {
        let path = |f: FileId| program.files.modules[f.idx()].path.text;
        to_check.retain(|&f| !is_owned_elsewhere(path(f)));
    }
    let is_only_pass = pass.is_none();
    if let Some(pass) = &mut pass {
        is_reached = (pass.select)(program.files, &to_check);
        if is_reached.is_none() {
            root.release();
            return report;
        }
    }
    let files_of_full_check = to_check.len();
    let mut with_include_problems = Vec::new();
    if let Some(is_reached) = &is_reached {
        if request.plan_options.reports_only_requested_paths {
            with_include_problems = program.files.files_with_include_problems();
            let is_left_out = |file: &FileId| !is_reached[file.idx()] && to_check.contains(file);
            with_include_problems.retain(is_left_out);
        }
        to_check.retain(|file| is_reached[file.idx()]);
    }
    let lists_files_only = is_true(b"listFilesOnly") && request.stops_like_tsc;
    if lists_files_only {
        to_check.clear();
    }
    // The order in which the files are checked (`Files::rank_of_file`). In program order an imported file precedes its
    // importers. A file's position in `to_check` is its index.
    let rank = |f: FileId| program.files.rank_of_file(f);
    to_check.shared_sort_by_key(|&f| rank(f));
    #[cfg(feature = "baselines")]
    if let bun_sema::resolve::Visits::Only(name) = &program.files.options.visits {
        to_check.retain(|&file| program.files.module(file).file_name() == &name[..]);
    }
    // If many files are checked, their tasks spread the inference over the threads.
    const LEAST_FILES_PER_CHECKED_FILE: usize = 4;
    // But one statement can lead to all the files that are left out, and every discard evaluates it again.
    const MANY_FILES_LEFT_OUT: usize = 2000;
    let to_infer = (pass.as_ref().map(|it| it.to_infer)).filter(|_| {
        to_check.len() * LEAST_FILES_PER_CHECKED_FILE <= files_of_full_check
            || to_check.len() + MANY_FILES_LEFT_OUT <= files_of_full_check
    });
    let report = check_loaded_files(LoadedFiles {
        host,
        request,
        program,
        report,
        config_path,
        to_check,
        with_include_problems,
        threads,
        in_room,
        is_reached,
        explains_files,
        explain_files: &explain_files,
        lists_files_only,
        about_options,
        about_content_mappers,
        always_reported,
        checking,
        file_work: None,
        files_left_to_loader: &[],
        to_infer,
        found_by_pass: pass.map(|it| it.found),
        reparser: spares_trees.then_some(bun_sema::program::Reparser {
            host,
            with_more_stack: |_, work| {
                if !run_on_new_thread(LAST_ROUND_STACK_SIZES[1], work) {
                    run_on_new_thread(WORKER_STACK_SIZE as usize, work);
                }
            },
        }),
    });
    let ends_the_process = is_only_pass && dropped.before_the_process_ends.get().is_some();
    if !ends_the_process || bun_core::feature_flags::HELP_CATCH_MEMORY_ISSUES {
        root.release();
    }
    report
}

/// `EmitFilesAndReportErrors` calls `Emit` after collecting diagnostics, even if there are errors. `HandleNoEmitOptions`
/// skips it.
fn emits_despite_errors(options: &Options) -> bool {
    options.emits_declarations && !options.no_emit_on_error && !options.no_emit
}

/// `GetDiagnosticsOfAnyProgram` collects them itself if there are no other errors. The lists also contain suggestions.
fn reports_declaration_errors(
    options: &Options,
    without_file: &[Diagnostic],
    per_file_lists: &[Vec<Diagnostic>],
) -> bool {
    let mut others = without_file.iter().chain(per_file_lists.iter().flatten());
    emits_despite_errors(options) || !others.any(|it| it.category == Category::Error)
}

struct LoadedFiles<'a, 's> {
    host: &'a dyn Host,
    request: &'a Request<'a>,
    program: &'a Program<'s>,
    report: Report,
    config_path: Vec<u8>,
    to_check: Vec<FileId>,
    /// The files that aren't checked otherwise, of which `GetIncludeProcessorDiagnostics` is reported.
    with_include_problems: Vec<FileId>,
    threads: usize,
    in_room: Option<&'a RoomSlot<'a>>,
    is_reached: Option<Vec<bool>>,
    explains_files: bool,
    explain_files: &'a dyn Fn(bool) -> Vec<Vec<u8>>,
    lists_files_only: bool,
    about_options: Vec<Diagnostic>,
    /// `contentMapperDiagnostics`, which are also in `about_options`.
    about_content_mappers: Vec<Diagnostic>,
    always_reported: usize,
    checking: Instant,
    file_work: Option<&'a compile::FileWork<'a, 's>>,
    files_left_to_loader: &'a [FileId],
    to_infer: Option<incremental::ToInfer<'a>>,
    /// `incremental::Pass::found`
    found_by_pass: Option<&'a mut Option<incremental::Found>>,
    /// `Some`: a file's function bodies are freed once it's checked.
    reparser: Option<bun_sema::program::Reparser<'s>>,
}

fn check_loaded_files<'s>(loaded: LoadedFiles<'_, 's>) -> Report {
    let LoadedFiles {
        host,
        request,
        program,
        mut report,
        config_path,
        to_check,
        with_include_problems,
        threads,
        in_room,
        is_reached,
        explains_files,
        explain_files,
        lists_files_only,
        mut about_options,
        about_content_mappers,
        always_reported,
        checking,
        file_work,
        files_left_to_loader,
        to_infer,
        found_by_pass,
        reparser,
    } = loaded;
    let session = program.session;
    let first_round = file_work.map_or(0, |work| work.first_round);
    let size = |f: FileId| program.files.modules[f.idx()].facts.source_len;
    report.files_checked = to_check.len();
    if program.files.options.no_check {
        report.files_with_no_check = to_check.len();
    }
    // `SkipTypeChecking`: besides its syntax errors, such a file only has what `Emit` reports, which is called after
    // the semantic and global diagnostics of the whole program are collected. So these files come after the
    // type-checked ones. If there are no others, they go through the queue themselves.
    // A `Checker` is about 30 KB. Boxing keeps this function's stack frame small.
    let boxed_checker = |spare| Box::new(program.checker_reusing(spare));
    let checker = boxed_checker(None);
    let (type_checked, only_emitted): (Vec<FileId>, Vec<FileId>) = (to_check.into_iter())
        .partition(|&file| file_work.is_some() || checker.reports_semantic_errors(file));
    if let Some(work) = file_work {
        for &file in &type_checked {
            if (work.requested)(file) == Requested::All && checker.reports_semantic_errors(file) {
                program.set_check_pending(file);
            }
        }
    }
    // What `Program.Emit` transforms before any file is checked (`Options::emits_first`), in program order.
    let mut transformed: Vec<FileId> = (type_checked.iter().chain(&only_emitted).copied())
        .filter(|&file| checker.is_transformed_before_check(file))
        .collect();
    transformed.shared_sort_by_key(|&file| program.files.index_in_program(file));
    checker.end();
    let is_any_type_checked = !type_checked.is_empty();
    let (to_check, only_emitted) = match is_any_type_checked {
        true => (type_checked, only_emitted),
        false => (only_emitted, type_checked),
    };
    if let Some(progress) = request.progress {
        let bytes = to_check
            .iter()
            .map(|f| program.files.modules[f.idx()].facts.source_len as usize)
            .sum();
        progress.bytes_to_check.fetch_add(bytes, Ordering::Relaxed);
        progress
            .to_check
            .fetch_add(to_check.len(), Ordering::Relaxed);
    }
    // One sorted list per file. A single long list would be moved every time it grows, while the other threads wait.
    let found: Guarded<Vec<Vec<Diagnostic>>> = Guarded::new(Vec::new());
    // `GetDeclarationDiagnostics`
    let emit_diagnostics: Guarded<Vec<Vec<Diagnostic>>> = Guarded::new(Vec::new());
    let incomplete: Guarded<Vec<Incomplete>> = Guarded::new(Vec::new());
    let deepest_stack = AtomicUsize::new(0);
    let has_run_out_of_stack = AtomicBool::new(false);
    let queries = AtomicUsize::new(0);
    // The reason why a file is included can point into any leaf.
    let frees_texts = file_work.is_none() && program.files.files_with_include_problems().is_empty();
    // `Files::parse_and_bind` retains the text of every file except those of the default library. A leaf without
    // diagnostics gives its text up (`Files::free_text`).
    let text_of = |file: FileId| {
        let module = &program.files.modules[file.idx()];
        if module.is_lib() || module.is_leaf() && program.files.hir(file).text.is_empty() {
            host.read(module.file_name()).unwrap_or_default()
        } else {
            std::borrow::Cow::Borrowed(&program.files.hir(file).text[..])
        }
    };
    // The text and the line starts of each file that related information in another file points into. Thousands of
    // errors can point into one declaration file.
    let related_files: ShardedMap<FileId, (Cow<'_, [u8]>, Vec<u32>)> = ShardedMap::default();
    let show = |file: FileId, errors: Vec<Explained>, found: &Guarded<Vec<Vec<Diagnostic>>>| {
        if errors.is_empty() || request.plan_options.skips_file_diagnostics {
            return;
        }
        let module = &program.files.modules[file.idx()];
        let text = &text_of(file)[..];
        let starts = compute_ecma_line_starts(text);
        let counted = Counted::default();
        let mapped_file =
            |file: FileId| MappedFile::new(program.files, file, !request.uses_typescript_wording);
        let mapped = mapped_file(file);
        let mut rendered: Vec<Diagnostic> = errors
            .into_iter()
            .map(|e| {
                let related = e
                    .related
                    .into_iter()
                    .map(|related| {
                        let reported = Diagnostic {
                            code: related.code,
                            category: related.category,
                            text: related.text,
                            args: related.args,
                            message_chain: related.message_chain,
                            file: compile::file_of_related(related.at),
                            ..global(0, &[""; 0])
                        };
                        let Some((related_file, start, end)) = related.at else {
                            return reported;
                        };
                        if let Some(mapped) = &mapped
                            && related_file == file
                        {
                            return mapped.located(start, end, reported);
                        }
                        if related_file == file {
                            return located_after(
                                &counted,
                                module.file_name(),
                                text,
                                &starts,
                                start,
                                end,
                                reported,
                            );
                        }
                        if related_file == bun_sema::program::IN_CONFIGURATION {
                            return match host.read(&config_path) {
                                Some(text) => {
                                    let starts = compute_ecma_line_starts(&text);
                                    located(&config_path, &text, &starts, start, end, reported)
                                }
                                None => reported,
                            };
                        }
                        if let Some(mapped) = mapped_file(related_file) {
                            return mapped.located(start, end, reported);
                        }
                        let other = &program.files.modules[related_file.idx()];
                        let (text, starts) = match related_files.get_ref(&related_file) {
                            Some(known) => known,
                            None => {
                                let text = text_of(related_file);
                                let starts = compute_ecma_line_starts(&text);
                                related_files.insert_ref(related_file, (text, starts))
                            }
                        };
                        located(other.file_name(), text, starts, start, end, reported)
                    })
                    .collect();
                let reported = Diagnostic {
                    related,
                    code: e.code,
                    category: e.category,
                    text: if request.uses_typescript_wording {
                        e.text
                    } else {
                        with_bun_commands(e.text)
                    },
                    args: e.args,
                    message_chain: e.message_chain,
                    external_source: e.external_source,
                    class: e.class,
                    subject: e.subject,
                    file: Some(file),
                    ..global(0, &[""; 0])
                };
                if let Some(mapped) = &mapped {
                    return mapped.located(e.start, e.end, reported);
                }
                let path = module.file_name();
                located_after(&counted, path, text, &starts, e.start, e.end, reported)
            })
            .collect();
        if let Some(progress) = request.progress {
            progress.errors.fetch_add(rendered.len(), Ordering::Relaxed);
        }
        rendered.shared_sort_by_as_go(compare_diagnostics);
        found.lock().push(rendered);
    };
    // The kind of check that `Request::after_file` follows.
    let wanted = match request.plan_options.skips_file_diagnostics {
        true => Requested::Types,
        false => Requested::All,
    };
    // Only the walk of a file notes where tsgo creates a cloned type parameter, and a checker that is renewed forgets it.
    program.order_clones_as_created(file_work.is_none() && wanted == Requested::All);
    let has_little_memory = has_little_memory();
    let new_checker = |expected: Requested, spare| {
        let mut checker = boxed_checker(spare);
        checker.set_requested(expected);
        checker.set_left_out_bodies(file_work.and_then(|work| work.left_out_bodies));
        checker.set_files_left_to_loader(files_left_to_loader);
        checker.set_has_little_memory(has_little_memory);
        checker.begin_stack_budget();
        checker
    };
    // The files that are checked but not yet rendered. Another file's task may still report diagnostics in them.
    let unfinished: Guarded<Vec<(FileId, Checked)>> = Guarded::new(Vec::new());
    /// Checked files whose results are kept.
    struct Outcome {
        /// For `finish_files`.
        checked: Vec<(FileId, Checked)>,
        /// The files in which the native stack ran out.
        incomplete: Vec<FileId>,
    }
    // The file that the tasks of `Checker::infer_ahead` visit. Its trees stay as they are.
    let visited_ahead = to_infer.and_then(|_| to_check.last().copied());
    let free_trees = |files: Vec<FileId>| {
        for file in files {
            // What is kept has a reader beyond this task, or is freed with all the others when the last pass ends.
            if program.files.is_tree_kept(file) {
                continue;
            }
            // SAFETY: the only task that reads the HIR has ended, and its files won't be rechecked.
            unsafe { program.files.free_tree(file) };
        }
    };
    let times_files = request.plan_options.times_files;
    let times_of_files: Guarded<Vec<(FileId, Duration)>> = Guarded::new(Vec::new());
    let note_time = |file: FileId, began: Option<Instant>| {
        if let Some(began) = began {
            let took = began.elapsed();
            times_of_files.lock().push((file, took));
        }
    };
    // Checks files outside the queue. Whatever the checker stores is dropped with it.
    let check_chunk = |files: &[FileId], expected: Requested| {
        let mut checker = new_checker(expected, None);
        let (mut checked, mut incomplete) = (Vec::new(), Vec::new());
        for &file in files {
            let check_began = times_files.then(Instant::now);
            checked.push((file, checker.check_file(file)));
            note_time(file, check_began);
            if let Some(after_file) = request.after_file
                && expected == wanted
            {
                after_file(&mut checker, file);
            }
            if checker.take_ran_out_of_stack() {
                incomplete.push(file);
            }
        }
        deepest_stack.fetch_max(checker.deepest_stack(), Ordering::Relaxed);
        queries.fetch_add(checker.work as usize, Ordering::Relaxed);
        checker.end();
        Outcome {
            checked,
            incomplete,
        }
    };
    let declaration_files: Guarded<Vec<(Vec<u8>, Vec<u8>)>> = Guarded::new(Vec::new());
    let accept = |outcome: Outcome| {
        // The diagnostics that were found are reported. Others may be missing, so the report lists the file as
        // incomplete.
        for file in outcome.incomplete {
            let hir = program.files.hir(file);
            incomplete.lock().push(Incomplete {
                path: program.files.modules[file.idx()].file_name().to_vec(),
                because: match hir.ran_out_of_stack {
                    true => IncompleteBecause::NestedTooDeeply {
                        at: (hir.text.get(..hir.error_pos as usize))
                            .filter(|before| !before.is_empty())
                            .map(|before| {
                                let lines = strings::count_char(before, b'\n');
                                let line_start = strings::last_index_of_char(before, b'\n')
                                    .map_or(0, |at| at + 1);
                                (lines as u32 + 1, (before.len() - line_start) as u32 + 1)
                            }),
                    },
                    false => IncompleteBecause::OutOfStack {
                        deepest_nesting: hir.deepest_nesting(),
                    },
                },
            });
        }
        unfinished.lock().extend(outcome.checked);
    };
    // Builds the report. No task is running, so every diagnostic is in its file's buffer. It makes no query and reads
    // no HIR.
    let finish_files = || {
        let unfinished: Vec<Guarded<Option<(FileId, Checked)>>> = unfinished
            .lock()
            .drain(..)
            .map(|one| Guarded::new(Some(one)))
            .collect();
        let finish = |i: usize| {
            let _reading = bun_sema::program::ReadingWithoutKeeping::begin();
            let (file, mut checked) = unfinished[i].lock().take().unwrap();
            if let Some(emitted_text) = checked.declaration_file.take() {
                let path = program.files.modules[file.idx()].file_name().to_vec();
                declaration_files.lock().push((path, emitted_text));
            }
            let declaration = checked.take_declaration_diagnostics();
            show(file, program.finish_file(file, checked), &found);
            if let Some(declaration) = declaration {
                let declaration = program.finish_file(file, declaration);
                show(file, declaration, &emit_diagnostics);
            }
        };
        // Files with thousands of errors are adjacent, so each thread takes files that are far apart.
        let groups = unfinished.len().min(1024);
        host.parallel(groups, &|group| {
            (group..unfinished.len()).step_by(groups).for_each(finish);
        });
    };
    let bytes_of = |index: usize| size(to_check[index]) as usize;
    let costs: Vec<usize> = to_check
        .iter()
        .map(|&file| cost_of_file(program.files, file))
        .collect();
    let size_of = |index: usize| costs[index];
    let threads = match in_room {
        Some(room_slot) if room_slot.fits_one_thread => 1,
        _ => threads,
    };
    let tasks_run = AtomicUsize::new(0);
    #[cfg(test)]
    let rounds: Guarded<Vec<RoundReport>> = Guarded::new(Vec::new());
    // The files of the discarded tasks.
    let lost: Guarded<Vec<usize>> = Guarded::new(Vec::new());
    let note_cycles_entered = file_work
        .filter(|work| !(work.is_last_pass)())
        .and_then(|work| work.questions.as_ref()?.note_cycles_entered);
    // Which files are final, and the length of the final prefix in program order. The task that checks the next file
    // enters a cycle where `tsc --singleThreaded` does. See `Checker::set_precedence`.
    let final_files = Guarded::new((vec![false; to_check.len()], 0usize));
    // The files that gave up at a limit, which only the last round checks. Locked under `final_files` or alone, and no
    // lock is taken under it.
    let deferred_to_last_round = Guarded::new(vec![false; to_check.len()]);
    // Whether every file from `next` up to `index` is final or left to the last round.
    let is_first_in_round = |index: usize, final_files: &(Vec<bool>, usize)| {
        let (is_checked, next) = final_files;
        let is_deferred = deferred_to_last_round.lock();
        (*next..index).all(|before| is_checked[before] || is_deferred[before])
    };
    // Number of files that are final.
    let files_done = AtomicUsize::new(0);
    /// The driver's record of a file's last check.
    #[derive(Clone, Default)]
    struct Visit {
        /// `Checker::take_unresolved_cycle`
        unresolved_cycle: Vec<u64>,
        /// Commits up to this number don't resolve `unresolved_cycle`.
        commits_compared: u32,
        /// `files_done` when the visit began.
        files_done: usize,
        /// `Checker::can_recheck_early`
        can_recheck_early: bool,
        /// The visit reached a limit, but it measured variances that only the first file in program order shares. The file is
        /// rechecked once when it's that, so that the last round finds them, and is left to the last round after it.
        recheck_when_first: bool,
        /// `Checker::waits_for_imports`
        waits_for_imports: bool,
        /// `Checker::take_undecided_variances`. The file isn't rechecked before another task decides them, or it's first.
        undecided_variances: Vec<bun_sema::program::Sym>,
        /// The visit was discarded at a cycle that no commit had resolved.
        was_discarded_at_cycle: bool,
        /// The file was already rechecked early once after a visit that was discarded for another reason.
        was_retried_without_cycle: bool,
        /// The file was already rechecked once because all earlier files were done.
        was_retried_as_first: bool,
        /// What the file imports, and what that imports, as far as it was not final when the visit was discarded. Without the
        /// files of its own import cycle.
        imports_awaited: Vec<usize>,
        /// The file was already rechecked once because all that it imports and all earlier files in its import cycle were done.
        was_retried_behind_imports: bool,
        /// Number of times the file was rechecked before the last round.
        rechecks: usize,
    }
    let visits = Guarded::new(vec![Visit::default(); to_check.len()]);
    let index_of_file: FxHashMap<FileId, usize> = (to_check
        .iter()
        .enumerate()
        .map(|(index, &file)| (file, index)))
    .collect();
    let imports_of = |importer: usize| {
        let module = program.files.module(to_check[importer]);
        let imported = module.edges.iter().chain(module.code_edges);
        imported.filter_map(|file| index_of_file.get(file).copied())
    };
    // `imports_of` every file, made when the first visit is discarded: where each file's begin, and all of them.
    let all_imports: OnceLock<(Vec<u32>, Vec<u32>)> = OnceLock::new();
    let list_all_imports = || {
        let (mut starts, mut imported) = (vec![0], Vec::new());
        for importer in 0..to_check.len() {
            imported.extend(imports_of(importer).map(|it| it as u32));
            starts.push(imported.len() as u32);
        }
        (starts, imported)
    };
    // The files that `to_check[index]` leads to, and that file itself.
    let reached_from = |index: usize| {
        let (starts, imported) = all_imports.get_or_init(list_all_imports);
        let mut is_seen = vec![false; to_check.len()];
        let (mut seen, mut followed) = (vec![index], 0);
        while let Some(&importer) = seen.get(followed) {
            followed += 1;
            let range = starts[importer] as usize..starts[importer + 1] as usize;
            let imported = imported[range].iter().map(|&it| it as usize);
            seen.extend(imported.filter(|&it| !std::mem::replace(&mut is_seen[it], true)));
        }
        seen
    };
    // Whether the files in the import cycle of `to_check[index]` that come before it are final, and those in other import cycles
    // that lead to it. `final_files`: what the lock holds.
    let is_first_in_component = |index: usize, final_files: &(Vec<bool>, usize)| {
        let (is_checked, next) = final_files;
        let components = &program.files.components;
        let component_of = |file: FileId| {
            let component = components.of_file.get(file.idx());
            component.and_then(|&at| components.all.get(at as usize))
        };
        let component = component_of(to_check[index]);
        let same_component = component.map_or(&[][..], |it| it.files);
        // Every file before `next` is final, and both lists are in program order.
        let rank = |file: FileId| program.files.rank_of_file(file);
        // Except for JavaScript that a build doesn't check for errors: to compute the types of a large library twice is expensive.
        let is_unchecked_js = |file: FileId| {
            program.files.module(file).facts.kind.is_js() && !program.files.is_check_js(file)
        };
        if (file_work.is_none() || !is_unchecked_js(to_check[index]))
            && let Some(component) = component
            && component.files.first() != Some(&component.first_importer)
        {
            let first = rank(component.first_importer);
            let from = to_check.partition_point(|&it| rank(it) < first).max(*next);
            let is_in_cycle =
                |file: FileId| component_of(file).is_some_and(|it| it.files.len() > 1);
            if (from..index).any(|before| !is_checked[before] && is_in_cycle(to_check[before])) {
                return false;
            }
        }
        let final_members = to_check.get(*next).map_or(same_component.len(), |&first| {
            same_component.partition_point(|&it| rank(it) < rank(first))
        });
        let same_component = same_component[final_members..].iter();
        let same_component = same_component.filter_map(|it| index_of_file.get(it).copied());
        same_component
            .take_while(|&it| it < index)
            .all(|before| is_checked[before])
    };
    let precedence_of = |index: usize, final_files: &(Vec<bool>, usize)| {
        let (is_checked, next) = final_files;
        if (*next..index).all(|before| is_checked[before]) {
            Precedence::FirstInOrder
        } else if is_first_in_component(index, final_files) {
            Precedence::FirstInComponent
        } else {
            Precedence::Behind
        }
    };
    let awaits_parse: Vec<Guarded<bool>> = (to_check.iter())
        .map(|&file| Guarded::new(program.files.awaits_parse(file)))
        .collect();
    let parse_leaf = |index: usize| {
        let mut awaits_parse = awaits_parse[index].lock();
        if *awaits_parse {
            // SAFETY: only the tasks that visit a leaf read it, and they call this first.
            unsafe { program.files.parse_leaf(host, to_check[index]) };
        }
        std::mem::take(&mut *awaits_parse)
    };
    let bytes_of_all: usize = (0..to_check.len()).map(bytes_of).sum();
    let batch = BYTES_PARSED_TOGETHER.min(bytes_of_all / MIN_TASKS);
    let parse_leaves_from = |first: usize| {
        if !parse_leaf(first) {
            return;
        }
        let mut bytes = bytes_of(first);
        for index in first + 1..to_check.len() {
            bytes += bytes_of(index);
            if bytes > batch {
                break;
            }
            parse_leaf(index);
        }
    };
    // The leaves in which a task has found syntax errors, which end the check. Their trees aren't freed.
    let late_syntax_errors: Guarded<Vec<FileId>> = Guarded::new(Vec::new());
    let has_stopped = &AtomicBool::new(false);
    // A task that starts with a rechecked file gets its own round number, starting here, so task numbers stay unique.
    const FIRST_RECHECK_ROUND: usize = 2;
    #[derive(Copy, Clone, PartialEq)]
    enum Round {
        Parallel = 0,
        /// One thread checks all the files in program order, in one task, which is trusted.
        Last = 1,
    }
    // Every thread takes files from one queue until it's empty. `files`: in program order.
    //
    // A file's check time is only known afterwards. So a thread only reserves the rest of its run, and a thread that
    // finds the queue empty takes half of another thread's run (`steal_run`).
    let run_tasks = |round: Round, files: &[usize], expected: Requested| {
        #[cfg(test)]
        let tasks_before = tasks_run.load(Ordering::Relaxed);
        // For the lines that say where the threads of a round were. The tests print them too: trees are gone by then, and a
        // line that reads one stops the build of whoever asked for the lines.
        let logs_round = file_work.is_some()
            && (cfg!(test) || bun_core::env_var::BUN_JSC_logAOTPhaseTimes.get() == Some(true));
        let round_began = Instant::now();
        let since_round_began = || round_began.elapsed().as_micros() as u64;
        let commit_totals_before = program.commit_totals();
        program.count_entries_found(logs_round);
        let looks_for_lost_files: [AtomicU64; 4] = Default::default();
        let looks_left_to_another_worker = AtomicU64::new(0);
        let (tasks_of_round, visits_thrown_away) = (AtomicUsize::new(0), AtomicUsize::new(0));
        let most_logged_between_idle_moments = AtomicUsize::new(0);
        let (busy, first_idle) = (AtomicU64::new(0), AtomicU64::new(u64::MAX));
        let longest_task = Guarded::new((0u64, 0u64, 0usize, 0usize));
        let count_trees_gone = || {
            let is_gone = |&&file: &&usize| program.files.is_tree_gone(to_check[file]);
            files.iter().filter(is_gone).count()
        };
        // Counted while the trees are here.
        let (files_in_order, bytes_in_order) = {
            let depends_on_order = |&&file: &&usize| {
                let bound = program.files.bound(to_check[file]);
                logs_round && bound.has_types_that_depend_on_order()
            };
            (files.iter().filter(depends_on_order))
                .fold((0usize, 0usize), |(count, bytes), &file| {
                    (count + 1, bytes + bytes_of(file))
                })
        };
        let cost: usize = files.iter().map(|&file| size_of(file)).sum();
        // A checker is replaced after this much cost, because its private tables grow with every file.
        let task_cost = match request.plan_options.task_size {
            _ if round == Round::Last => usize::MAX,
            TaskSize::ByCost => (cost / MIN_TASKS).max(1),
            TaskSize::ByCostAndThreads => (cost / MIN_TASKS.max(threads * TASKS_PER_THREAD)).max(1),
            TaskSize::OneFile => 1,
            TaskSize::Unlimited => usize::MAX,
        };
        let workers = match round {
            Round::Last => 1,
            Round::Parallel => threads.min(files.len()).max(1),
        };
        let to_infer = (to_infer.zip(visited_ahead))
            .filter(|_| threads > 1 && round == Round::Parallel && expected == Requested::All);
        (program.infers_ahead).store(to_infer.is_some(), Ordering::Relaxed);
        let is_end_of_queries = file_work.is_none()
            && expected == Requested::All
            && request.after_file.is_none()
            && only_emitted.is_empty();
        // The heavy files go first, largest first, so that no thread starts one when the others are nearly done. Then
        // the others in program order, because neighbors use the same types. A single thread takes them all in program
        // order.
        // Shorter tasks make no more files heavy. Whatever starts ahead of program order meets cycles that it is not trusted
        // about and commits that make a long task's invalid: with an eighth of the threshold, every second build of 13,000
        // files of packages did a file of 10 MB twice.
        let heavy_cost = match request.plan_options.task_size {
            TaskSize::ByCostAndThreads if round == Round::Parallel => (cost / MIN_TASKS).max(1),
            _ => task_cost,
        };
        let first_users = match file_work {
            None if workers != 1 => {
                first_users_of_large_libraries(program.files, &to_check, heavy_cost)
            }
            _ => FxHashSet::default(),
        };
        let is_heavy = |file: &usize| {
            workers != 1 && size_of(*file) >= heavy_cost || first_users.contains(file)
        };
        let (mut queue, light): (Vec<usize>, Vec<usize>) =
            files.iter().partition(|it| is_heavy(it));
        let mut heavy = queue.len();
        // The types of a JavaScript file come out of its code, so a heavy one asks about the code of what it imports. Where that
        // is not final, its task meets cycles there that it is not trusted about, or a commit about those files makes its own
        // invalid: it is thrown away, and may wait until the threads have come that far in program order. So of the other files
        // those that heavy JavaScript files import, and what those import, go first, in program order, and such a heavy file
        // begins when the last of its own has been taken. Every other heavy file begins at once.
        let mut is_ahead = vec![false; to_check.len()];
        let waits_for_imports = |file: usize| program.files.hir(to_check[file]).is_js();
        let mut to_follow: Vec<usize> = (queue.iter().copied())
            .filter(|&file| waits_for_imports(file))
            .collect();
        while let Some(importer) = to_follow.pop() {
            for imported in imports_of(importer) {
                if !std::mem::replace(&mut is_ahead[imported], true) {
                    to_follow.push(imported);
                }
            }
        }
        let (ahead, light): (Vec<usize>, Vec<usize>) =
            (light.into_iter()).partition(|&file| is_ahead[file]);
        // For a file that goes ahead: how many of them have been taken when it has.
        let mut taken_with = vec![0usize; to_check.len()];
        for (at, &file) in ahead.iter().enumerate() {
            taken_with[file] = at + 1;
        }
        // For a heavy file: how many of the files that go ahead have to be taken before it begins.
        let mut taken_before = vec![0usize; to_check.len()];
        let mut seen_from = vec![usize::MAX; to_check.len()];
        for &heavy_file in queue.iter().filter(|&&file| waits_for_imports(file)) {
            let mut to_follow = vec![heavy_file];
            while let Some(importer) = to_follow.pop() {
                for imported in imports_of(importer) {
                    if std::mem::replace(&mut seen_from[imported], heavy_file) != heavy_file {
                        taken_before[heavy_file] =
                            taken_before[heavy_file].max(taken_with[imported]);
                        to_follow.push(imported);
                    }
                }
            }
        }
        let weight_of = |file: usize| match first_users.contains(&file) {
            true => usize::MAX,
            false => size_of(file),
        };
        queue.shared_sort_by_key(|&file| (taken_before[file], Reverse(weight_of(file))));
        let mut ahead_of_heavy = ahead.len();
        let cost_ahead: usize = ahead.iter().map(|&file| size_of(file)).sum();
        queue.extend(ahead);
        queue.extend(light);
        if request.order != 1 {
            queue.shared_sort_by_key(|&file| (file as u32 + 1).wrapping_mul(request.order));
            (heavy, ahead_of_heavy) = (0, 0);
        }
        // Number of heavy files of `queue` taken, number of light ones taken, and the cost of the rest.
        let left = Guarded::new((0usize, 0usize, cost));
        // Returns the next run: consecutive files of `queue` for one thread. Threads that work far apart request
        // different types at any one time. A run is a share of what's left, so the runs get shorter toward the end. A
        // heavy file is a run by itself. `skips_heavy_files`: this worker takes light files first, so the program's
        // first files get done and discarded files can be rechecked. See `final_files`.
        let runs_per_thread = match file_work {
            Some(_) => RUNS_PER_THREAD_OF_A_BUILD,
            None => RUNS_PER_THREAD,
        };
        let take_run = |skips_heavy_files: bool| -> std::ops::Range<usize> {
            let (heavy_taken, light_taken, cost_left) = &mut *left.lock();
            let from = heavy + *light_taken;
            let is_ahead_of_heavy = *light_taken < ahead_of_heavy;
            if *heavy_taken < heavy
                && *light_taken >= taken_before[queue[*heavy_taken]]
                && (!skips_heavy_files || from == queue.len())
            {
                *heavy_taken += 1;
                *cost_left = cost_left.saturating_sub(size_of(queue[*heavy_taken - 1]));
                return *heavy_taken - 1..*heavy_taken;
            }
            let share = match round {
                Round::Last => usize::MAX,
                // Every thread gets some of them, so that they are soon done.
                Round::Parallel if is_ahead_of_heavy => cost_ahead / (workers * runs_per_thread),
                Round::Parallel => *cost_left / (workers * runs_per_thread),
            };
            let end = match is_ahead_of_heavy {
                true => heavy + ahead_of_heavy,
                false => queue.len(),
            };
            let (mut to, mut cost_of_run) = (from, 0);
            while to < end && (to == from || cost_of_run < share) {
                cost_of_run += size_of(queue[to]);
                to += 1;
            }
            *light_taken = to - heavy;
            *cost_left = cost_left.saturating_sub(cost_of_run);
            from..to
        };
        /// State that a worker with no files left waits on.
        #[derive(Default)]
        struct Activity {
            /// Number of workers looking for a file or running a task.
            active: usize,
            /// Number of workers waiting.
            waiting: usize,
            /// Counts commits and discards.
            changes: u64,
            /// The files that are asked about in parts now. A worker that waits takes part.
            files_in_parts: Vec<Arc<JoinableRegion>>,
        }
        let activity = Guarded::new(Activity::default());
        let activity_has_changed = bun_threading::Condvar::new();
        // Call after a commit or a discard. `is_busy`: the caller already has its next file. Otherwise it immediately
        // looks for a file to recheck itself.
        let note_change = |is_busy: bool| {
            let mut activity = activity.lock();
            activity.changes += 1;
            if is_busy && activity.waiting != 0 {
                activity_has_changed.notify_one();
            }
        };
        // Returns a file that was discarded and is worth rechecking now: its commit was
        // invalid, a commit has resolved the cycle it was discarded for, or all earlier files are done, so its task
        // will be trusted.
        //
        // A file that was discarded at a cycle is rechecked every time that cycle has been committed, because then it
        // gets past it. After an invalid commit or a missed cycle, nothing guarantees that the next commit won't
        // discard the file again. So it gets one early recheck, and then waits until it's the first unchecked file or
        // a worker has no other file (`is_idle`), each time after twice as many other files became final. See also
        // `take_first_unchecked_file`.
        //
        // The round terminates, because a file is rechecked early only if another file became final since its last
        // visit began. That count only grows, and is bounded by the number of files. So it's greater at the start of
        // each early recheck of a file than at the start of the previous visit, whatever that visit was discarded for.
        //
        // Every worker asks before every file. One that has a file of its own (`!is_idle`) only takes a chance, so it
        // doesn't wait for a worker that is looking already: that one takes the file, or the next worker to ask does.
        let is_a_worker_looking = AtomicBool::new(false);
        let take_file_to_recheck = |is_idle: bool| -> Option<usize> {
            // `lost` is empty when a round begins.
            if visits_thrown_away.load(Ordering::Relaxed) == 0 {
                return None;
            }
            let has_raised = !is_a_worker_looking.swap(true, Ordering::Acquire);
            if !has_raised && !is_idle {
                looks_left_to_another_worker.fetch_add(1, Ordering::Relaxed);
                return None;
            }
            let _looking = has_raised.then(|| Raised(&is_a_worker_looking));
            let asked = Instant::now();
            let final_now = final_files.lock();
            let next = final_now.1;
            let is_next = |file: usize| file == next || is_first_in_round(file, &final_now);
            let done = files_done.load(Ordering::Acquire);
            let last = program.last_commit();
            let (mut lost, mut visits) = (lost.lock(), visits.lock());
            let _time = TimeUnderLocks::begin(&looks_for_lost_files, asked, lost.len());
            // Nothing is committed any more about what the file imports, and no cycle is left to close there. The cycles that are
            // left only the importers of the file can reach, and about those a task is trusted once the earlier files of its
            // import cycle are final. So it need not wait for every earlier file of the program.
            let is_behind_its_imports = |file: usize, visit: &mut Visit| {
                while visit
                    .imports_awaited
                    .pop_if(|&mut it| final_now.0[it])
                    .is_some()
                {}
                !visit.was_retried_behind_imports
                    && visit.imports_awaited.is_empty()
                    && is_first_in_component(file, &final_now)
            };
            let mut can_recheck = |file: usize| {
                let visit = &mut visits[file];
                if visit.recheck_when_first {
                    return is_next(file);
                }
                if !visit.can_recheck_early {
                    return false;
                }
                if visit.waits_for_imports {
                    return is_next(file) && !visit.was_retried_as_first
                        || is_behind_its_imports(file, visit);
                }
                if !visit.undecided_variances.is_empty()
                    && !is_next(file)
                    && !program.are_variances_decided(&mut visit.undecided_variances)
                {
                    return false;
                }
                let after = std::mem::replace(&mut visit.commits_compared, last);
                if program.is_cycle_resolved(&visit.unresolved_cycle, after, last) {
                    visit.unresolved_cycle.clear();
                }
                visit.unresolved_cycle.is_empty()
                    && visit.files_done < done
                    && (visit.was_discarded_at_cycle
                        || !visit.was_retried_without_cycle
                        || is_idle && done - visit.files_done >= 1 << visit.rechecks.min(30))
                    || is_next(file) && !visit.was_retried_as_first
                    || is_behind_its_imports(file, visit)
            };
            let candidates = lost.iter().enumerate();
            let candidates = candidates.filter(|&(_, &file)| can_recheck(file));
            let candidates: Vec<(usize, usize)> =
                candidates.map(|(at, &file)| (file, at)).collect();
            // Other files may be waiting for `next`. After it the heavy files go first, as in the queue.
            let &(file, at) = candidates.iter().min_by_key(|&&(file, _)| {
                let is_heavy = workers != 1 && file_work.is_none() && size_of(file) >= heavy_cost;
                (file != next, Reverse(is_heavy.then(|| size_of(file))), file)
            })?;
            visits[file].was_retried_behind_imports |=
                is_behind_its_imports(file, &mut visits[file]);
            visits[file].was_retried_as_first |= is_next(file);
            visits[file].was_retried_without_cycle |= !visits[file].was_discarded_at_cycle;
            visits[file].rechecks += 1;
            lost.swap_remove(at);
            drop((lost, visits, final_now));
            if candidates.len() > 1 && activity.lock().waiting != 0 {
                activity_has_changed.notify_one();
            }
            Some(file)
        };
        // The trees are freed when the last pass ends. Once a thread finds no file to take, letting them go first only
        // takes time: the task of a long file would end with those of all the files that were committed while it ran.
        let keeps_trees = AtomicBool::new(false);
        let keep_the_trees_that_are_left = || {
            if let Some(work) = file_work
                && round == Round::Parallel
                && (work.is_last_pass)()
                && !keeps_trees.swap(true, Ordering::Relaxed)
            {
                program.files.let_no_more_trees_go();
            }
        };
        // Each thread's last task leaves its memory here for that thread's next task. The memory comes from the
        // thread's arena, so no other thread reuses it.
        let spares = Guarded::new(Vec::new());
        // Runs one task, which begins with the file `first` and continues with what `next` returns. Returns the file
        // that the thread's next task begins with.
        let run_task = |first: usize, next: &mut dyn FnMut() -> Option<usize>| -> Option<usize> {
            let thread = std::thread::current().id();
            let spare = {
                let mut spares = spares.lock();
                let own = spares.iter().position(|it: &(ThreadId, _)| it.0 == thread);
                own.map(|at| spares.swap_remove(at).1)
            };
            let task_began = since_round_began();
            let bytes_of_first = bytes_of(first);
            let mut checker = new_checker(expected, spare);
            // A task's index is the index of its first file, which is unique within the round.
            let round_number = match visits.lock()[first].rechecks {
                rechecks if rechecks != 0 && round == Round::Parallel => {
                    FIRST_RECHECK_ROUND + rechecks
                }
                _ => round as usize,
            };
            let reading = bun_sema::program::ReadingTask::begin();
            checker.begin_task(first_round + round_number as u32, first as u32);
            checker.see_commits(round == Round::Last);
            if file_work.is_none() && request.after_file.is_none() {
                checker.keep_bodies_private();
            }
            let (mut trees_to_free, mut texts_to_free) = (Vec::new(), Vec::new());
            let mut trees_to_trim = Vec::new();
            let (mut spent, mut index) = (0, first);
            let upcoming = loop {
                let file = to_check[index];
                parse_leaves_from(index);
                {
                    let visit = &mut visits.lock()[index];
                    visit.commits_compared = program.last_commit();
                    visit.files_done = files_done.load(Ordering::Acquire);
                    visit.imports_awaited = Vec::new();
                }
                {
                    let final_files = final_files.lock();
                    checker.set_precedence(precedence_of(index, &final_files));
                    checker.set_first_in_round(is_first_in_round(index, &final_files));
                }
                program.files.note_visit(file);
                if let Some(work) = file_work {
                    checker.set_requested((work.requested)(file));
                }
                checker.record_cycles_entered(note_cycles_entered.is_some());
                let questions =
                    file_work.and_then(|work| Some((work, work.questions.as_ref()?.after_file)));
                let parts_run = AtomicUsize::new(0);
                let has_part_given_up = AtomicBool::new(false);
                let part_has_unshared_variances = AtomicBool::new(false);
                let run_parts = |count: usize,
                                 ask: &(dyn Fn(&mut Checker<'_, 's>, usize) + Sync),
                                 meanwhile: &mut dyn FnMut()| {
                    let Some(work) = file_work else {
                        return false;
                    };
                    let was_discarded = AtomicBool::new(false);
                    let order = {
                        let final_files = final_files.lock();
                        (
                            precedence_of(index, &final_files),
                            is_first_in_round(index, &final_files),
                        )
                    };
                    let first_part = parts_run.fetch_add(count, Ordering::Relaxed);
                    let ask_part = |part: usize| {
                        let mut checker = new_checker(expected, None);
                        let reading = bun_sema::program::ReadingTask::begin();
                        // No other task of the round has that number: the index of each is that of a file.
                        let number = (first_part + part + 1) * to_check.len() + first;
                        checker.begin_task(first_round + round_number as u32, number as u32);
                        checker.see_commits(round == Round::Last);
                        checker.set_precedence(order.0);
                        checker.set_first_in_round(order.1);
                        checker.set_requested(work.requested_while_asked(program.files, file));
                        checker.begin_questions(file);
                        checker.leave_depth_limit_unreported(round == Round::Last);
                        checker.allow_refused_instantiations_of_next_file();
                        loop {
                            ask(&mut checker, part);
                            if round == Round::Parallel
                                || checker.compute_refused_instantiations()
                                    != RefusedInstantiations::Computed
                            {
                                break;
                            }
                        }
                        checker.leave_depth_limit_unreported(false);
                        if checker.has_unshared_variances() {
                            part_has_unshared_variances.store(true, Ordering::Relaxed);
                        }
                        if checker.was_discarded() {
                            was_discarded.store(true, Ordering::Relaxed);
                            if !checker.can_recheck_early() {
                                has_part_given_up.store(true, Ordering::Relaxed);
                            }
                        }
                        deepest_stack.fetch_max(checker.deepest_stack(), Ordering::Relaxed);
                        queries.fetch_add(checker.work as usize, Ordering::Relaxed);
                        checker.end_task_after_commits();
                        checker.end();
                        drop(reading);
                        bun_sema::session::give_back_free_memory();
                    };
                    if round == Round::Last {
                        (0..count).for_each(ask_part);
                        meanwhile();
                    } else {
                        let caches = ThreadCaches::default();
                        let region = Region::new(&caches, count, 1, &ask_part);
                        let joinable = Arc::new(JoinableRegion {
                            region: std::ptr::from_ref(&region).cast::<Region<'static>>(),
                            state: AtomicU32::new(0),
                            helpers: Helpers::Waiting,
                        });
                        {
                            let mut activity = activity.lock();
                            activity.files_in_parts.push(Arc::clone(&joinable));
                            for _ in 0..activity.waiting.min(count.saturating_sub(1)) {
                                activity_has_changed.notify_one();
                            }
                        }
                        let ask_next_part = |_: usize| {
                            region.works_on_next_run();
                        };
                        region
                            .panic
                            .catch(|| host.parallel_while(count, &ask_next_part, meanwhile));
                        activity
                            .lock()
                            .files_in_parts
                            .retain(|it| !Arc::ptr_eq(it, &joinable));
                        joinable.close_and_wait_for_helpers();
                        region.panic.resume();
                    }
                    !was_discarded.into_inner()
                };
                let parts_of_visit = PartsOfVisit {
                    run: &run_parts,
                    in_parallel: &|count, work| host.parallel(count, work),
                };
                let passes_over_depth_limit = file_work.is_some() && round == Round::Last;
                checker.leave_depth_limit_unreported(passes_over_depth_limit);
                checker.allow_refused_instantiations_of_next_file();
                checker.wait_for_evaluations(workers > 1 || to_infer.is_some());
                let step = file_steps::count(FileStep::Check);
                let began = step.as_ref().map(|it| it.now());
                let check_began = times_files.then(Instant::now);
                let mut checked = checker.check_file(file);
                note_time(file, check_began);
                drop(step);
                match questions.is_none() && request.after_file.is_none() {
                    true => checker.stop_waiting_before_commit(),
                    false => checker.wait_for_evaluations(false),
                }
                if passes_over_depth_limit && questions.is_none() {
                    loop {
                        match checker.compute_refused_instantiations() {
                            RefusedInstantiations::None => break,
                            RefusedInstantiations::Computed => {}
                            RefusedInstantiations::StillRefused => {
                                checker.leave_depth_limit_unreported(false)
                            }
                        }
                        checked = checker.check_file(file);
                        if !checker.leaves_depth_limit_unreported() {
                            break;
                        }
                    }
                    checker.leave_depth_limit_unreported(false);
                }
                if request.plan_options.discards_first_visits
                    && round == Round::Parallel
                    && visits.lock()[index].rechecks == 0
                {
                    checker.discard_until_recheck();
                }
                if let Some(after_file) = request.after_file
                    && expected == wanted
                    && !checker.was_discarded()
                {
                    after_file(&mut checker, file);
                }
                // The flag stays up for `Questions::after_file`, which asks whether this visit ran out of stack. What
                // that raises itself doesn't count.
                let incomplete = checker.ran_out_of_stack().then_some(file);
                // The types of a file are computed by what is asked about it. So the last round asks too, in order and in its one
                // task: a file finds what the questions about the files before it have entered, as it does on one thread.
                if let Some((work, after_file)) = questions
                    && !checker.was_discarded()
                {
                    let _step = file_steps::count(FileStep::Lower);
                    loop {
                        checker.set_requested(work.requested_while_asked(program.files, file));
                        after_file(&mut checker, file, &parts_of_visit);
                        // No ordinary visit at the end: it would store results cut off at the limit, for the next file to find.
                        if !passes_over_depth_limit
                            || checker.compute_refused_instantiations()
                                != RefusedInstantiations::Computed
                        {
                            break;
                        }
                        checker.set_requested((work.requested)(file));
                        checked = checker.check_file(file);
                    }
                    checker.leave_depth_limit_unreported(false);
                }
                let needs_stack_of_last_round = checker.take_needs_stack_of_last_round();
                if checker.take_ran_out_of_stack() || needs_stack_of_last_round {
                    has_run_out_of_stack.store(true, Ordering::Relaxed);
                }
                if let Some(progress) = request.progress {
                    progress.checked.fetch_add(1, Ordering::Relaxed);
                    let bytes = bytes_of(index);
                    progress.bytes_checked.fetch_add(bytes, Ordering::Relaxed);
                }
                spent += size_of(index);
                let upcoming = next();
                // A task caches what it evaluated about other files, and a file's own check must not hit what a later
                // file's check evaluated. So a task only moves forward in program order.
                let is_last = upcoming.is_none_or(|it| it < index) || spent >= task_cost;
                let step = file_steps::count(FileStep::Commit);
                if is_end_of_queries && files_done.load(Ordering::Acquire) + 1 == to_check.len() {
                    checker.leave_entries_unpublished();
                }
                let is_kept = checker.commit_after_file(is_last);
                if let (Some(step), Some(began), false) = (&step, began, is_kept) {
                    step.note_discarded_visit(began);
                }
                drop(step);
                if !is_kept {
                    if let Some(progress) = request.progress {
                        progress.checked.fetch_sub(1, Ordering::Relaxed);
                        let bytes = bytes_of(index);
                        progress.bytes_checked.fetch_sub(bytes, Ordering::Relaxed);
                    }
                    // A limit that a part has reached is one of the visit: the file waits for the last round.
                    let has_part_given_up = has_part_given_up.into_inner();
                    let can_recheck_early = checker.can_recheck_early() && !has_part_given_up;
                    let recheck_when_first = !can_recheck_early
                        && (checker.has_unshared_variances()
                            || part_has_unshared_variances.into_inner());
                    let imports_awaited = {
                        let component_of = |index: usize| {
                            (program.files.components.of_file).get(to_check[index].idx())
                        };
                        let mut seen = match can_recheck_early {
                            true => reached_from(index),
                            false => Vec::new(),
                        };
                        let final_files = final_files.lock();
                        seen.retain(|&it| {
                            !final_files.0[it] && component_of(it) != component_of(index)
                        });
                        drop(final_files);
                        seen.shrink_to_fit();
                        seen
                    };
                    {
                        let visit = &mut visits.lock()[index];
                        visit.can_recheck_early = can_recheck_early;
                        visit.recheck_when_first = recheck_when_first;
                        visit.waits_for_imports = checker.waits_for_imports();
                        visit.unresolved_cycle = checker.take_unresolved_cycle();
                        visit.undecided_variances = checker.take_undecided_variances();
                        visit.was_discarded_at_cycle = !visit.unresolved_cycle.is_empty();
                        visit.imports_awaited = imports_awaited;
                    }
                    if !can_recheck_early && !recheck_when_first {
                        deferred_to_last_round.lock()[index] = true;
                        program.note_left_to_last_round(file);
                    }
                    lost.lock().push(index);
                    visits_thrown_away.fetch_add(1, Ordering::Relaxed);
                    note_change(upcoming.is_some());
                    break upcoming;
                }
                {
                    let (is_checked, next) = &mut *final_files.lock();
                    is_checked[index] = true;
                    while is_checked.get(*next) == Some(&true) {
                        *next += 1;
                    }
                    if let Some(&first_unchecked) = to_check.get(*next).filter(|_| *next > index) {
                        program.note_first_unchecked(first_unchecked);
                    }
                }
                let done = files_done.fetch_add(1, Ordering::Release) + 1;
                if let Some(note) = note_cycles_entered {
                    note(file, checker.take_cycles_entered());
                }
                if let Some(work) = file_work {
                    (work.after_commit)(file);
                    if done == to_check.len() {
                        keep_the_trees_that_are_left();
                    }
                    if (work.frees_tree)(file)
                        && round == Round::Parallel
                        && !keeps_trees.load(Ordering::Relaxed)
                    {
                        program.files.note_commit(file);
                    }
                }
                let is_plain_check = file_work.is_none() && request.after_file.is_none();
                let is_time = match is_plain_check && !has_little_memory {
                    true => is_time_to_give_back_in_plain_check,
                    false => is_time_to_give_back,
                };
                give_back_free_memory(to_check.len().saturating_sub(done), to_check.len(), is_time);
                if request.stops_like_tsc && checked.has_syntax_errors() && expected == wanted {
                    late_syntax_errors.lock().push(file);
                    has_stopped.store(true, Ordering::Relaxed);
                } else if program.files.modules[file.idx()].is_leaf()
                    && visited_ahead != Some(file)
                    && file_work.is_none_or(|work| (work.frees_tree)(file))
                {
                    trees_to_free.push(file);
                    if frees_texts && checked.has_no_diagnostics() {
                        texts_to_free.push(file);
                    }
                } else if let Some(reparser) = reparser.filter(|_| visited_ahead != Some(file)) {
                    trees_to_trim.push((file, reparser));
                }
                accept(Outcome {
                    checked: vec![(file, checked)],
                    incomplete: incomplete.into_iter().collect(),
                });
                note_change(upcoming.is_some());
                match upcoming {
                    Some(following) if !is_last => index = following,
                    _ => break upcoming,
                }
            };
            deepest_stack.fetch_max(checker.deepest_stack(), Ordering::Relaxed);
            queries.fetch_add(checker.work as usize, Ordering::Relaxed);
            tasks_run.fetch_add(1, Ordering::Relaxed);
            most_logged_between_idle_moments.fetch_max(
                checker.most_logged_between_idle_moments(),
                Ordering::Relaxed,
            );
            checker.end_task_after_commits();
            // The checker borrows the files' HIR, so it must be gone before their trees are freed.
            let spare = checker.into_spare();
            spares.lock().push((thread, spare));
            free_trees(trees_to_free);
            for file in texts_to_free {
                if !program.files.is_tree_kept(file) && !program.has_buffered_diagnostics(file) {
                    // SAFETY: as for its trees.
                    unsafe { program.files.free_text(file) };
                }
            }
            for (file, reparser) in trees_to_trim {
                let is_any_size = request.plan_options.discards_first_visits;
                // SAFETY: during a round only tasks read trees. Only a build repins, or frees the trees of such a file.
                unsafe { program.files.trim_bodies(file, reparser, is_any_size) };
            }
            let is_longest = logs_round && since_round_began() - task_began > longest_task.lock().0;
            let trees_gone = if is_longest { count_trees_gone() } else { 0 };
            drop(reading);
            if logs_round {
                let took = since_round_began() - task_began;
                busy.fetch_add(took, Ordering::Relaxed);
                tasks_of_round.fetch_add(1, Ordering::Relaxed);
                let mut longest = longest_task.lock();
                if is_longest && took > longest.0 {
                    *longest = (took, task_began, bytes_of_first, trees_gone);
                }
            }
            upcoming
        };
        let first_files_worker = AtomicUsize::new(usize::MAX);
        let workers_started = AtomicUsize::new(0);
        // A file can be taken out of turn (`take_first_file`). Returns false if a worker has taken it before.
        let is_taken: Vec<AtomicBool> = to_check.iter().map(|_| AtomicBool::new(false)).collect();
        let cost_taken = AtomicUsize::new(0);
        let take = |&file: &usize| {
            let is_new = !is_taken[file].swap(true, Ordering::Relaxed);
            if is_new {
                cost_taken.fetch_add(size_of(file), Ordering::Relaxed);
            }
            is_new
        };
        let is_large = |file: &usize| {
            file_work.is_none() && workers != 1 && size_of(*file) >= MIN_COST_OF_LARGE_FILE
        };
        let mut large: Vec<usize> = files.iter().copied().filter(is_large).collect();
        large.shared_sort_by_key(|&file| Reverse(size_of(file)));
        let large_taken = AtomicUsize::new(0);
        // Returns the largest file that's left, once so little else is that it would otherwise be the last to end.
        let take_large_file = || loop {
            let at = large_taken.load(Ordering::Relaxed);
            let &file = large.get(at)?;
            let lead = size_of(file) * workers * LEAD_OF_LARGE_FILE;
            if cost_taken.load(Ordering::Relaxed) + lead < cost {
                return None;
            }
            large_taken.fetch_max(at + 1, Ordering::Relaxed);
            if take(&file) {
                return Some(file);
            }
        };
        // True while the first unchecked file is rechecked and many wait behind it. The files next to them tend to need the same
        // types, and would be discarded as well, one after the other as each waits for the evaluation that the last has begun.
        let is_jammed = || {
            let cost_left = cost.saturating_sub(cost_taken.load(Ordering::Relaxed));
            if file_work.is_some()
                || cost_left < workers * MIN_COST_LEFT_TO_AVOID_JAM
                || lost.lock().len() < MIN_FILES_OF_JAM
            {
                return false;
            }
            let first = final_files.lock().1;
            !lost.lock().contains(&first)
                && (visits.lock().get(first)).is_some_and(|visit| visit.rechecks != 0)
        };
        let (take_large_file, is_jammed) = (&take_large_file, &is_jammed);
        let taken_in_order = AtomicUsize::new(0);
        // Returns the first file in program order that no worker has taken, whichever run it's in.
        let take_first_file = || loop {
            let &file = files.get(taken_in_order.fetch_add(1, Ordering::Relaxed))?;
            if take(&file) {
                return Some(file);
            }
        };
        let (take, take_first_file) = (&take, &take_first_file);
        // For each worker, the part of its run that it hasn't started. A worker can spend a long time on one file, or
        // wait in the middle of it for another thread's result. So a worker that finds the queue empty takes the second
        // half of the longest of these.
        let runs: Guarded<Vec<std::ops::Range<usize>>> = Guarded::new(Vec::new());
        let steal_run = |thief: usize| -> Option<usize> {
            let mut runs = runs.lock();
            let victim = (0..runs.len()).max_by_key(|&at| runs[at].len())?;
            let (from, to) = (runs[victim].start, runs[victim].end);
            if from == to {
                return None;
            }
            let middle = from + (to - from) / 2;
            runs[victim] = from..middle;
            runs[thief] = middle + 1..to;
            Some(middle)
        };
        let has_file_to_recheck = || {
            let (lost, visits) = (lost.lock(), visits.lock());
            let mut lost = lost.iter().map(|&file| &visits[file]);
            lost.any(|visit| visit.can_recheck_early || visit.recheck_when_first)
        };
        // Call while no worker is active. Returns the first unchecked file if it was discarded, however often it was
        // rechecked before. Its task is trusted about cycles, and no other task is running that could commit and
        // discard it. This keeps the round from ending, and leaving the rest to one thread, because of what other tasks
        // did to that file.
        let take_first_unchecked_file = || -> Option<usize> {
            let next = final_files.lock().1;
            let (mut lost, mut visits) = (lost.lock(), visits.lock());
            let at = lost.iter().position(|&file| file == next)?;
            if !visits[next].can_recheck_early {
                return None;
            }
            visits[next].rechecks += 1;
            lost.swap_remove(at);
            Some(next)
        };
        let shared = (&take_file_to_recheck, &take_run, &run_task, &queue, &lost);
        let (runs, steal_run) = (&runs, &steal_run);
        let has_file_to_recheck = &has_file_to_recheck;
        let take_first_unchecked_file = &take_first_unchecked_file;
        let (activity, activity_has_changed) = (&activity, &activity_has_changed);
        let (first_idle, since_round_began) = (&first_idle, &since_round_began);
        let keep_the_trees_that_are_left = &keep_the_trees_that_are_left;
        // Returns a closure that runs one task per call on the current thread. The closure returns false once this
        // thread has nothing left to do in this round.
        //
        // A worker that finds no file waits as long as a discarded file can still be rechecked in this round and
        // another worker is active, because that worker's next commit can make the file recheckable. A worker that
        // commits or discards a file and already has its next file wakes one waiting worker. So does a worker that
        // takes a file to recheck and leaves another one behind.
        //
        // While a file is asked about in parts, the workers that wait take some of them.
        //
        // Every wait ends, because every active worker eventually finds no file. The last one to do so takes the first
        // unchecked file if that was discarded, and otherwise wakes all the others. A worker that wakes up to no change
        // and no active worker returns. A waiting worker holds no lock and no file.
        //
        // `is_called_again`: the caller calls the closure again right away whenever it returns true. Then the worker
        // stays active in between, because it still has files of its own to check. Otherwise no worker may wait for it
        // in the meantime.
        let worker = |is_called_again: bool| {
            let (take_file_to_recheck, take_run, run_task, queue, lost) = shared;
            let (first_files_worker, id) = (
                &first_files_worker,
                workers_started.fetch_add(1, Ordering::Relaxed),
            );
            {
                let mut runs = runs.lock();
                let workers = runs.len().max(id + 1);
                runs.resize(workers, 0..0);
            }
            let (mut first, mut is_active) = (None, false);
            move || {
                let next_in_queue = || {
                    if let Some(at) = runs.lock()[id].next() {
                        return Some(queue[at]);
                    }
                    // The first worker that sees a discarded file moves to the first unchecked files, and stays there.
                    let is_needed = !lost.lock().is_empty();
                    let is_mine = is_needed
                        && first_files_worker
                            .compare_exchange(usize::MAX, id, Ordering::Relaxed, Ordering::Relaxed)
                            .is_ok();
                    let mut run =
                        take_run(is_mine || first_files_worker.load(Ordering::Relaxed) == id);
                    let at = run.next();
                    runs.lock()[id] = run;
                    at.or_else(|| steal_run(id)).map(|at| queue[at])
                };
                let mut next = || {
                    if has_stopped.load(Ordering::Relaxed) {
                        return None;
                    }
                    let is_jammed = is_jammed();
                    if !is_jammed && let Some(file) = take_file_to_recheck(false) {
                        return Some(file);
                    }
                    if let Some(file) = take_large_file() {
                        return Some(file);
                    }
                    if id < WORKERS_IN_PROGRAM_ORDER.min(workers / 2)
                        && !is_jammed
                        && has_file_to_recheck()
                        && let Some(file) = take_first_file()
                    {
                        return Some(file);
                    }
                    let file = std::iter::from_fn(next_in_queue).find(take);
                    file.or_else(|| take_file_to_recheck(true))
                };
                let seen = {
                    let mut activity = activity.lock();
                    if !std::mem::replace(&mut is_active, true) {
                        activity.active += 1;
                    }
                    activity.changes
                };
                // A task requests its next file before it commits the last one, and that commit can make a discarded
                // file the next.
                let file = first.take().or_else(next);
                first = file.and_then(|file| run_task(file, &mut next));
                if file.is_some() && is_called_again {
                    return true;
                }
                let activity_of_round = activity;
                let mut activity = activity_of_round.lock();
                activity.active -= 1;
                is_active = false;
                if file.is_some() {
                    return true;
                }
                if logs_round {
                    first_idle.fetch_min(since_round_began(), Ordering::Relaxed);
                }
                keep_the_trees_that_are_left();
                if activity.active == 0 {
                    program.infers_ahead.store(false, Ordering::Relaxed);
                    first = take_first_unchecked_file();
                    if first.is_some() {
                        is_active = is_called_again;
                        activity.active += usize::from(is_active);
                        return true;
                    }
                    activity_has_changed.notify_all();
                }
                while activity.changes == seen && activity.active != 0 && has_file_to_recheck() {
                    let in_parts = activity.files_in_parts.iter().find(|it| !it.is_closed());
                    if let Some(parts) = in_parts.map(Arc::clone) {
                        drop(activity);
                        parts.help();
                        activity = activity_of_round.lock();
                        continue;
                    }
                    activity.waiting += 1;
                    activity_has_changed.wait_guarded(&mut activity);
                    activity.waiting -= 1;
                }
                activity.changes != seen
            }
        };
        let (declarations, declarations_taken) = (OnceLock::new(), AtomicUsize::new(0));
        let infer_ahead = |to_infer: incremental::ToInfer<'_>, visited: FileId| {
            const ROUND: u32 = (1 << 30) + (1 << 27);
            let is_too_late = || !program.infers_ahead.load(Ordering::Relaxed);
            let _reading = bun_sema::program::ReadingTask::begin();
            let all = declarations.get_or_init(|| {
                parse_leaf(to_check.len() - 1);
                let mut all = to_infer(program.files, &is_too_late).unwrap_or_default();
                // What a later file does to an earlier one, like using a private member, counts only if a check asks for it.
                let rank = |file: FileId| program.files.rank_of_file(file);
                all.retain(|it| rank(it.file) < rank(visited));
                all
            });
            let take = || {
                let at = declarations_taken.fetch_add(1, Ordering::Relaxed);
                (at < all.len() && !is_too_late()).then_some(at)
            };
            // Every declaration that leads to a cycle or a limit is inferred up to there, and discarded. A large program has many
            // of those, so a thread goes on while it keeps more of its work than it loses.
            const MOST_TIME_LOST: Duration = Duration::from_millis(50);
            let (mut spare, mut time_lost) = (None, Duration::ZERO);
            let started = Instant::now();
            while time_lost < MOST_TIME_LOST.max(started.elapsed() / 2)
                && let Some(first) = take()
            {
                let (mut at, mut began) = (first, Instant::now());
                let mut checker = new_checker(expected, spare);
                checker.begin_task(first_round + ROUND, first as u32);
                checker.see_commits(false);
                checker.begin_ahead_of(visited);
                while checker.infer_ahead(all[at])
                    && let Some(next) = take()
                {
                    (at, began) = (next, Instant::now());
                }
                time_lost += began.elapsed();
                checker.end_task_after_commits();
                spare = Some(checker.into_spare());
            }
        };
        const THREADS_PER_FIRST_FILE: usize = 4;
        let beginning_with_files = workers.min(threads.div_ceil(THREADS_PER_FIRST_FILE));
        let threads_started = AtomicUsize::new(0);
        let work = || {
            if let Some((to_infer, visited)) = to_infer
                && threads_started.fetch_add(1, Ordering::Relaxed) >= beginning_with_files
            {
                infer_ahead(to_infer, visited);
            }
            let mut run_a_task = worker(true);
            while run_a_task() {
                ask_idle_threads_to_join();
            }
            // Otherwise one thread frees them all when the last task has ended.
            let thread = std::thread::current().id();
            let own = spares.lock().extract_if(.., |it| it.0 == thread).next();
            drop(own);
        };
        match host.helpers_now() {
            Some(_) if workers > 1 => {
                run_with_current_helpers(host, 0, &mut worker(false), &work);
            }
            _ if round == Round::Last && has_run_out_of_stack.load(Ordering::Relaxed) => {
                run_with_stack_of_last_round(host, &work)
            }
            _ if to_infer.is_some() => host.parallel(threads, &|_| work()),
            _ => host.parallel(workers, &|_| work()),
        }
        if logs_round {
            let wall = since_round_began().max(1);
            let (took, began, bytes, trees_gone_before_longest_task_ended) = *longest_task.lock();
            bun_core::print_errorln!(
                "AOT round of the checker | {} | {} files, {} of them heavy, {} that those import go first | {} tasks | {} visits thrown away | wall {} ms | {}.{} of {} threads busy | the first thread found nothing to take at {} ms | the longest task {} ms, begun at {} ms with a file of {} KB | at most {} results stored between two idle moments of a task | the trees of {} files gone, {} before the longest task ended",
                match round {
                    Round::Last => "one thread, in order",
                    Round::Parallel => "all threads",
                },
                files.len(),
                heavy,
                ahead_of_heavy,
                tasks_of_round.load(Ordering::Relaxed),
                visits_thrown_away.load(Ordering::Relaxed),
                wall / 1000,
                busy.load(Ordering::Relaxed) / wall,
                busy.load(Ordering::Relaxed) * 10 / wall % 10,
                workers,
                first_idle.load(Ordering::Relaxed).min(wall) / 1000,
                took / 1000,
                began / 1000,
                bytes >> 10,
                most_logged_between_idle_moments.load(Ordering::Relaxed),
                count_trees_gone(),
                trees_gone_before_longest_task_ended,
            );
            bun_core::print_errorln!(
                "AOT round of the checker | its files whose types depend on the order of the questions | {} files of {} KB, each gone through whole before its first question",
                files_in_order,
                bytes_in_order >> 10,
            );
            let totals = program.commit_totals();
            let [
                commits,
                stored,
                held,
                waited,
                under_nodes,
                found,
                waited_long,
                held_long,
                long_holds,
                stored_in_long_holds,
            ] = std::array::from_fn(|index| totals[index] - commit_totals_before[index]);
            bun_core::print_errorln!(
                "AOT round of the checker | its commits | {} commits stored {} entries | the tasks held the mutex for {} ms and waited for it for {} ms, all together | {} of the entries stand under nodes and symbols, and a task other than the one that stored it has found {} of those | {} of the commits waited for the mutex for longer than 50 us | {} held it for longer than 1 ms: {} ms together, storing {} entries",
                commits,
                stored,
                held / 1_000_000,
                waited / 1_000_000,
                under_nodes,
                found,
                waited_long,
                held_long,
                long_holds / 1_000_000,
                stored_in_long_holds,
            );
            let [looks, candidates, held, waited] = looks_for_lost_files
                .each_ref()
                .map(|total| total.load(Ordering::Relaxed));
            bun_core::print_errorln!(
                "AOT round of the checker | its looks for a file to recheck | {} looks at {} candidates | the workers held the locks for {} ms and waited for them for {} ms, all together | {} more were left to a worker that was looking",
                looks,
                candidates,
                held / 1_000_000,
                waited / 1_000_000,
                looks_left_to_another_worker.load(Ordering::Relaxed),
            );
        }
        #[cfg(test)]
        rounds.lock().push(RoundReport {
            tasks: tasks_run.load(Ordering::Relaxed) - tasks_before,
            files: files.len(),
        });
    };
    let enter_cycles_of_earlier_passes = || {
        let Some(work) = file_work else {
            return;
        };
        let mut cycles = (work.cycles_entered_before)();
        let noted = cycles.len();
        cycles.retain_within_reach_of(program.files, &to_check);
        if cycles.is_empty() {
            return;
        }
        const ROUND: u32 = (1 << 30) + (1 << 29);
        let began = Instant::now();
        host.parallel(1, &|_| {
            let reading = bun_sema::program::ReadingTask::begin();
            let mut checker = new_checker(Requested::Types, None);
            checker.begin_task(first_round + ROUND, 0);
            checker.see_commits(true);
            checker.set_precedence(Precedence::FirstInOrder);
            checker.enter_cycles_again(&cycles);
            checker.commit_after_file(true);
            checker.end_task_after_commits();
            checker.end();
            drop(reading);
        });
        if bun_core::env_var::BUN_JSC_logAOTPhaseTimes.get() == Some(true) {
            bun_core::print_errorln!(
                "AOT round of the checker | the cycles of the passes before | {} entered of {} | wall {} ms",
                cycles.len(),
                noted,
                began.elapsed().as_millis(),
            );
        }
    };
    // `Program.Emit` of a program that emits before it's checked: see `Checker::transform_before_check`. A single file
    // that is also the first to be checked is transformed right before its check anyway.
    let transform_before_check = || {
        let is_alone_and_first = transformed.len() == 1 && transformed.first() == to_check.first();
        if transformed.is_empty() || is_alone_and_first {
            return;
        }
        const ROUND: u32 = (1 << 30) + (1 << 28);
        host.parallel(1, &|_| {
            let reading = bun_sema::program::ReadingTask::begin();
            let mut checker = new_checker(wanted, None);
            checker.begin_task(first_round + ROUND, 0);
            checker.see_commits(true);
            if file_work.is_none() && request.after_file.is_none() {
                checker.keep_bodies_private();
            }
            checker.set_precedence(Precedence::FirstInOrder);
            checker.transform_before_check(&transformed);
            checker.commit_after_file(true);
            checker.end_task_after_commits();
            checker.end();
            drop(reading);
        });
    };
    let run_all_rounds = |expected: Requested| {
        enter_cycles_of_earlier_passes();
        let all: Vec<usize> = (0..to_check.len()).collect();
        let session = program.types.session();
        if file_work.is_some() {
            // SAFETY: only a checker borrows a table's slices, for one lookup or insertion. Each checker of `run_tasks`
            // begins a `ReadingTask` before its first lookup and drops it after its last, and no lookup calls `repin`.
            // No other checker of `program` runs meanwhile.
            unsafe { session.set_readers_are_tasks() };
        }
        // What TypeScript's tests expect of another order than the program's is what one checker reports that visits
        // the files in that order. So one trusted task checks them all.
        #[cfg(feature = "baselines")]
        if !program.files.is_checked_in_program_order() {
            run_tasks(Round::Last, &all, expected);
            return session.clear_readers_are_tasks();
        }
        run_tasks(Round::Parallel, &all, expected);
        let mut again = std::mem::take(&mut *lost.lock());
        if !again.is_empty() && !has_stopped.load(Ordering::Relaxed) {
            again.shared_sort_unstable();
            run_tasks(Round::Last, &again, expected);
        }
        session.clear_readers_are_tasks();
    };
    // `NewDiagnosticForNode` without a node: the range is empty, not undefined.
    let global_errors = || -> Vec<Diagnostic> {
        program
            .global_errors()
            .iter()
            .map(|(code, args)| Diagnostic {
                has_undefined_range: false,
                ..global(*code, args)
            })
            .collect()
    };
    // `GetDiagnosticsOfAnyProgram`: TypeScript's command line proceeds to the next kind of error only if there is none
    // of the previous kind. A file that doesn't parse, or is checked under inconsistent options, produces errors that
    // aren't worth reading.
    let stops = request.stops_like_tsc;
    // `type_checked`: check the files that are type checked, or else the others.
    let check_files = |expected: Requested, type_checked: bool| {
        if type_checked == is_any_type_checked {
            run_all_rounds(expected);
        }
        if !type_checked {
            let tasks = match threads == 1 || host.is_single_threaded() {
                true => 1,
                false => MIN_TASKS,
            };
            let tasks = only_emitted.chunks(only_emitted.len().div_ceil(tasks).max(1));
            let tasks: Vec<&[FileId]> = tasks.collect();
            host.parallel(tasks.len(), &|i| {
                accept(check_chunk(tasks[i], expected));
            });
        }
        finish_files();
    };
    let options = &program.files.options;
    let emit_on_early_exit = || -> Vec<Diagnostic> {
        if emits_despite_errors(options) {
            check_files(Requested::Declaration, true);
            check_files(Requested::Declaration, false);
            found.lock().clear();
        }
        let per_file_lists = std::mem::take(&mut *emit_diagnostics.lock());
        per_file_lists.into_iter().flatten().collect()
    };
    // The per-file lists that `show` built, in addition to `report.diagnostics`.
    let mut per_file_lists: Vec<Vec<Diagnostic>> = Vec::new();
    let reached_files = || {
        let is_reached = |&i: &usize| is_reached.as_ref().is_none_or(|reached| reached[i]);
        let reached = (0..program.files.modules.len()).filter(is_reached);
        reached.map(|i| FileId(i as u32)).collect::<Vec<_>>()
    };
    let may_have_syntax_errors = |&file: &FileId| {
        let hir = program.files.hir(file);
        // A file that's nested too deeply is only reported when it's visited.
        hir.has_parse_diagnostics
            || hir.has_parse_or_grammar_diagnostics()
            || hir.may_have_javascript_diagnostics()
            || hir.ran_out_of_stack
            || program.files.module_format_problem(file).is_some()
    };
    let syntax_errors_of = |suspects: &[FileId]| {
        // A checker per file would cost more than checking the files.
        let chunks = suspects.chunks(suspects.len().div_ceil(MIN_TASKS).max(1));
        let chunks: Vec<&[FileId]> = chunks.collect();
        host.parallel(chunks.len(), &|i| {
            accept(check_chunk(chunks[i], Requested::Syntactic));
        });
        finish_files();
        std::mem::take(&mut *found.lock())
    };
    let mut late_leaves = reached_files();
    late_leaves.retain(|&file| program.files.awaits_parse(file));
    // Returns those that aren't checked and `may_have_syntax_errors`. No file is checked afterwards.
    let parse_remaining_leaves = || {
        let mut leaves = late_leaves.clone();
        leaves.retain(|file| (index_of_file.get(file)).is_none_or(|&it| !final_files.lock().0[it]));
        host.parallel(leaves.len(), &|at| {
            // SAFETY: no checker is alive, and each thread reads no leaf but its own.
            unsafe {
                if program.files.awaits_parse(leaves[at]) {
                    program.files.parse_leaf(host, leaves[at]);
                }
                if !may_have_syntax_errors(&leaves[at]) {
                    program.files.free_tree(leaves[at]);
                }
            }
        });
        leaves.retain(may_have_syntax_errors);
        leaves
    };
    'stages: {
        if stops {
            let mut suspects = reached_files();
            suspects.retain(may_have_syntax_errors);
            let mut syntactic = syntax_errors_of(&suspects);
            let errors = report.diagnostics.len() + about_options.len() + global_errors().len();
            if !syntactic.is_empty() || lists_files_only || errors > always_reported {
                syntactic.extend(syntax_errors_of(&parse_remaining_leaves()));
            }
            if !syntactic.is_empty() {
                // `GetProgramDiagnostics` isn't called. An incremental program requests them when `Emit` writes its
                // build info (`ensureHasErrorsForState`).
                if explains_files {
                    let is_incremental = options.is_incremental || options.is_build;
                    report.listed_files = explain_files(is_incremental && !lists_files_only);
                }
                // `GetContentMapperDiagnostics` are reported together with the syntax errors.
                report.diagnostics.extend(about_content_mappers);
                report.diagnostics.extend(syntactic.into_iter().flatten());
                report.files_not_checked = std::mem::take(&mut report.files_checked);
                report.diagnostics.extend(emit_on_early_exit());
                break 'stages;
            }
        }
        // Must run before any file is checked, which can free its HIR.
        if explains_files {
            report.listed_files = explain_files(true);
        }
        report.diagnostics.append(&mut about_options);
        // `ListFilesOnly`: no checker is queried, and `Emit` isn't called.
        if lists_files_only {
            break 'stages;
        }
        if stops {
            report.diagnostics.extend(global_errors());
            if report.diagnostics.len() > always_reported {
                report.files_not_checked = std::mem::take(&mut report.files_checked);
                report.diagnostics.extend(emit_on_early_exit());
                break 'stages;
            }
        }
        transform_before_check();
        for type_checked in [true, false] {
            check_files(wanted, type_checked);
            per_file_lists.append(&mut found.lock());
            // Errors without a file that a checker reports after this point are never collected.
            if type_checked {
                report.diagnostics.extend(global_errors());
            }
        }
        if stops && options.parses_leaves_when_checked {
            let mut suspects = parse_remaining_leaves();
            suspects.append(&mut late_syntax_errors.lock());
            let syntactic = syntax_errors_of(&suspects);
            // The report is the same as if they had been found before the check.
            if !syntactic.is_empty() {
                report.diagnostics.truncate(always_reported);
                per_file_lists = syntactic;
                (incomplete.lock())
                    .retain(|it| matches!(it.because, IncompleteBecause::NestedTooDeeply { .. }));
                report.files_not_checked = std::mem::take(&mut report.files_checked);
                break 'stages;
            }
        }
        let left = program.take_declarations_left();
        if !left.is_empty() {
            let chunks: Vec<&[FileId]> = left.chunks(left.len().div_ceil(MIN_TASKS)).collect();
            host.parallel(chunks.len(), &|i| {
                accept(check_chunk(chunks[i], Requested::Declaration));
            });
            finish_files();
        }
        if !with_include_problems.is_empty() {
            host.parallel(1, &|_| {
                let mut checker = new_checker(wanted, None);
                let files = with_include_problems.iter();
                let checked = files.map(|&it| (it, checker.check_included_files(it)));
                unfinished.lock().extend(checked);
                checker.end();
            });
            finish_files();
            per_file_lists.append(&mut found.lock());
        }
        if let Some(found_by_pass) = found_by_pass {
            let checked = to_check.iter().chain(&only_emitted).copied();
            *found_by_pass = Some(incremental::Found {
                semantic: std::mem::take(&mut per_file_lists),
                declaration: std::mem::take(&mut emit_diagnostics.lock()),
                variances: program.take_variances_of_cycles(),
                sharing: program.take_files_that_share_errors(),
                reporting_once: program.take_files_reporting_once(),
                encounters: program.take_encounters(),
                searching: checked
                    .filter(|&it| program.has_searched_program(it))
                    .collect(),
            });
        }
        let without_file = &report.diagnostics[always_reported..];
        if !stops || reports_declaration_errors(options, without_file, &per_file_lists) {
            per_file_lists.append(&mut emit_diagnostics.lock());
        }
        if let Some(after_file) = request.after_file
            && request.plan_options.visits_unchecked_files
        {
            let mut is_checked = vec![false; program.files.modules.len()];
            for file in to_check.iter().chain(&only_emitted) {
                is_checked[file.idx()] = true;
            }
            host.parallel(1, &|_| {
                for i in 0..program.files.modules.len() {
                    let (file, module) = (FileId(i as u32), &program.files.modules[i]);
                    // TypeScript's own libraries aren't the caller's files. With `libReplacement` a library can be any
                    // file.
                    let is_excluded = match module.is_lib() {
                        true => !options.lib_replacement,
                        false => {
                            !matches!(module.facts.kind, FileKind::Declaration | FileKind::Json)
                        }
                    };
                    if is_excluded || is_checked[i] {
                        continue;
                    }
                    let mut checker = boxed_checker(None);
                    checker.begin_stack_budget();
                    after_file(&mut checker, file);
                    checker.end();
                }
            });
        }
    }
    report.deepest_stack = deepest_stack.into_inner();
    report.queries = queries.into_inner();
    report.tasks_run = tasks_run.into_inner();
    #[cfg(test)]
    {
        report.rounds = std::mem::take(&mut *rounds.lock());
    }
    report.incomplete = std::mem::take(&mut *incomplete.lock());
    report.incomplete.shared_sort();
    report.incomplete.dedup();
    let unreadable = host.take_unreadable();
    let cannot_read = (unreadable.iter()).map(|path| global(5083, &[displayed_path(path)]));
    report.diagnostics.extend(cannot_read);
    report.unreadable.extend(unreadable);
    sort_and_deduplicate_with(&mut report.diagnostics, per_file_lists);
    report.check_time = checking.elapsed();
    let times = std::mem::take(&mut *times_of_files.lock()).into_iter();
    let path_of = |file: FileId| program.files.module(file).file_name().to_vec();
    report.times_of_files = times.map(|(file, time)| (path_of(file), time)).collect();
    report.declaration_files = std::mem::take(&mut *declaration_files.lock());
    if let Some(room_slot) = in_room {
        room_slot.record_final_size(session.allocated_bytes());
    }
    report
}
